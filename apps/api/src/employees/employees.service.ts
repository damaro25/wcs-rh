import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  EmployeeDetail,
  EmployeeSummary,
  ListEmployeesQuery,
  Paginated,
  can,
  toSkipTake,
} from '@wcs-rh/shared';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth-user';
import { CryptoService } from '../common/crypto/crypto.service';
import { PrismaService } from '../prisma/prisma.service';
import { ScopeService } from '../rbac/scope.service';

const summarySelect = {
  id: true,
  employeeNumber: true,
  lastName: true,
  firstNames: true,
  nationality: true,
  population: true,
  status: true,
  hireDate: true,
  site: { select: { id: true, code: true, name: true } },
  department: { select: { id: true, name: true } },
  position: { select: { id: true, title: true } },
} satisfies Prisma.EmployeeSelect;

type SummaryRow = Prisma.EmployeeGetPayload<{ select: typeof summarySelect }>;

/**
 * Read side of the employee record (Stage 3). Create/update arrive with module "Dossier employé" (stories DE-01 to DE-06).
 */
@Injectable()
export class EmployeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
  ) {}

  async list(user: AuthUser, query: ListEmployeesQuery): Promise<Paginated<EmployeeSummary>> {
    const scopeWhere = await this.scope.employeeWhere(user);
    const filters: Prisma.EmployeeWhereInput = {
      siteId: query.siteId,
      departmentId: query.departmentId,
      population: query.population,
      nationality: query.nationality,
      status: query.status,
    };
    if (query.search) {
      filters.id = { in: await this.searchIds(query.search) };
    }
    const where: Prisma.EmployeeWhereInput = { AND: [scopeWhere, filters] };
    const [total, rows] = await Promise.all([
      this.prisma.employee.count({ where }),
      this.prisma.employee.findMany({
        where,
        select: summarySelect,
        orderBy: [{ lastName: 'asc' }, { firstNames: 'asc' }],
        ...toSkipTake(query),
      }),
    ]);
    return { total, page: query.page, pageSize: query.pageSize, items: rows.map(toSummary) };
  }

  async get(user: AuthUser, id: string): Promise<EmployeeDetail> {
    const scopeWhere = await this.scope.employeeWhere(user);
    const row = await this.prisma.employee.findFirst({
      where: { AND: [scopeWhere, { id }] },
      select: {
        ...summarySelect,
        birthDate: true,
        gender: true,
        phone: true,
        email: true,
        managerId: true,
        baseSalaryEnc: true,
        salaryCurrency: true,
        rowVersion: true,
        updatedAt: true,
      },
    });
    if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'errors.notFound' });

    const detail: EmployeeDetail = {
      ...toSummary(row),
      birthDate: isoDate(row.birthDate),
      gender: row.gender,
      phone: row.phone,
      email: row.email,
      managerId: row.managerId,
      rowVersion: row.rowVersion.toString(),
      updatedAt: row.updatedAt.toISOString(),
    };
    if (can(user.role, 'employee.salary:read')) {
      detail.baseSalary =
        row.baseSalaryEnc && row.salaryCurrency
          ? { amount: Number(this.crypto.decrypt(row.baseSalaryEnc)), currency: row.salaryCurrency }
          : null;
      await this.audit.record({
        actor: { id: user.id, login: user.login, role: user.role },
        action: 'READ_SENSITIVE',
        entity: 'employee',
        entityId: id,
        siteId: row.site.id,
        meta: { fields: ['baseSalary'] },
      });
    }
    return detail;
  }

  /** Accent-insensitive search on name and employee number, using the trigram index of the init migration. */
  private async searchIds(search: string): Promise<string[]> {
    const pattern = `%${search.toLowerCase().replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id::text AS id FROM app.employee
       WHERE app.immutable_unaccent(lower(last_name || ' ' || first_names || ' ' || employee_number))
             LIKE app.immutable_unaccent(${pattern})
       LIMIT 5000`;
    return rows.map((r) => r.id);
  }
}

function toSummary(row: SummaryRow): EmployeeSummary {
  return {
    id: row.id,
    employeeNumber: row.employeeNumber,
    lastName: row.lastName,
    firstNames: row.firstNames,
    nationality: row.nationality,
    population: row.population,
    status: row.status,
    hireDate: isoDate(row.hireDate),
    site: row.site,
    department: row.department,
    position: row.position,
  };
}

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}
