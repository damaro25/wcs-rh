import {
  SYNC_PROTOCOL_VERSION,
  SYNC_PULL_PAGE_SIZE,
  SYNC_PUSH_MAX_OPS,
  type SessionUser,
  type SyncManifestResponse,
  type SyncOpResponse,
  type SyncPullResponse,
  type SyncPushResponse,
} from '@wcs-rh/shared';
import type { HttpMethod } from '../common/channels';
import { BridgeError } from './api-client';
import { type LocalDatabase, getMeta, setMeta } from './local-db';
import type { LocalStore } from './local-store';

/** What the engine needs from the HTTP client (ApiClient in the app, a fake in tests). */
export interface SyncTransport {
  request<T>(method: HttpMethod, path: string, body?: unknown): Promise<T>;
}

export interface SyncReport {
  pushed: number;
  rejected: number;
  conflicts: number;
  pulled: number;
  pruned: number;
}

/** Upper bound of pull pages per run, so one run never blocks the app for long. */
const MAX_PULL_PAGES = 40;

const CURSOR_KEY = 'pull_cursor';
const OWNER_KEY = 'cache_user_id';

/**
 * Runs one synchronisation (stories T-06, T-07): send the person's queued changes, then fetch
 * what changed on the server since the last cursor, then drop records that left their scope.
 * Each step is idempotent: a run cut by a network failure is simply resumed by the next one.
 */
export class SyncEngine {
  private running: Promise<SyncReport> | null = null;

  constructor(
    private readonly db: LocalDatabase,
    private readonly store: LocalStore,
    private readonly transport: SyncTransport,
    private readonly deviceId: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Concurrent calls share the same run. */
  run(user: SessionUser): Promise<SyncReport> {
    this.running ??= this.runOnce(user).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** True when the local copy belongs to this person and can answer offline. */
  ownsCache(userId: string): boolean {
    return getMeta(this.db, OWNER_KEY) === userId;
  }

  /**
   * Another person signs in on this computer: the local copy of the previous person's scope is
   * dropped. Their queued changes stay and are sent at their next sign-in.
   */
  claimCache(userId: string): void {
    if (this.ownsCache(userId)) return;
    this.store.clearRecords();
    setMeta(this.db, CURSOR_KEY, '0');
    setMeta(this.db, OWNER_KEY, userId);
  }

  private async runOnce(user: SessionUser): Promise<SyncReport> {
    this.claimCache(user.id);
    const report: SyncReport = { pushed: 0, rejected: 0, conflicts: 0, pulled: 0, pruned: 0 };
    await this.push(user, report);
    await this.pull(report);
    const manifest = await this.transport.request<SyncManifestResponse>('GET', '/sync/manifest');
    report.pruned = this.store.pruneEmployees(manifest.employeeIds);
    setMeta(this.db, 'last_sync_at', this.now().toISOString());
    return report;
  }

  private async push(user: SessionUser, report: SyncReport): Promise<void> {
    for (;;) {
      const ops = this.store.pendingOps(user.id, SYNC_PUSH_MAX_OPS);
      if (ops.length === 0) return;
      let response: SyncPushResponse;
      try {
        response = await this.transport.request<SyncPushResponse>('POST', '/sync/push', {
          protocolVersion: SYNC_PROTOCOL_VERSION,
          deviceId: this.deviceId,
          ops: ops.map((op) => ({
            opId: op.opId,
            deviceId: this.deviceId,
            entity: op.entity,
            rowId: op.entityId,
            kind: op.kind,
            changes: op.changes,
            baseVersion: op.baseVersion,
            hlc: op.hlc,
            ...(op.meta ? { meta: op.meta } : {}),
          })),
        });
      } catch (error) {
        const key =
          error instanceof BridgeError
            ? String((error.body as { message?: unknown } | null)?.message ?? error.status)
            : 'errors.unexpected';
        this.store.markAttempt(
          ops.map((op) => op.opId),
          key,
        );
        throw error;
      }
      const answered = new Map<string, SyncOpResponse>(response.results.map((r) => [r.opId, r]));
      for (const op of ops) {
        const result = answered.get(op.opId);
        if (!result) continue;
        this.store.markResult(result);
        report.pushed += 1;
        if (result.result === 'rejected') report.rejected += 1;
        if (result.result === 'conflict') report.conflicts += 1;
      }
      // Nothing answered: stop rather than loop on the same batch.
      if (answered.size === 0) return;
    }
  }

  private async pull(report: SyncReport): Promise<void> {
    let cursor = getMeta(this.db, CURSOR_KEY) ?? '0';
    for (let page = 0; page < MAX_PULL_PAGES; page++) {
      const res = await this.transport.request<SyncPullResponse>(
        'GET',
        `/sync/pull?cursor=${encodeURIComponent(cursor)}&limit=${SYNC_PULL_PAGE_SIZE}`,
      );
      this.store.db.transaction(() => {
        this.store.upsertRecords(res.changes);
        setMeta(this.db, CURSOR_KEY, res.cursor);
      })();
      report.pulled += res.changes.length;
      cursor = res.cursor;
      if (!res.hasMore) return;
    }
  }
}
