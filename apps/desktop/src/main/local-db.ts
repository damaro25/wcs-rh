import { randomBytes } from 'node:crypto';
import Database from 'better-sqlite3-multiple-ciphers';
import type { SecretStore } from './secret-store';

export type LocalDatabase = Database.Database;

const DB_KEY_SECRET = 'local-db-key';

/**
 * Local schema migrations, applied in order and recorded in `schema_migrations`.
 * Never edit a released migration: add a new one.
 */
export const LOCAL_MIGRATIONS: ReadonlyArray<{ version: number; name: string; sql: string }> = [
  {
    version: 1,
    name: 'init',
    sql: `
      CREATE TABLE meta (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      -- Operations made on this device, waiting to be sent to the server (sync protocol v1).
      CREATE TABLE outbox (
        op_id       TEXT PRIMARY KEY,           -- UUID v7, idempotency key on the server
        entity      TEXT NOT NULL,
        entity_id   TEXT NOT NULL,
        op          TEXT NOT NULL CHECK (op IN ('create', 'update', 'delete')),
        payload     TEXT NOT NULL,              -- JSON: changed fields only
        base_version TEXT,                      -- server row_version the change was made on
        hlc         TEXT NOT NULL,              -- hybrid logical clock timestamp
        created_at  TEXT NOT NULL,
        attempts    INTEGER NOT NULL DEFAULT 0,
        last_error  TEXT,
        status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'rejected', 'conflict'))
      );
      CREATE INDEX outbox_status_idx ON outbox (status, created_at);

      -- Server data cached for offline use, one row per record, keyed by entity and id.
      CREATE TABLE records (
        entity      TEXT NOT NULL,
        id          TEXT NOT NULL,
        site_id     TEXT,
        row_version TEXT NOT NULL,
        data        TEXT NOT NULL,
        deleted     INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (entity, id)
      );
      CREATE INDEX records_site_idx ON records (entity, site_id);

      -- Conflicts on sensitive fields waiting for a human decision.
      CREATE TABLE conflicts (
        id          TEXT PRIMARY KEY,
        op_id       TEXT NOT NULL REFERENCES outbox (op_id),
        entity      TEXT NOT NULL,
        entity_id   TEXT NOT NULL,
        field       TEXT NOT NULL,
        local_value TEXT,
        server_value TEXT,
        detected_at TEXT NOT NULL,
        resolved_at TEXT
      );
    `,
  },
  {
    version: 2,
    name: 'outbox_owner',
    sql: `
      -- Operations are sent only with the session of the person who made them.
      ALTER TABLE outbox ADD COLUMN user_id TEXT;
      -- Server answer for the operation (result, conflicts, error key).
      ALTER TABLE outbox ADD COLUMN response TEXT;
      CREATE INDEX outbox_entity_idx ON outbox (entity, entity_id, status);
    `,
  },
];

export function openLocalDatabase(file: string, key: Buffer): LocalDatabase {
  const db = new Database(file);
  // SQLCipher 4 format, keyed with a raw 256-bit key (no passphrase derivation needed).
  db.pragma(`cipher='sqlcipher'`);
  db.pragma(`legacy=4`);
  db.pragma(`key="x'${key.toString('hex')}'"`);
  // Fails here, not later, if the key is wrong or the file is damaged.
  db.prepare('SELECT count(*) FROM sqlite_master').get();
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  migrate(db);
  return db;
}

export function migrate(db: LocalDatabase): number[] {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)`);
  const applied = new Set(
    (db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>).map(
      (r) => r.version,
    ),
  );
  const done: number[] = [];
  for (const m of LOCAL_MIGRATIONS) {
    if (applied.has(m.version)) continue;
    db.transaction(() => {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        m.version,
        m.name,
        new Date().toISOString(),
      );
    })();
    done.push(m.version);
  }
  return done;
}

/** Returns the database key, creating and storing it (OS-encrypted) on first launch. */
export function loadOrCreateDbKey(secrets: SecretStore): Buffer {
  const stored = secrets.get(DB_KEY_SECRET);
  if (stored) return Buffer.from(stored, 'hex');
  const key = randomBytes(32);
  secrets.set(DB_KEY_SECRET, key.toString('hex'));
  return key;
}

export function getMeta(db: LocalDatabase, key: string): string | null {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as
    { value: string } | undefined;
  return row?.value ?? null;
}

export function setMeta(db: LocalDatabase, key: string, value: string): void {
  db.prepare(
    'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
  ).run(key, value);
}

export function pendingOperationCount(db: LocalDatabase): number {
  const row = db.prepare(`SELECT count(*) AS n FROM outbox WHERE status = 'pending'`).get() as {
    n: number;
  };
  return row.n;
}
