import { HttpException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  type OpResult,
  type SyncChange,
  type SyncConflictView,
  type SyncManifestResponse,
  type SyncOpResponse,
  type SyncOperation,
  type SyncPullResponse,
  type SyncPushRequest,
  ASSIGNMENT_FIELDS,
  IDENTITY_FIELDS,
  ROLE_SCOPE,
  can,
  createEmployeeRequestSchema,
  isSensitiveField,
  newId,
  updateEmployeeRequestSchema,
} from '@wcs-rh/shared';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth-user';
import { EmployeeErrors } from '../employees/employee-errors';
import { toIsoDate } from '../employees/employee-history';
import { EmployeesService, actorOf } from '../employees/employees.service';
import { PrismaService } from '../prisma/prisma.service';
import { ScopeService } from '../rbac/scope.service';

type Tx = Prisma.TransactionClient;
type Field = (typeof IDENTITY_FIELDS)[number] | (typeof ASSIGNMENT_FIELDS)[number];

const OFFLINE_REASON = 'Saisie hors ligne';
const UPDATABLE: ReadonlySet<string> = new Set<string>([...IDENTITY_FIELDS, ...ASSIGNMENT_FIELDS]);

/** Fields of an employee record kept on desktop devices. Salary and identity number never leave the server. */
const employeeOfflineSelect = {
  id: true,
  employeeNumber: true,
  lastName: true,
  firstNames: true,
  gender: true,
  birthDate: true,
  nationality: true,
  population: true,
  status: true,
  hireDate: true,
  exitDate: true,
  siteId: true,
  departmentId: true,
  positionId: true,
  managerId: true,
  phone: true,
  email: true,
  rowVersion: true,
  updatedAt: true,
} satisfies Prisma.EmployeeSelect;

/**
 * Server side of offline synchronisation (stories T-06, T-07).
 *
 * Push: each operation runs in its own transaction and is recorded by its id, so a device that
 * resends after a power cut gets the same answer and nothing is applied twice. For each field the
 * device sends the new value and the value it started from:
 *  - server still holds the starting value: the change applies;
 *  - server changed it meanwhile, ordinary field: the most recent change wins (wall clock of the
 *    device's hybrid logical clock against the record's last update);
 *  - server changed it meanwhile, sensitive field: the server value stays and a conflict is opened
 *    for an HR officer to decide.
 * Pull: every row has a version from one global sequence, so "everything after cursor N" is exact.
 */
@Injectable()
export class SyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly employees: EmployeesService,
    private readonly audit: AuditService,
  ) {}

  // -------------------------------------------------------------------------
  // Pull
  // -------------------------------------------------------------------------

  async pull(user: AuthUser, cursor: bigint, limit: number): Promise<SyncPullResponse> {
    const siteWhere = this.scope.siteWhere(user);
    const employeeScope = await this.scope.employeeWhere(user);
    const after = { rowVersion: { gt: cursor } };
    const take = limit + 1;

    const [sites, departments, positions, employees] = await Promise.all([
      this.prisma.site.findMany({
        where: { AND: [siteWhere, after] },
        orderBy: { rowVersion: 'asc' },
        take,
      }),
      this.prisma.department.findMany({
        where: { AND: [{ site: siteWhere }, after] },
        orderBy: { rowVersion: 'asc' },
        take,
      }),
      this.prisma.position.findMany({
        where: { AND: [{ department: { site: siteWhere } }, after] },
        include: { department: { select: { siteId: true } } },
        orderBy: { rowVersion: 'asc' },
        take,
      }),
      this.prisma.employee.findMany({
        where: { AND: [employeeScope, after] },
        select: employeeOfflineSelect,
        orderBy: { rowVersion: 'asc' },
        take,
      }),
    ]);

    const changes: SyncChange[] = [
      ...sites.map((s) =>
        change('site', s.id, s.rowVersion, s.id, false, {
          code: s.code,
          name: s.name,
          timezone: s.timezone,
          offlineEnabled: s.offlineEnabled,
        }),
      ),
      ...departments.map((d) =>
        change('department', d.id, d.rowVersion, d.siteId, d.deletedAt !== null, {
          siteId: d.siteId,
          code: d.code,
          name: d.name,
        }),
      ),
      ...positions.map((p) =>
        change('position', p.id, p.rowVersion, p.department.siteId, p.deletedAt !== null, {
          departmentId: p.departmentId,
          code: p.code,
          title: p.title,
          category: p.category,
        }),
      ),
      ...employees.map((e) => {
        const { rowVersion, id, birthDate, hireDate, exitDate, updatedAt, ...rest } = e;
        return change('employee', id, rowVersion, e.siteId, false, {
          ...rest,
          birthDate: toIsoDate(birthDate),
          hireDate: toIsoDate(hireDate),
          exitDate: exitDate ? toIsoDate(exitDate) : null,
          updatedAt: updatedAt.toISOString(),
        });
      }),
    ].sort((a, b) => (BigInt(a.rowVersion) < BigInt(b.rowVersion) ? -1 : 1));

    // Every table was read up to `take` rows: anything beyond the first `limit` is sent next time.
    const page = changes.slice(0, limit);
    const last = page.at(-1);
    return {
      changes: page,
      cursor: last ? last.rowVersion : cursor.toString(),
      hasMore: changes.length > limit,
      serverTime: new Date().toISOString(),
    };
  }

  /** Lets a device drop records that left its scope (transfer to another site, role change). */
  async manifest(user: AuthUser): Promise<SyncManifestResponse> {
    const rows = await this.prisma.employee.findMany({
      where: await this.scope.employeeWhere(user),
      select: { id: true },
    });
    const [top] = await this.prisma.$queryRaw<
      { max: bigint | null }[]
    >`SELECT max(row_version) AS max FROM app.employee`;
    const max = top?.max ?? null;
    return { employeeIds: rows.map((r) => r.id), cursor: (max ?? 0n).toString() };
  }

  // -------------------------------------------------------------------------
  // Push
  // -------------------------------------------------------------------------

  async push(user: AuthUser, request: SyncPushRequest): Promise<SyncOpResponse[]> {
    const results: SyncOpResponse[] = [];
    // In order: a device may create a record then update it in the same batch.
    for (const op of request.ops)
      results.push(await this.pushOne(user, { ...op, deviceId: request.deviceId }));
    return results;
  }

  private async pushOne(user: AuthUser, op: SyncOperation): Promise<SyncOpResponse> {
    const known = await this.prisma.syncOperation.findUnique({ where: { opId: op.opId } });
    if (known) return known.response as unknown as SyncOpResponse;

    let response: SyncOpResponse;
    try {
      response = await this.prisma.$transaction(async (tx) => {
        const r = await this.applyOp(user, op, tx);
        await tx.syncOperation.create({ data: record(user, op, r) });
        return r;
      });
    } catch (error) {
      response = { opId: op.opId, result: 'rejected', error: errorKey(error) };
      await this.prisma.syncOperation
        .create({ data: record(user, op, response) })
        .catch(() => undefined);
      await this.audit.record({
        actor: actorOf(user),
        action: 'SYNC_REJECTED',
        entity: op.entity,
        entityId: op.rowId,
        meta: {
          opId: op.opId,
          deviceId: op.deviceId,
          error: response.error,
          fields: Object.keys(op.changes),
        },
      });
    }
    return response;
  }

  private async applyOp(user: AuthUser, op: SyncOperation, tx: Tx): Promise<SyncOpResponse> {
    if (op.entity !== 'employee' || op.kind === 'delete') {
      throw new HttpException({ message: 'sync.errors.unsupported' }, 422);
    }
    const ctx = { tx, syncOpId: op.opId };

    if (op.kind === 'create') {
      if (!can(user.role, 'employee:create'))
        throw new HttpException({ message: 'errors.forbidden' }, 403);
      const values = Object.fromEntries(Object.entries(op.changes).map(([k, v]) => [k, v.value]));
      const parsed = createEmployeeRequestSchema.safeParse({ ...values, id: op.rowId });
      if (!parsed.success) throw new HttpException({ message: 'errors.validation' }, 400);
      if (parsed.data.baseSalary) throw new HttpException({ message: 'errors.forbidden' }, 403);
      await this.employees.create(user, parsed.data, ctx);
      return { opId: op.opId, result: 'applied', rowVersion: await this.versionOf(tx, op.rowId) };
    }

    if (!can(user.role, 'employee:update'))
      throw new HttpException({ message: 'errors.forbidden' }, 403);
    await this.scope.assertEmployeeInScope(user, op.rowId);
    await tx.$executeRaw`SELECT 1 FROM app.employee WHERE id = ${op.rowId}::uuid FOR UPDATE`;
    const current = await tx.employee.findUnique({ where: { id: op.rowId } });
    if (!current) throw EmployeeErrors.notFound();
    const opTime = Number(op.hlc.split(':')[0]);

    const apply: Partial<Record<Field, unknown>> = {};
    const overridden: string[] = [];
    const conflicts: string[] = [];
    for (const [field, { value, base }] of Object.entries(op.changes)) {
      if (!UPDATABLE.has(field))
        throw new HttpException({ message: 'sync.errors.fieldNotAllowed' }, 422);
      const server = serverValue(current, field as Field);
      if (same(server, value)) continue;
      if (same(server, base)) {
        apply[field as Field] = value;
      } else if (isSensitiveField('employee', field)) {
        conflicts.push(field);
        await tx.syncConflict.create({
          data: {
            id: newId(),
            opId: op.opId,
            entity: 'employee',
            rowId: op.rowId,
            siteId: current.siteId,
            field,
            localValue: json(value),
            baseValue: json(base),
            serverValue: json(server),
            meta: {
              effectiveDate: op.meta?.effectiveDate ?? toIsoDate(new Date(opTime)),
              reason: op.meta?.reason ?? OFFLINE_REASON,
            },
            submittedBy: user.id,
          },
        });
      } else if (opTime > current.updatedAt.getTime()) {
        apply[field as Field] = value;
      } else {
        overridden.push(field);
      }
    }

    const identity = Object.fromEntries(
      Object.entries(apply).filter(([k]) => (IDENTITY_FIELDS as readonly string[]).includes(k)),
    );
    const assignment = Object.fromEntries(
      Object.entries(apply).filter(([k]) => (ASSIGNMENT_FIELDS as readonly string[]).includes(k)),
    );
    if (Object.keys(identity).length > 0) {
      const parsed = updateEmployeeRequestSchema.safeParse({
        ...identity,
        rowVersion: current.rowVersion.toString(),
      });
      if (!parsed.success) throw new HttpException({ message: 'errors.validation' }, 400);
      await this.employees.update(user, op.rowId, parsed.data, ctx);
    }
    if (Object.keys(assignment).length > 0) {
      await this.employees.move(
        user,
        op.rowId,
        {
          changes: assignment,
          effectiveDate: op.meta?.effectiveDate ?? toIsoDate(new Date(opTime)),
          reason: op.meta?.reason ?? OFFLINE_REASON,
        },
        ctx,
      );
    }
    if (conflicts.length > 0) {
      await this.audit.record(
        {
          actor: actorOf(user),
          action: 'SYNC_CONFLICT',
          entity: 'employee',
          entityId: op.rowId,
          siteId: current.siteId,
          meta: { opId: op.opId, fields: conflicts },
        },
        tx,
      );
    }

    const result: OpResult =
      conflicts.length > 0 ? 'conflict' : overridden.length > 0 ? 'merged' : 'applied';
    return {
      opId: op.opId,
      result,
      rowVersion: await this.versionOf(tx, op.rowId),
      ...(conflicts.length ? { conflicts } : {}),
      ...(overridden.length ? { overridden } : {}),
    };
  }

  private async versionOf(tx: Tx, id: string): Promise<string> {
    const row = await tx.employee.findUnique({ where: { id }, select: { rowVersion: true } });
    return row ? row.rowVersion.toString() : '0';
  }

  // -------------------------------------------------------------------------
  // Conflicts
  // -------------------------------------------------------------------------

  async conflicts(user: AuthUser, status: 'OPEN' | 'ALL' = 'OPEN'): Promise<SyncConflictView[]> {
    const rows = await this.prisma.syncConflict.findMany({
      where: { ...this.conflictScope(user), ...(status === 'OPEN' ? { status: 'OPEN' } : {}) },
      orderBy: { detectedAt: 'desc' },
      take: 500,
    });
    const employees = await this.prisma.employee.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.rowId))] } },
      select: { id: true, employeeNumber: true, lastName: true, firstNames: true },
    });
    const users = await this.prisma.userAccount.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.submittedBy))] } },
      select: { id: true, displayName: true },
    });
    const label = new Map(
      employees.map((e) => [
        e.id,
        `${e.employeeNumber} · ${e.lastName.toUpperCase()} ${e.firstNames}`,
      ]),
    );
    const names = new Map(users.map((u) => [u.id, u.displayName]));
    return rows.map((r) => ({
      id: r.id,
      entity: r.entity,
      rowId: r.rowId,
      rowLabel: label.get(r.rowId) ?? r.rowId,
      field: r.field,
      localValue: r.localValue,
      baseValue: r.baseValue,
      serverValue: r.serverValue,
      meta: r.meta as Record<string, unknown>,
      status: r.status,
      detectedAt: r.detectedAt.toISOString(),
      submittedBy: names.get(r.submittedBy) ?? r.submittedBy,
    }));
  }

  async resolve(user: AuthUser, id: string, choice: 'server' | 'local'): Promise<SyncConflictView> {
    const conflict = await this.prisma.syncConflict.findFirst({
      where: { id, ...this.conflictScope(user) },
    });
    if (!conflict) throw EmployeeErrors.notFound();
    if (conflict.status !== 'OPEN')
      throw new HttpException(
        { code: 'ALREADY_RESOLVED', message: 'sync.errors.alreadyResolved' },
        409,
      );

    await this.prisma.$transaction(async (tx) => {
      if (choice === 'local') {
        const meta = conflict.meta as { effectiveDate?: string; reason?: string };
        await this.employees.move(
          user,
          conflict.rowId,
          {
            changes: { [conflict.field]: conflict.localValue },
            effectiveDate: meta.effectiveDate ?? toIsoDate(conflict.detectedAt),
            reason: meta.reason ?? OFFLINE_REASON,
          },
          { tx, syncOpId: conflict.opId },
        );
      }
      await tx.syncConflict.update({
        where: { id },
        data: {
          status: choice === 'local' ? 'APPLIED_LOCAL' : 'KEPT_SERVER',
          resolvedAt: new Date(),
          resolvedBy: user.id,
        },
      });
      await this.audit.record(
        {
          actor: actorOf(user),
          action: 'SYNC_CONFLICT_RESOLVED',
          entity: conflict.entity,
          entityId: conflict.rowId,
          siteId: conflict.siteId,
          before: { [conflict.field]: conflict.serverValue },
          after: {
            [conflict.field]: choice === 'local' ? conflict.localValue : conflict.serverValue,
          },
          meta: { conflictId: id, choice },
        },
        tx,
      );
    });
    const [view] = (await this.conflicts(user, 'ALL')).filter((c) => c.id === id);
    return view!;
  }

  private conflictScope(user: AuthUser): Prisma.SyncConflictWhereInput {
    switch (ROLE_SCOPE[user.role]) {
      case 'all':
        return {};
      case 'sites':
        return { siteId: { in: user.siteIds } };
      default:
        return { id: { in: [] } };
    }
  }
}

function change(
  entity: SyncChange['entity'],
  id: string,
  rowVersion: bigint,
  siteId: string | null,
  deleted: boolean,
  data: Record<string, unknown>,
): SyncChange {
  return { entity, id, rowVersion: rowVersion.toString(), siteId, deleted, data };
}

function serverValue(row: Prisma.EmployeeGetPayload<object>, field: Field): unknown {
  const value = row[field];
  return value instanceof Date ? toIsoDate(value) : value;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function json(value: unknown): Prisma.InputJsonValue {
  return (value ?? null) as Prisma.InputJsonValue;
}

function errorKey(error: unknown): string {
  if (error instanceof HttpException) {
    const body = error.getResponse();
    const message =
      typeof body === 'object' && body !== null ? (body as { message?: unknown }).message : body;
    if (typeof message === 'string' && message.includes('.')) return message;
  }
  return 'errors.unexpected';
}

function record(
  user: AuthUser,
  op: SyncOperation,
  response: SyncOpResponse,
): Prisma.SyncOperationCreateInput {
  return {
    opId: op.opId,
    deviceId: op.deviceId,
    userId: user.id,
    entity: op.entity,
    rowId: op.rowId,
    hlc: op.hlc,
    result: response.result,
    response: response as unknown as Prisma.InputJsonValue,
  };
}
