import type { SyncStatus } from '../common/channels';
import { type LocalDatabase, getMeta, pendingOperationCount, setMeta } from './local-db';

/**
 * Tracks connectivity and the local queue for the status badge (story T-06).
 * Sending and receiving operations is added in sprint 1 on top of this monitor.
 */
export class SyncMonitor {
  private online = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly db: LocalDatabase | null,
    private readonly ping: () => Promise<boolean>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  start(intervalSeconds: number): void {
    void this.check();
    this.timer = setInterval(() => void this.check(), intervalSeconds * 1000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async check(): Promise<void> {
    this.online = await this.ping();
    if (this.online && this.db && pendingOperationCount(this.db) === 0) {
      setMeta(this.db, 'last_sync_at', this.now().toISOString());
    }
  }

  status(): SyncStatus {
    const pending = this.db ? pendingOperationCount(this.db) : 0;
    const lastSyncAt = this.db ? getMeta(this.db, 'last_sync_at') : null;
    if (!this.online) return { state: 'offline', pending, lastSyncAt };
    return { state: pending > 0 ? 'pending' : 'synced', pending, lastSyncAt };
  }
}
