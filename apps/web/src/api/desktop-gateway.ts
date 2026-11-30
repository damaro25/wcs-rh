import type { ChangePasswordRequest, SessionUser } from '@wcs-rh/shared';
import type { DesktopBridge } from '../desktop/bridge';
import { ApiError, toApiError } from './errors';
import { type DataGateway, type Query, safeFileName, toQueryString } from './gateway';

/** Desktop gateway: every call crosses the IPC bridge; tokens never reach the renderer. */
export class DesktopGateway implements DataGateway {
  readonly kind = 'desktop' as const;

  constructor(private readonly bridge: DesktopBridge) {}

  login(login: string, password: string): Promise<SessionUser> {
    return this.wrap(() => this.bridge.auth.login(login, password));
  }

  restoreSession(): Promise<SessionUser | null> {
    return this.wrap(() => this.bridge.auth.restore());
  }

  logout(): Promise<void> {
    return this.wrap(() => this.bridge.auth.logout());
  }

  changePassword(request: ChangePasswordRequest): Promise<SessionUser> {
    return this.wrap(() => this.bridge.auth.changePassword(request));
  }

  get<T>(path: string, query?: Query): Promise<T> {
    return this.wrap(
      () => this.bridge.api.request('GET', `${path}${toQueryString(query)}`) as Promise<T>,
    );
  }

  post<T>(path: string, body?: unknown): Promise<T> {
    return this.wrap(() => this.bridge.api.request('POST', path, body) as Promise<T>);
  }

  patch<T>(path: string, body?: unknown): Promise<T> {
    return this.wrap(() => this.bridge.api.request('PATCH', path, body) as Promise<T>);
  }

  async download(path: string, query: Query | undefined, fileName: string): Promise<void> {
    await this.wrap(() => this.bridge.api.download(`${path}${toQueryString(query)}`, fileName));
  }

  async upload<T>(path: string, file: File): Promise<T> {
    const data = await file.arrayBuffer();
    return this.wrap(
      () => this.bridge.api.upload(path, safeFileName(file.name), data) as Promise<T>,
    );
  }

  onSessionExpired(listener: () => void): () => void {
    return this.bridge.onSessionExpired(listener);
  }

  /** IPC errors are serialised as plain objects: rebuild an ApiError from them. */
  private async wrap<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      const raw = String((error as Error)?.message ?? '');
      const match = raw.match(/\{.*\}$/);
      if (match) {
        const parsed = JSON.parse(match[0]) as { status: number; body: unknown };
        throw parsed.status === 0 ? ApiError.network() : toApiError(parsed.status, parsed.body);
      }
      throw ApiError.network();
    }
  }
}
