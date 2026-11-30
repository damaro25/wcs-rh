import { describe, expect, it } from 'vitest';
import { GENESIS_HASH, canonicalJson, computeAuditHash } from '../../src/audit/audit-hash';

const entry = {
  id: '01930000-0000-7000-8000-000000000001',
  occurredAt: new Date('2026-12-01T08:00:00Z'),
  actorId: null,
  action: 'LOGIN',
  entity: 'user_account',
  entityId: 'abc',
  siteId: null,
  before: null,
  after: { b: 1, a: { d: 2, c: 3 } },
  meta: null,
};

describe('audit hash chain', () => {
  it('serialises objects independently of key order', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(
      canonicalJson({ a: { c: 3, d: 2 }, b: 1 }),
    );
  });

  it('is deterministic', () => {
    expect(computeAuditHash(GENESIS_HASH, entry)).toBe(
      computeAuditHash(GENESIS_HASH, { ...entry }),
    );
  });

  it('changes when any field or the previous hash changes', () => {
    const base = computeAuditHash(GENESIS_HASH, entry);
    expect(computeAuditHash(GENESIS_HASH, { ...entry, action: 'LOGOUT' })).not.toBe(base);
    expect(computeAuditHash(GENESIS_HASH, { ...entry, after: { a: 1 } })).not.toBe(base);
    expect(computeAuditHash('f'.repeat(64), entry)).not.toBe(base);
  });
});
