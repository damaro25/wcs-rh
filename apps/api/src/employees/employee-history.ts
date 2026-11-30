import type { AssignmentField, EmployeeStatus, Population } from '@wcs-rh/shared';

export type MovementChanges = Partial<Record<AssignmentField | 'status', string | null>>;

export interface ReplayableMovement {
  effectiveDate: Date;
  createdAt: Date;
  changes: MovementChanges;
}

export interface Assignment {
  siteId: string;
  departmentId: string | null;
  positionId: string | null;
  population: Population;
  managerId: string | null;
  status: EmployeeStatus;
}

/**
 * Rebuilds the situation at `date` (inclusive) by replaying movements in effective-date order,
 * then in recording order for the same day. Returns null before the hiring date.
 * Replaying (rather than storing snapshots) keeps back-dated movements exact.
 */
export function situationAt(
  movements: readonly ReplayableMovement[],
  date: Date,
): Assignment | null {
  const sorted = [...movements].sort(
    (a, b) =>
      a.effectiveDate.getTime() - b.effectiveDate.getTime() ||
      a.createdAt.getTime() - b.createdAt.getTime(),
  );
  let state: Partial<Assignment> | null = null;
  for (const m of sorted) {
    if (m.effectiveDate.getTime() > date.getTime()) break;
    state = { ...(state ?? {}), ...(m.changes as Partial<Assignment>) };
  }
  if (!state || !state.siteId || !state.population) return null;
  return {
    siteId: state.siteId,
    departmentId: state.departmentId ?? null,
    positionId: state.positionId ?? null,
    population: state.population,
    managerId: state.managerId ?? null,
    status: state.status ?? 'ACTIVE',
  };
}

/** Today's date at 00:00 UTC, the reference for "current" situations. */
export function todayUtc(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export function parseIsoDate(value: string): Date {
  return new Date(`${value}T00:00:00Z`);
}

export function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}
