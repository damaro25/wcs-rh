import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, loginAs, prisma, startApp } from './helpers';

let app: NestFastifyApplication;
let db: PrismaClient;

beforeAll(async () => {
  app = await startApp();
  db = prisma();
});
afterAll(async () => {
  await db.$disconnect();
  await app.close();
});

describe('audit trail', () => {
  it('rejects UPDATE, DELETE and TRUNCATE at database level', async () => {
    await loginAs(app, 'drh');
    await expect(db.$executeRawUnsafe(`UPDATE audit.audit_log SET action = 'X'`)).rejects.toThrow(
      /append-only/,
    );
    await expect(db.$executeRawUnsafe(`DELETE FROM audit.audit_log`)).rejects.toThrow(
      /append-only/,
    );
    await expect(db.$executeRawUnsafe(`TRUNCATE audit.audit_log`)).rejects.toThrow(/append-only/);
  });

  it('keeps an intact hash chain that the auditor can verify', async () => {
    const token = await loginAs(app, 'auditeur');
    const res = await api(app).get('/api/v1/audit/verify').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.brokenAtSeq).toBeNull();
    expect(res.body.checked).toBeGreaterThan(0);
  });

  it('lets the auditor filter the log but not the site HR', async () => {
    const auditor = await loginAs(app, 'auditeur');
    const res = await api(app)
      .get('/api/v1/audit?action=LOGIN&pageSize=5')
      .set('Authorization', `Bearer ${auditor}`);
    expect(res.status).toBe(200);
    expect(res.body.items.every((i: { action: string }) => i.action === 'LOGIN')).toBe(true);
    const rh = await loginAs(app, 'rh.mine');
    expect((await api(app).get('/api/v1/audit').set('Authorization', `Bearer ${rh}`)).status).toBe(
      403,
    );
  });

  it('never writes secrets to the audit trail', async () => {
    const rows = await db.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM audit.audit_log
       WHERE coalesce(after::text, '') ILIKE '%Provisoire%' OR coalesce(after::text, '') ILIKE '%argon2%'`;
    expect(Number(rows[0]!.n)).toBe(0);
  });

  it('exposes the health check without authentication', async () => {
    const res = await api(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.database).toBe('up');
  });
});
