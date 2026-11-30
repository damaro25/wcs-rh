import type { SyncChange, SyncOpResponse } from '@wcs-rh/shared';
import type { LocalDatabase } from './local-db';

export type OpStatus = 'pending' | 'sent' | 'rejected' | 'conflict';

export interface FieldChange {
  value: unknown;
  base: unknown;
}

export interface OutboxOp {
  opId: string;
  entity: string;
  entityId: string;
  kind: 'create' | 'update';
  changes: Record<string, FieldChange>;
  meta?: { effectiveDate?: string; reason?: string };
  baseVersion: string | null;
  hlc: string;
  createdAt: string;
  userId: string;
  status: OpStatus;
  attempts: number;
  lastError: string | null;
  response: SyncOpResponse | null;
}

export interface CachedRecord {
  id: string;
  siteId: string | null;
  rowVersion: string;
  data: Record<string, unknown>;
}

interface OutboxRow {
  op_id: string;
  entity: string;
  entity_id: string;
  op: 'create' | 'update';
  payload: string;
  base_version: string | null;
  hlc: string;
  created_at: string;
  user_id: string | null;
  status: OpStatus;
  attempts: number;
  last_error: string | null;
  response: string | null;
}

interface RecordRow {
  id: string;
  site_id: string | null;
  row_version: string;
  data: string;
}

/** Entity name used to keep the last movement history read online, for offline viewing. */
export const HISTORY_CACHE = 'employee_history';

/**
 * Data kept on the device. `records` holds the server's version of each row only; changes made
 * offline live in the outbox and are laid over the server version when read, so a rejected
 * change disappears by itself once the server has answered.
 */
export class LocalStore {
  constructor(readonly db: LocalDatabase) {}

  // -------------------------------------------------------------------------
  // Server records
  // -------------------------------------------------------------------------

  upsertRecords(changes: SyncChange[]): void {
    const upsert = this.db.prepare(
      `INSERT INTO records (entity, id, site_id, row_version, data, deleted)
       VALUES (@entity, @id, @siteId, @rowVersion, @data, @deleted)
       ON CONFLICT (entity, id) DO UPDATE SET site_id = excluded.site_id,
         row_version = excluded.row_version, data = excluded.data, deleted = excluded.deleted`,
    );
    this.db.transaction(() => {
      for (const c of changes) {
        upsert.run({
          entity: c.entity,
          id: c.id,
          siteId: c.siteId,
          rowVersion: c.rowVersion,
          data: JSON.stringify(c.data),
          deleted: c.deleted ? 1 : 0,
        });
      }
    })();
  }

  record(entity: string, id: string): CachedRecord | null {
    const row = this.db
      .prepare(
        'SELECT id, site_id, row_version, data FROM records WHERE entity = ? AND id = ? AND deleted = 0',
      )
      .get(entity, id) as RecordRow | undefined;
    return row ? toRecord(row) : null;
  }

  records(entity: string): CachedRecord[] {
    const rows = this.db
      .prepare(
        'SELECT id, site_id, row_version, data FROM records WHERE entity = ? AND deleted = 0',
      )
      .all(entity) as RecordRow[];
    return rows.map(toRecord);
  }

  putCached(entity: string, id: string, data: unknown): void {
    this.upsertRecords([
      {
        entity: entity as SyncChange['entity'],
        id,
        siteId: null,
        rowVersion: '0',
        deleted: false,
        data: { value: data },
      },
    ]);
  }

  cached<T>(entity: string, id: string): T | null {
    const record = this.record(entity, id);
    return record ? (record.data.value as T) : null;
  }

  /** Removes employee records the server no longer lets this user see. */
  pruneEmployees(keepIds: readonly string[]): number {
    const keep = new Set(keepIds);
    const stale = this.records('employee')
      .map((r) => r.id)
      .filter((id) => !keep.has(id));
    const remove = this.db.prepare('DELETE FROM records WHERE entity IN (?, ?) AND id = ?');
    this.db.transaction(() => stale.forEach((id) => remove.run('employee', HISTORY_CACHE, id)))();
    return stale.length;
  }

  clearRecords(): void {
    this.db.prepare('DELETE FROM records').run();
  }

  // -------------------------------------------------------------------------
  // Outbox
  // -------------------------------------------------------------------------

  enqueue(op: Omit<OutboxOp, 'status' | 'attempts' | 'lastError' | 'response'>): void {
    this.db
      .prepare(
        `INSERT INTO outbox (op_id, entity, entity_id, op, payload, base_version, hlc, created_at, user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        op.opId,
        op.entity,
        op.entityId,
        op.kind,
        JSON.stringify({ changes: op.changes, meta: op.meta }),
        op.baseVersion,
        op.hlc,
        op.createdAt,
        op.userId,
      );
  }

  /** Pending operations of one person, oldest first: the order they were made in. */
  pendingOps(userId: string, limit = 10_000): OutboxOp[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM outbox WHERE status = 'pending' AND user_id = ?
         ORDER BY created_at, hlc LIMIT ?`,
      )
      .all(userId, limit) as OutboxRow[];
    return rows.map(toOp);
  }

  /** Operations the server refused or sent to arbitration, so the person can be told. */
  attentionOps(userId: string): OutboxOp[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM outbox WHERE status IN ('rejected', 'conflict') AND user_id = ?
         ORDER BY created_at DESC LIMIT 100`,
      )
      .all(userId) as OutboxRow[];
    return rows.map(toOp);
  }

  markResult(response: SyncOpResponse): void {
    const status: OpStatus =
      response.result === 'rejected'
        ? 'rejected'
        : response.result === 'conflict'
          ? 'conflict'
          : 'sent';
    this.db
      .prepare(
        `UPDATE outbox SET status = ?, response = ?, last_error = ?, attempts = attempts + 1
         WHERE op_id = ?`,
      )
      .run(status, JSON.stringify(response), response.error ?? null, response.opId);
  }

  markAttempt(opIds: readonly string[], error: string): void {
    const update = this.db.prepare(
      'UPDATE outbox SET attempts = attempts + 1, last_error = ? WHERE op_id = ?',
    );
    this.db.transaction(() => opIds.forEach((id) => update.run(error, id)))();
  }

  /** The person has read the message about a refused change: it is kept, marked as seen. */
  acknowledge(userId: string, opId: string): boolean {
    const res = this.db
      .prepare(
        `UPDATE outbox SET status = 'sent', last_error = coalesce(last_error, 'acknowledged')
         WHERE op_id = ? AND user_id = ? AND status IN ('rejected', 'conflict')`,
      )
      .run(opId, userId);
    return res.changes > 0;
  }

  pendingCount(userId?: string): number {
    const row = (
      userId
        ? this.db
            .prepare(`SELECT count(*) AS n FROM outbox WHERE status = 'pending' AND user_id = ?`)
            .get(userId)
        : this.db.prepare(`SELECT count(*) AS n FROM outbox WHERE status = 'pending'`).get()
    ) as { n: number };
    return row.n;
  }

  /** Server record with the person's pending changes applied, or null when unknown. */
  employee(userId: string, id: string): CachedRecord | null {
    return overlay(
      this.record('employee', id),
      id,
      this.pendingOps(userId).filter((op) => op.entityId === id),
    );
  }

  /** Every employee record visible on this device, with pending changes applied. */
  employees(userId: string): CachedRecord[] {
    const pending = new Map<string, OutboxOp[]>();
    for (const op of this.pendingOps(userId)) {
      if (op.entity !== 'employee') continue;
      pending.set(op.entityId, [...(pending.get(op.entityId) ?? []), op]);
    }
    const out: CachedRecord[] = [];
    for (const record of this.records('employee')) {
      out.push(overlay(record, record.id, pending.get(record.id) ?? [])!);
      pending.delete(record.id);
    }
    // Records created on this device and not yet sent.
    for (const [id, ops] of pending) {
      const created = overlay(null, id, ops);
      if (created) out.push(created);
    }
    return out;
  }
}

/** Applies pending operations, in order, over the server version of a record. */
export function overlay(
  base: CachedRecord | null,
  id: string,
  ops: readonly OutboxOp[],
): CachedRecord | null {
  let current = base ? { ...base, data: { ...base.data } } : null;
  for (const op of ops) {
    const values = Object.fromEntries(Object.entries(op.changes).map(([k, c]) => [k, c.value]));
    if (op.kind === 'create') {
      current = {
        id,
        siteId: (values.siteId as string | undefined) ?? null,
        rowVersion: '0',
        data: { status: 'ACTIVE', exitDate: null, updatedAt: op.createdAt, ...values },
      };
    } else if (current) {
      current.data = { ...current.data, ...values, updatedAt: op.createdAt };
      if (typeof values.siteId === 'string') current.siteId = values.siteId;
    }
  }
  return current;
}

function toRecord(row: RecordRow): CachedRecord {
  return {
    id: row.id,
    siteId: row.site_id,
    rowVersion: row.row_version,
    data: JSON.parse(row.data) as Record<string, unknown>,
  };
}

function toOp(row: OutboxRow): OutboxOp {
  const payload = JSON.parse(row.payload) as Pick<OutboxOp, 'changes' | 'meta'>;
  return {
    opId: row.op_id,
    entity: row.entity,
    entityId: row.entity_id,
    kind: row.op,
    changes: payload.changes,
    ...(payload.meta ? { meta: payload.meta } : {}),
    baseVersion: row.base_version,
    hlc: row.hlc,
    createdAt: row.created_at,
    userId: row.user_id ?? '',
    status: row.status,
    attempts: row.attempts,
    lastError: row.last_error,
    response: row.response ? (JSON.parse(row.response) as SyncOpResponse) : null,
  };
}
