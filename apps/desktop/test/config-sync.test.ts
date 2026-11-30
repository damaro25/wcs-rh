import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, loadConfig } from '../src/main/config';
import { openLocalDatabase } from '../src/main/local-db';
import { SyncMonitor } from '../src/main/sync-monitor';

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
  it('reports offline, pending and synced states', async () => {
    const db = openLocalDatabase(join(dir, 'x.db'), randomBytes(32));
    let up = false;
    const monitor = new SyncMonitor(
      db,
      async () => up,
      () => new Date('2026-12-01T08:00:00Z'),
    );
    await monitor.check();
    expect(monitor.status()).toEqual({ state: 'offline', pending: 0, lastSyncAt: null });

    up = true;
    await monitor.check();
    expect(monitor.status()).toEqual({
      state: 'synced',
      pending: 0,
      lastSyncAt: '2026-12-01T08:00:00.000Z',
    });

    db.prepare(
      `INSERT INTO outbox (op_id, entity, entity_id, op, payload, hlc, created_at) VALUES ('op1', 'employee', 'e1', 'update', '{}', '0', 'now')`,
    ).run();
    await monitor.check();
    expect(monitor.status().state).toBe('pending');
    expect(monitor.status().pending).toBe(1);
    db.close();
  });
});
