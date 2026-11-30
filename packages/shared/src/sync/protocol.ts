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
});
export type SyncOperation = z.infer<typeof syncOperationSchema>;

export const OP_RESULTS = ['applied', 'merged', 'conflict', 'rejected'] as const;
export type OpResult = (typeof OP_RESULTS)[number];

export function isSensitiveField(entity: string, field: string): boolean {
  return SENSITIVE_FIELDS[entity]?.includes(field) ?? false;
}
