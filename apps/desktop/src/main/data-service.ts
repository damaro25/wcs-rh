import { type ChangePasswordRequest, type SessionUser } from '@wcs-rh/shared';
import type { HttpMethod } from '../common/channels';
import { type ApiClient, BridgeError, isNetworkError } from './api-client';
import { HISTORY_CACHE, type LocalStore } from './local-store';
import type { OfflineApi } from './offline-api';
import type { SessionCache } from './session-cache';
import type { SyncEngine } from './sync-engine';
import type { SyncMonitor } from './sync-monitor';

const HISTORY_PATH = /^\/employees\/([0-9a-f-]{36})\/movements$/;

/** Offline parts, absent when the encrypted local database could not be opened. */
export interface OfflineParts {
  store: LocalStore;
  session: SessionCache;
  engine: SyncEngine;
  api: OfflineApi;
}

/**
 * Single entry point for the interface's data calls. Online, calls go to the server; when the
 * server cannot be reached, they are answered from the local database (reads) or queued in the
 * outbox (changes), then sent by the next synchronisation.
 */
export class DataService {
  constructor(
    private readonly api: ApiClient,
    private readonly monitor: SyncMonitor,
    private readonly offline: OfflineParts | null,
  ) {}

  /** Profile of the person signed in, also when working offline. */
  currentUser(): SessionUser | null {
    return this.offline?.session.user() ?? this.onlineUser;
  }

  private onlineUser: SessionUser | null = null;

  async login(login: string, password: string): Promise<SessionUser> {
    try {
      const user = await this.api.login(login, password);
      this.signedIn(user, { login, password });
      return user;
    } catch (error) {
      if (!isNetworkError(error) || !this.offline) throw error;
      const user = this.offline.session.verifyOffline(login, password);
      if (!user) {
        throw new BridgeError(401, {
          code: 'INVALID_CREDENTIALS',
          message: 'auth.offlineLoginRefused',
        });
      }
      this.monitor.markOffline();
      return user;
    }
  }

  async restore(): Promise<SessionUser | null> {
    try {
      const user = await this.api.restore();
      if (user) this.signedIn(user);
      else this.offline?.session.forgetSession();
      return user;
    } catch (error) {
      if (!isNetworkError(error)) return null;
      this.monitor.markOffline();
      return this.offline?.session.user() ?? null;
    }
  }

  async logout(): Promise<void> {
    await this.api.logout();
    this.onlineUser = null;
    this.offline?.session.forgetSession();
  }

  async changePassword(request: ChangePasswordRequest): Promise<SessionUser> {
    const user = await this.api.changePassword(request);
    this.signedIn(user, { login: user.login, password: request.newPassword });
    return user;
  }

  async request(method: HttpMethod, path: string, body?: unknown): Promise<unknown> {
    const user = this.currentUser();
    const offline = this.offline;
    const canWorkOffline = offline !== null && user !== null && offline.engine.ownsCache(user.id);

    if (this.monitor.isOnline() || !canWorkOffline) {
      try {
        const result = await this.api.request<unknown>(method, path, body);
        this.afterOnline(method, path, result);
        return result;
      } catch (error) {
        if (!isNetworkError(error) || !canWorkOffline) throw error;
        this.monitor.markOffline();
        // A change whose answer was lost may have reached the server: never queue it twice.
        if (method !== 'GET') throw error;
      }
    }
    return offline!.api.handle(user!, method, path, body);
  }

  download(path: string): Promise<Buffer> {
    return this.api.download(path);
  }

  /** Files (signed copies, Word templates) are sent to the server at once: never kept offline. */
  upload(path: string, fileName: string, data: Buffer): Promise<unknown> {
    return this.api.upload(path, fileName, data);
  }

  acknowledge(opId: string): boolean {
    const user = this.currentUser();
    return Boolean(user && this.offline?.store.acknowledge(user.id, opId));
  }

  private signedIn(user: SessionUser, credentials?: { login: string; password: string }): void {
    this.onlineUser = user;
    this.offline?.session.remember(user, credentials);
    void this.monitor.check();
  }

  private afterOnline(method: HttpMethod, path: string, result: unknown): void {
    if (!this.offline) return;
    const history = method === 'GET' ? HISTORY_PATH.exec(path) : null;
    if (history) this.offline.store.putCached(HISTORY_CACHE, history[1]!, result);
    // Refresh the local copy soon after a change made online.
    if (method !== 'GET') void this.monitor.check();
  }
}
