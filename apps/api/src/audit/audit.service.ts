import { Injectable } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { newId } from '@wcs-rh/shared';
import { PrismaService } from '../prisma/prisma.service';
import { GENESIS_HASH, computeAuditHash } from './audit-hash';

export interface AuditActor {
  id: string | null;
  login: string | null;
  role: Role | null;
}

export interface AuditEntryInput {
  actor: AuditActor;
  action: string;
  entity: string;
  entityId?: string | null;
  siteId?: string | null;
  before?: unknown;
  after?: unknown;
  meta?: Record<string, unknown>;
  ip?: string | null;
}

type Tx = Prisma.TransactionClient;

/** Arbitrary constant used to serialise writers of the hash chain. */
const AUDIT_CHAIN_LOCK = 734_221_001;

/** Fields that must never be written in clear to the audit trail. */
const REDACTED_FIELDS = new Set([
  'passwordHash',
  'idNumberEnc',
  'baseSalaryEnc',
  'tokenHash',
  'password',
  'temporaryPassword',
]);

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Appends an entry. Pass `tx` to make the entry part of the business transaction:
   * either both the change and its audit entry are stored, or neither is.
   */
  async record(input: AuditEntryInput, tx?: Tx): Promise<void> {
    if (tx) {
      await this.append(tx, input);
      return;
    }
    await this.prisma.$transaction((t) => this.append(t, input));
  }

  private async append(tx: Tx, input: AuditEntryInput): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${AUDIT_CHAIN_LOCK})`;
    const last = await tx.auditLog.findFirst({ orderBy: { seq: 'desc' }, select: { hash: true } });
    const prevHash = last?.hash ?? GENESIS_HASH;
    const entry = {
      id: newId(),
      occurredAt: new Date(),
      actorId: input.actor.id,
      action: input.action,
      entity: input.entity,
      entityId: input.entityId ?? null,
      siteId: input.siteId ?? null,
      before: sanitize(input.before),
      after: sanitize(input.after),
      meta: sanitize(input.meta),
    };
    await tx.auditLog.create({
      data: {
        ...entry,
        actorLogin: input.actor.login,
        actorRole: input.actor.role,
        before: toJson(entry.before),
        after: toJson(entry.after),
        meta: toJson(entry.meta),
        ip: input.ip ?? null,
        prevHash,
        hash: computeAuditHash(prevHash, entry),
      },
    });
  }

  /** Recomputes the whole chain. Returns the first broken sequence number, or null when intact. */
  async verifyChain(batchSize = 1000): Promise<{ checked: number; brokenAtSeq: string | null }> {
    let prevHash = GENESIS_HASH;
    let cursor: bigint | undefined;
    let checked = 0;
    for (;;) {
      const rows = await this.prisma.auditLog.findMany({
        where: cursor === undefined ? {} : { seq: { gt: cursor } },
        orderBy: { seq: 'asc' },
        take: batchSize,
      });
      if (rows.length === 0) return { checked, brokenAtSeq: null };
      for (const row of rows) {
        const expected = computeAuditHash(prevHash, {
          id: row.id,
          occurredAt: row.occurredAt,
          actorId: row.actorId,
          action: row.action,
          entity: row.entity,
          entityId: row.entityId,
          siteId: row.siteId,
          before: row.before,
          after: row.after,
          meta: row.meta,
        });
        if (row.prevHash !== prevHash || row.hash !== expected) {
          return { checked, brokenAtSeq: row.seq.toString() };
        }
        prevHash = row.hash;
        checked += 1;
        cursor = row.seq;
      }
    }
  }
}

function sanitize(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Uint8Array) return '[binary]';
  if (Array.isArray(value)) return value.map(sanitize);
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, REDACTED_FIELDS.has(k) ? '[redacted]' : sanitize(v)]),
    );
  }
  return value;
}

function toJson(value: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  return value === null ? Prisma.JsonNull : (value as Prisma.InputJsonValue);
}
