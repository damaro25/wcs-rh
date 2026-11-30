import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClient, BridgeError, assertSafePath } from '../src/main/api-client';
import { SecretStore } from '../src/main/secret-store';
import { fakeCipher, json } from './fakes';

const user = {
  id: 'u1',
  login: 'rh.mine',
  displayName: 'RH Mine',
  role: 'SITE_HR',
  siteIds: [],
  employeeId: null,
  locale: 'fr',
  mustChangePassword: false,
  permissions: [],
};
let dir: string;
let secrets: SecretStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wcs-rh-api-'));
  secrets = new SecretStore(fakeCipher(), (name) => join(dir, `${name}.bin`));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('assertSafePath', () => {
  it.each(['/employees', '/employees?page=2', '/users/abc/reset-password'])('accepts %s', (p) => {
    expect(() => assertSafePath(p)).not.toThrow();
  });
  it.each(['employees', '//evil.com/x', '/../admin', 'https://evil.com', '/a b', '/a\\b'])(
    'rejects %s',
    (p) => {
      expect(() => assertSafePath(p)).toThrow(BridgeError);
    },
  );
});

describe('ApiClient', () => {
  it('sends a file as the raw body with its encoded name', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        json(200, { accessToken: 'a1', expiresIn: 900, refreshToken: 'r1', user }),
      )
      .mockResolvedValueOnce(json(200, { id: 'c1', status: 'SIGNED' }));
    const client = new ApiClient('https://rh.test', secrets, 'dev-1', vi.fn(), fetchMock);
    await client.login('rh.mine', 'secret');
    const data = Buffer.from('%PDF-1.4');
    await expect(client.upload('/contracts/c1/signed', 'contrat signé.pdf', data)).resolves.toEqual(
      {
        id: 'c1',
        status: 'SIGNED',
      },
    );
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(url).toBe('https://rh.test/api/v1/contracts/c1/signed');
    expect(headers['Content-Type']).toBe('application/octet-stream');
    expect(headers['X-File-Name']).toBe('contrat%20sign%C3%A9.pdf');
    expect(headers.Authorization).toBe('Bearer a1');
    expect(Buffer.from(init.body as Uint8Array).toString()).toBe('%PDF-1.4');
  });

  it('logs in as a desktop client and keeps the refresh token encrypted', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        json(200, { accessToken: 'a1', expiresIn: 900, refreshToken: 'r1', user }),
      );
    const client = new ApiClient('https://rh.test', secrets, 'dev-1', vi.fn(), fetchMock);
    await expect(client.login('rh.mine', 'secret')).resolves.toEqual(user);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://rh.test/api/v1/auth/login');
    expect((init.headers as Record<string, string>)['X-Client-Type']).toBe('desktop');
    expect(secrets.get('refresh-token')).toBe('r1');
  });

  it('restores a session from the stored refresh token', async () => {
    secrets.set('refresh-token', 'r1');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        json(200, { accessToken: 'a2', expiresIn: 900, refreshToken: 'r2', user }),
      )
      .mockResolvedValueOnce(json(200, user));
    const client = new ApiClient('https://rh.test', secrets, 'dev-1', vi.fn(), fetchMock);
    await expect(client.restore()).resolves.toEqual(user);
    expect(JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string)).toEqual({
      refreshToken: 'r1',
    });
    expect(secrets.get('refresh-token')).toBe('r2');
  });

  it('keeps the refresh token when the server is unreachable', async () => {
    secrets.set('refresh-token', 'r1');
    const client = new ApiClient(
      'https://rh.test',
      secrets,
      'dev-1',
      vi.fn(),
      vi.fn().mockRejectedValue(new TypeError('offline')),
    );
    await expect(client.restore()).rejects.toMatchObject({ status: 0 });
    expect(secrets.get('refresh-token')).toBe('r1');
  });

  it('drops the session and notifies when refresh is refused', async () => {
    secrets.set('refresh-token', 'r1');
    const expired = vi.fn();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(401, { code: 'UNAUTHORIZED' }))
      .mockResolvedValueOnce(json(401, { code: 'INVALID_REFRESH_TOKEN' }));
    const client = new ApiClient('https://rh.test', secrets, 'dev-1', expired, fetchMock);
    await expect(client.request('GET', '/sites')).rejects.toMatchObject({ status: 401 });
    expect(expired).toHaveBeenCalled();
    expect(secrets.get('refresh-token')).toBeNull();
  });

  it('serialises errors so the renderer can rebuild them', async () => {
    const client = new ApiClient(
      'https://rh.test',
      secrets,
      'dev-1',
      vi.fn(),
      vi.fn().mockResolvedValue(json(403, { code: 'FORBIDDEN', message: 'errors.forbidden' })),
    );
    const error = (await client.request('GET', '/users').catch((e: unknown) => e)) as BridgeError;
    const trailing = error.message.match(/\{.*\}$/)?.[0];
    expect(JSON.parse(trailing!)).toEqual({
      status: 403,
      body: { code: 'FORBIDDEN', message: 'errors.forbidden' },
    });
  });

  it('logs out locally even when offline', async () => {
    secrets.set('refresh-token', 'r1');
    const client = new ApiClient(
      'https://rh.test',
      secrets,
      'dev-1',
      vi.fn(),
      vi.fn().mockRejectedValue(new TypeError('offline')),
    );
    await client.logout();
    expect(secrets.get('refresh-token')).toBeNull();
  });
});

describe('SecretStore', () => {
  it('refuses to write when OS encryption is unavailable', () => {
    const store = new SecretStore(fakeCipher(false), (name) => join(dir, `${name}.bin`));
    expect(() => store.set('x', 'y')).toThrow(/clear text/);
  });
});
