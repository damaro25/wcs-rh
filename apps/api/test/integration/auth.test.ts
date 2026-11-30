import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, api, loginAs, prisma, startApp } from './helpers';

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

describe('login', () => {
  it('returns an access token and sets the refresh cookie for web clients', async () => {
    const res = await api(app)
      .post('/api/v1/auth/login')
      .send({ login: 'DRH', password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeTypeOf('string');
    expect(res.body.refreshToken).toBeUndefined();
    expect(res.body.user).toMatchObject({ login: 'drh', role: 'HR_DIRECTOR' });
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toContain('wcs_rt=');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
  });

  it('returns the refresh token in the body for desktop clients', async () => {
    const res = await api(app)
      .post('/api/v1/auth/login')
      .set('X-Client-Type', 'desktop')
      .send({ login: 'rh.mine', password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.refreshToken).toBeTypeOf('string');
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('rejects a wrong password without telling whether the login exists', async () => {
    const wrong = await api(app)
      .post('/api/v1/auth/login')
      .send({ login: 'drh', password: 'nope-nope-1' });
    const unknown = await api(app)
      .post('/api/v1/auth/login')
      .send({ login: 'nobody', password: 'nope-nope-1' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.code).toBe(unknown.body.code);
  });

  it('locks the account for 15 minutes after 5 failures', async () => {
    for (let i = 0; i < 5; i += 1) {
      await api(app)
        .post('/api/v1/auth/login')
        .send({ login: 'rh.port', password: 'wrong-password-1' });
    }
    const res = await api(app)
      .post('/api/v1/auth/login')
      .send({ login: 'rh.port', password: PASSWORD });
    expect(res.status).toBe(423);
    expect(res.body.minutes).toBeGreaterThan(0);
    await db.userAccount.update({ where: { login: 'rh.port' }, data: { lockedUntil: null } });
  });

  it('validates the request body', async () => {
    const res = await api(app).post('/api/v1/auth/login').send({ login: '' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });
});

describe('refresh token rotation', () => {
  it('rotates the token and revokes the whole session when an old token is reused', async () => {
    const login = await api(app)
      .post('/api/v1/auth/login')
      .set('X-Client-Type', 'desktop')
      .send({ login: 'auditeur', password: PASSWORD });
    const first = login.body.refreshToken as string;

    const r1 = await api(app)
      .post('/api/v1/auth/refresh')
      .set('X-Client-Type', 'desktop')
      .send({ refreshToken: first });
    expect(r1.status).toBe(200);
    const second = r1.body.refreshToken as string;
    expect(second).not.toBe(first);

    const reuse = await api(app)
      .post('/api/v1/auth/refresh')
      .set('X-Client-Type', 'desktop')
      .send({ refreshToken: first });
    expect(reuse.status).toBe(401);

    const afterReuse = await api(app)
      .post('/api/v1/auth/refresh')
      .set('X-Client-Type', 'desktop')
      .send({ refreshToken: second });
    expect(afterReuse.status).toBe(401);

    const audit = await db.auditLog.count({ where: { action: 'REFRESH_TOKEN_REUSE' } });
    expect(audit).toBeGreaterThan(0);
  });

  it('refreshes from the HttpOnly cookie for web clients', async () => {
    const login = await api(app)
      .post('/api/v1/auth/login')
      .send({ login: 'drh', password: PASSWORD });
    const cookie = String(login.headers['set-cookie']).split(';')[0]!;
    const res = await api(app).post('/api/v1/auth/refresh').set('Cookie', cookie).send({});
    expect(res.status).toBe(200);
    expect(res.body.accessToken).toBeTypeOf('string');
  });

  it('logs out the whole session family', async () => {
    const login = await api(app)
      .post('/api/v1/auth/login')
      .set('X-Client-Type', 'desktop')
      .send({ login: 'drh', password: PASSWORD });
    const token = login.body.refreshToken as string;
    expect((await api(app).post('/api/v1/auth/logout').send({ refreshToken: token })).status).toBe(
      204,
    );
    expect((await api(app).post('/api/v1/auth/refresh').send({ refreshToken: token })).status).toBe(
      401,
    );
  });
});

describe('session checks', () => {
  it('requires a token on protected routes', async () => {
    expect((await api(app).get('/api/v1/auth/me')).status).toBe(401);
    expect(
      (await api(app).get('/api/v1/auth/me').set('Authorization', 'Bearer not-a-jwt')).status,
    ).toBe(401);
  });

  it('returns the session user with permissions', async () => {
    const token = await loginAs(app, 'manager.mine');
    const res = await api(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ role: 'MANAGER', locale: 'zh' });
    expect(res.body.permissions).toContain('leave:approve');
    expect(res.body.permissions).not.toContain('employee.salary:read');
  });

  it('forces a temporary password to be changed before anything else', async () => {
    const admin = await loginAs(app, 'admin');
    const created = await api(app)
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${admin}`)
      .send({
        login: 'new.hr',
        displayName: 'Nouvelle RH',
        role: 'HR_DIRECTOR',
        temporaryPassword: 'Provisoire-2026',
      });
    expect(created.status).toBe(201);

    const token = await loginAs(app, 'new.hr', 'Provisoire-2026');
    const blocked = await api(app).get('/api/v1/employees').set('Authorization', `Bearer ${token}`);
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('PASSWORD_CHANGE_REQUIRED');

    const changed = await api(app)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${token}`)
      .send({ currentPassword: 'Provisoire-2026', newPassword: 'Definitif-2027' });
    expect(changed.status).toBe(200);

    // The old access token is invalidated by the password change.
    expect(
      (await api(app).get('/api/v1/employees').set('Authorization', `Bearer ${token}`)).status,
    ).toBe(401);
    const fresh = changed.body.accessToken as string;
    expect(
      (await api(app).get('/api/v1/employees').set('Authorization', `Bearer ${fresh}`)).status,
    ).toBe(200);
  });

  it('cuts access immediately when an account is disabled', async () => {
    const admin = await loginAs(app, 'admin');
    const victimToken = await loginAs(app, 'new.hr', 'Definitif-2027');
    const victim = await db.userAccount.findUniqueOrThrow({ where: { login: 'new.hr' } });
    const res = await api(app)
      .patch(`/api/v1/users/${victim.id}`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ isActive: false });
    expect(res.status).toBe(200);
    expect(
      (await api(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${victimToken}`)).status,
    ).toBe(401);
    expect(
      (
        await api(app)
          .post('/api/v1/auth/login')
          .send({ login: 'new.hr', password: 'Definitif-2027' })
      ).status,
    ).toBe(403);
  });
});
