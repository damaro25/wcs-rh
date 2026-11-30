import type { LocalDatabase } from './local-db';
import { getMeta, setMeta } from './local-db';

const META_KEY = 'hlc_last';

/**
 * Hybrid logical clock (sync protocol v1): "<wallMillis>:<counter>:<deviceId>".
 * Stays monotonic on this device even if the Windows clock is moved back, and is persisted so a
 * restart never reuses a timestamp.
 */
export class HybridClock {
  private wall: number;
  private counter: number;

  constructor(
    private readonly db: LocalDatabase,
    private readonly deviceId: string,
    private readonly now: () => number = () => Date.now(),
  ) {
    const [wall, counter] = (getMeta(db, META_KEY) ?? '0:0').split(':').map(Number);
    this.wall = Number.isFinite(wall) ? wall! : 0;
    this.counter = Number.isFinite(counter) ? counter! : 0;
  }

  tick(): string {
    const physical = this.now();
    if (physical > this.wall) {
      this.wall = physical;
      this.counter = 0;
    } else {
      this.counter += 1;
    }
    setMeta(this.db, META_KEY, `${this.wall}:${this.counter}`);
    return `${String(this.wall).padStart(13, '0')}:${this.counter}:${this.deviceId}`;
  }
}
