import type { AuthResponse, ChangePasswordRequest, SessionUser } from '@wcs-rh/shared';
import type { HttpMethod } from '../common/channels';
import type { SecretStore } from './secret-store';

const REFRESH_SECRET = 'refresh-token';

type RefreshOutcome = 'ok' | 'refused' | 'unreachable';

export function networkError(): BridgeError {
  return new BridgeError(0, { code: 'NETWORK', message: 'errors.network' });
}

export function isNetworkError(error: unknown): boolean {
  return error instanceof BridgeError && error.status === 0;
}

/**
 * Error carried across IPC. Electron only keeps the message of a thrown error, so the HTTP status
 * and body travel as trailing JSON, which the renderer's DesktopGateway parses back.
 */
export class BridgeError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`API_ERROR ${JSON.stringify({ status, body })}`);
    this.name = 'BridgeError';
  }
}

/** Only relative API paths are accepted from the renderer: no host, no scheme, no traversal. */
export function assertSafePath(path: string): void {
  if (
    typeof path !== 'string' ||
    !path.startsWith('/') ||
    path.startsWith('//') ||
    path.includes('..') ||
    /[\s\\]/.test(path)
  ) {
    throw new BridgeError(400, { code: 'INVALID_PATH', message: 'errors.unexpected' });
  }
}

/**
 * HTTP client of the main process. The access token stays in memory; the refresh token is kept by
 * the SecretStore (encrypted by Windows), so the user stays signed in across restarts.
 */
export class ApiClient {
  private accessToken: string | null = null;
  private refreshing: Promise<RefreshOutcome> | null = null;

  constructor(
    private readonly serverUrl: string,
    private readonly secrets: SecretStore,
    private readonly deviceId: string,
    private readonly onSessionExpired: () => void,
    private readonly fetchImpl: typeof fetch = (...args) => fetch(...args),
  ) {}

  async login(login: string, password: string): Promise<SessionUser> {
    const res = await this.send<AuthResponse>('POST', '/auth/login', { login, password }, false);
    this.storeSession(res);
    return res.user;
  }

  /**
   * Resumes the session kept from the last run. Returns null when there is none or the server
   * refused it, and throws a network BridgeError when the server cannot be reached.
   */
  async restore(): Promise<SessionUser | null> {
    if (!this.secrets.get(REFRESH_SECRET)) return null;
    const outcome = await this.refresh();
    if (outcome === 'unreachable') throw networkError();
    if (outcome === 'refused') return null;
    return this.request<SessionUser>('GET', '/auth/me');
  }

  async logout(): Promise<void> {
    const refreshToken = this.secrets.get(REFRESH_SECRET);
    try {
      if (refreshToken) await this.send('POST', '/auth/logout', { refreshToken }, false);
    } catch {
      // Offline logout still clears the local session.
    } finally {
      this.accessToken = null;
      this.secrets.delete(REFRESH_SECRET);
    }
  }

  async changePassword(request: ChangePasswordRequest): Promise<SessionUser> {
    const res = await this.request<AuthResponse>('POST', '/auth/change-password', request);
    this.storeSession(res);
    return res.user;
  }

  async request<T>(method: HttpMethod, path: string, body?: unknown): Promise<T> {
    assertSafePath(path);
    try {
      return await this.send<T>(method, path, body, true);
    } catch (error) {
      if (!(error instanceof BridgeError) || error.status !== 401) throw error;
      const outcome = await this.refresh();
      if (outcome === 'unreachable') throw networkError();
      if (outcome === 'refused') {
        this.onSessionExpired();
        throw error;
      }
      return this.send<T>(method, path, body, true);
    }
  }

  /** Same as request(), for a file: returns the raw bytes. */
  async download(path: string): Promise<Buffer> {
    assertSafePath(path);
    try {
      return await this.send<Buffer>('GET', path, undefined, true, 'binary');
    } catch (error) {
      if (!(error instanceof BridgeError) || error.status !== 401) throw error;
      const outcome = await this.refresh();
      if (outcome !== 'ok') {
        if (outcome === 'refused') this.onSessionExpired();
        throw outcome === 'unreachable' ? networkError() : error;
      }
      return this.send<Buffer>('GET', path, undefined, true, 'binary');
    }
  }

  /** Sends a file as the raw request body, its name in the X-File-Name header. */
  async upload<T>(path: string, fileName: string, data: Buffer): Promise<T> {
    assertSafePath(path);
    const file = { fileName, data };
    try {
      return await this.send<T>('POST', path, undefined, true, 'json', file);
    } catch (error) {
      if (!(error instanceof BridgeError) || error.status !== 401) throw error;
      const outcome = await this.refresh();
      if (outcome !== 'ok') {
        if (outcome === 'refused') this.onSessionExpired();
        throw outcome === 'unreachable' ? networkError() : error;
      }
      return this.send<T>('POST', path, undefined, true, 'json', file);
    }
  }

  /** True when the server answers its health check. */
  async ping(timeoutMs = 5000): Promise<boolean> {
    try {
      const res = await this.fetchImpl(`${this.serverUrl}/health`, {
        signal: AbortSignal.timeout(timeoutMs),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  private storeSession(res: AuthResponse): void {
    this.accessToken = res.accessToken;
    if (res.refreshToken) this.secrets.set(REFRESH_SECRET, res.refreshToken);
  }

  private refresh(): Promise<RefreshOutcome> {
    this.refreshing ??= (async (): Promise<RefreshOutcome> => {
      const refreshToken = this.secrets.get(REFRESH_SECRET);
      if (!refreshToken) return 'refused';
      try {
        this.storeSession(
          await this.send<AuthResponse>('POST', '/auth/refresh', { refreshToken }, false),
        );
        return 'ok';
      } catch (error) {
        this.accessToken = null;
        // Only a definitive refusal ends the session; a network failure keeps the token for later.
        if (error instanceof BridgeError && error.status === 401) {
          this.secrets.delete(REFRESH_SECRET);
          return 'refused';
        }
        return 'unreachable';
      }
    })().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async send<T>(
    method: HttpMethod,
    path: string,
    body: unknown,
    withToken: boolean,
    as: 'json' | 'binary' = 'json',
    file?: { fileName: string; data: Buffer },
  ): Promise<T> {
    const headers: Record<string, string> = {
      Accept: as === 'binary' ? '*/*' : 'application/json',
      'X-Client-Type': 'desktop',
      'X-Device-Id': this.deviceId,
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (file) {
      headers['Content-Type'] = 'application/octet-stream';
      headers['X-File-Name'] = encodeURIComponent(file.fileName);
    }
    if (withToken && this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.serverUrl}/api/v1${path}`, {
        method,
        headers,
        body: file
          ? new Uint8Array(file.data)
          : body === undefined
            ? undefined
            : JSON.stringify(body),
        // A 15 MB scan over a site link can take a while.
        signal: AbortSignal.timeout(file ? 180_000 : 30_000),
      });
    } catch {
      throw networkError();
    }
    if (res.status === 204) return undefined as T;
    if (as === 'binary' && res.ok) return Buffer.from(await res.arrayBuffer()) as T;
    const payload: unknown = await res.json().catch(() => null);
    if (!res.ok) throw new BridgeError(res.status, payload);
    return payload as T;
  }
}
