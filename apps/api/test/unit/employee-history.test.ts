import { describe, expect, it } from 'vitest';
import { parseIsoDate, situationAt, todayUtc } from '../../src/employees/employee-history';

const m = (effective: string, recorded: string, changes: Record<string, string | null>) => ({
  effectiveDate: parseIsoDate(effective),
  createdAt: new Date(recorded),
  changes,
});

const hire = m('2024-01-01', '2024-01-01T08:00:00Z', {
  siteId: 'S1',
  departmentId: 'D1',
  positionId: 'P1',
  population: 'PERMANENT',
  managerId: null,
  status: 'ACTIVE',
});

describe('situationAt', () => {
  it('is empty before hiring', () => {
    expect(situationAt([hire], parseIsoDate('2023-12-31'))).toBeNull();
  });

  it('applies movements up to the date, inclusive', () => {
    const move = m('2024-06-01', '2024-06-01T08:00:00Z', { departmentId: 'D2', positionId: 'P2' });
    expect(situationAt([hire, move], parseIsoDate('2024-05-31'))?.departmentId).toBe('D1');
    expect(situationAt([hire, move], parseIsoDate('2024-06-01'))).toMatchObject({
      departmentId: 'D2',
      positionId: 'P2',
      siteId: 'S1',
    });
  });

  it('orders by effective date, not by recording date', () => {
    const june = m('2024-06-01', '2024-06-01T08:00:00Z', { positionId: 'P-JUNE' });
    const backdated = m('2024-03-01', '2024-09-01T08:00:00Z', { positionId: 'P-MARCH' });
    expect(situationAt([hire, june, backdated], parseIsoDate('2024-12-31'))?.positionId).toBe(
      'P-JUNE',
    );
    expect(situationAt([hire, june, backdated], parseIsoDate('2024-04-01'))?.positionId).toBe(
      'P-MARCH',
    );
  });

  it('uses recording order for two movements on the same day', () => {
    const first = m('2024-06-01', '2024-06-01T08:00:00Z', { managerId: 'A' });
    const second = m('2024-06-01', '2024-06-01T09:00:00Z', { managerId: 'B' });
    expect(situationAt([second, hire, first], parseIsoDate('2024-06-01'))?.managerId).toBe('B');
  });

  it('carries the status through exits', () => {
    const exit = m('2025-01-31', '2025-01-31T08:00:00Z', { status: 'EXITED' });
    expect(situationAt([hire, exit], parseIsoDate('2025-02-01'))?.status).toBe('EXITED');
    expect(situationAt([hire, exit], parseIsoDate('2025-01-30'))?.status).toBe('ACTIVE');
  });
});

describe('todayUtc', () => {
  it('drops the time of day', () => {
    expect(todayUtc(new Date('2026-11-30T23:59:00Z')).toISOString()).toBe(
      '2026-11-30T00:00:00.000Z',
    );
  });
});
