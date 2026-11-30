import {
  ASSIGNMENT_FIELDS,
  type DuplicateCandidate,
  type EmployeeDetail,
  type EmployeeMovementView,
  type EmployeeSummary,
  IDENTITY_FIELDS,
  type Paginated,
  type SessionUser,
  createEmployeeRequestSchema,
  listEmployeesQuerySchema,
  movementRequestSchema,
  newId,
  updateEmployeeRequestSchema,
} from '@wcs-rh/shared';
import type { HttpMethod } from '../common/channels';
import { BridgeError } from './api-client';
import type { HybridClock } from './hlc';
import { type CachedRecord, type FieldChange, HISTORY_CACHE, type LocalStore } from './local-store';

const ONLINE_ONLY = () =>
  new BridgeError(503, { code: 'ONLINE_ONLY', message: 'sync.errors.onlineOnly' });
const NOT_FOUND = () => new BridgeError(404, { code: 'NOT_FOUND', message: 'errors.notFound' });
const FORBIDDEN = () => new BridgeError(403, { code: 'FORBIDDEN', message: 'errors.forbidden' });

interface ValidationFailure {
  issues: ReadonlyArray<{ path: ReadonlyArray<string | number>; message: string; code: string }>;
}

function validationError(error: ValidationFailure): BridgeError {
  return new BridgeError(400, {
    code: 'VALIDATION_ERROR',
    message: 'errors.validation',
    issues: error.issues.map((i) => ({
      path: i.path.join('.'),
      message: i.message,
      code: i.code,
      ...('minimum' in i ? { minimum: i.minimum } : {}),
      ...('validation' in i ? { validation: i.validation } : {}),
      ...('received' in i ? { received: i.received } : {}),
    })),
  });
}

function fullName(data: Record<string, unknown>): string {
  return `${String(data.lastName ?? '').toUpperCase()} ${String(data.firstNames ?? '')}`;
}

function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

function todayIso(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Answers the interface from the local database when the server cannot be reached (story T-06).
 * Reads cover the screens used on site; writes are checked like the server does, queued in the
 * outbox, and shown at once. Anything else asks for a connection.
 */
export class OfflineApi {
  constructor(
    private readonly store: LocalStore,
    private readonly clock: HybridClock,
    private readonly now: () => Date = () => new Date(),
  ) {}

  handle(user: SessionUser, method: HttpMethod, path: string, body: unknown): unknown {
    const url = new URL(path, 'http://local');
    const parts = url.pathname.split('/').filter(Boolean);
    const query = Object.fromEntries(url.searchParams);

    if (method === 'GET') {
      if (path === '/auth/me') return user;
      if (parts.length === 1 && parts[0] === 'sites') return this.sites();
      if (parts.length === 1 && parts[0] === 'departments') return this.departments(query);
      if (parts.length === 1 && parts[0] === 'positions') return this.positions(query);
      if (parts[0] === 'employees') {
        this.require(user, 'employee:read');
        if (parts.length === 1) return this.listEmployees(user, query);
        if (parts.length === 2) return this.employeeDetail(user, parts[1]!);
        if (parts.length === 3 && parts[2] === 'movements') return this.movements(user, parts[1]!);
      }
      throw ONLINE_ONLY();
    }

    if (parts[0] === 'employees') {
      if (method === 'POST' && parts.length === 1) return this.create(user, body);
      if (method === 'PATCH' && parts.length === 2) return this.update(user, parts[1]!, body);
      if (method === 'POST' && parts.length === 3 && parts[2] === 'movements')
        return this.move(user, parts[1]!, body);
    }
    throw ONLINE_ONLY();
  }

  // -------------------------------------------------------------------------
  // Reads
  // -------------------------------------------------------------------------

  private sites() {
    return this.store
      .records('site')
      .map((r) => ({
        id: r.id,
        code: String(r.data.code),
        name: String(r.data.name),
        offlineEnabled: Boolean(r.data.offlineEnabled),
      }))
      .sort((a, b) => a.code.localeCompare(b.code));
  }

  private departments(query: Record<string, string>) {
    return this.store
      .records('department')
      .filter((r) => !query.siteId || r.data.siteId === query.siteId)
      .map((r) => ({
        id: r.id,
        siteId: String(r.data.siteId),
        code: String(r.data.code),
        name: String(r.data.name),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  private positions(query: Record<string, string>) {
    return this.store
      .records('position')
      .filter((r) => !query.departmentId || r.data.departmentId === query.departmentId)
      .filter((r) => !query.siteId || r.siteId === query.siteId)
      .map((r) => ({
        id: r.id,
        departmentId: String(r.data.departmentId),
        code: String(r.data.code),
        title: String(r.data.title),
        category: String(r.data.category),
      }))
      .sort((a, b) => a.title.localeCompare(b.title));
  }

  private listEmployees(
    user: SessionUser,
    raw: Record<string, string>,
  ): Paginated<EmployeeSummary> {
    const parsed = listEmployeesQuerySchema.safeParse(raw);
    if (!parsed.success) throw validationError(parsed.error);
    const q = parsed.data;
    const search = q.search ? fold(q.search) : null;
    const rows = this.store.employees(user.id).filter((r) => {
      const d = r.data;
      if (q.siteId && d.siteId !== q.siteId) return false;
      if (q.departmentId && d.departmentId !== q.departmentId) return false;
      if (q.population && d.population !== q.population) return false;
      if (q.nationality && d.nationality !== q.nationality) return false;
      if (q.status && d.status !== q.status) return false;
      if (search && !fold(`${fullName(d)} ${String(d.employeeNumber)}`).includes(search))
        return false;
      return true;
    });
    rows.sort(
      (a, b) =>
        String(a.data.lastName).localeCompare(String(b.data.lastName)) ||
        String(a.data.firstNames).localeCompare(String(b.data.firstNames)),
    );
    const start = (q.page - 1) * q.pageSize;
    return {
      items: rows.slice(start, start + q.pageSize).map((r) => this.summary(r)),
      total: rows.length,
      page: q.page,
      pageSize: q.pageSize,
    };
  }

  private employeeDetail(user: SessionUser, id: string): EmployeeDetail {
    const record = this.store.employee(user.id, id);
    if (!record) throw NOT_FOUND();
    return this.detail(user, record);
  }

  /** Last history read online, with the changes still waiting to be sent on top. */
  private movements(user: SessionUser, id: string): EmployeeMovementView[] {
    if (!this.store.employee(user.id, id)) throw NOT_FOUND();
    const known = this.store.cached<EmployeeMovementView[]>(HISTORY_CACHE, id) ?? [];
    const pending = this.store
      .pendingOps(user.id)
      .filter((op) => op.entity === 'employee' && op.entityId === id)
      .flatMap((op): EmployeeMovementView[] => {
        const changes = Object.fromEntries(
          Object.entries(op.changes)
            .filter(([k]) => (ASSIGNMENT_FIELDS as readonly string[]).includes(k))
            .map(([k, c]) => [k, c.value as string | null]),
        );
        if (op.kind === 'update' && Object.keys(changes).length === 0) return [];
        return [
          {
            id: op.opId,
            type: op.kind === 'create' ? 'HIRE' : 'ASSIGNMENT',
            effectiveDate:
              op.kind === 'create'
                ? String(op.changes.hireDate?.value ?? op.createdAt.slice(0, 10))
                : (op.meta?.effectiveDate ?? op.createdAt.slice(0, 10)),
            reason: op.meta?.reason ?? null,
            changes: op.kind === 'create' ? {} : changes,
            labels: this.labels(Object.values(changes)),
            createdAt: op.createdAt,
            createdBy: user.displayName,
            offline: true,
          },
        ];
      });
    return [...pending.reverse(), ...known];
  }

  // -------------------------------------------------------------------------
  // Writes
  // -------------------------------------------------------------------------

  private create(user: SessionUser, body: unknown): EmployeeDetail {
    this.require(user, 'employee:create');
    const parsed = createEmployeeRequestSchema.safeParse(body);
    if (!parsed.success) throw validationError(parsed.error);
    const input = parsed.data;
    if (input.baseSalary)
      throw new BridgeError(422, { code: 'ONLINE_ONLY', message: 'sync.errors.salaryOffline' });
    this.checkAssignment(user, input);
    if (input.hireDate > addDays(todayIso(this.now()), 366))
      throw new BridgeError(400, {
        code: 'DATE_IN_FUTURE',
        message: 'employees.errors.dateInFuture',
      });

    const everyone = this.store.employees(user.id);
    const sameNumber = everyone.filter((r) => r.data.employeeNumber === input.employeeNumber);
    if (sameNumber.length > 0) {
      throw new BridgeError(409, {
        code: 'DUPLICATE_NUMBER',
        message: 'employees.errors.duplicateNumber',
        candidates: sameNumber.map((r) => this.candidate(r, ['employeeNumber'])),
      });
    }
    if (!input.acknowledgeDuplicates) {
      const key = fold(`${input.lastName} ${input.firstNames}`);
      const similar = everyone.filter(
        (r) =>
          r.data.birthDate === input.birthDate &&
          fold(`${String(r.data.lastName)} ${String(r.data.firstNames)}`) === key,
      );
      if (similar.length > 0) {
        throw new BridgeError(409, {
          code: 'POSSIBLE_DUPLICATE',
          message: 'employees.errors.possibleDuplicate',
          candidates: similar.map((r) => this.candidate(r, ['nameAndBirthDate'])),
        });
      }
    }

    const id = input.id ?? newId();
    const { id: _id, baseSalary: _salary, ...fields } = input;
    const changes: Record<string, FieldChange> = {};
    for (const [field, value] of Object.entries(fields)) {
      if (value === undefined) continue;
      changes[field] = { value, base: null };
    }
    this.enqueue(user, 'create', id, changes, null);
    return this.employeeDetail(user, id);
  }

  private update(user: SessionUser, id: string, body: unknown): EmployeeDetail {
    this.require(user, 'employee:update');
    const parsed = updateEmployeeRequestSchema.safeParse(body);
    if (!parsed.success) throw validationError(parsed.error);
    const { rowVersion, idNumber, baseSalary, ...identity } = parsed.data;
    if (idNumber !== undefined || baseSalary !== undefined)
      throw new BridgeError(422, { code: 'ONLINE_ONLY', message: 'sync.errors.fieldNotAllowed' });
    const current = this.store.employee(user.id, id);
    if (!current) throw NOT_FOUND();
    if (current.rowVersion !== rowVersion) {
      throw new BridgeError(409, {
        code: 'VERSION_CONFLICT',
        message: 'employees.errors.versionConflict',
        current: this.detail(user, current),
      });
    }
    const changes = this.diff(current, identity, IDENTITY_FIELDS);
    if (Object.keys(changes).length === 0)
      throw new BridgeError(400, { code: 'NO_CHANGE', message: 'employees.errors.noChange' });
    this.enqueue(user, 'update', id, changes, current.rowVersion);
    return this.employeeDetail(user, id);
  }

  private move(user: SessionUser, id: string, body: unknown): EmployeeDetail {
    this.require(user, 'employee:update');
    const parsed = movementRequestSchema.safeParse(body);
    if (!parsed.success) throw validationError(parsed.error);
    const { changes: requested, effectiveDate, reason } = parsed.data;
    const current = this.store.employee(user.id, id);
    if (!current) throw NOT_FOUND();
    if (current.data.status !== 'ACTIVE')
      throw new BridgeError(409, { code: 'NOT_ACTIVE', message: 'employees.errors.notActive' });
    if (effectiveDate > todayIso(this.now()))
      throw new BridgeError(400, {
        code: 'DATE_IN_FUTURE',
        message: 'employees.errors.dateInFuture',
      });
    if (effectiveDate < String(current.data.hireDate))
      throw new BridgeError(400, {
        code: 'DATE_BEFORE_HIRE',
        message: 'employees.errors.dateBeforeHire',
      });
    const target = { ...current.data, ...requested } as Record<string, unknown>;
    this.checkAssignment(user, target as Parameters<OfflineApi['checkAssignment']>[1], id);
    const changes = this.diff(current, requested, ASSIGNMENT_FIELDS);
    if (Object.keys(changes).length === 0)
      throw new BridgeError(400, { code: 'NO_CHANGE', message: 'employees.errors.noChange' });
    this.enqueue(user, 'update', id, changes, current.rowVersion, { effectiveDate, reason });
    return this.employeeDetail(user, id);
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private enqueue(
    user: SessionUser,
    kind: 'create' | 'update',
    id: string,
    changes: Record<string, FieldChange>,
    baseVersion: string | null,
    meta?: { effectiveDate: string; reason: string },
  ): void {
    this.store.enqueue({
      opId: newId(),
      entity: 'employee',
      entityId: id,
      kind,
      changes,
      ...(meta ? { meta } : {}),
      baseVersion,
      hlc: this.clock.tick(),
      createdAt: this.now().toISOString(),
      userId: user.id,
    });
  }

  private diff(
    current: CachedRecord,
    requested: Record<string, unknown>,
    allowed: readonly string[],
  ): Record<string, FieldChange> {
    const changes: Record<string, FieldChange> = {};
    for (const field of allowed) {
      if (!(field in requested) || requested[field] === undefined) continue;
      const value = requested[field] ?? null;
      const base = current.data[field] ?? null;
      if (value !== base) changes[field] = { value, base };
    }
    return changes;
  }

  /** Same reference checks as the server, on the data this device holds. */
  private checkAssignment(
    user: SessionUser,
    a: {
      siteId?: unknown;
      departmentId?: unknown;
      positionId?: unknown;
      managerId?: unknown;
    },
    employeeId?: string,
  ): void {
    const invalid = (field: string) =>
      new BridgeError(400, {
        code: 'INVALID_REFERENCE',
        message: 'employees.errors.invalidReference',
        field,
      });
    if (typeof a.siteId !== 'string' || !this.store.record('site', a.siteId))
      throw invalid('siteId');
    const department =
      typeof a.departmentId === 'string' ? this.store.record('department', a.departmentId) : null;
    if (!department || department.data.siteId !== a.siteId) throw invalid('departmentId');
    const position =
      typeof a.positionId === 'string' ? this.store.record('position', a.positionId) : null;
    if (!position || position.data.departmentId !== a.departmentId) throw invalid('positionId');
    if (typeof a.managerId === 'string') {
      if (a.managerId === employeeId) throw invalid('managerId');
      const manager = this.store.employee(user.id, a.managerId);
      if (!manager || manager.data.status !== 'ACTIVE') throw invalid('managerId');
      // Walk up the chain: the new manager must not report to this employee.
      let cursor: CachedRecord | null = manager;
      for (let depth = 0; cursor && depth < 50; depth++) {
        const next = cursor.data.managerId;
        if (typeof next !== 'string') break;
        if (next === employeeId)
          throw new BridgeError(400, {
            code: 'MANAGER_CYCLE',
            message: 'employees.errors.managerCycle',
          });
        cursor = this.store.employee(user.id, next);
      }
    }
  }

  private require(user: SessionUser, permission: string): void {
    if (
      !(user.permissions as readonly string[]).some(
        (p) => p === permission || p.startsWith(`${permission}:`),
      )
    )
      throw FORBIDDEN();
  }

  private labels(ids: ReadonlyArray<string | null>): Record<string, string> {
    const labels: Record<string, string> = {};
    for (const id of ids) {
      if (!id) continue;
      const site = this.store.record('site', id);
      const department = site ? null : this.store.record('department', id);
      const position = site || department ? null : this.store.record('position', id);
      const person = site || department || position ? null : this.store.record('employee', id);
      if (site) labels[id] = `${String(site.data.code)} · ${String(site.data.name)}`;
      else if (department) labels[id] = String(department.data.name);
      else if (position) labels[id] = String(position.data.title);
      else if (person) labels[id] = fullName(person.data);
    }
    return labels;
  }

  private candidate(r: CachedRecord, matches: DuplicateCandidate['matches']): DuplicateCandidate {
    const site = r.siteId ? this.store.record('site', r.siteId) : null;
    return {
      id: r.id,
      employeeNumber: String(r.data.employeeNumber),
      name: fullName(r.data),
      birthDate: String(r.data.birthDate),
      siteCode: site ? String(site.data.code) : '',
      matches,
    };
  }

  private summary(r: CachedRecord): EmployeeSummary {
    const d = r.data;
    const site = typeof d.siteId === 'string' ? this.store.record('site', d.siteId) : null;
    const department =
      typeof d.departmentId === 'string' ? this.store.record('department', d.departmentId) : null;
    const position =
      typeof d.positionId === 'string' ? this.store.record('position', d.positionId) : null;
    return {
      id: r.id,
      employeeNumber: String(d.employeeNumber),
      lastName: String(d.lastName),
      firstNames: String(d.firstNames),
      nationality: String(d.nationality),
      population: d.population as EmployeeSummary['population'],
      status: d.status as EmployeeSummary['status'],
      hireDate: String(d.hireDate),
      site: {
        id: String(d.siteId),
        code: site ? String(site.data.code) : '',
        name: site ? String(site.data.name) : '',
      },
      department: department ? { id: department.id, name: String(department.data.name) } : null,
      position: position ? { id: position.id, title: String(position.data.title) } : null,
    };
  }

  private detail(user: SessionUser, r: CachedRecord): EmployeeDetail {
    const d = r.data;
    const manager =
      typeof d.managerId === 'string' ? this.store.employee(user.id, d.managerId) : null;
    return {
      ...this.summary(r),
      birthDate: String(d.birthDate),
      gender: d.gender as EmployeeDetail['gender'],
      phone: (d.phone as string | null) ?? null,
      email: (d.email as string | null) ?? null,
      managerId: (d.managerId as string | null) ?? null,
      manager: manager ? { id: manager.id, name: fullName(manager.data) } : null,
      exitDate: (d.exitDate as string | null) ?? null,
      exitReason: null,
      rowVersion: r.rowVersion,
      updatedAt: String(d.updatedAt ?? ''),
    };
  }
}

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
