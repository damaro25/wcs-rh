import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG, loadConfig } from '../src/main/config';
import { openLocalDatabase } from '../src/main/local-db';
import { LocalStore } from '../src/main/local-store';
import type { SyncEngine } from '../src/main/sync-engine';
import { SyncMonitor } from '../src/main/sync-monitor';
import { sessionUser } from './fakes';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'wcs-rh-cfg-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('loadConfig', () => {
  it('falls back to defaults', () => {
    expect(loadConfig(dir, {})).toEqual(DEFAULT_CONFIG);
  });

  it('reads config.json, then lets environment variables win', () => {
    writeFileSync(
      join(dir, 'config.json'),
      JSON.stringify({ serverUrl: 'https://rh.example.gn/', healthCheckSeconds: 30 }),
    );
    expect(loadConfig(dir, {}).serverUrl).toBe('https://rh.example.gn');
    expect(loadConfig(dir, {}).healthCheckSeconds).toBe(30);
    expect(loadConfig(dir, { WCS_RH_SERVER_URL: 'http://localhost:3000' }).serverUrl).toBe(
      'http://localhost:3000',
    );
  });

  it('refuses plain HTTP to a remote server', () => {
    expect(() => loadConfig(dir, { WCS_RH_SERVER_URL: 'http://rh.example.gn' })).toThrow(/HTTPS/);
  });

  it('ignores a damaged config file', () => {
    writeFileSync(join(dir, 'config.json'), '{ not json');
    expect(loadConfig(dir, {})).toEqual(DEFAULT_CONFIG);
  });
});

describe('SyncMonitor', () => {
  it('reports offline, pending and synced states, and syncs when the server answers', async () => {
    const db = openLocalDatabase(join(dir, 'x.db'), randomBytes(32));
    const store = new LocalStore(db);
    const user = sessionUser();
    let up = false;
    const run = vi.fn().mockResolvedValue(undefined);
    const monitor = new SyncMonitor(
      store,
      { run } as unknown as SyncEngine,
      async () => up,
      () => user,
    );
    await monitor.check();
    expect(monitor.status()).toEqual({
      state: 'offline',
      pending: 0,
      lastSyncAt: null,
      attention: [],
    });
    expect(run).not.toHaveBeenCalled();

    up = true;
    await monitor.check();
    expect(run).toHaveBeenCalledWith(user);
    expect(monitor.status().state).toBe('synced');

    store.enqueue({
      opId: 'op1',
      entity: 'employee',
      entityId: 'e1',
      kind: 'update',
      changes: { phone: { value: '620', base: null } },
      baseVersion: '1',
      hlc: '0',
      createdAt: '2026-12-01T08:00:00.000Z',
      userId: user.id,
    });
    expect(monitor.status()).toMatchObject({ state: 'pending', pending: 1 });

    store.markResult({ opId: 'op1', result: 'rejected', error: 'errors.forbidden' });
    expect(monitor.status().attention).toEqual([
      {
        opId: 'op1',
        result: 'rejected',
        label: 'e1',
        fields: ['phone'],
        error: 'errors.forbidden',
        createdAt: '2026-12-01T08:00:00.000Z',
      },
    ]);
    expect(store.acknowledge(user.id, 'op1')).toBe(true);
    expect(monitor.status().attention).toEqual([]);

    run.mockRejectedValueOnce(new Error('boom'));
    await monitor.check();
    expect(monitor.lastError).toBeInstanceOf(Error);
    db.close();
  });
});
