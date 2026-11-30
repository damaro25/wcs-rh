import type { SessionUser } from '@wcs-rh/shared';
import type { Cipher } from '../src/main/secret-store';

/** Reversible stand-in for Windows DPAPI: enough to check nothing is written in clear. */
export function fakeCipher(available = true): Cipher {
  return {
    isAvailable: () => available,
    encrypt: (plain) => Buffer.from(Buffer.from(plain, 'utf8').map((b) => b ^ 0x5a)),
    decrypt: (data) => Buffer.from(data.map((b) => b ^ 0x5a)).toString('utf8'),
  };
}

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

export function sessionUser(overrides: Partial<SessionUser> = {}): SessionUser {
  return {
    id: '0190a000-0000-7000-8000-000000000001',
    login: 'agent.kalia',
    displayName: 'Agent Kalia',
    role: 'SITE_HR',
    siteIds: ['0190a000-0000-7000-8000-0000000000a1'],
    employeeId: null,
    locale: 'fr',
    mustChangePassword: false,
    permissions: [
      'employee:read',
      'employee:create',
      'employee:update',
      'site:read',
      'referential:read',
    ],
    ...overrides,
  };
}
