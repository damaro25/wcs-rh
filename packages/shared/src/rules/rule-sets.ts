import { z } from 'zod';

/**
 * Legal and collective-agreement rules are configuration, never code.
 * Every rule set is versioned with an effective date (valid_from) in the rule_set table.
 * Default values below are placeholders flagged "to be validated by WCS legal counsel" (Q9, Q10, Q13, Q21).
 */
export const RULE_DOMAINS = [
  'FIXED_TERM_CONTRACT',
  'TRIAL_PERIOD',
  'LEAVE_ACCRUAL',
  'OVERTIME',
  'DOCUMENT_EXPIRY',
] as const;
export type RuleDomain = (typeof RULE_DOMAINS)[number];

export const fixedTermContractRulesSchema = z.object({
  maxTotalMonths: z.number().int().positive(),
  maxRenewals: z.number().int().min(0),
  alertDaysBeforeEnd: z.array(z.number().int().positive()).nonempty(),
});

export const trialPeriodRulesSchema = z.object({
  byCategory: z.record(
    z.string(),
    z.object({ months: z.number().positive(), renewable: z.boolean() }),
  ),
  alertDaysBeforeEnd: z.array(z.number().int().positive()).nonempty(),
});

export const leaveAccrualRulesSchema = z.object({
  workingDaysPerMonth: z.number().positive(),
  seniorityBonus: z.array(
    z.object({ afterYears: z.number().int().positive(), extraDaysPerYear: z.number().positive() }),
  ),
  maxCarryOverDays: z.number().min(0),
  excludeRotationRestDays: z.boolean(),
});

export const overtimeRulesSchema = z.object({
  dailyThresholdHours: z.number().positive(),
  weeklyThresholdHours: z.number().positive(),
  ratesPercent: z.object({
    tier1: z.number().min(0),
    tier2: z.number().min(0),
    night: z.number().min(0),
    sunday: z.number().min(0),
    publicHoliday: z.number().min(0),
  }),
  lateToleranceMinutes: z.number().int().min(0),
});

export const documentExpiryRulesSchema = z.object({
  alertDaysBeforeExpiry: z.array(z.number().int().positive()).nonempty(),
});

export const RULE_SCHEMAS = {
  FIXED_TERM_CONTRACT: fixedTermContractRulesSchema,
  TRIAL_PERIOD: trialPeriodRulesSchema,
  LEAVE_ACCRUAL: leaveAccrualRulesSchema,
  OVERTIME: overtimeRulesSchema,
  DOCUMENT_EXPIRY: documentExpiryRulesSchema,
} as const satisfies Record<RuleDomain, z.ZodTypeAny>;

export type RuleParams<D extends RuleDomain> = z.infer<(typeof RULE_SCHEMAS)[D]>;

/** Placeholder values used by the seed. Every one must be confirmed by WCS legal counsel before go-live. */
export const DEFAULT_RULE_PARAMS: { [D in RuleDomain]: RuleParams<D> } = {
  FIXED_TERM_CONTRACT: { maxTotalMonths: 24, maxRenewals: 1, alertDaysBeforeEnd: [60, 30] },
  TRIAL_PERIOD: {
    byCategory: {
      WORKER: { months: 1, renewable: true },
      SUPERVISOR: { months: 2, renewable: true },
      MANAGER: { months: 3, renewable: true },
    },
    alertDaysBeforeEnd: [15],
  },
  LEAVE_ACCRUAL: {
    workingDaysPerMonth: 2.5,
    seniorityBonus: [{ afterYears: 5, extraDaysPerYear: 1 }],
    maxCarryOverDays: 30,
    excludeRotationRestDays: true,
  },
  OVERTIME: {
    dailyThresholdHours: 8,
    weeklyThresholdHours: 40,
    ratesPercent: { tier1: 30, tier2: 60, night: 50, sunday: 50, publicHoliday: 100 },
    lateToleranceMinutes: 15,
  },
  DOCUMENT_EXPIRY: { alertDaysBeforeExpiry: [90, 60, 30, 7] },
};

export function parseRuleParams<D extends RuleDomain>(domain: D, params: unknown): RuleParams<D> {
  return RULE_SCHEMAS[domain].parse(params) as RuleParams<D>;
}
