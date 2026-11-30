import { createHash } from 'node:crypto';

export const GENESIS_HASH = '0'.repeat(64);

export interface HashableAuditEntry {
  id: string;
  occurredAt: Date;
  actorId: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  siteId: string | null;
  before: unknown;
  after: unknown;
  meta: unknown;
}

/** Deterministic JSON: object keys sorted at every level, so the hash never depends on key order. */
export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  if (typeof value === 'bigint') return JSON.stringify(value.toString());
  return JSON.stringify(value);
}

/** hash = SHA-256(prevHash + canonical entry). Altering or removing any entry breaks every later hash. */
export function computeAuditHash(prevHash: string, entry: HashableAuditEntry): string {
  return createHash('sha256')
    .update(prevHash)
    .update(
      canonicalJson({
        id: entry.id,
        occurredAt: entry.occurredAt,
        actorId: entry.actorId,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId,
        siteId: entry.siteId,
        before: entry.before,
        after: entry.after,
        meta: entry.meta,
      }),
    )
    .digest('hex');
}
