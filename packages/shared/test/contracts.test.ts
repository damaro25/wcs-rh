import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULE_PARAMS,
  addMonths,
  checkFixedTermContract,
  checkTrialPeriod,
  createContractRequestSchema,
  decisionRequestSchema,
  durationMonths,
  isMergeField,
  periodEnd,
  trialRuleFor,
} from '../src';

const CDD = DEFAULT_RULE_PARAMS.FIXED_TERM_CONTRACT; // 24 months, 1 renewal
const TRIAL = DEFAULT_RULE_PARAMS.TRIAL_PERIOD;

describe('calendar arithmetic', () => {
  it('adds months and clamps to the end of the month', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-11-15', 3)).toBe('2027-02-15');
    expect(addMonths('2026-03-01', 1.5)).toBe('2026-04-16');
  });

  it('computes period ends and durations inclusively', () => {
    expect(periodEnd('2026-03-01', 1)).toBe('2026-03-31');
    expect(durationMonths('2026-03-01', '2026-03-31')).toBe(1);
    expect(durationMonths('2026-01-01', '2027-12-31')).toBe(24);
    expect(durationMonths('2026-01-01', '2026-01-15')).toBe(0.5);
  });
});

describe('fixed-term contract rules', () => {
  it('accepts a first CDD and one renewal within 24 months', () => {
    expect(
      checkFixedTermContract(
        [],
        { kind: 'INITIAL', startDate: '2026-01-01', endDate: '2026-12-31' },
        CDD,
      ),
    ).toEqual([]);
    expect(
      checkFixedTermContract(
        [{ kind: 'INITIAL', startDate: '2026-01-01', endDate: '2026-12-31' }],
        { kind: 'RENEWAL', startDate: '2027-01-01', endDate: '2027-12-31' },
        CDD,
      ),
    ).toEqual([]);
  });

  it('flags a second renewal and a chain longer than the maximum', () => {
    const chain = [
      { kind: 'INITIAL' as const, startDate: '2026-01-01', endDate: '2026-12-31' },
      { kind: 'RENEWAL' as const, startDate: '2027-01-01', endDate: '2027-06-30' },
    ];
    expect(
      checkFixedTermContract(
        chain,
        { kind: 'RENEWAL', startDate: '2027-07-01', endDate: '2028-06-30' },
        CDD,
      ),
    ).toEqual([
      { rule: 'maxRenewals', limit: 1, actual: 2 },
      { rule: 'maxTotalMonths', limit: 24, actual: 30 },
    ]);
  });
});

describe('trial period rules', () => {
  it('uses the job category, with the shortest rule for unknown categories', () => {
    expect(trialRuleFor(TRIAL, 'MANAGER').months).toBe(3);
    expect(trialRuleFor(TRIAL, 'UNKNOWN').months).toBe(1);
    expect(checkTrialPeriod(3, 'MANAGER', TRIAL)).toEqual([]);
    expect(checkTrialPeriod(2, 'WORKER', TRIAL)).toEqual([
      { rule: 'trialTooLong', limit: 1, actual: 2 },
    ]);
  });

  it('allows one extension when the rule says the trial is renewable', () => {
    expect(checkTrialPeriod(1, 'WORKER', TRIAL, { alreadyExtended: false })).toEqual([]);
    expect(checkTrialPeriod(1, 'WORKER', TRIAL, { alreadyExtended: true })[0]!.rule).toBe(
      'trialAlreadyExtended',
    );
    const strict = { ...TRIAL, byCategory: { WORKER: { months: 1, renewable: false } } };
    expect(checkTrialPeriod(1, 'WORKER', strict, { alreadyExtended: false })[0]!.rule).toBe(
      'trialNotRenewable',
    );
  });
});

describe('contract request schemas', () => {
  const base = {
    employeeId: '0190a000-0000-7000-8000-000000000001',
    startDate: '2026-12-01',
    baseSalary: { amount: 5_000_000, currency: 'GNF' as const },
  };

  it('requires an end date for a CDD and forbids one for a CDI', () => {
    expect(
      createContractRequestSchema.safeParse({ ...base, type: 'CDD' }).error?.issues[0]?.message,
    ).toBe('contracts.errors.endDateRequired');
    expect(
      createContractRequestSchema.safeParse({ ...base, type: 'CDI', endDate: '2027-01-01' }).error
        ?.issues[0]?.message,
    ).toBe('contracts.errors.endDateForbidden');
    expect(
      createContractRequestSchema.safeParse({ ...base, type: 'CDD', endDate: '2026-11-01' }).error
        ?.issues[0]?.message,
    ).toBe('contracts.errors.endBeforeStart');
    expect(createContractRequestSchema.safeParse({ ...base, type: 'CDI' }).success).toBe(true);
  });

  it('asks for a note when a CDD is not renewed', () => {
    expect(decisionRequestSchema.safeParse({ decision: 'NOT_RENEW' }).success).toBe(false);
    expect(
      decisionRequestSchema.safeParse({ decision: 'NOT_RENEW', note: 'Fin de chantier' }).success,
    ).toBe(true);
    expect(
      decisionRequestSchema.safeParse({ decision: 'RENEW', newEndDate: '2027-06-30' }).success,
    ).toBe(true);
  });

  it('knows the merge fields', () => {
    expect(isMergeField('employee.lastName')).toBe(true);
    expect(isMergeField('employee.salary')).toBe(false);
  });
});
