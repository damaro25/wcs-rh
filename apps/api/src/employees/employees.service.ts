import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  type AssignmentChanges,
  type BulkMovementRequest,
  type BulkMovementResult,
  type CreateEmployeeRequest,
  type DuplicateCandidate,
  type EmployeeDetail,
  type EmployeeMovementView,
  type EmployeeSituation,
  type EmployeeSummary,
  type ExitRequest,
  type ListEmployeesQuery,
  type MovementRequest,
  type Paginated,
  type UpdateEmployeeRequest,
  ASSIGNMENT_FIELDS,
  IDENTITY_FIELDS,
  can,
  newId,
  toSkipTake,
} from '@wcs-rh/shared';
import { AuditActor, AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth-user';
import { CryptoService } from '../common/crypto/crypto.service';
import { PrismaService } from '../prisma/prisma.service';
import { ScopeService } from '../rbac/scope.service';
import { EmployeeErrors } from './employee-errors';
import {
  type MovementChanges,
  parseIsoDate,
  situationAt,
  toIsoDate,
  todayUtc,
} from './employee-history';

type Tx = Prisma.TransactionClient;

/** Options used by the synchronisation service to run inside its own transaction. */
export interface WriteContext {
  tx?: Tx;
  syncOpId?: string;
}

const summarySelect = {
  id: true,
  employeeNumber: true,
  lastName: true,
  firstNames: true,
  nationality: true,
  population: true,
  status: true,
  hireDate: true,
  site: { select: { id: true, code: true, name: true } },
  department: { select: { id: true, name: true } },
  position: { select: { id: true, title: true } },
} satisfies Prisma.EmployeeSelect;

type SummaryRow = Prisma.EmployeeGetPayload<{ select: typeof summarySelect }>;

/** Dossier employé: stories DE-01 (create, update), DE-02 (search), DE-04 (history), DE-06 (bulk). */
@Injectable()
export class EmployeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
  ) {}

  // -------------------------------------------------------------------------
  // Read
  // -------------------------------------------------------------------------

  async list(user: AuthUser, query: ListEmployeesQuery): Promise<Paginated<EmployeeSummary>> {
    const where = await this.listWhere(user, query);
    const [total, rows] = await Promise.all([
      this.prisma.employee.count({ where }),
      this.prisma.employee.findMany({
        where,
        select: summarySelect,
        orderBy: [{ lastName: 'asc' }, { firstNames: 'asc' }],
        ...toSkipTake(query),
      }),
    ]);
    return { total, page: query.page, pageSize: query.pageSize, items: rows.map(toSummary) };
  }

  /** Same filters as list(), without paging: used by the Excel export. */
  async listWhere(
    user: AuthUser,
    query: Omit<ListEmployeesQuery, 'page' | 'pageSize'>,
  ): Promise<Prisma.EmployeeWhereInput> {
    const scopeWhere = await this.scope.employeeWhere(user);
    const filters: Prisma.EmployeeWhereInput = {
      siteId: query.siteId,
      departmentId: query.departmentId,
      population: query.population,
      nationality: query.nationality,
      status: query.status,
    };
    if (query.search) filters.id = { in: await this.searchIds(query.search) };
    return { AND: [scopeWhere, filters] };
  }

  async get(user: AuthUser, id: string): Promise<EmployeeDetail> {
    const scopeWhere = await this.scope.employeeWhere(user);
    const row = await this.prisma.employee.findFirst({
      where: { AND: [scopeWhere, { id }] },
      select: {
        ...summarySelect,
        birthDate: true,
        gender: true,
        phone: true,
        email: true,
        managerId: true,
        manager: { select: { id: true, lastName: true, firstNames: true } },
        exitDate: true,
        exitReason: true,
        baseSalaryEnc: true,
        salaryCurrency: true,
        idNumberEnc: true,
        rowVersion: true,
        updatedAt: true,
      },
    });
    if (!row) throw EmployeeErrors.notFound();

    const detail: EmployeeDetail = {
      ...toSummary(row),
      birthDate: toIsoDate(row.birthDate),
      gender: row.gender,
      phone: row.phone,
      email: row.email,
      managerId: row.managerId,
      manager: row.manager ? { id: row.manager.id, name: fullName(row.manager) } : null,
      exitDate: row.exitDate ? toIsoDate(row.exitDate) : null,
      exitReason: row.exitReason,
      rowVersion: row.rowVersion.toString(),
      updatedAt: row.updatedAt.toISOString(),
    };
    const sensitive: string[] = [];
    if (can(user.role, 'employee.salary:read')) {
      detail.baseSalary =
        row.baseSalaryEnc && row.salaryCurrency
          ? { amount: Number(this.crypto.decrypt(row.baseSalaryEnc)), currency: row.salaryCurrency }
          : null;
      sensitive.push('baseSalary');
    }
    if (can(user.role, 'employee:update')) {
      detail.idNumber = row.idNumberEnc ? this.crypto.decrypt(row.idNumberEnc) : null;
      sensitive.push('idNumber');
    }
    if (sensitive.length > 0) {
      await this.audit.record({
        actor: actorOf(user),
        action: 'READ_SENSITIVE',
        entity: 'employee',
        entityId: id,
        siteId: row.site.id,
        meta: { fields: sensitive },
      });
    }
    return detail;
  }

  async movements(user: AuthUser, id: string): Promise<EmployeeMovementView[]> {
    await this.scope.assertEmployeeInScope(user, id);
    const rows = await this.prisma.employeeMovement.findMany({
      where: { employeeId: id },
      orderBy: [{ effectiveDate: 'desc' }, { createdAt: 'desc' }],
    });
    const ids = (field: keyof MovementChanges) => [
      ...new Set(
        rows
          .map((m) => (m.changes as MovementChanges)[field])
          .filter((v): v is string => typeof v === 'string'),
      ),
    ];
    const [sites, departments, positions, managers, authors] = await Promise.all([
      this.prisma.site.findMany({
        where: { id: { in: ids('siteId') } },
        select: { id: true, code: true, name: true },
      }),
      this.prisma.department.findMany({
        where: { id: { in: ids('departmentId') } },
        select: { id: true, name: true },
      }),
      this.prisma.position.findMany({
        where: { id: { in: ids('positionId') } },
        select: { id: true, title: true },
      }),
      this.prisma.employee.findMany({
        where: { id: { in: ids('managerId') } },
        select: { id: true, lastName: true, firstNames: true },
      }),
      this.prisma.userAccount.findMany({
        where: { id: { in: rows.map((m) => m.createdBy).filter((v): v is string => v !== null) } },
        select: { id: true, displayName: true },
      }),
    ]);
    const labels: Record<string, string> = {};
    for (const s of sites) labels[s.id] = `${s.code} · ${s.name}`;
    for (const d of departments) labels[d.id] = d.name;
    for (const p of positions) labels[p.id] = p.title;
    for (const e of managers) labels[e.id] = fullName(e);
    const authorNames = new Map(authors.map((a) => [a.id, a.displayName]));
    return rows.map((m) => ({
      id: m.id,
      type: m.type,
      effectiveDate: toIsoDate(m.effectiveDate),
      reason: m.reason,
      changes: m.changes as MovementChanges,
      labels,
      createdAt: m.createdAt.toISOString(),
      createdBy: m.createdBy ? (authorNames.get(m.createdBy) ?? null) : null,
      offline: m.syncOpId !== null,
    }));
  }

  async situation(user: AuthUser, id: string, date: string): Promise<EmployeeSituation | null> {
    await this.scope.assertEmployeeInScope(user, id);
    const rows = await this.prisma.employeeMovement.findMany({ where: { employeeId: id } });
    const s = situationAt(
      rows.map((m) => ({
        effectiveDate: m.effectiveDate,
        createdAt: m.createdAt,
        changes: m.changes as MovementChanges,
      })),
      parseIsoDate(date),
    );
    return s ? { date, ...s } : null;
  }

  /** Records that look like the same person (DE-01 criterion 3). */
  async findDuplicates(input: {
    employeeNumber?: string;
    lastName?: string;
    firstNames?: string;
    birthDate?: string;
    idNumber?: string | null;
    excludeId?: string;
  }): Promise<DuplicateCandidate[]> {
    const or: Prisma.EmployeeWhereInput[] = [];
    if (input.employeeNumber) or.push({ employeeNumber: input.employeeNumber });
    if (input.idNumber)
      or.push({ idNumberHmac: this.crypto.blindIndex(normaliseIdNumber(input.idNumber)) });
    let nameMatches: string[] = [];
    if (input.lastName && input.firstNames && input.birthDate) {
      const rows = await this.prisma.$queryRaw<{ id: string }[]>`
        SELECT id::text AS id FROM app.employee
         WHERE birth_date = ${input.birthDate}::date
           AND app.immutable_unaccent(lower(last_name)) = app.immutable_unaccent(lower(${input.lastName.trim()}))
           AND app.immutable_unaccent(lower(first_names)) = app.immutable_unaccent(lower(${input.firstNames.trim()}))
           AND deleted_at IS NULL`;
      nameMatches = rows.map((r) => r.id);
      if (nameMatches.length) or.push({ id: { in: nameMatches } });
    }
    if (or.length === 0) return [];
    const rows = await this.prisma.employee.findMany({
      where: {
        OR: or,
        deletedAt: null,
        ...(input.excludeId ? { NOT: { id: input.excludeId } } : {}),
      },
      select: {
        id: true,
        employeeNumber: true,
        lastName: true,
        firstNames: true,
        birthDate: true,
        idNumberHmac: true,
        site: { select: { code: true } },
      },
      take: 20,
    });
    const idHmac = input.idNumber
      ? this.crypto.blindIndex(normaliseIdNumber(input.idNumber))
      : null;
    return rows.map((r) => {
      const matches: DuplicateCandidate['matches'] = [];
      if (input.employeeNumber && r.employeeNumber === input.employeeNumber)
        matches.push('employeeNumber');
      if (nameMatches.includes(r.id)) matches.push('nameAndBirthDate');
      if (idHmac && r.idNumberHmac === idHmac) matches.push('idNumber');
      return {
        id: r.id,
        employeeNumber: r.employeeNumber,
        name: fullName(r),
        birthDate: toIsoDate(r.birthDate),
        siteCode: r.site.code,
        matches,
      };
    });
  }

  // -------------------------------------------------------------------------
  // Write
  // -------------------------------------------------------------------------

  async create(
    user: AuthUser,
    input: CreateEmployeeRequest,
    ctx: WriteContext = {},
  ): Promise<EmployeeDetail> {
    this.scope.assertSiteInScope(user, input.siteId);
    if (input.baseSalary && !can(user.role, 'employee.salary:update'))
      throw EmployeeErrors.salaryForbidden();
    const hireDate = parseIsoDate(input.hireDate);
    if (hireDate > addDays(todayUtc(), 366)) throw EmployeeErrors.dateInFuture();

    const duplicates = await this.findDuplicates(input);
    const sameNumber = duplicates.filter((d) => d.matches.includes('employeeNumber'));
    if (sameNumber.length > 0) throw EmployeeErrors.duplicateNumber(sameNumber);
    if (duplicates.length > 0 && !input.acknowledgeDuplicates)
      throw EmployeeErrors.possibleDuplicate(duplicates);

    const id = input.id ?? newId();
    await this.inTx(ctx, async (tx) => {
      await this.assertAssignment(tx, {
        siteId: input.siteId,
        departmentId: input.departmentId,
        positionId: input.positionId,
        managerId: input.managerId ?? null,
      });
      const idNumber = input.idNumber ? normaliseIdNumber(input.idNumber) : null;
      await tx.employee.create({
        data: {
          id,
          employeeNumber: input.employeeNumber,
          lastName: input.lastName,
          firstNames: input.firstNames,
          gender: input.gender,
          birthDate: parseIsoDate(input.birthDate),
          nationality: input.nationality,
          population: input.population,
          hireDate,
          siteId: input.siteId,
          departmentId: input.departmentId,
          positionId: input.positionId,
          managerId: input.managerId ?? null,
          phone: input.phone ?? null,
          email: input.email ?? null,
          idNumberEnc: idNumber ? this.crypto.encrypt(idNumber) : null,
          idNumberHmac: idNumber ? this.crypto.blindIndex(idNumber) : null,
          baseSalaryEnc: input.baseSalary
            ? this.crypto.encrypt(String(input.baseSalary.amount))
            : null,
          salaryCurrency: input.baseSalary?.currency ?? null,
          createdBy: user.id,
          updatedBy: user.id,
        },
      });
      await tx.employeeMovement.create({
        data: {
          id: newId(),
          employeeId: id,
          type: 'HIRE',
          effectiveDate: hireDate,
          changes: {
            siteId: input.siteId,
            departmentId: input.departmentId,
            positionId: input.positionId,
            population: input.population,
            managerId: input.managerId ?? null,
            status: 'ACTIVE',
          },
          createdBy: user.id,
          syncOpId: ctx.syncOpId ?? null,
        },
      });
      await this.audit.record(
        {
          actor: actorOf(user),
          action: 'CREATE',
          entity: 'employee',
          entityId: id,
          siteId: input.siteId,
          after: auditView(input),
          meta: {
            ...(input.acknowledgeDuplicates && duplicates.length
              ? { acknowledgedDuplicates: duplicates.map((d) => d.id) }
              : {}),
            ...syncMeta(ctx),
          },
        },
        tx,
      );
    });
    return ctx.tx ? ({ id } as EmployeeDetail) : this.get(user, id);
  }

  /** Corrects identity and contact fields (no movement). Fails if someone saved a newer version. */
  async update(
    user: AuthUser,
    id: string,
    input: UpdateEmployeeRequest,
    ctx: WriteContext = {},
  ): Promise<EmployeeDetail> {
    if (input.baseSalary !== undefined && !can(user.role, 'employee.salary:update'))
      throw EmployeeErrors.salaryForbidden();
    await this.scope.assertEmployeeInScope(user, id);
    await this.inTx(ctx, async (tx) => {
      const current = await this.lockRow(tx, id);
      if (current.rowVersion.toString() !== input.rowVersion) {
        throw EmployeeErrors.versionConflict({ rowVersion: current.rowVersion.toString() });
      }
      const data: Prisma.EmployeeUpdateInput = { updatedBy: user.id };
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      for (const field of IDENTITY_FIELDS) {
        const value = input[field];
        if (value === undefined) continue;
        const old = field === 'birthDate' ? toIsoDate(current.birthDate) : current[field];
        if (old === value) continue;
        before[field] = old;
        after[field] = value;
        (data as Record<string, unknown>)[field] =
          field === 'birthDate' ? parseIsoDate(value as string) : value;
      }
      if (input.idNumber !== undefined) {
        const idNumber = input.idNumber ? normaliseIdNumber(input.idNumber) : null;
        const oldHmac = current.idNumberHmac;
        const newHmac = idNumber ? this.crypto.blindIndex(idNumber) : null;
        if (oldHmac !== newHmac) {
          if (idNumber) {
            const dupes = await this.findDuplicates({ idNumber, excludeId: id });
            if (dupes.length > 0) throw EmployeeErrors.possibleDuplicate(dupes);
          }
          data.idNumberEnc = idNumber ? this.crypto.encrypt(idNumber) : null;
          data.idNumberHmac = newHmac;
          after.idNumber = '[changed]';
        }
      }
      if (input.baseSalary !== undefined) {
        data.baseSalaryEnc = input.baseSalary
          ? this.crypto.encrypt(String(input.baseSalary.amount))
          : null;
        data.salaryCurrency = input.baseSalary?.currency ?? null;
        after.baseSalary = '[changed]';
      }
      if (Object.keys(after).length === 0) return;
      await tx.employee.update({ where: { id }, data });
      await this.audit.record(
        {
          actor: actorOf(user),
          action: 'UPDATE',
          entity: 'employee',
          entityId: id,
          siteId: current.siteId,
          before,
          after,
          meta: syncMeta(ctx),
        },
        tx,
      );
    });
    return ctx.tx ? ({ id } as EmployeeDetail) : this.get(user, id);
  }

  /** Records a dated change of site, department, position, population or manager (DE-04). */
  async move(
    user: AuthUser,
    id: string,
    input: MovementRequest,
    ctx: WriteContext = {},
  ): Promise<EmployeeDetail> {
    await this.scope.assertEmployeeInScope(user, id);
    if (input.changes.siteId) this.scope.assertSiteInScope(user, input.changes.siteId);
    await this.inTx(ctx, async (tx) => {
      const current = await this.lockRow(tx, id);
      if (current.status !== 'ACTIVE') throw EmployeeErrors.notActive();
      const effectiveDate = parseIsoDate(input.effectiveDate);
      if (effectiveDate > todayUtc()) throw EmployeeErrors.dateInFuture();
      if (effectiveDate < current.hireDate) throw EmployeeErrors.dateBeforeHire();

      const changes = pickChanges(input.changes, current);
      if (Object.keys(changes).length === 0) throw EmployeeErrors.noChange();
      await this.assertAssignment(tx, { ...mergeAssignment(current, changes), employeeId: id });

      await tx.employeeMovement.create({
        data: {
          id: newId(),
          employeeId: id,
          type: 'ASSIGNMENT',
          effectiveDate,
          reason: input.reason,
          changes,
          createdBy: user.id,
          syncOpId: ctx.syncOpId ?? null,
        },
      });
      const now = await this.replayCurrent(tx, id);
      await tx.employee.update({ where: { id }, data: { ...now, updatedBy: user.id } });
      await this.audit.record(
        {
          actor: actorOf(user),
          action: 'MOVEMENT',
          entity: 'employee',
          entityId: id,
          siteId: current.siteId,
          before: Object.fromEntries(
            Object.keys(changes).map((k) => [
              k,
              (assignmentOf(current) as Record<string, unknown>)[k],
            ]),
          ),
          after: changes,
          meta: { effectiveDate: input.effectiveDate, reason: input.reason, ...syncMeta(ctx) },
        },
        tx,
      );
    });
    return ctx.tx ? ({ id } as EmployeeDetail) : this.get(user, id);
  }

  /** Marks a departure. Records are never deleted (DE-01 criterion 4). */
  async exit(user: AuthUser, id: string, input: ExitRequest): Promise<EmployeeDetail> {
    await this.scope.assertEmployeeInScope(user, id);
    await this.inTx({}, async (tx) => {
      const current = await this.lockRow(tx, id);
      if (current.status !== 'ACTIVE') throw EmployeeErrors.notActive();
      const exitDate = parseIsoDate(input.exitDate);
      if (exitDate > todayUtc()) throw EmployeeErrors.dateInFuture();
      if (exitDate < current.hireDate) throw EmployeeErrors.dateBeforeHire();
      await tx.employeeMovement.create({
        data: {
          id: newId(),
          employeeId: id,
          type: 'EXIT',
          effectiveDate: exitDate,
          reason: input.reason,
          changes: { status: 'EXITED' },
          createdBy: user.id,
        },
      });
      await tx.employee.update({
        where: { id },
        data: { status: 'EXITED', exitDate, exitReason: input.reason, updatedBy: user.id },
      });
      await this.audit.record(
        {
          actor: actorOf(user),
          action: 'EXIT',
          entity: 'employee',
          entityId: id,
          siteId: current.siteId,
          before: { status: current.status },
          after: { status: 'EXITED', exitDate: input.exitDate, reason: input.reason },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  async archive(user: AuthUser, id: string): Promise<EmployeeDetail> {
    await this.scope.assertEmployeeInScope(user, id);
    await this.inTx({}, async (tx) => {
      const current = await this.lockRow(tx, id);
      if (current.status !== 'EXITED') throw EmployeeErrors.notExited();
      await tx.employeeMovement.create({
        data: {
          id: newId(),
          employeeId: id,
          type: 'ARCHIVE',
          effectiveDate: todayUtc(),
          changes: { status: 'ARCHIVED' },
          createdBy: user.id,
        },
      });
      await tx.employee.update({ where: { id }, data: { status: 'ARCHIVED', updatedBy: user.id } });
      await this.audit.record(
        {
          actor: actorOf(user),
          action: 'ARCHIVE',
          entity: 'employee',
          entityId: id,
          siteId: current.siteId,
          before: { status: 'EXITED' },
          after: { status: 'ARCHIVED' },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  /** Same movement for many records (DE-06). A dry run reports what would change and writes nothing. */
  async bulkMove(user: AuthUser, input: BulkMovementRequest): Promise<BulkMovementResult> {
    if (input.changes.siteId) this.scope.assertSiteInScope(user, input.changes.siteId);
    const scopeWhere = await this.scope.employeeWhere(user);
    const rows = await this.prisma.employee.findMany({
      where: { AND: [scopeWhere, { id: { in: input.employeeIds } }] },
      select: {
        id: true,
        employeeNumber: true,
        lastName: true,
        firstNames: true,
        status: true,
        hireDate: true,
        ...assignmentSelect,
      },
    });
    const found = new Map(rows.map((r) => [r.id, r]));
    const result: BulkMovementResult = { dryRun: input.dryRun, changed: [], skipped: [] };
    const effectiveDate = parseIsoDate(input.effectiveDate);

    for (const id of input.employeeIds) {
      const row = found.get(id);
      if (!row) {
        result.skipped.push({ id, reason: 'errors.notFound' });
        continue;
      }
      if (row.status !== 'ACTIVE') {
        result.skipped.push({ id, reason: 'employees.errors.notActive' });
        continue;
      }
      if (effectiveDate < row.hireDate) {
        result.skipped.push({ id, reason: 'employees.errors.dateBeforeHire' });
        continue;
      }
      if (Object.keys(pickChanges(input.changes, row)).length === 0) {
        result.skipped.push({ id, reason: 'employees.errors.noChange' });
        continue;
      }
      try {
        if (input.dryRun) {
          await this.assertAssignment(this.prisma, {
            ...mergeAssignment(row, pickChanges(input.changes, row)),
            employeeId: id,
          });
        } else {
          await this.move(user, id, {
            changes: input.changes,
            effectiveDate: input.effectiveDate,
            reason: input.reason,
          });
        }
        result.changed.push({ id, employeeNumber: row.employeeNumber, name: fullName(row) });
      } catch (error) {
        const message = (error as { response?: { message?: string } }).response?.message;
        result.skipped.push({
          id,
          reason: typeof message === 'string' ? message : 'errors.unexpected',
        });
      }
    }
    return result;
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private async inTx<T>(ctx: WriteContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return ctx.tx ? fn(ctx.tx) : this.prisma.$transaction(fn);
  }

  private async lockRow(tx: Tx, id: string) {
    await tx.$executeRaw`SELECT 1 FROM app.employee WHERE id = ${id}::uuid FOR UPDATE`;
    const row = await tx.employee.findUnique({ where: { id } });
    if (!row || row.deletedAt) throw EmployeeErrors.notFound();
    return row;
  }

  /** Current assignment = every movement effective today or earlier, replayed in order. */
  private async replayCurrent(tx: Tx, id: string) {
    const movements = await tx.employeeMovement.findMany({ where: { employeeId: id } });
    const s = situationAt(
      movements.map((m) => ({
        effectiveDate: m.effectiveDate,
        createdAt: m.createdAt,
        changes: m.changes as MovementChanges,
      })),
      todayUtc(),
    );
    if (!s) throw EmployeeErrors.notFound();
    return {
      siteId: s.siteId,
      departmentId: s.departmentId,
      positionId: s.positionId,
      population: s.population,
      managerId: s.managerId,
    };
  }

  /** Department belongs to the site, position to the department, manager exists and is not a report. */
  private async assertAssignment(
    db: Tx | PrismaService,
    a: {
      siteId: string;
      departmentId: string | null;
      positionId: string | null;
      managerId: string | null;
      employeeId?: string;
    },
  ): Promise<void> {
    const site = await db.site.findUnique({ where: { id: a.siteId }, select: { id: true } });
    if (!site) throw EmployeeErrors.invalidReference('siteId');
    if (a.departmentId) {
      const dep = await db.department.findFirst({
        where: { id: a.departmentId, siteId: a.siteId, deletedAt: null },
      });
      if (!dep) throw EmployeeErrors.invalidReference('departmentId');
    }
    if (a.positionId) {
      const pos = await db.position.findFirst({
        where: { id: a.positionId, departmentId: a.departmentId ?? undefined, deletedAt: null },
      });
      if (!pos || !a.departmentId) throw EmployeeErrors.invalidReference('positionId');
    }
    if (a.managerId) {
      if (a.managerId === a.employeeId) throw EmployeeErrors.managerCycle();
      let cursor: string | null = a.managerId;
      for (let depth = 0; cursor && depth < 50; depth++) {
        const m: { id: string; managerId: string | null; status: string } | null =
          await db.employee.findUnique({
            where: { id: cursor },
            select: { id: true, managerId: true, status: true },
          });
        if (!m) throw EmployeeErrors.invalidReference('managerId');
        if (depth === 0 && m.status !== 'ACTIVE')
          throw EmployeeErrors.invalidReference('managerId');
        if (a.employeeId && m.managerId === a.employeeId) throw EmployeeErrors.managerCycle();
        cursor = m.managerId;
      }
    }
  }

  /** Accent-insensitive search on name and employee number, using the trigram index of the init migration. */
  private async searchIds(search: string): Promise<string[]> {
    const pattern = `%${search.toLowerCase().replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id::text AS id FROM app.employee
       WHERE app.immutable_unaccent(lower(last_name || ' ' || first_names || ' ' || employee_number))
             LIKE app.immutable_unaccent(${pattern})
       LIMIT 5000`;
    const ids = rows.map((r) => r.id);
    // An identity document number typed in the search box matches exactly, through its blind index.
    const compact = normaliseIdNumber(search);
    if (compact.length >= 5) {
      const byId = await this.prisma.employee.findMany({
        where: { idNumberHmac: this.crypto.blindIndex(compact) },
        select: { id: true },
      });
      ids.push(...byId.map((r) => r.id));
    }
    return ids;
  }
}

const assignmentSelect = {
  siteId: true,
  departmentId: true,
  positionId: true,
  population: true,
  managerId: true,
} satisfies Prisma.EmployeeSelect;

type AssignmentRow = Prisma.EmployeeGetPayload<{ select: typeof assignmentSelect }>;

function assignmentOf(row: AssignmentRow) {
  return {
    siteId: row.siteId,
    departmentId: row.departmentId,
    positionId: row.positionId,
    population: row.population,
    managerId: row.managerId,
  };
}

function mergeAssignment(current: AssignmentRow, changes: MovementChanges) {
  const pick = (field: keyof MovementChanges, fallback: string | null) =>
    field in changes ? (changes[field] ?? null) : fallback;
  return {
    siteId: pick('siteId', current.siteId) ?? current.siteId,
    departmentId: pick('departmentId', current.departmentId),
    positionId: pick('positionId', current.positionId),
    managerId: pick('managerId', current.managerId),
  };
}

/** Keeps only the fields whose requested value differs from the current one. */
function pickChanges(changes: AssignmentChanges, current: AssignmentRow): MovementChanges {
  const out: MovementChanges = {};
  for (const field of ASSIGNMENT_FIELDS) {
    const value = changes[field];
    if (value !== undefined && value !== current[field]) out[field] = value;
  }
  // Changing department without a position clears the position (it belonged to the old department).
  if (out.departmentId && changes.positionId === undefined && current.positionId)
    out.positionId = null;
  return out;
}

export function normaliseIdNumber(value: string): string {
  return value.replace(/[\s-]/g, '').toUpperCase();
}

function fullName(r: { lastName: string; firstNames: string }): string {
  return `${r.lastName.toUpperCase()} ${r.firstNames}`;
}

function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * 86_400_000);
}

export function actorOf(user: AuthUser): AuditActor {
  return { id: user.id, login: user.login, role: user.role };
}

function syncMeta(ctx: WriteContext): Record<string, unknown> {
  return ctx.syncOpId ? { syncOpId: ctx.syncOpId, offline: true } : {};
}

/** What goes in the audit trail for a creation: no salary amount, no identity number. */
function auditView(input: CreateEmployeeRequest): Record<string, unknown> {
  const { baseSalary, idNumber, acknowledgeDuplicates: _ack, ...rest } = input;
  return { ...rest, baseSalary: baseSalary ? '[set]' : null, idNumber: idNumber ? '[set]' : null };
}

function toSummary(row: SummaryRow): EmployeeSummary {
  return {
    id: row.id,
    employeeNumber: row.employeeNumber,
    lastName: row.lastName,
    firstNames: row.firstNames,
    nationality: row.nationality,
    population: row.population,
    status: row.status,
    hireDate: toIsoDate(row.hireDate),
    site: row.site,
    department: row.department,
    position: row.position,
  };
}
