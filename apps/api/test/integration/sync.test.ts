import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import { SYNC_PROTOCOL_VERSION, newId } from '@wcs-rh/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED, api, loginAs, prisma, startApp } from './helpers';

let app: NestFastifyApplication;
let db: PrismaClient;
const tokens: Record<string, string> = {};
const deviceId = newId();
let mineDep: { id: string; positions: { id: string }[] };

beforeAll(async () => {
  app = await startApp();
  db = prisma();
  for (const login of ['drh', 'rh.mine', 'rh.port', 'manager.mine'])
    tokens[login] = await loginAs(app, login);
  mineDep = (await db.department.findFirst({
    where: { siteId: SEED.siteIds.MINE, code: { not: 'DIR' } },
    select: { id: true, positions: { select: { id: true } } },
  }))!;
});
afterAll(async () => {
  await db.$disconnect();
  await app.close();
});

const as = (login: string) => ({
  get: (url: string) => api(app).get(url).set('Authorization', `Bearer ${tokens[login]}`),
  post: (url: string, body: unknown) =>
    api(app)
      .post(url)
      .set('Authorization', `Bearer ${tokens[login]}`)
      .send(body as object),
  patch: (url: string, body: unknown) =>
    api(app)
      .patch(url)
      .set('Authorization', `Bearer ${tokens[login]}`)
      .send(body as object),
});

let counter = 0;
const hlc = (millis = Date.now()) => `${millis}:${counter++}:${deviceId}`;

function op(
  rowId: string,
  kind: 'create' | 'update',
  changes: Record<string, { value: unknown; base: unknown }>,
  extra: Record<string, unknown> = {},
) {
  return {
    opId: newId(),
    deviceId,
    entity: 'employee',
    rowId,
    kind,
    changes,
    baseVersion: null,
    hlc: hlc(),
    ...extra,
  };
}
const push = (login: string, ops: unknown[]) =>
  as(login).post('/api/v1/sync/push', { protocolVersion: SYNC_PROTOCOL_VERSION, deviceId, ops });

function createChanges(number: string): Record<string, { value: unknown; base: unknown }> {
  const v = {
    employeeNumber: number,
    lastName: 'Sylla',
    firstNames: `Hors Ligne ${number}`,
    gender: 'M',
    birthDate: '1992-04-04',
    nationality: 'GN',
    population: 'DAILY',
    hireDate: '2026-11-02',
    siteId: SEED.siteIds.MINE,
    departmentId: mineDep.id,
    positionId: mineDep.positions[0]!.id,
    phone: '+224 610 00 00 00',
  };
  return Object.fromEntries(Object.entries(v).map(([k, value]) => [k, { value, base: null }]));
}

async function offlineCreate() {
  const id = newId();
  const res = await push('rh.mine', [
    op(id, 'create', createChanges(`OFF${Date.now()}${counter}`)),
  ]);
  expect(res.body.results[0], JSON.stringify(res.body)).toMatchObject({ result: 'applied' });
  return id;
}

describe('pull', () => {
  it('sends the whole scope page by page, without salaries or identity numbers', async () => {
    let cursor = '0';
    const seen = new Map<string, Set<string>>();
    for (let guard = 0; guard < 100; guard++) {
      const res = await as('rh.mine').get(`/api/v1/sync/pull?cursor=${cursor}&limit=200`);
      expect(res.status).toBe(200);
      for (const c of res.body.changes) {
        if (!seen.has(c.entity)) seen.set(c.entity, new Set());
        seen.get(c.entity)!.add(c.id);
        if (c.entity === 'employee') {
          expect(c.siteId).toBe(SEED.siteIds.MINE);
          expect(Object.keys(c.data)).not.toEqual(expect.arrayContaining(['baseSalaryEnc']));
          expect(c.data).not.toHaveProperty('idNumberEnc');
        }
      }
      expect(BigInt(res.body.cursor) >= BigInt(cursor)).toBe(true);
      cursor = res.body.cursor;
      if (!res.body.hasMore) break;
    }
    const mineEmployees = await db.employee.count({
      where: { siteId: SEED.siteIds.MINE, deletedAt: null },
    });
    expect(seen.get('employee')?.size).toBe(mineEmployees);
    expect([...seen.get('site')!]).toEqual([SEED.siteIds.MINE]);

    // Nothing new: an empty page with the same cursor.
    const again = await as('rh.mine').get(`/api/v1/sync/pull?cursor=${cursor}`);
    expect(again.body).toMatchObject({ changes: [], cursor, hasMore: false });
  });

  it('returns only what changed after the cursor', async () => {
    const manifest = await as('rh.mine').get('/api/v1/sync/manifest');
    const cursor = manifest.body.cursor as string;
    const target = await db.employee.findFirst({
      where: { siteId: SEED.siteIds.MINE, status: 'ACTIVE' },
    });
    await as('rh.mine').patch(`/api/v1/employees/${target!.id}`, {
      rowVersion: target!.rowVersion.toString(),
      phone: '+224 655 55 55 55',
    });
    const res = await as('rh.mine').get(`/api/v1/sync/pull?cursor=${cursor}`);
    const ids = res.body.changes.map((c: { id: string }) => c.id);
    expect(ids).toContain(target!.id);
    expect(res.body.changes.find((c: { id: string }) => c.id === target!.id).data.phone).toBe(
      '+224 655 55 55 55',
    );
  });

  it('lists the records a device may keep', async () => {
    const res = await as('rh.port').get('/api/v1/sync/manifest');
    const portCount = await db.employee.count({
      where: { siteId: SEED.siteIds.PORT, deletedAt: null },
    });
    expect(res.body.employeeIds).toHaveLength(portCount);
  });
});

describe('push', () => {
  it('creates a record entered offline, once, even if the device sends it twice', async () => {
    const id = newId();
    const create = op(id, 'create', createChanges(`OFF${Date.now()}`));
    const first = await push('rh.mine', [create]);
    const second = await push('rh.mine', [create]);
    expect(first.body.results[0].result).toBe('applied');
    expect(second.body.results[0]).toEqual(first.body.results[0]);
    expect(await db.employee.count({ where: { id } })).toBe(1);
    const movements = await as('rh.mine').get(`/api/v1/employees/${id}/movements`);
    expect(movements.body[0]).toMatchObject({ type: 'HIRE', offline: true });
  });

  it('applies a change when the server still holds the starting value', async () => {
    const id = await offlineCreate();
    const res = await push('rh.mine', [
      op(id, 'update', { phone: { value: '+224 611 11 11 11', base: '+224 610 00 00 00' } }),
    ]);
    expect(res.body.results[0].result).toBe('applied');
    expect((await db.employee.findUnique({ where: { id } }))?.phone).toBe('+224 611 11 11 11');
  });

  it('keeps the most recent change on an ordinary field changed on both sides', async () => {
    const id = await offlineCreate();
    const row = await db.employee.findUnique({ where: { id } });
    // Head office edits the phone now...
    await as('rh.mine').patch(`/api/v1/employees/${id}`, {
      rowVersion: row!.rowVersion.toString(),
      phone: '+224 622 22 22 22',
    });
    // ...a device edit made an hour earlier loses...
    const older = await push('rh.mine', [
      op(
        id,
        'update',
        { phone: { value: '+224 633', base: '+224 610 00 00 00' } },
        { hlc: hlc(Date.now() - 3_600_000) },
      ),
    ]);
    expect(older.body.results[0]).toMatchObject({ result: 'merged', overridden: ['phone'] });
    expect((await db.employee.findUnique({ where: { id } }))?.phone).toBe('+224 622 22 22 22');
    // ...and a later one wins.
    const newer = await push('rh.mine', [
      op(
        id,
        'update',
        { phone: { value: '+224 644', base: '+224 610 00 00 00' } },
        { hlc: hlc(Date.now() + 1000) },
      ),
    ]);
    expect(newer.body.results[0].result).toBe('applied');
    expect((await db.employee.findUnique({ where: { id } }))?.phone).toBe('+224 644');
  });

  it('sends a sensitive field changed on both sides to the conflict queue', async () => {
    const id = await offlineCreate();
    await as('rh.mine').post(`/api/v1/employees/${id}/movements`, {
      changes: { population: 'FIXED_TERM' },
      effectiveDate: '2026-11-10',
      reason: 'Passage en CDD',
    });
    const res = await push('rh.mine', [
      op(
        id,
        'update',
        {
          population: { value: 'PERMANENT', base: 'DAILY' },
          phone: { value: '+224 699', base: '+224 610 00 00 00' },
        },
        { meta: { effectiveDate: '2026-11-15', reason: 'Titularisation' } },
      ),
    ]);
    expect(res.body.results[0]).toMatchObject({ result: 'conflict', conflicts: ['population'] });
    const row = await db.employee.findUnique({ where: { id } });
    expect(row).toMatchObject({ population: 'FIXED_TERM', phone: '+224 699' });

    const list = await as('rh.mine').get('/api/v1/sync/conflicts');
    const conflict = list.body.find((c: { rowId: string }) => c.rowId === id);
    expect(conflict).toMatchObject({
      field: 'population',
      localValue: 'PERMANENT',
      serverValue: 'FIXED_TERM',
      baseValue: 'DAILY',
      status: 'OPEN',
    });
    expect(
      (await as('rh.port').get('/api/v1/sync/conflicts')).body.find(
        (c: { rowId: string }) => c.rowId === id,
      ),
    ).toBeUndefined();
    expect(
      (
        await as('rh.port').post(`/api/v1/sync/conflicts/${conflict.id}/resolve`, {
          choice: 'local',
        })
      ).status,
    ).toBe(404);

    const resolved = await as('rh.mine').post(`/api/v1/sync/conflicts/${conflict.id}/resolve`, {
      choice: 'local',
    });
    expect(resolved.body.status).toBe('APPLIED_LOCAL');
    expect((await db.employee.findUnique({ where: { id } }))?.population).toBe('PERMANENT');
    const history = await as('rh.mine').get(`/api/v1/employees/${id}/movements`);
    expect(history.body[0]).toMatchObject({
      effectiveDate: '2026-11-15',
      reason: 'Titularisation',
      changes: { population: 'PERMANENT' },
    });
    expect(
      (
        await as('rh.mine').post(`/api/v1/sync/conflicts/${conflict.id}/resolve`, {
          choice: 'server',
        })
      ).status,
    ).toBe(409);
    expect(
      await db.auditLog.count({
        where: { entityId: id, action: { in: ['SYNC_CONFLICT', 'SYNC_CONFLICT_RESOLVED'] } },
      }),
    ).toBe(2);
  });

  it('rejects what the user may not do, and audits it', async () => {
    const foreign = await db.employee.findFirst({ where: { siteId: SEED.siteIds.PORT } });
    const outOfScope = await push('rh.mine', [
      op(foreign!.id, 'update', { phone: { value: 'x', base: foreign!.phone } }),
    ]);
    expect(outOfScope.body.results[0]).toMatchObject({
      result: 'rejected',
      error: 'errors.notFound',
    });

    const mine = await db.employee.findFirst({ where: { siteId: SEED.siteIds.MINE } });
    const byManager = await push('manager.mine', [
      op(mine!.id, 'update', { phone: { value: 'x', base: mine!.phone } }),
    ]);
    expect(byManager.body.results[0]).toMatchObject({
      result: 'rejected',
      error: 'errors.forbidden',
    });

    const salary = createChanges(`OFF${Date.now()}S`);
    salary.baseSalary = { value: { amount: 1, currency: 'GNF' }, base: null };
    expect((await push('rh.mine', [op(newId(), 'create', salary)])).body.results[0]).toMatchObject({
      result: 'rejected',
      error: 'errors.forbidden',
    });

    const notAllowed = await push('rh.mine', [
      op(mine!.id, 'update', { status: { value: 'EXITED', base: 'ACTIVE' } }),
    ]);
    expect(notAllowed.body.results[0]).toMatchObject({
      result: 'rejected',
      error: 'sync.errors.fieldNotAllowed',
    });
    expect(
      await db.auditLog.count({ where: { action: 'SYNC_REJECTED', actorLogin: 'rh.mine' } }),
    ).toBeGreaterThanOrEqual(3);
  });

  it('refuses an outdated desktop protocol', async () => {
    const res = await as('rh.mine').post('/api/v1/sync/push', {
      protocolVersion: 0,
      deviceId,
      ops: [op(newId(), 'create', {})],
    });
    expect(res.status).toBe(400);
  });
});
