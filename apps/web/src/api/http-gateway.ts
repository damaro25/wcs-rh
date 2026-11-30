import type { AuthResponse, ChangePasswordRequest, SessionUser } from '@wcs-rh/shared';
import { ApiError, toApiError } from './errors';
import { type DataGateway, type Query, toQueryString } from './gateway';

/**
 * Browser gateway. The access token lives only in memory; the refresh token is an HttpOnly cookie
 * the JavaScript cannot read. A 401 triggers one silent refresh, shared by concurrent requests.
 */
export class HttpGateway implements DataGateway {
  readonly kind = 'web' as const;
  private accessToken: string | null = null;
  private refreshing: Promise<boolean> | null = null;
  private readonly expiredListeners = new Set<() => void>();

  constructor(
    private readonly baseUrl = '/api/v1',
    private readonly fetchImpl: typeof fetch = (...args) => fetch(...args),
  ) {}

  async login(login: string, password: string): Promise<SessionUser> {
    const res = await this.raw<AuthResponse>('POST', '/auth/login', { login, password }, false);
    this.accessToken = res.accessToken;
    return res.user;
  }

  async restoreSession(): Promise<SessionUser | null> {
    return (await this.refresh()) ? this.get<SessionUser>('/auth/me') : null;
  }

  async logout(): Promise<void> {
    try {
      await this.raw('POST', '/auth/logout', {}, false);
    } finally {
      this.accessToken = null;
    }
  }

  async changePassword(request: ChangePasswordRequest): Promise<SessionUser> {
    const res = await this.request<AuthResponse>('POST', '/auth/change-password', request);
    this.accessToken = res.accessToken;
    return res.user;
  }

  get<T>(path: string, query?: Query): Promise<T> {
    return this.request<T>('GET', `${path}${toQueryString(query)}`);
  }

  post<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('POST', path, body ?? {});
  }

  patch<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('PATCH', path, body ?? {});
  }

  async download(path: string, query: Query | undefined, fileName: string): Promise<void> {
    const blob = await this.request<Blob>(
      'GET',
      `${path}${toQueryString(query)}`,
      undefined,
      'blob',
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  upload<T>(path: string, file: File): Promise<T> {
    return this.request<T>('POST', path, file);
  }

  onSessionExpired(listener: () => void): () => void {
    this.expiredListeners.add(listener);
    return () => this.expiredListeners.delete(listener);
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    as: 'json' | 'blob' = 'json',
  ): Promise<T> {
    try {
      return await this.raw<T>(method, path, body, true, as);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error;
      if (!(await this.refresh())) {
        this.expiredListeners.forEach((l) => l());
        throw error;
      }
      return this.raw<T>(method, path, body, true, as);
    }
  }

  private refresh(): Promise<boolean> {
    this.refreshing ??= this.raw<AuthResponse>('POST', '/auth/refresh', {}, false)
      .then((res) => {
        this.accessToken = res.accessToken;
        return true;
      })
      .catch(() => {
        this.accessToken = null;
        return false;
      })
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  }

  private async raw<T>(
    method: string,
    path: string,
    body: unknown,
    withToken: boolean,
    as: 'json' | 'blob' = 'json',
  ): Promise<T> {
    const headers: Record<string, string> = {
      Accept: as === 'blob' ? '*/*' : 'application/json',
    };
    const isFile = typeof Blob !== 'undefined' && body instanceof Blob;
    if (isFile) {
      headers['Content-Type'] = 'application/octet-stream';
      headers['X-File-Name'] = encodeURIComponent((body as File).name ?? 'fichier');
    } else if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (withToken && this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        credentials: 'include',
        body: isFile ? (body as Blob) : body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw ApiError.network();
    }
    if (res.status === 204) return undefined as T;
    if (as === 'blob' && res.ok) return (await res.blob()) as T;
    const payload: unknown = await res.json().catch(() => null);
    if (!res.ok) throw toApiError(res.status, payload);
    return payload as T;
  }
}
