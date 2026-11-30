import { z } from 'zod';

/**
 * Offline synchronisation protocol (see docs/architecture, section "Synchronisation hors ligne").
 * Version is checked by the server: an older desktop is asked to update before syncing.
 */
export const SYNC_PROTOCOL_VERSION = 1;
export const SYNC_PUSH_MAX_OPS = 200;
export const SYNC_PULL_PAGE_SIZE = 500;

/** Fields where a concurrent change is never auto-merged: the server keeps its value and opens a conflict. */
export const SENSITIVE_FIELDS: Readonly<Record<string, readonly string[]>> = {
  employee: ['siteId', 'status', 'population', 'baseSalaryEnc'],
  employment_contract: [
    'contractType',
    'startDate',
    'endDate',
    'trialEndDate',
    'status',
    'baseSalaryEnc',
  ],
  leave_request: ['startDate', 'endDate', 'status'],
};

export const syncOperationSchema = z.object({
  opId: z.string().uuid(),
  deviceId: z.string().uuid(),
  entity: z.string().min(1),
  rowId: z.string().uuid(),
  kind: z.enum(['create', 'update', 'delete']),
  /** Changed fields: new value and the value the client read before editing. */
  changes: z.record(z.string(), z.object({ value: z.unknown(), base: z.unknown() })),
  baseVersion: z.string().nullable(),
  /** Hybrid logical clock, encoded as "<wallMillis>:<counter>:<deviceId>". */
  hlc: z.string().regex(/^\d{13}:\d+:[0-9a-f-]{36}$/),
  /** Effective date and reason, required when the change is a movement (assignment fields). */
  meta: z
    .object({
      effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      reason: z.string().trim().min(3).max(500),
    })
    .partial()
    .optional(),
});
export type SyncOperation = z.infer<typeof syncOperationSchema>;

export const syncPushRequestSchema = z.object({
  protocolVersion: z.literal(SYNC_PROTOCOL_VERSION),
  deviceId: z.string().uuid(),
  ops: z.array(syncOperationSchema).min(1).max(SYNC_PUSH_MAX_OPS),
});
export type SyncPushRequest = z.infer<typeof syncPushRequestSchema>;

export interface SyncOpResponse {
  opId: string;
  result: OpResult;
  /** Server version of the row after the operation. */
  rowVersion?: string;
  /** Fields kept at the server value and sent to the conflict queue. */
  conflicts?: string[];
  /** Fields where the newer server value won over the offline change. */
  overridden?: string[];
  /** i18n key explaining a rejection. */
  error?: string;
}

export interface SyncPushResponse {
  results: SyncOpResponse[];
}

/** Entities sent to desktop devices for offline work (module 1: reference data and employee records). */
export const SYNC_ENTITIES = ['site', 'department', 'position', 'employee'] as const;
export type SyncEntity = (typeof SYNC_ENTITIES)[number];

export const syncPullQuerySchema = z.object({
  cursor: z.string().regex(/^\d+$/).default('0'),
  limit: z.coerce.number().int().min(1).max(SYNC_PULL_PAGE_SIZE).default(SYNC_PULL_PAGE_SIZE),
});

export interface SyncChange {
  entity: SyncEntity;
  id: string;
  rowVersion: string;
  siteId: string | null;
  deleted: boolean;
  data: Record<string, unknown>;
}

export interface SyncPullResponse {
  changes: SyncChange[];
  /** Pass back as `cursor` on the next call. */
  cursor: string;
  hasMore: boolean;
  serverTime: string;
}

/** Ids of every employee record the device may keep: anything else is removed locally. */
export interface SyncManifestResponse {
  employeeIds: string[];
  cursor: string;
}

export interface SyncConflictView {
  id: string;
  entity: string;
  rowId: string;
  rowLabel: string;
  field: string;
  localValue: unknown;
  baseValue: unknown;
  serverValue: unknown;
  meta: Record<string, unknown>;
  status: 'OPEN' | 'KEPT_SERVER' | 'APPLIED_LOCAL';
  detectedAt: string;
  submittedBy: string;
}

export const resolveConflictRequestSchema = z.object({ choice: z.enum(['server', 'local']) });
export type ResolveConflictRequest = z.infer<typeof resolveConflictRequestSchema>;

export const OP_RESULTS = ['applied', 'merged', 'conflict', 'rejected'] as const;
export type OpResult = (typeof OP_RESULTS)[number];

export function isSensitiveField(entity: string, field: string): boolean {
  return SENSITIVE_FIELDS[entity]?.includes(field) ?? false;
}
