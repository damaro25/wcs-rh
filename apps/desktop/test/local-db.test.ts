import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LOCAL_MIGRATIONS,
  getMeta,
  loadOrCreateDbKey,
  migrate,
  openLocalDatabase,
  pendingOperationCount,
  setMeta,
} from '../src/main/local-db';
import { SecretStore } from '../src/main/secret-store';
import { fakeCipher } from './fakes';

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'wcs-rh-desktop-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

describe('local encrypted database', () => {
  it('creates the schema and records migrations once', () => {
    const file = join(tempDir(), 'test.db');
    const db = openLocalDatabase(file, randomBytes(32));
    const versions = db.prepare('SELECT version FROM schema_migrations').all();
    expect(versions).toHaveLength(LOCAL_MIGRATIONS.length);
    expect(migrate(db)).toEqual([]);
    db.close();
  });

  it('stores nothing readable in clear text', () => {
    const file = join(tempDir(), 'test.db');
    const db = openLocalDatabase(file, randomBytes(32));
    setMeta(db, 'marker', 'SALAIRE-CONFIDENTIEL-123');
    db.close();
    const raw = readFileSync(file);
    expect(raw.includes(Buffer.from('SQLite format 3'))).toBe(false);
    expect(raw.includes(Buffer.from('SALAIRE-CONFIDENTIEL-123'))).toBe(false);
  });

  it('refuses to open with the wrong key', () => {
    const file = join(tempDir(), 'test.db');
    openLocalDatabase(file, randomBytes(32)).close();
    expect(() => openLocalDatabase(file, randomBytes(32))).toThrow();
  });

  it('reopens with the same key and keeps data', () => {
    const file = join(tempDir(), 'test.db');
    const key = randomBytes(32);
    const db = openLocalDatabase(file, key);
    setMeta(db, 'device_id', 'abc');
    setMeta(db, 'device_id', 'def');
    db.close();
    const again = openLocalDatabase(file, key);
    expect(getMeta(again, 'device_id')).toBe('def');
    again.close();
  });

  it('counts pending operations only', () => {
    const db = openLocalDatabase(join(tempDir(), 'test.db'), randomBytes(32));
    const insert = db.prepare(
      `INSERT INTO outbox (op_id, entity, entity_id, op, payload, hlc, created_at, status) VALUES (?, 'employee', 'e1', 'update', '{}', '0', ?, ?)`,
    );
    insert.run('op1', new Date().toISOString(), 'pending');
    insert.run('op2', new Date().toISOString(), 'pending');
    insert.run('op3', new Date().toISOString(), 'sent');
    expect(pendingOperationCount(db)).toBe(2);
    expect(() => insert.run('op4', new Date().toISOString(), 'bogus')).toThrow();
    db.close();
  });

  it('creates the database key once and stores it encrypted', () => {
    const dir = tempDir();
    const secrets = new SecretStore(fakeCipher(), (name) => join(dir, `${name}.bin`));
    const key = loadOrCreateDbKey(secrets);
    expect(key).toHaveLength(32);
    expect(loadOrCreateDbKey(secrets).equals(key)).toBe(true);
    expect(readFileSync(join(dir, 'local-db-key.bin')).toString('utf8')).not.toContain(
      key.toString('hex'),
    );
  });
});
