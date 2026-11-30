import { mkdtempSync, rmSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  EmployeeDetail,
  EmployeeMovementView,
  EmployeeSummary,
  Paginated,
  SessionUser,
  SyncConflictView,
} from '@wcs-rh/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiClient } from '../src/main/api-client';
import { HybridClock } from '../src/main/hlc';
import { type LocalDatabase, openLocalDatabase } from '../src/main/local-db';
import { LocalStore } from '../src/main/local-store';
import { OfflineApi } from '../src/main/offline-api';
import { SecretStore } from '../src/main/secret-store';
import { SyncEngine } from '../src/main/sync-engine';
import { fakeCipher } from './fakes';

/**
 * End-to-end check of offline work against a running API seeded with the demo data:
 *   WCS_RH_E2E_URL=http://localhost:3000 pnpm --filter @wcs-rh/desktop test
 * Skipped when the variable is not set (CI runs the API's own integration tests instead).
 */
const SERVER = process.env.WCS_RH_E2E_URL;
const PASSWORD = process.env.WCS_RH_E2E_PASSWORD ?? 'Simandou-2026';

describe.skipIf(!SERVER)('offline work synchronised with a real server', () => {
  let dir: string;
  let db: LocalDatabase;
  let store: LocalStore;
  let siteHr: ApiClient;
  let director: ApiClient;
  let user: SessionUser;
  let engine: SyncEngine;
  let offline: OfflineApi;
  const deviceId = randomUUID();

  function client(name: string): ApiClient {
    const secrets = new SecretStore(fakeCipher(), (n) => join(dir, `${name}-${n}.bin`));
    return new ApiClient(SERVER!, secrets, deviceId, () => undefined);
  }

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'wcs-rh-e2e-'));
    db = openLocalDatabase(join(dir, 'local.db'), randomBytes(32));
    store = new LocalStore(db);
    siteHr = client('rh');
    director = client('drh');
    user = await siteHr.login('rh.mine', PASSWORD);
    await director.login('drh', PASSWORD);
    engine = new SyncEngine(db, store, siteHr, deviceId);
    offline = new OfflineApi(store, new HybridClock(db, deviceId));
  });

  afterAll(() => {
    db?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('downloads only the records in the site HR officer scope', async () => {
    const report = await engine.run(user);
    expect(report.pulled).toBeGreaterThan(0);
    const sites = new Set(store.employees(user.id).map((e) => e.data.siteId));
    expect([...sites]).toEqual(user.siteIds);
    const online = await siteHr.request<Paginated<EmployeeSummary>>('GET', '/employees?pageSize=1');
    expect(store.employees(user.id)).toHaveLength(online.total);
  });

  it('sends offline changes, a new record and a conflict, then nothing twice', async () => {
    const list = offline.handle(
      user,
      'GET',
      '/employees?status=ACTIVE&pageSize=50',
      undefined,
    ) as Paginated<EmployeeSummary>;
    const [first, second] = list.items.filter((e) => e.population === 'PERMANENT');
    expect(first && second).toBeTruthy();
    const today = new Date().toISOString().slice(0, 10);

    // Offline: identity change, a movement, a new record.
    const before = offline.handle(
      user,
      'GET',
      `/employees/${first!.id}`,
      undefined,
    ) as EmployeeDetail;
    const phone = `+224 6${String(Date.now()).slice(-8)}`;
    offline.handle(user, 'PATCH', `/employees/${first!.id}`, {
      phone,
      rowVersion: before.rowVersion,
    });
    offline.handle(user, 'POST', `/employees/${first!.id}/movements`, {
      changes: { population: 'FIXED_TERM' },
      effectiveDate: today,
      reason: 'Passage en CDD (saisie hors ligne)',
    });
    const created = offline.handle(user, 'POST', '/employees', {
      employeeNumber: `OFF-${String(Date.now()).slice(-6)}`,
      lastName: 'Horsligne',
      firstNames: `Test ${String(Date.now()).slice(-4)}`,
      gender: 'F',
      birthDate: '1999-09-09',
      nationality: 'GN',
      population: 'DAILY',
      hireDate: today,
      siteId: before.site.id,
      departmentId: before.department!.id,
      positionId: before.position!.id,
    }) as EmployeeDetail;

    // Meanwhile at head office: the second person's population changes.
    const secondNow = await director.request<EmployeeDetail>('GET', `/employees/${second!.id}`);
    await director.request('POST', `/employees/${second!.id}/movements`, {
      changes: { population: 'DAILY' },
      effectiveDate: today,
      reason: 'Changement au siège',
    });
    expect(secondNow.population).toBe('PERMANENT');
    // Offline, the site changes the same field from the old value: a sensitive conflict.
    offline.handle(user, 'POST', `/employees/${second!.id}/movements`, {
      changes: { population: 'FIXED_TERM' },
      effectiveDate: today,
      reason: 'Passage en CDD (saisie hors ligne)',
    });
    expect(store.pendingCount(user.id)).toBe(4);

    const report = await engine.run(user);
    expect(report).toMatchObject({ pushed: 4, rejected: 0, conflicts: 1 });
    expect(store.pendingCount(user.id)).toBe(0);

    const server = await siteHr.request<EmployeeDetail>('GET', `/employees/${first!.id}`);
    expect(server).toMatchObject({ phone, population: 'FIXED_TERM' });
    const history = await siteHr.request<EmployeeMovementView[]>(
      'GET',
      `/employees/${first!.id}/movements`,
    );
    expect(history[0]).toMatchObject({ type: 'ASSIGNMENT', offline: true });
    const newRecord = await siteHr.request<EmployeeDetail>('GET', `/employees/${created.id}`);
    expect(newRecord.lastName).toBe('Horsligne');

    const conflicts = await director.request<SyncConflictView[]>('GET', '/sync/conflicts');
    expect(conflicts.find((c) => c.rowId === second!.id)).toMatchObject({
      field: 'population',
      localValue: 'FIXED_TERM',
      serverValue: 'DAILY',
    });

    // The local copy now shows the server's truth, and a second run sends nothing.
    expect(store.employee(user.id, second!.id)!.data.population).toBe('DAILY');
    expect(store.employee(user.id, first!.id)!.data.phone).toBe(phone);
    const again = await engine.run(user);
    expect(again.pushed).toBe(0);
  });
});
