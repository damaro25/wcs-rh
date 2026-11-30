import type { AuthResponse, ChangePasswordRequest, SessionUser } from '@wcs-rh/shared';
import type { HttpMethod } from '../common/channels';
import type { SecretStore } from './secret-store';

const REFRESH_SECRET = 'refresh-token';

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
  private refreshing: Promise<boolean> | null = null;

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

  async restore(): Promise<SessionUser | null> {
    if (!this.secrets.get(REFRESH_SECRET)) return null;
    if (!(await this.refresh())) return null;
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
      if (!(await this.refresh())) {
        this.onSessionExpired();
        throw error;
      }
      return this.send<T>(method, path, body, true);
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

  private refresh(): Promise<boolean> {
    this.refreshing ??= (async () => {
      const refreshToken = this.secrets.get(REFRESH_SECRET);
      if (!refreshToken) return false;
      try {
        this.storeSession(
          await this.send<AuthResponse>('POST', '/auth/refresh', { refreshToken }, false),
        );
        return true;
      } catch (error) {
        // Only a definitive refusal ends the session; a network failure keeps the token for later.
        if (error instanceof BridgeError && error.status === 401)
          this.secrets.delete(REFRESH_SECRET);
        this.accessToken = null;
        return false;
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
  ): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'X-Client-Type': 'desktop',
      'X-Device-Id': this.deviceId,
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (withToken && this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.serverUrl}/api/v1${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new BridgeError(0, { code: 'NETWORK', message: 'errors.network' });
    }
    if (res.status === 204) return undefined as T;
    const payload: unknown = await res.json().catch(() => null);
    if (!res.ok) throw new BridgeError(res.status, payload);
    return payload as T;
  }
}
