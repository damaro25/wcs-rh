import type { SessionUser } from '@wcs-rh/shared';
import type { SyncAttention, SyncStatus } from '../common/channels';
import { getMeta } from './local-db';
import type { LocalStore } from './local-store';
import type { SyncEngine } from './sync-engine';

/**
 * Watches the connection and runs a synchronisation whenever the server answers (story T-06).
 * Its status feeds the badge always shown at the top of the window.
 */
export class SyncMonitor {
  private online = false;
  private timer: NodeJS.Timeout | null = null;
  private checking: Promise<void> | null = null;
  lastError: unknown = null;

  constructor(
    private readonly store: LocalStore | null,
    private readonly engine: SyncEngine | null,
    private readonly ping: () => Promise<boolean>,
    private readonly currentUser: () => SessionUser | null,
  ) {}

  start(intervalSeconds: number): void {
    void this.check();
    this.timer = setInterval(() => void this.check(), intervalSeconds * 1000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  isOnline(): boolean {
    return this.online;
  }

  /** A request just failed for lack of network: switch to offline without waiting for the timer. */
  markOffline(): void {
    this.online = false;
  }

  /** Pings the server and, when it answers and someone is signed in, synchronises. */
  check(): Promise<void> {
    this.checking ??= this.checkOnce().finally(() => {
      this.checking = null;
    });
    return this.checking;
  }

  private async checkOnce(): Promise<void> {
    this.online = await this.ping();
    const user = this.currentUser();
    if (!this.online || !user || !this.engine) return;
    try {
      await this.engine.run(user);
      this.lastError = null;
    } catch (error) {
      // Kept for the logs; the next check retries from where this one stopped.
      this.lastError = error;
    }
  }

  status(): SyncStatus {
    const user = this.currentUser();
    const pending = this.store && user ? this.store.pendingCount(user.id) : 0;
    const lastSyncAt = this.store ? getMeta(this.store.db, 'last_sync_at') : null;
    const attention = this.store && user ? this.attention(this.store, user) : [];
    if (!this.online) return { state: 'offline', pending, lastSyncAt, attention };
    return { state: pending > 0 ? 'pending' : 'synced', pending, lastSyncAt, attention };
  }

  private attention(store: LocalStore, user: SessionUser): SyncAttention[] {
    return store.attentionOps(user.id).map((op) => {
      const record = op.entity === 'employee' ? store.employee(user.id, op.entityId) : null;
      const data =
        record?.data ??
        Object.fromEntries(Object.entries(op.changes).map(([k, c]) => [k, c.value]));
      const label =
        typeof data.employeeNumber === 'string'
          ? `${data.employeeNumber} · ${String(data.lastName ?? '').toUpperCase()} ${String(data.firstNames ?? '')}`
          : op.entityId;
      return {
        opId: op.opId,
        result: op.status === 'conflict' ? 'conflict' : 'rejected',
        label,
        // A new record: the label says enough, listing every field would not help.
        fields: op.kind === 'create' ? [] : (op.response?.conflicts ?? Object.keys(op.changes)),
        error: op.response?.error ?? op.lastError,
        createdAt: op.createdAt,
      };
    });
  }
}
