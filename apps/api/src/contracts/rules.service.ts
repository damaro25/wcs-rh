import { Injectable } from '@nestjs/common';
import { Prisma, RuleDomain, RuleSet } from '@prisma/client';
import {
  type ContractRuleDomain,
  type CreateRuleSetRequest,
  type RuleParams,
  type RuleSetView,
  CONTRACT_RULE_DOMAINS,
  RULE_SCHEMAS,
  addDays,
  newId,
} from '@wcs-rh/shared';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth-user';
import { actorOf } from '../employees/employees.service';
import { toIsoDate } from '../employees/employee-history';
import { PrismaService } from '../prisma/prisma.service';
import { ContractErrors } from './contract-errors';

type Tx = Prisma.TransactionClient;

export interface AppliedRule<D extends ContractRuleDomain> {
  id: string;
  params: RuleParams<D>;
  validated: boolean;
}

/**
 * Contract rules are data, versioned by effective date (CT-03): a contract is checked against
 * the version in force on its start date, and keeps the id of that version.
 */
@Injectable()
export class RulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Version in force on a date. A date before the first version (contracts recorded after the
   * fact) takes the first version. Throws NO_RULE when the domain has no version at all.
   */
  async ruleAt<D extends ContractRuleDomain>(
    domain: D,
    date: string,
    tx: Tx = this.prisma,
  ): Promise<AppliedRule<D>> {
    const row =
      (await tx.ruleSet.findFirst({
        where: { domain, validFrom: { lte: new Date(date) } },
        orderBy: { validFrom: 'desc' },
      })) ?? (await tx.ruleSet.findFirst({ where: { domain }, orderBy: { validFrom: 'asc' } }));
    if (!row) throw ContractErrors.noRule(domain);
    const parsed = RULE_SCHEMAS[domain].safeParse(row.params);
    if (!parsed.success) throw ContractErrors.noRule(domain);
    return {
      id: row.id,
      params: parsed.data as RuleParams<D>,
      validated: row.legalStatus === 'VALIDATED',
    };
  }

  async list(): Promise<RuleSetView[]> {
    const rows = await this.prisma.ruleSet.findMany({
      where: { domain: { in: [...CONTRACT_RULE_DOMAINS] } },
      orderBy: [{ domain: 'asc' }, { validFrom: 'desc' }],
    });
    const today = toIsoDate(new Date());
    const out: RuleSetView[] = [];
    for (const domain of CONTRACT_RULE_DOMAINS) {
      const versions = rows.filter((r) => r.domain === domain);
      // Sorted newest first: the next version (by date) is the previous element.
      const current = versions.find((r) => toIsoDate(r.validFrom) <= today);
      versions.forEach((row, i) => {
        const next = i > 0 ? versions[i - 1] : undefined;
        out.push(
          toView(row, next ? addDays(toIsoDate(next.validFrom), -1) : null, row === current),
        );
      });
    }
    return out;
  }

  async create(user: AuthUser, input: CreateRuleSetRequest): Promise<RuleSetView> {
    const parsed = RULE_SCHEMAS[input.domain].safeParse(input.params);
    if (!parsed.success) {
      throw ContractErrors.invalidParams(
        parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      );
    }
    const id = newId();
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.ruleSet.create({
          data: {
            id,
            domain: input.domain as RuleDomain,
            params: parsed.data as Prisma.InputJsonValue,
            validFrom: new Date(input.validFrom),
            legalStatus: 'PLACEHOLDER',
            note: input.note ?? null,
            createdBy: user.id,
          },
        });
        await this.audit.record(
          {
            actor: actorOf(user),
            action: 'rule.create',
            entity: 'rule_set',
            entityId: id,
            after: { domain: input.domain, validFrom: input.validFrom, params: parsed.data },
          },
          tx,
        );
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw ContractErrors.ruleExists();
      }
      throw error;
    }
    return this.view(id);
  }

  /** Records that legal counsel confirmed the values of a version. */
  async validate(user: AuthUser, id: string): Promise<RuleSetView> {
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.ruleSet.findUnique({ where: { id } });
      if (!row || !(CONTRACT_RULE_DOMAINS as readonly string[]).includes(row.domain)) {
        throw ContractErrors.notFound();
      }
      if (row.legalStatus === 'VALIDATED') throw ContractErrors.alreadyValidated();
      await tx.ruleSet.update({
        where: { id },
        data: { legalStatus: 'VALIDATED', approvedBy: user.id },
      });
      await this.audit.record(
        {
          actor: actorOf(user),
          action: 'rule.validate',
          entity: 'rule_set',
          entityId: id,
          before: { legalStatus: row.legalStatus },
          after: { legalStatus: 'VALIDATED' },
        },
        tx,
      );
    });
    return this.view(id);
  }

  private async view(id: string): Promise<RuleSetView> {
    const found = (await this.list()).find((r) => r.id === id);
    if (!found) throw ContractErrors.notFound();
    return found;
  }
}

function toView(row: RuleSet, validTo: string | null, current: boolean): RuleSetView {
  return {
    id: row.id,
    domain: row.domain,
    params: row.params as Record<string, unknown>,
    validFrom: toIsoDate(row.validFrom),
    validTo,
    legalStatus: row.legalStatus,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
    approvedBy: row.approvedBy,
    current,
  };
}
