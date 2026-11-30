import type { RuleParams } from '../rules/rule-sets';
import type { RuleViolation } from './schemas';

/** Calendar arithmetic on ISO dates (YYYY-MM-DD), in UTC, without time zones. */
export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Adds whole months, clamping to the end of the month (31 January + 1 month = 28 or 29 February).
 * A fractional part is counted as 30-day months.
 */
export function addMonths(iso: string, months: number): string {
  const whole = Math.trunc(months);
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const target = new Date(Date.UTC(y, m - 1 + whole, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  const base = target.toISOString().slice(0, 10);
  return addDays(base, Math.round((months - whole) * 30));
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Last day of a period of `months` starting on `start` (a 1-month trial from 1 March ends 31 March). */
export function periodEnd(start: string, months: number): string {
  return addDays(addMonths(start, months), -1);
}

/** Length of the period from `start` to `end` inclusive, in months, rounded to one decimal. */
export function durationMonths(start: string, end: string): number {
  const after = addDays(end, 1);
  let whole = 0;
  while (addMonths(start, whole + 1) <= after) whole += 1;
  const rest = daysBetween(addMonths(start, whole), after);
  return Math.round((whole + rest / 30) * 10) / 10;
}

export interface ChainContract {
  kind: 'INITIAL' | 'RENEWAL' | 'CONVERSION';
  startDate: string;
  endDate: string | null;
}

/**
 * Checks a CDD against the fixed-term rules (CT-03): number of renewals and total length of the
 * successive CDDs, the proposed one included. `chain` holds the earlier CDDs of the same employee.
 */
export function checkFixedTermContract(
  chain: readonly ChainContract[],
  proposed: { kind: 'INITIAL' | 'RENEWAL'; startDate: string; endDate: string },
  rules: RuleParams<'FIXED_TERM_CONTRACT'>,
): RuleViolation[] {
  const violations: RuleViolation[] = [];
  const all = [...chain, proposed];
  const renewals = all.filter((c) => c.kind === 'RENEWAL').length;
  if (renewals > rules.maxRenewals) {
    violations.push({ rule: 'maxRenewals', limit: rules.maxRenewals, actual: renewals });
  }
  const first = all.reduce((min, c) => (c.startDate < min ? c.startDate : min), proposed.startDate);
  const last = all.reduce(
    (max, c) => (c.endDate && c.endDate > max ? c.endDate : max),
    proposed.endDate,
  );
  const total = durationMonths(first, last);
  if (total > rules.maxTotalMonths) {
    violations.push({ rule: 'maxTotalMonths', limit: rules.maxTotalMonths, actual: total });
  }
  return violations;
}

/** Trial period rule of a job category; categories not listed fall back to the shortest one. */
export function trialRuleFor(
  rules: RuleParams<'TRIAL_PERIOD'>,
  category: string,
): { months: number; renewable: boolean } {
  const exact = rules.byCategory[category];
  if (exact) return exact;
  const all = Object.values(rules.byCategory);
  return all.reduce(
    (min, r) => (r.months < min.months ? r : min),
    all[0] ?? { months: 0, renewable: false },
  );
}

/** Checks a trial period, or its extension, against the rule of the job category (CT-03). */
export function checkTrialPeriod(
  months: number,
  category: string,
  rules: RuleParams<'TRIAL_PERIOD'>,
  extension?: { alreadyExtended: boolean },
): RuleViolation[] {
  const rule = trialRuleFor(rules, category);
  if (!extension) {
    return months > rule.months
      ? [{ rule: 'trialTooLong', limit: rule.months, actual: months }]
      : [];
  }
  if (!rule.renewable) return [{ rule: 'trialNotRenewable', limit: 0, actual: 1 }];
  if (extension.alreadyExtended) return [{ rule: 'trialAlreadyExtended', limit: 1, actual: 2 }];
  return [];
}
