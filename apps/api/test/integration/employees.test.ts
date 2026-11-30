import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED, api, loginAs, prisma, startApp } from './helpers';

let app: NestFastifyApplication;
let db: PrismaClient;
const tokens: Record<string, string> = {};
let mineDeps: { id: string; code: string; positions: { id: string }[] }[];
let portDep: { id: string; positions: { id: string }[] };

beforeAll(async () => {
  app = await startApp();
  db = prisma();
  for (const login of ['drh', 'rh.mine', 'rh.port', 'manager.mine', 'auditeur'])
    tokens[login] = await loginAs(app, login);
  mineDeps = await db.department.findMany({
    where: { siteId: SEED.siteIds.MINE },
    select: { id: true, code: true, positions: { select: { id: true } } },
    orderBy: { code: 'asc' },
  });
  portDep = (await db.department.findFirst({
    where: { siteId: SEED.siteIds.PORT },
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
function draft(overrides: Record<string, unknown> = {}) {
  counter += 1;
  const dep = mineDeps[1]!;
  return {
    employeeNumber: `TST${String(Date.now()).slice(-6)}${counter}`,
    lastName: 'Kourouma',
    firstNames: `Test ${counter}`,
    gender: 'F',
    birthDate: '1990-05-12',
    nationality: 'gn',
    population: 'PERMANENT',
    hireDate: '2024-03-01',
    siteId: SEED.siteIds.MINE,
    departmentId: dep.id,
    positionId: dep.positions[0]!.id,
    phone: '+224 620 00 00 00',
    ...overrides,
  };
}

async function createOne(overrides: Record<string, unknown> = {}) {
  const res = await as('rh.mine').post('/api/v1/employees', draft(overrides));
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; rowVersion: string; employeeNumber: string };
}

describe('creating a record (DE-01)', () => {
  it('creates the record, its hiring event and an audit entry', async () => {
    const created = await createOne({
      idNumber: 'GN-123 456 789',
      baseSalary: { amount: 4_500_000, currency: 'GNF' },
    });
    const movements = await as('rh.mine').get(`/api/v1/employees/${created.id}/movements`);
    expect(movements.body).toHaveLength(1);
    expect(movements.body[0]).toMatchObject({ type: 'HIRE', effectiveDate: '2024-03-01' });
    const audit = await db.auditLog.findFirst({
      where: { entityId: created.id, action: 'CREATE' },
    });
    expect(audit?.after).toMatchObject({ baseSalary: '[set]', idNumber: '[set]' });
    expect(JSON.stringify(audit?.after)).not.toContain('4500000');

    const detail = await as('rh.mine').get(`/api/v1/employees/${created.id}`);
    expect(detail.body).toMatchObject({
      nationality: 'GN',
      idNumber: 'GN123456789',
      baseSalary: { amount: 4_500_000 },
    });
    const row = await db.employee.findUnique({ where: { id: created.id } });
    expect(Buffer.from(row!.idNumberEnc!).toString('utf8')).not.toContain('GN123456789');
  });

  it('finds a record by identity document number', async () => {
    const created = await createOne({ idNumber: 'PS 998877' });
    const res = await as('rh.mine').get('/api/v1/employees?search=ps998877');
    expect(res.body.items.map((e: { id: string }) => e.id)).toContain(created.id);
  });

  it('refuses a site outside the officer scope', async () => {
    const res = await as('rh.mine').post(
      '/api/v1/employees',
      draft({
        siteId: SEED.siteIds.PORT,
        departmentId: portDep.id,
        positionId: portDep.positions[0]!.id,
      }),
    );
    expect(res.status).toBe(403);
  });

  it('refuses a position that does not belong to the department', async () => {
    const res = await as('rh.mine').post(
      '/api/v1/employees',
      draft({ positionId: mineDeps[2]!.positions[0]!.id }),
    );
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'INVALID_REFERENCE', field: 'positionId' });
  });

  it('gives field-by-field validation errors', async () => {
    const res = await as('rh.mine').post(
      '/api/v1/employees',
      draft({ birthDate: '1990-02-31', lastName: '' }),
    );
    expect(res.status).toBe(400);
    const paths = (res.body.issues as { path: string }[]).map((i) => i.path);
    expect(paths).toEqual(expect.arrayContaining(['birthDate', 'lastName']));
  });

  it('flags duplicates: same number always, same person until confirmed', async () => {
    const first = await createOne({
      lastName: 'Bangoura',
      firstNames: 'Aïssatou',
      birthDate: '1988-01-20',
    });
    const sameNumber = await as('rh.mine').post(
      '/api/v1/employees',
      draft({ employeeNumber: first.employeeNumber }),
    );
    expect(sameNumber.status).toBe(409);
    expect(sameNumber.body.code).toBe('DUPLICATE_NUMBER');

    const samePerson = draft({
      lastName: 'BANGOURA',
      firstNames: 'Aissatou',
      birthDate: '1988-01-20',
    });
    const flagged = await as('rh.mine').post('/api/v1/employees', samePerson);
    expect(flagged.status).toBe(409);
    expect(flagged.body.code).toBe('POSSIBLE_DUPLICATE');
    expect(flagged.body.candidates[0]).toMatchObject({
      id: first.id,
      matches: ['nameAndBirthDate'],
    });

    const confirmed = await as('rh.mine').post('/api/v1/employees', {
      ...samePerson,
      acknowledgeDuplicates: true,
    });
    expect(confirmed.status).toBe(201);
  });

  it('keeps salaries away from roles that may not set them', async () => {
    const res = await as('manager.mine').post('/api/v1/employees', draft());
    expect(res.status).toBe(403);
  });
});

describe('correcting a record', () => {
  it('rejects a stale version and saves with the current one', async () => {
    const created = await createOne();
    const ok = await as('rh.mine').patch(`/api/v1/employees/${created.id}`, {
      rowVersion: created.rowVersion,
      phone: '+224 621 11 11 11',
    });
    expect(ok.status).toBe(200);
    expect(ok.body.phone).toBe('+224 621 11 11 11');

    const stale = await as('rh.mine').patch(`/api/v1/employees/${created.id}`, {
      rowVersion: created.rowVersion,
      phone: '+224 622',
    });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('VERSION_CONFLICT');

    const audit = await db.auditLog.findFirst({
      where: { entityId: created.id, action: 'UPDATE' },
    });
    expect(audit).toMatchObject({
      before: { phone: '+224 620 00 00 00' },
      after: { phone: '+224 621 11 11 11' },
    });
  });

  it('hides records of other sites behind a 404', async () => {
    const created = await createOne();
    const res = await as('rh.port').patch(`/api/v1/employees/${created.id}`, {
      rowVersion: created.rowVersion,
      phone: 'x',
    });
    expect(res.status).toBe(404);
  });
});

describe('movements and history (DE-04)', () => {
  it('rebuilds the situation at any date, even with a back-dated entry', async () => {
    const created = await createOne({ hireDate: '2023-01-01' });
    const [depA, depB] = [mineDeps[2]!, mineDeps[3]!];
    const url = `/api/v1/employees/${created.id}/movements`;

    // June 2024: move to department A.
    expect(
      (
        await as('rh.mine').post(url, {
          changes: { departmentId: depA.id, positionId: depA.positions[0]!.id },
          effectiveDate: '2024-06-01',
          reason: 'Réorganisation',
        })
      ).status,
    ).toBe(201);
    // Recorded later but effective earlier (March 2024): department B. June still wins today.
    expect(
      (
        await as('rh.mine').post(url, {
          changes: { departmentId: depB.id, positionId: depB.positions[0]!.id },
          effectiveDate: '2024-03-01',
          reason: 'Régularisation',
        })
      ).status,
    ).toBe(201);

    const current = await db.employee.findUnique({ where: { id: created.id } });
    expect(current?.departmentId).toBe(depA.id);

    const situation = (date: string) =>
      as('rh.mine').get(`/api/v1/employees/${created.id}/situation?date=${date}`);
    expect((await situation('2022-12-31')).body).toBeNull();
    expect((await situation('2023-06-01')).body.departmentId).toBe(mineDeps[1]!.id);
    expect((await situation('2024-04-15')).body.departmentId).toBe(depB.id);
    expect((await situation('2024-07-01')).body.departmentId).toBe(depA.id);
  });

  it('refuses future dates, dates before hiring, and empty changes', async () => {
    const created = await createOne({ hireDate: '2024-01-01' });
    const url = `/api/v1/employees/${created.id}/movements`;
    const dep = mineDeps[2]!;
    expect(
      (
        await as('rh.mine').post(url, {
          changes: { departmentId: dep.id },
          effectiveDate: '2099-01-01',
          reason: 'Test',
        })
      ).body.code,
    ).toBe('DATE_IN_FUTURE');
    expect(
      (
        await as('rh.mine').post(url, {
          changes: { departmentId: dep.id },
          effectiveDate: '2023-01-01',
          reason: 'Test',
        })
      ).body.code,
    ).toBe('DATE_BEFORE_HIRE');
    expect(
      (
        await as('rh.mine').post(url, {
          changes: { departmentId: mineDeps[1]!.id },
          effectiveDate: '2024-06-01',
          reason: 'Test',
        })
      ).body.code,
    ).toBe('NO_CHANGE');
  });

  it('prevents a manager loop', async () => {
    const boss = await createOne();
    const report = await createOne({ managerId: boss.id });
    const res = await as('rh.mine').post(`/api/v1/employees/${boss.id}/movements`, {
      changes: { managerId: report.id },
      effectiveDate: '2024-06-01',
      reason: 'Test',
    });
    expect(res.body.code).toBe('MANAGER_CYCLE');
  });

  it('never lets history be rewritten in the database', async () => {
    const created = await createOne();
    await expect(
      db.$executeRaw`UPDATE app.employee_movement SET reason = 'x' WHERE employee_id = ${created.id}::uuid`,
    ).rejects.toThrow(/append-only/);
    await expect(
      db.$executeRaw`DELETE FROM app.employee_movement WHERE employee_id = ${created.id}::uuid`,
    ).rejects.toThrow(/append-only/);
  });
});

describe('exit and archive (DE-01 criterion 4)', () => {
  it('exits then archives, never deletes', async () => {
    const created = await createOne();
    const exited = await as('rh.mine').post(`/api/v1/employees/${created.id}/exit`, {
      exitDate: '2025-12-31',
      reason: 'Démission',
    });
    expect(exited.status).toBe(200);
    expect(exited.body).toMatchObject({
      status: 'EXITED',
      exitDate: '2025-12-31',
      exitReason: 'Démission',
    });
    expect(
      (
        await as('rh.mine').post(`/api/v1/employees/${created.id}/exit`, {
          exitDate: '2025-12-31',
          reason: 'Again',
        })
      ).body.code,
    ).toBe('NOT_ACTIVE');
    expect(
      (
        await as('rh.mine').post(`/api/v1/employees/${created.id}/movements`, {
          changes: { population: 'DAILY' },
          effectiveDate: '2025-06-01',
          reason: 'Test',
        })
      ).body.code,
    ).toBe('NOT_ACTIVE');

    const archived = await as('rh.mine').post(`/api/v1/employees/${created.id}/archive`, {});
    expect(archived.body.status).toBe('ARCHIVED');
    const types = (await as('rh.mine').get(`/api/v1/employees/${created.id}/movements`)).body.map(
      (m: { type: string }) => m.type,
    );
    expect(types).toEqual(['ARCHIVE', 'EXIT', 'HIRE']);
  });
});

describe('bulk movement (DE-06)', () => {
  it('previews without writing, then applies with one audit entry per record', async () => {
    const a = await createOne();
    const b = await createOne();
    const foreign = await db.employee.findFirst({
      where: { siteId: SEED.siteIds.PORT },
      select: { id: true },
    });
    const dep = mineDeps[3]!;
    const body = {
      employeeIds: [a.id, b.id, foreign!.id],
      changes: { departmentId: dep.id, positionId: dep.positions[0]!.id },
      effectiveDate: '2025-01-01',
      reason: 'Réorganisation',
    };

    const preview = await as('rh.mine').post('/api/v1/employees/bulk-movement', {
      ...body,
      dryRun: true,
    });
    expect(preview.status).toBe(200);
    expect(preview.body.changed).toHaveLength(2);
    expect(preview.body.skipped).toEqual([{ id: foreign!.id, reason: 'errors.notFound' }]);
    expect((await db.employee.findUnique({ where: { id: a.id } }))?.departmentId).toBe(
      mineDeps[1]!.id,
    );

    const applied = await as('rh.mine').post('/api/v1/employees/bulk-movement', {
      ...body,
      dryRun: false,
    });
    expect(applied.body.changed).toHaveLength(2);
    expect((await db.employee.findUnique({ where: { id: a.id } }))?.departmentId).toBe(dep.id);
    expect(
      await db.auditLog.count({ where: { entityId: { in: [a.id, b.id] }, action: 'MOVEMENT' } }),
    ).toBe(2);
  });
});

describe('Excel export (DE-02 criterion 4)', () => {
  it('exports only the officer scope, in the chosen language, and audits it', async () => {
    const res = await as('rh.mine')
      .get('/api/v1/employees/export?lang=en')
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body as Buffer);
    const sheet = wb.worksheets[0]!;
    expect(sheet.getRow(1).getCell(1).value).toBe('Employee no.');
    const siteCodes = new Set<string>();
    sheet.eachRow((row, n) => n > 1 && siteCodes.add(String(row.getCell(7).value)));
    expect([...siteCodes]).toEqual(['MINE']);
    const mineCount = await db.employee.count({
      where: { siteId: SEED.siteIds.MINE, deletedAt: null },
    });
    expect(sheet.rowCount - 1).toBe(mineCount);
    expect(
      await db.auditLog.count({ where: { action: 'EXPORT', actorLogin: 'rh.mine' } }),
    ).toBeGreaterThan(0);
  });

  it('is not available to the auditor role without export rights on employees', async () => {
    const res = await as('auditeur').get('/api/v1/employees/export');
    expect(res.status).toBe(403);
  });
});
