import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Permission, ROLES, Role, can } from '@wcs-rh/shared';
import { SEED, api, loginAs, prisma, startApp } from './helpers';

let app: NestFastifyApplication;
let db: PrismaClient;
const tokens: Record<string, string> = {};

beforeAll(async () => {
  app = await startApp();
  db = prisma();
  for (const login of [
    'admin',
    'drh',
    'rh.mine',
    'rh.port',
    'manager.mine',
    'employe.mine',
    'auditeur',
  ]) {
    tokens[login] = await loginAs(app, login);
  }
});
afterAll(async () => {
  await db.$disconnect();
  await app.close();
});

const get = (login: string, url: string) =>
  api(app).get(url).set('Authorization', `Bearer ${tokens[login]}`);

describe('employee data scope', () => {
  it('keeps the super-admin out of employee records', async () => {
    expect((await get('admin', '/api/v1/employees')).status).toBe(403);
  });

  it('shows every employee to the HR director and the auditor', async () => {
    const all = await db.employee.count({ where: { deletedAt: null } });
    expect((await get('drh', '/api/v1/employees')).body.total).toBe(all);
    expect((await get('auditeur', '/api/v1/employees')).body.total).toBe(all);
  });

  it('limits site HR to their own site, even with a filter on another site', async () => {
    const mine = await db.employee.count({ where: { siteId: SEED.siteIds.MINE, deletedAt: null } });
    const res = await get('rh.mine', '/api/v1/employees?pageSize=200');
    expect(res.body.total).toBe(mine);
    expect(res.body.items.every((e: { site: { code: string } }) => e.site.code === 'MINE')).toBe(
      true,
    );
    const sneaky = await get('rh.mine', `/api/v1/employees?siteId=${SEED.siteIds.PORT}`);
    expect(sneaky.body.total).toBe(0);
  });

  it('limits a manager to their direct and indirect reports', async () => {
    const res = await get('manager.mine', '/api/v1/employees?pageSize=200');
    const reports = await db.employee.findMany({
      where: { managerId: SEED.managerEmployeeId },
      select: { id: true },
    });
    expect(res.body.total).toBe(reports.length + 1);
    const ids = new Set(res.body.items.map((e: { id: string }) => e.id));
    expect(ids.has(SEED.managerEmployeeId)).toBe(true);
    for (const r of reports) expect(ids.has(r.id)).toBe(true);
  });

  it('limits an employee to their own record', async () => {
    const res = await get('employe.mine', '/api/v1/employees');
    expect(res.body.total).toBe(1);
    expect(res.body.items[0].id).toBe(SEED.users.employee!.employeeId);
  });

  it('answers 404, not 403, for a record outside the scope', async () => {
    const mineEmployee = await db.employee.findFirstOrThrow({
      where: { siteId: SEED.siteIds.MINE },
    });
    expect((await get('rh.port', `/api/v1/employees/${mineEmployee.id}`)).status).toBe(404);
    expect((await get('rh.mine', `/api/v1/employees/${mineEmployee.id}`)).status).toBe(200);
  });

  it('finds employees without accents or case', async () => {
    const target = await db.employee.findFirstOrThrow({ where: { lastName: 'KEÏTA' } });
    const res = await get('drh', '/api/v1/employees?search=keita');
    expect(res.body.items.map((e: { id: string }) => e.id)).toContain(target.id);
  });
});

describe('salary visibility', () => {
  it('decrypts the salary for HR and audits the access', async () => {
    const id = SEED.users.employee!.employeeId!;
    const res = await get('drh', `/api/v1/employees/${id}`);
    expect(res.body.baseSalary.amount).toBeGreaterThan(0);
    expect(
      await db.auditLog.count({ where: { action: 'READ_SENSITIVE', entityId: id } }),
    ).toBeGreaterThan(0);
  });

  it('hides the salary from managers', async () => {
    const res = await get('manager.mine', `/api/v1/employees/${SEED.users.employee!.employeeId!}`);
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty('baseSalary');
  });

  it('never stores identity numbers or salaries in clear', async () => {
    const rows = await db.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM app.employee
       WHERE (base_salary_enc IS NOT NULL AND (length(base_salary_enc) < 30 OR get_byte(base_salary_enc, 0) <> 1))
          OR (id_number_enc IS NOT NULL AND (length(id_number_enc) < 30 OR get_byte(id_number_enc, 0) <> 1))`;
    expect(Number(rows[0]!.n)).toBe(0);
  });
});

describe('user administration', () => {
  it('lets the HR director list users but not create them', async () => {
    expect((await get('drh', '/api/v1/users')).status).toBe(200);
    const res = await api(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${tokens.drh}`)
      .send({
        login: 'x.y',
        displayName: 'X Y',
        role: 'AUDITOR',
        temporaryPassword: 'Provisoire-2026',
      });
    expect(res.status).toBe(403);
  });

  it('requires a site for site HR accounts', async () => {
    const res = await api(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({
        login: 'rh.sans.site',
        displayName: 'RH',
        role: 'SITE_HR',
        temporaryPassword: 'Provisoire-2026',
      });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('SITE_REQUIRED');
  });

  it('records denied accesses in the audit trail', async () => {
    await get('employe.mine', '/api/v1/users');
    expect(
      await db.auditLog.count({ where: { action: 'ACCESS_DENIED', actorLogin: 'employe.mine' } }),
    ).toBeGreaterThan(0);
  });

  it('lists sites within the caller scope', async () => {
    expect(
      (await get('rh.mine', '/api/v1/sites')).body.map((s: { code: string }) => s.code),
    ).toEqual(['MINE']);
    expect((await get('drh', '/api/v1/sites')).body).toHaveLength(5);
  });
});

describe('permission matrix on every guarded route', () => {
  const routes: { method: 'get' | 'post' | 'patch'; url: string; permission: Permission }[] = [
    { method: 'get', url: '/api/v1/employees', permission: 'employee:read' },
    { method: 'post', url: '/api/v1/employees', permission: 'employee:create' },
    { method: 'post', url: '/api/v1/employees/duplicates', permission: 'employee:create' },
    { method: 'post', url: '/api/v1/employees/bulk-movement', permission: 'employee:update' },
    {
      method: 'get',
      url: '/api/v1/employees/export?siteId=00000000-0000-7000-8000-000000000000',
      permission: 'employee:export',
    },
    {
      method: 'patch',
      url: '/api/v1/employees/00000000-0000-7000-8000-000000000000',
      permission: 'employee:update',
    },
    {
      method: 'post',
      url: '/api/v1/employees/00000000-0000-7000-8000-000000000000/movements',
      permission: 'employee:update',
    },
    {
      method: 'post',
      url: '/api/v1/employees/00000000-0000-7000-8000-000000000000/exit',
      permission: 'employee:update',
    },
    { method: 'get', url: '/api/v1/sync/pull?cursor=999999999999', permission: 'employee:read' },
    { method: 'get', url: '/api/v1/departments', permission: 'referential:read' },
    { method: 'get', url: '/api/v1/positions', permission: 'referential:read' },
    { method: 'post', url: '/api/v1/sync/push', permission: 'employee:read' },
    { method: 'get', url: '/api/v1/sync/conflicts', permission: 'sync.conflict:read' },
    {
      method: 'post',
      url: '/api/v1/sync/conflicts/00000000-0000-7000-8000-000000000000/resolve',
      permission: 'sync.conflict:resolve',
    },
    { method: 'get', url: '/api/v1/sites', permission: 'site:read' },
    { method: 'get', url: '/api/v1/users', permission: 'user:read' },
    { method: 'post', url: '/api/v1/users', permission: 'user:manage' },
    { method: 'get', url: '/api/v1/audit', permission: 'audit:read' },
    { method: 'get', url: '/api/v1/audit/verify', permission: 'audit:read' },
    {
      method: 'get',
      url: '/api/v1/contracts?employeeId=00000000-0000-7000-8000-000000000000',
      permission: 'contract:read',
    },
    { method: 'post', url: '/api/v1/contracts', permission: 'contract:write' },
    {
      method: 'patch',
      url: '/api/v1/contracts/00000000-0000-7000-8000-000000000000',
      permission: 'contract:write',
    },
    { method: 'get', url: '/api/v1/contracts/deadlines', permission: 'contract:read' },
    {
      method: 'get',
      url: '/api/v1/contracts/conversions?from=2026-01-01&to=2026-12-31',
      permission: 'contract:read',
    },
    {
      method: 'post',
      url: '/api/v1/contracts/00000000-0000-7000-8000-000000000000/generate',
      permission: 'contract:write',
    },
    {
      method: 'post',
      url: '/api/v1/contracts/00000000-0000-7000-8000-000000000000/signed',
      permission: 'contract:write',
    },
    {
      method: 'post',
      url: '/api/v1/contracts/00000000-0000-7000-8000-000000000000/cancel',
      permission: 'contract:approve',
    },
    {
      method: 'post',
      url: '/api/v1/contracts/00000000-0000-7000-8000-000000000000/decisions',
      permission: 'contract:write',
    },
    {
      method: 'post',
      url: '/api/v1/contracts/00000000-0000-7000-8000-000000000000/amendments',
      permission: 'contract:write',
    },
    { method: 'get', url: '/api/v1/contract-templates', permission: 'template:read' },
    { method: 'post', url: '/api/v1/contract-templates', permission: 'template:manage' },
    {
      method: 'post',
      url: '/api/v1/contract-templates/00000000-0000-7000-8000-000000000000/versions',
      permission: 'template:manage',
    },
    {
      method: 'post',
      url: '/api/v1/contract-templates/versions/00000000-0000-7000-8000-000000000000/publish',
      permission: 'template:manage',
    },
    { method: 'get', url: '/api/v1/contract-rules', permission: 'contract:read' },
    { method: 'post', url: '/api/v1/contract-rules', permission: 'rule:approve' },
    {
      method: 'post',
      url: '/api/v1/contract-rules/00000000-0000-7000-8000-000000000000/validate',
      permission: 'rule:approve',
    },
  ];
  const logins: Record<Role, string> = {
    SUPER_ADMIN: 'admin',
    HR_DIRECTOR: 'drh',
    SITE_HR: 'rh.mine',
    MANAGER: 'manager.mine',
    EMPLOYEE: 'employe.mine',
    AUDITOR: 'auditeur',
  };

  for (const route of routes) {
    for (const role of ROLES) {
      const allowed = can(role, route.permission);
      it(`${route.method.toUpperCase()} ${route.url} is ${allowed ? 'allowed' : 'denied'} for ${role}`, async () => {
        const res = await api(app)
          [route.method](route.url)
          .set('Authorization', `Bearer ${tokens[logins[role]]}`)
          .send({});
        if (allowed) expect(res.status).not.toBe(403);
        else expect(res.status).toBe(403);
      });
    }
  }
});
