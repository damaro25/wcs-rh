import { afterEach, describe, expect, it, vi } from 'vitest';
import { toQueryString } from '../src/api/gateway';
import { HttpGateway } from '../src/api/http-gateway';
import { sessionUser } from './render';

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('toQueryString', () => {
  it('drops empty values', () => {
    expect(toQueryString({ a: 1, b: '', c: null, d: undefined, e: 'x y' })).toBe('?a=1&e=x+y');
    expect(toQueryString({})).toBe('');
  });
});

describe('HttpGateway', () => {
  it('refreshes once on 401 and retries the request', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(200, { accessToken: 'a1', expiresIn: 900, user: sessionUser() }))
      .mockResolvedValueOnce(json(401, { code: 'UNAUTHORIZED' }))
      .mockResolvedValueOnce(json(200, { accessToken: 'a2', expiresIn: 900, user: sessionUser() }))
      .mockResolvedValueOnce(json(200, { ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    const gateway = new HttpGateway();
    await gateway.login('drh', 'secret');
    await expect(gateway.get('/sites')).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    const lastHeaders = new Headers((fetchMock.mock.calls[3]![1] as RequestInit).headers);
    expect(lastHeaders.get('authorization')).toBe('Bearer a2');
  });

  it('signals session expiry when refresh fails', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(401, { code: 'UNAUTHORIZED' }))
      .mockResolvedValueOnce(json(401, { code: 'INVALID_REFRESH_TOKEN' }));
    vi.stubGlobal('fetch', fetchMock);
    const gateway = new HttpGateway();
    const listener = vi.fn();
    gateway.onSessionExpired(listener);
    await expect(gateway.get('/sites')).rejects.toMatchObject({ status: 401 });
    expect(listener).toHaveBeenCalled();
  });

  it('maps network failures to a translatable error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(new HttpGateway().get('/sites')).rejects.toMatchObject({
      status: 0,
      messageKey: 'errors.network',
    });
  });
});
