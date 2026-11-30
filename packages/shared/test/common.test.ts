import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULE_PARAMS,
  RULE_DOMAINS,
  changePasswordRequestSchema,
  formatDate,
  formatMoney,
  isSensitiveField,
  isUuidV7,
  newId,
  parseRuleParams,
} from '../src';

describe('ids', () => {
  it('generates time-ordered UUID v7', () => {
    const a = newId();
    const b = newId();
    expect(isUuidV7(a)).toBe(true);
    expect(a < b).toBe(true);
  });
});

describe('formatting', () => {
  it('formats dates as dd/mm/yyyy', () => {
    expect(formatDate('2027-03-08T00:00:00Z')).toBe('08/03/2027');
  });

  it('formats GNF without decimals and USD with two', () => {
    expect(formatMoney(1500000, 'GNF', 'en')).not.toMatch(/\.\d/);
    expect(formatMoney(1234.5, 'USD', 'en')).toContain('1,234.50');
  });
});

describe('password policy', () => {
  it('rejects short, letter-only or unchanged passwords', () => {
    expect(
      changePasswordRequestSchema.safeParse({ currentPassword: 'x', newPassword: 'short1' })
        .success,
    ).toBe(false);
    expect(
      changePasswordRequestSchema.safeParse({ currentPassword: 'x', newPassword: 'onlyletters' })
        .success,
    ).toBe(false);
    expect(
      changePasswordRequestSchema.safeParse({
        currentPassword: 'Same12345678',
        newPassword: 'Same12345678',
      }).success,
    ).toBe(false);
    expect(
      changePasswordRequestSchema.safeParse({ currentPassword: 'old', newPassword: 'Simandou2027' })
        .success,
    ).toBe(true);
  });
});

describe('rule sets', () => {
  it.each(RULE_DOMAINS)('default %s parameters satisfy their schema', (domain) => {
    expect(() => parseRuleParams(domain, DEFAULT_RULE_PARAMS[domain])).not.toThrow();
  });
});

describe('sync', () => {
  it('flags contract and salary fields as sensitive', () => {
    expect(isSensitiveField('employment_contract', 'endDate')).toBe(true);
    expect(isSensitiveField('employee', 'phone')).toBe(false);
  });
});
