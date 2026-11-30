import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  type ConversionView,
  type ConversionsQuery,
  type Decision,
  type DeadlineView,
  type DeadlinesQuery,
  type Locale,
  I18N_RESOURCES,
  addDays,
  daysBetween,
  formatDate,
  trialRuleFor,
} from '@wcs-rh/shared';
import ExcelJS from 'exceljs';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth-user';
import { toIsoDate } from '../employees/employee-history';
import { actorOf } from '../employees/employees.service';
import { PrismaService } from '../prisma/prisma.service';
import { ScopeService } from '../rbac/scope.service';
import { ContractsService } from './contracts.service';
import { contractNumber } from './merge-values';
import { RulesService } from './rules.service';

/** Most deadlines listed at once; beyond that, filter by site. */
const MAX_DEADLINES = 2_000;

/** Trial and contract ends to decide on, and the conversion report (CT-04, CT-05). */
@Injectable()
export class DeadlinesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly rules: RulesService,
    private readonly contracts: ContractsService,
    private readonly audit: AuditService,
  ) {}

  async deadlines(
    user: AuthUser,
    query: DeadlinesQuery,
    today = toIsoDate(new Date()),
  ): Promise<DeadlineView[]> {
    const employeeWhere = await this.scope.employeeWhere(user);
    const horizon = new Date(addDays(today, query.horizonDays));
    // Overdue items stay listed until someone decides, however old they are.
    const lower = query.includeOverdue ? undefined : new Date(today);
    const dateRange = { lte: horizon, ...(lower ? { gte: lower } : {}) };
    const employee: Prisma.EmployeeWhereInput = {
      AND: [employeeWhere, { status: 'ACTIVE' }, query.siteId ? { siteId: query.siteId } : {}],
    };
    const kinds = query.kind ? [query.kind] : (['TRIAL_END', 'CONTRACT_END'] as const);

    const rows = await this.prisma.employmentContract.findMany({
      where: {
        status: 'SIGNED',
        employee,
        OR: [
          ...(kinds.includes('TRIAL_END') ? [{ trialEndDate: dateRange }] : []),
          ...(kinds.includes('CONTRACT_END')
            ? [{ endDate: dateRange, type: { not: 'CDI' as const } }]
            : []),
        ],
      },
      include: {
        decisions: { orderBy: { decidedAt: 'desc' } },
        employee: {
          select: {
            id: true,
            employeeNumber: true,
            lastName: true,
            firstNames: true,
            site: { select: { code: true } },
            contracts: {
              where: { status: { not: 'CANCELLED' } },
              select: {
                id: true,
                type: true,
                kind: true,
                startDate: true,
                previousContractId: true,
              },
            },
          },
        },
      },
      take: MAX_DEADLINES,
    });

    const fixedTerm = await this.rules.ruleAt('FIXED_TERM_CONTRACT', today).catch(() => null);
    const trial = await this.rules.ruleAt('TRIAL_PERIOD', today).catch(() => null);
    const endAlert = Math.max(...(fixedTerm?.params.alertDaysBeforeEnd ?? [30]));
    const trialAlert = Math.max(...(trial?.params.alertDaysBeforeEnd ?? [15]));

    const out: DeadlineView[] = [];
    for (const c of rows) {
      const e = c.employee;
      const base = {
        contractId: c.id,
        contractNumber: contractNumber(e.employeeNumber, c.sequence),
        contractType: c.type,
        employee: {
          id: e.id,
          employeeNumber: e.employeeNumber,
          name: `${e.lastName.toUpperCase()} ${e.firstNames}`,
          siteCode: e.site.code,
        },
      };
      const inRange = (d: Date) => d <= horizon && (!lower || d >= lower);

      if (kinds.includes('TRIAL_END') && c.trialEndDate && inRange(c.trialEndDate)) {
        const last = c.decisions.find((d) => d.deadline === 'TRIAL_END');
        if (!last || last.decision === 'EXTEND_TRIAL') {
          const due = toIsoDate(c.trialEndDate);
          const daysLeft = daysBetween(today, due);
          const renewable = trial
            ? trialRuleFor(trial.params, c.positionCategory ?? 'WORKER').renewable
            : false;
          const allowed: Decision[] = ['CONFIRM', 'END_TRIAL'];
          if (renewable && !c.trialExtended) allowed.splice(1, 0, 'EXTEND_TRIAL');
          out.push({
            ...base,
            kind: 'TRIAL_END',
            dueDate: due,
            daysLeft,
            alert: daysLeft <= trialAlert,
            overdue: daysLeft < 0,
            renewals: null,
            allowed,
          });
        }
      }

      if (kinds.includes('CONTRACT_END') && c.endDate && c.type !== 'CDI' && inRange(c.endDate)) {
        const ends = c.decisions.filter((d) => d.deadline === 'CONTRACT_END');
        // A later contract signed or prepared without a recorded decision also settles the end.
        const followed = e.contracts.some((o) => o.previousContractId === c.id);
        if (!followed && !(await this.contracts.endIsDecided(this.prisma, ends))) {
          const due = toIsoDate(c.endDate);
          const daysLeft = daysBetween(today, due);
          const chain = e.contracts
            .filter((o) => o.startDate <= c.startDate)
            .sort((a, b) => a.startDate.getTime() - b.startDate.getTime());
          let start = 0;
          chain.forEach((o, i) => {
            if (o.type !== 'CDD') start = i + 1;
          });
          const used = chain.slice(start).filter((o) => o.kind === 'RENEWAL').length;
          const allowed: Decision[] = ['RENEW', 'CONVERT', 'NOT_RENEW'];
          out.push({
            ...base,
            kind: 'CONTRACT_END',
            dueDate: due,
            daysLeft,
            alert: daysLeft <= endAlert,
            overdue: daysLeft < 0,
            renewals:
              c.type === 'CDD' && fixedTerm ? { used, max: fixedTerm.params.maxRenewals } : null,
            allowed,
          });
        }
      }
    }
    return out.sort(
      (a, b) =>
        a.dueDate.localeCompare(b.dueDate) || a.employee.name.localeCompare(b.employee.name),
    );
  }

  /** Contracts converted to CDI over a period (CT-05). */
  async conversions(user: AuthUser, query: ConversionsQuery): Promise<ConversionView[]> {
    const employeeWhere = await this.scope.employeeWhere(user);
    const rows = await this.prisma.employmentContract.findMany({
      where: {
        kind: 'CONVERSION',
        status: { not: 'CANCELLED' },
        startDate: { gte: new Date(query.from), lte: new Date(query.to) },
        employee: { AND: [employeeWhere, query.siteId ? { siteId: query.siteId } : {}] },
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeNumber: true,
            lastName: true,
            firstNames: true,
            site: { select: { code: true } },
          },
        },
      },
      orderBy: { startDate: 'asc' },
    });
    const previousIds = rows
      .map((r) => r.previousContractId)
      .filter((v): v is string => v !== null);
    const previous = await this.prisma.employmentContract.findMany({
      where: { id: { in: previousIds } },
      select: { id: true, type: true },
    });
    const typeOf = new Map(previous.map((p) => [p.id, p.type]));
    return rows.map((r) => ({
      contractId: r.id,
      contractNumber: contractNumber(r.employee.employeeNumber, r.sequence),
      employee: {
        id: r.employee.id,
        employeeNumber: r.employee.employeeNumber,
        name: `${r.employee.lastName.toUpperCase()} ${r.employee.firstNames}`,
      },
      siteCode: r.employee.site.code,
      fromType: (r.previousContractId ? typeOf.get(r.previousContractId) : undefined) ?? 'CDD',
      startDate: toIsoDate(r.startDate),
      status: r.status,
    }));
  }

  async exportConversions(
    user: AuthUser,
    query: ConversionsQuery,
    locale: Locale,
  ): Promise<Buffer> {
    const rows = await this.conversions(user, query);
    const t = I18N_RESOURCES[locale].translation as unknown as {
      contracts: {
        conversions: Record<string, string>;
        types: Record<string, string>;
        statuses: Record<string, string>;
      };
    };
    const labels = t.contracts.conversions;
    const book = new ExcelJS.Workbook();
    book.creator = 'WCS-RH';
    const sheet = book.addWorksheet(labels.sheet ?? 'Conversions');
    sheet.columns = [
      { header: labels.employeeNumber, key: 'employeeNumber', width: 14 },
      { header: labels.name, key: 'name', width: 32 },
      { header: labels.site, key: 'site', width: 10 },
      { header: labels.contract, key: 'contract', width: 18 },
      { header: labels.fromType, key: 'fromType', width: 26 },
      { header: labels.startDate, key: 'startDate', width: 14 },
      { header: labels.status, key: 'status', width: 20 },
    ];
    sheet.getRow(1).font = { bold: true };
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    for (const r of rows) {
      sheet.addRow({
        employeeNumber: r.employee.employeeNumber,
        name: r.employee.name,
        site: r.siteCode,
        contract: r.contractNumber,
        fromType: t.contracts.types[r.fromType] ?? r.fromType,
        startDate: formatDate(r.startDate),
        status: t.contracts.statuses[r.status] ?? r.status,
      });
    }
    await this.audit.record({
      actor: actorOf(user),
      action: 'contract.conversions.export',
      entity: 'employment_contract',
      meta: { from: query.from, to: query.to, siteId: query.siteId ?? null, rows: rows.length },
    });
    return Buffer.from(await book.xlsx.writeBuffer());
  }
}
