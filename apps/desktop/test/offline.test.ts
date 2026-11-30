import { mkdtempSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  EmployeeDetail,
  EmployeeMovementView,
  EmployeeSummary,
  Paginated,
  SyncChange,
  SyncPushRequest,
} from '@wcs-rh/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HttpMethod } from '../src/common/channels';
import { type ApiClient, BridgeError, networkError } from '../src/main/api-client';
import { DataService } from '../src/main/data-service';
import { HybridClock } from '../src/main/hlc';
import { isSafeFileName } from '../src/main/file-names';
import { type LocalDatabase, openLocalDatabase, setMeta } from '../src/main/local-db';
import { HISTORY_CACHE, LocalStore } from '../src/main/local-store';
import { OfflineApi } from '../src/main/offline-api';
import { SessionCache } from '../src/main/session-cache';
import { SyncEngine, type SyncTransport } from '../src/main/sync-engine';
import { SyncMonitor } from '../src/main/sync-monitor';
import { sessionUser } from './fakes';

const DEVICE = '0190a000-0000-4000-8000-00000000d001';
const SITE = '0190a000-0000-7000-8000-0000000000a1';
const OTHER_SITE = '0190a000-0000-7000-8000-0000000000a2';
const DEPT = '0190a000-0000-7000-8000-0000000000b1';
const DEPT_2 = '0190a000-0000-7000-8000-0000000000b2';
const POS = '0190a000-0000-7000-8000-0000000000c1';
const POS_2 = '0190a000-0000-7000-8000-0000000000c2';
const E1 = '0190a000-0000-7000-8000-0000000000e1';
const E2 = '0190a000-0000-7000-8000-0000000000e2';
const NOW = new Date('2026-12-01T08:00:00.000Z');

const user = sessionUser();

function employeeChange(id: string, rowVersion: string, data: Record<string, unknown>): SyncChange {
  return {
    entity: 'employee',
    id,
    rowVersion,
    siteId: (data.siteId as string) ?? SITE,
    deleted: false,
    data: {
      employeeNumber: 'WCS-0001',
      lastName: 'Camara',
      firstNames: 'Aïssatou',
      gender: 'F',
      birthDate: '1990-05-12',
      nationality: 'GN',
      population: 'PERMANENT',
      status: 'ACTIVE',
      hireDate: '2024-03-01',
      exitDate: null,
      siteId: SITE,
      departmentId: DEPT,
      positionId: POS,
      managerId: null,
      phone: null,
      email: null,
      updatedAt: '2026-11-01T00:00:00.000Z',
      ...data,
    },
  };
}

const REFERENTIALS: SyncChange[] = [
  {
    entity: 'site',
    id: SITE,
    rowVersion: '1',
    siteId: SITE,
    deleted: false,
    data: { code: 'KAL', name: 'Kalia', timezone: 'Africa/Conakry', offlineEnabled: true },
  },
  {
    entity: 'site',
    id: OTHER_SITE,
    rowVersion: '2',
    siteId: OTHER_SITE,
    deleted: false,
    data: { code: 'CNK', name: 'Conakry', timezone: 'Africa/Conakry', offlineEnabled: false },
  },
  {
    entity: 'department',
    id: DEPT,
    rowVersion: '3',
    siteId: SITE,
    deleted: false,
    data: { siteId: SITE, code: 'MNT', name: 'Maintenance' },
  },
  {
    entity: 'department',
    id: DEPT_2,
    rowVersion: '4',
    siteId: OTHER_SITE,
    deleted: false,
    data: { siteId: OTHER_SITE, code: 'ADM', name: 'Administration' },
  },
  {
    entity: 'position',
    id: POS,
    rowVersion: '5',
    siteId: SITE,
    deleted: false,
    data: { departmentId: DEPT, code: 'MEC', title: 'Mécanicien', category: 'WORKER' },
  },
  {
    entity: 'position',
    id: POS_2,
    rowVersion: '6',
    siteId: OTHER_SITE,
    deleted: false,
    data: { departmentId: DEPT_2, code: 'AST', title: 'Assistant', category: 'STAFF' },
  },
];

let dir: string;
let db: LocalDatabase;
let store: LocalStore;
let offline: OfflineApi;
let clockMs: number;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wcs-rh-offline-'));
  db = openLocalDatabase(join(dir, 'local.db'), randomBytes(32));
  store = new LocalStore(db);
  // The local copy below belongs to the signed-in person.
  setMeta(db, 'cache_user_id', user.id);
  clockMs = NOW.getTime();
  offline = new OfflineApi(store, new HybridClock(db, DEVICE, () => clockMs), () => NOW);
  store.upsertRecords([
    ...REFERENTIALS,
    employeeChange(E1, '10', {}),
    employeeChange(E2, '11', {
      employeeNumber: 'WCS-0002',
      lastName: 'Bah',
      firstNames: 'Ibrahima',
      gender: 'M',
      birthDate: '1985-01-20',
    }),
  ]);
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

function errorOf(fn: () => unknown): BridgeError {
  try {
    fn();
  } catch (error) {
    if (error instanceof BridgeError) return error;
    throw error;
  }
  throw new Error('expected a BridgeError');
}

describe('HybridClock', () => {
  it('stays monotonic when the system clock goes back, and across restarts', () => {
    let now = 2_000_000_000_000;
    const clock = new HybridClock(db, DEVICE, () => now);
    expect(clock.tick()).toBe(`2000000000000:0:${DEVICE}`);
    expect(clock.tick()).toBe(`2000000000000:1:${DEVICE}`);
    now -= 60_000;
    expect(clock.tick()).toBe(`2000000000000:2:${DEVICE}`);
    const restarted = new HybridClock(db, DEVICE, () => now);
    expect(restarted.tick()).toBe(`2000000000000:3:${DEVICE}`);
    now += 120_000;
    expect(restarted.tick()).toBe(`2000000060000:0:${DEVICE}`);
  });
});

describe('OfflineApi reads', () => {
  it('lists, filters and searches employees without accents', () => {
    const page = offline.handle(
      user,
      'GET',
      '/employees?search=aissatou&page=1&pageSize=25',
      undefined,
    ) as Paginated<EmployeeSummary>;
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({
      employeeNumber: 'WCS-0001',
      site: { id: SITE, code: 'KAL', name: 'Kalia' },
      department: { id: DEPT, name: 'Maintenance' },
      position: { id: POS, title: 'Mécanicien' },
    });
    const all = offline.handle(user, 'GET', '/employees', undefined) as Paginated<EmployeeSummary>;
    expect(all.items.map((e) => e.lastName)).toEqual(['Bah', 'Camara']);
  });

  it('serves reference lists and the record, never salary or ID number', () => {
    expect(offline.handle(user, 'GET', '/sites', undefined)).toHaveLength(2);
    expect(offline.handle(user, 'GET', `/departments?siteId=${SITE}`, undefined)).toEqual([
      { id: DEPT, siteId: SITE, code: 'MNT', name: 'Maintenance' },
    ]);
    expect(
      offline.handle(user, 'GET', `/positions?departmentId=${DEPT_2}`, undefined),
    ).toHaveLength(1);
    const detail = offline.handle(user, 'GET', `/employees/${E1}`, undefined) as EmployeeDetail;
    expect(detail).toMatchObject({ id: E1, rowVersion: '10', birthDate: '1990-05-12' });
    expect(detail).not.toHaveProperty('baseSalary');
    expect(detail).not.toHaveProperty('idNumber');
  });

  it('asks for a connection for screens not available offline', () => {
    expect(errorOf(() => offline.handle(user, 'GET', '/audit', undefined)).body).toMatchObject({
      code: 'ONLINE_ONLY',
    });
    expect(errorOf(() => offline.handle(user, 'POST', `/employees/${E1}/exit`, {})).status).toBe(
      503,
    );
  });

  it('answers 404 for unknown records', () => {
    expect(
      errorOf(() => offline.handle(user, 'GET', `/employees/${DEVICE}`, undefined)).status,
    ).toBe(404);
  });
});

describe('OfflineApi writes', () => {
  const newEmployee = {
    employeeNumber: 'wcs-0100',
    lastName: 'Sylla',
    firstNames: 'Mamadou',
    gender: 'M',
    birthDate: '1995-07-01',
    nationality: 'GN',
    population: 'DAILY',
    hireDate: '2026-11-30',
    siteId: SITE,
    departmentId: DEPT,
    positionId: POS,
    idNumber: 'GN 123 456',
  };

  it('creates a record locally and queues it, with its ID number kept only in the queue', () => {
    const created = offline.handle(user, 'POST', '/employees', newEmployee) as EmployeeDetail;
    expect(created).toMatchObject({
      employeeNumber: 'WCS-0100',
      status: 'ACTIVE',
      rowVersion: '0',
    });
    const [op] = store.pendingOps(user.id);
    expect(op).toMatchObject({ kind: 'create', entityId: created.id, baseVersion: null });
    expect(op!.changes.idNumber).toEqual({ value: 'GN 123 456', base: null });
    expect(op!.hlc).toMatch(new RegExp(`^\\d{13}:0:${DEVICE}$`));
    expect(store.record('employee', created.id)).toBeNull();
    const history = offline.handle(
      user,
      'GET',
      `/employees/${created.id}/movements`,
      undefined,
    ) as EmployeeMovementView[];
    expect(history).toMatchObject([{ type: 'HIRE', effectiveDate: '2026-11-30', offline: true }]);
  });

  it('refuses duplicates, bad references and salary like the server does', () => {
    expect(
      errorOf(() =>
        offline.handle(user, 'POST', '/employees', { ...newEmployee, employeeNumber: 'WCS-0001' }),
      ).body,
    ).toMatchObject({ code: 'DUPLICATE_NUMBER' });
    const similar = {
      ...newEmployee,
      lastName: 'CAMARA',
      firstNames: 'Aissatou',
      birthDate: '1990-05-12',
    };
    expect(errorOf(() => offline.handle(user, 'POST', '/employees', similar)).body).toMatchObject({
      code: 'POSSIBLE_DUPLICATE',
      candidates: [{ id: E1, matches: ['nameAndBirthDate'] }],
    });
    expect(
      offline.handle(user, 'POST', '/employees', { ...similar, acknowledgeDuplicates: true }),
    ).toMatchObject({ lastName: 'CAMARA' });
    expect(
      errorOf(() =>
        offline.handle(user, 'POST', '/employees', {
          ...newEmployee,
          employeeNumber: 'X1',
          departmentId: DEPT_2,
        }),
      ).body,
    ).toMatchObject({ code: 'INVALID_REFERENCE', field: 'departmentId' });
    expect(
      errorOf(() =>
        offline.handle(user, 'POST', '/employees', {
          ...newEmployee,
          employeeNumber: 'X2',
          baseSalary: { amount: 1, currency: 'GNF' },
        }),
      ).body,
    ).toMatchObject({ message: 'sync.errors.salaryOffline' });
    expect(
      errorOf(() => offline.handle(user, 'POST', '/employees', { ...newEmployee, lastName: '' }))
        .body,
    ).toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('updates identity with the value read as base, and checks the version', () => {
    const updated = offline.handle(user, 'PATCH', `/employees/${E1}`, {
      phone: '+224 620 00 00 00',
      rowVersion: '10',
    }) as EmployeeDetail;
    expect(updated.phone).toBe('+224 620 00 00 00');
    expect(store.pendingOps(user.id)[0]!.changes).toEqual({
      phone: { value: '+224 620 00 00 00', base: null },
    });
    expect(
      errorOf(() =>
        offline.handle(user, 'PATCH', `/employees/${E1}`, { phone: '1', rowVersion: '9' }),
      ).body,
    ).toMatchObject({ code: 'VERSION_CONFLICT' });
    expect(
      errorOf(() =>
        offline.handle(user, 'PATCH', `/employees/${E1}`, { idNumber: 'A1', rowVersion: '10' }),
      ).status,
    ).toBe(422);
    expect(
      errorOf(() =>
        offline.handle(user, 'PATCH', `/employees/${E1}`, {
          phone: '+224 620 00 00 00',
          rowVersion: '10',
        }),
      ).body,
    ).toMatchObject({ code: 'NO_CHANGE' });
  });

  it('records a dated movement with its reason, shown in the history', () => {
    store.putCached(HISTORY_CACHE, E1, [{ id: 'm1', type: 'HIRE', effectiveDate: '2024-03-01' }]);
    const moved = offline.handle(user, 'POST', `/employees/${E1}/movements`, {
      changes: { siteId: OTHER_SITE, departmentId: DEPT_2, positionId: POS_2 },
      effectiveDate: '2026-11-15',
      reason: 'Mutation au siège',
    }) as EmployeeDetail;
    expect(moved.site.code).toBe('CNK');
    const [op] = store.pendingOps(user.id);
    expect(op!.meta).toEqual({ effectiveDate: '2026-11-15', reason: 'Mutation au siège' });
    expect(op!.changes.siteId).toEqual({ value: OTHER_SITE, base: SITE });
    const history = offline.handle(
      user,
      'GET',
      `/employees/${E1}/movements`,
      undefined,
    ) as EmployeeMovementView[];
    expect(history.map((m) => m.type)).toEqual(['ASSIGNMENT', 'HIRE']);
    expect(history[0]!.labels[OTHER_SITE]).toBe('CNK · Conakry');
  });

  it('checks movement dates, status and the reporting line', () => {
    const move = (body: object) =>
      errorOf(() =>
        offline.handle(user, 'POST', `/employees/${E1}/movements`, {
          effectiveDate: '2026-11-15',
          reason: 'Réorganisation',
          ...body,
        }),
      );
    expect(
      move({ changes: { population: 'DAILY' }, effectiveDate: '2026-12-05' }).body,
    ).toMatchObject({ code: 'DATE_IN_FUTURE' });
    expect(
      move({ changes: { population: 'DAILY' }, effectiveDate: '2020-01-01' }).body,
    ).toMatchObject({ code: 'DATE_BEFORE_HIRE' });
    expect(move({ changes: { managerId: E1 } }).body).toMatchObject({ code: 'INVALID_REFERENCE' });
    offline.handle(user, 'POST', `/employees/${E2}/movements`, {
      changes: { managerId: E1 },
      effectiveDate: '2026-11-15',
      reason: 'Nouveau responsable',
    });
    expect(move({ changes: { managerId: E2 } }).body).toMatchObject({ code: 'MANAGER_CYCLE' });
  });

  it('refuses changes to roles without the permission', () => {
    const reader = sessionUser({ permissions: ['employee:read'] });
    expect(
      errorOf(() =>
        offline.handle(reader, 'PATCH', `/employees/${E1}`, { phone: '1', rowVersion: '10' }),
      ).status,
    ).toBe(403);
  });
});

/** Minimal stand-in for the server side of the sync protocol. */
function fakeServer() {
  const pushed: SyncPushRequest[] = [];
  let pages: Array<{ changes: SyncChange[]; hasMore: boolean }> = [];
  let manifest: string[] = [E1, E2];
  const cursors: string[] = [];
  const transport: SyncTransport & { request: ReturnType<typeof vi.fn> } = {
    request: vi.fn(async (method: HttpMethod, path: string, body?: unknown) => {
      if (method === 'POST' && path === '/sync/push') {
        const req = body as SyncPushRequest;
        pushed.push(req);
        return {
          results: req.ops.map((op) =>
            op.changes.email
              ? { opId: op.opId, result: 'rejected', error: 'errors.validation' }
              : { opId: op.opId, result: 'applied', rowVersion: '99' },
          ),
        };
      }
      if (path.startsWith('/sync/pull')) {
        cursors.push(new URL(path, 'http://x').searchParams.get('cursor')!);
        const page = pages.shift() ?? { changes: [], hasMore: false };
        const last = page.changes.at(-1);
        return {
          ...page,
          cursor: last ? last.rowVersion : cursors.at(-1),
          serverTime: NOW.toISOString(),
        };
      }
      if (path === '/sync/manifest') return { employeeIds: manifest, cursor: '0' };
      throw new Error(`unexpected ${method} ${path}`);
    }),
  } as never;
  return {
    transport,
    pushed,
    cursors,
    setPages: (p: typeof pages) => (pages = p),
    setManifest: (ids: string[]) => (manifest = ids),
  };
}

describe('SyncEngine', () => {
  it('pushes queued changes in order, pulls with the cursor, and prunes', async () => {
    const server = fakeServer();
    const engine = new SyncEngine(db, store, server.transport, DEVICE, () => NOW);
    engine.claimCache(user.id);
    store.upsertRecords([
      ...REFERENTIALS,
      employeeChange(E1, '10', {}),
      employeeChange(E2, '11', { employeeNumber: 'WCS-0002' }),
    ]);

    offline.handle(user, 'PATCH', `/employees/${E1}`, { phone: '620', rowVersion: '10' });
    offline.handle(user, 'PATCH', `/employees/${E2}`, { email: 'x@wcs.gn', rowVersion: '11' });
    server.setPages([
      { changes: [employeeChange(E1, '99', { phone: '620' })], hasMore: true },
      { changes: [], hasMore: false },
    ]);
    server.setManifest([E1]);

    const report = await engine.run(user);
    expect(report).toEqual({ pushed: 2, rejected: 1, conflicts: 0, pulled: 1, pruned: 1 });
    expect(server.pushed[0]).toMatchObject({ protocolVersion: 1, deviceId: DEVICE });
    expect(server.pushed[0]!.ops.map((o) => o.rowId)).toEqual([E1, E2]);
    expect(server.cursors).toEqual(['0', '99']);
    expect(store.pendingCount()).toBe(0);
    expect(store.attentionOps(user.id)).toMatchObject([
      { status: 'rejected', lastError: 'errors.validation' },
    ]);
    expect(store.record('employee', E1)!.rowVersion).toBe('99');
    expect(store.record('employee', E2)).toBeNull();

    // Next run resumes from the stored cursor.
    await engine.run(user);
    expect(server.cursors.at(-1)).toBe('99');
  });

  it('keeps the queue when the network drops, then sends it once', async () => {
    const server = fakeServer();
    const engine = new SyncEngine(db, store, server.transport, DEVICE, () => NOW);
    engine.claimCache(user.id);
    offline.handle(user, 'PATCH', `/employees/${E1}`, { phone: '620', rowVersion: '10' });
    server.transport.request.mockRejectedValueOnce(networkError());
    await expect(engine.run(user)).rejects.toMatchObject({ status: 0 });
    expect(store.pendingOps(user.id)).toMatchObject([{ attempts: 1, lastError: 'errors.network' }]);
    await engine.run(user);
    expect(store.pendingCount()).toBe(0);
    expect(server.pushed).toHaveLength(1);
  });

  it("drops the previous person's cached data but keeps their queued changes", async () => {
    const server = fakeServer();
    const engine = new SyncEngine(db, store, server.transport, DEVICE, () => NOW);
    engine.claimCache(user.id);
    offline.handle(user, 'PATCH', `/employees/${E1}`, { phone: '620', rowVersion: '10' });
    const other = sessionUser({ id: '0190a000-0000-7000-8000-000000000002' });
    engine.claimCache(other.id);
    expect(store.records('employee')).toEqual([]);
    expect(engine.ownsCache(user.id)).toBe(false);
    expect(store.pendingCount(user.id)).toBe(1);
    await engine.run(other);
    expect(server.pushed).toHaveLength(0);
  });
});

describe('SessionCache', () => {
  it('signs in offline with the last password used online, within limits', () => {
    let now = NOW;
    const cache = new SessionCache(db, 14, () => now);
    cache.remember(user, { login: 'Agent.Kalia', password: 'Simandou-2026' });
    expect(cache.verifyOffline('agent.kalia', 'Simandou-2026')).toEqual(user);
    expect(cache.verifyOffline('agent.kalia', 'wrong')).toBeNull();
    now = new Date(NOW.getTime() + 15 * 86_400_000);
    expect(cache.verifyOffline('agent.kalia', 'Simandou-2026')).toBeNull();
  });

  it('forgets the verifier after repeated failures and never stores the password', () => {
    const cache = new SessionCache(db, 14, () => NOW);
    cache.remember(user, { login: 'agent.kalia', password: 'Simandou-2026' });
    const raw = (
      db.prepare(`SELECT value FROM meta WHERE key = 'offline_verifier'`).get() as { value: string }
    ).value;
    expect(raw).not.toContain('Simandou-2026');
    for (let i = 0; i < 5; i++) cache.verifyOffline('agent.kalia', 'bad');
    expect(cache.verifyOffline('agent.kalia', 'Simandou-2026')).toBeNull();
  });

  it('is disabled when the setting is 0', () => {
    const cache = new SessionCache(db, 0, () => NOW);
    cache.remember(user, { login: 'agent.kalia', password: 'Simandou-2026' });
    expect(cache.verifyOffline('agent.kalia', 'Simandou-2026')).toBeNull();
  });
});

describe('DataService', () => {
  async function setup(api: Partial<ApiClient>) {
    const session = new SessionCache(db, 14, () => NOW);
    const engine = new SyncEngine(db, store, fakeServer().transport, DEVICE, () => NOW);
    let online = true;
    const monitor = new SyncMonitor(
      store,
      engine,
      async () => online,
      () => session.user(),
    );
    await monitor.check(); // nobody signed in yet: only pings, and finds the server up
    vi.spyOn(monitor, 'check').mockResolvedValue(undefined);
    const data: DataService = new DataService(api as ApiClient, monitor, {
      store,
      session,
      engine,
      api: offline,
    });
    return {
      data,
      session,
      engine,
      monitor,
      goOffline: () => {
        online = false;
        monitor.markOffline();
      },
    };
  }

  it('falls back to the offline password check when the server is unreachable', async () => {
    const login = vi.fn().mockResolvedValueOnce(user).mockRejectedValue(networkError());
    const { data } = await setup({ login });
    await data.login('agent.kalia', 'Simandou-2026');
    await expect(data.login('agent.kalia', 'Simandou-2026')).resolves.toEqual(user);
    await expect(data.login('agent.kalia', 'wrong')).rejects.toMatchObject({
      status: 401,
      body: { message: 'auth.offlineLoginRefused' },
    });
  });

  it('restores the cached profile when the server is unreachable at start-up', async () => {
    const { data, session } = await setup({ restore: vi.fn().mockRejectedValue(networkError()) });
    session.remember(user);
    await expect(data.restore()).resolves.toEqual(user);
  });

  it('reads from the server online, caches the history, and answers locally once offline', async () => {
    const history = [{ id: 'm1', type: 'HIRE' }];
    const request = vi.fn().mockResolvedValueOnce(history).mockRejectedValue(networkError());
    const { data, session, engine, monitor, goOffline } = await setup({ request });
    session.remember(user);
    engine.claimCache(user.id);
    await expect(data.request('GET', `/employees/${E1}/movements`)).resolves.toEqual(history);
    expect(store.cached(HISTORY_CACHE, E1)).toEqual(history);

    // First failure: the read is answered locally and the app switches to offline.
    await expect(data.request('GET', `/employees/${E1}`)).resolves.toMatchObject({ id: E1 });
    expect(monitor.isOnline()).toBe(false);

    goOffline();
    await data.request('PATCH', `/employees/${E1}`, { phone: '620', rowVersion: '10' });
    expect(store.pendingCount(user.id)).toBe(1);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('never queues a change whose answer was lost while believed online', async () => {
    const request = vi.fn().mockRejectedValue(networkError());
    const { data, session, engine, monitor } = await setup({ request });
    session.remember(user);
    engine.claimCache(user.id);
    vi.spyOn(monitor, 'isOnline').mockReturnValue(true);
    await expect(
      data.request('PATCH', `/employees/${E1}`, { phone: '620', rowVersion: '10' }),
    ).rejects.toMatchObject({ status: 0 });
    expect(store.pendingCount()).toBe(0);
  });
});

describe('download file names', () => {
  it('accepts plain names with a known extension only', () => {
    expect(isSafeFileName('employes_2026-12-01.xlsx')).toBe(true);
    expect(isSafeFileName('Employés Kalia.pdf')).toBe(true);
    expect(isSafeFileName('WCS000123-C02.docx')).toBe(true);
    expect(isSafeFileName('scan contrat.JPG')).toBe(true);
    expect(isSafeFileName('../evil.xlsx')).toBe(false);
    expect(isSafeFileName('C:\\Windows\\x.xlsx')).toBe(false);
    expect(isSafeFileName('run.exe')).toBe(false);
    expect(isSafeFileName('.xlsx')).toBe(false);
  });
});
