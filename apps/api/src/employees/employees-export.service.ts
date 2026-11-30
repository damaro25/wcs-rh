import { Injectable } from '@nestjs/common';
import { I18N_RESOURCES, type ListEmployeesQuery, type Locale, formatDate } from '@wcs-rh/shared';
import ExcelJS from 'exceljs';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth-user';
import { PrismaService } from '../prisma/prisma.service';
import { EmployeesService, actorOf } from './employees.service';

/** Above this, the export is refused: a full extract goes through the DRH and the BI views. */
export const EXPORT_MAX_ROWS = 20_000;

/** Excel export of the filtered list, within the caller's scope (DE-02 criterion 4). */
@Injectable()
export class EmployeesExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly employees: EmployeesService,
    private readonly audit: AuditService,
  ) {}

  async export(
    user: AuthUser,
    query: Omit<ListEmployeesQuery, 'page' | 'pageSize'>,
    locale: Locale,
  ): Promise<Buffer> {
    const where = await this.employees.listWhere(user, query);
    const rows = await this.prisma.employee.findMany({
      where,
      take: EXPORT_MAX_ROWS,
      orderBy: [{ lastName: 'asc' }, { firstNames: 'asc' }],
      select: {
        employeeNumber: true,
        lastName: true,
        firstNames: true,
        gender: true,
        birthDate: true,
        nationality: true,
        population: true,
        status: true,
        hireDate: true,
        exitDate: true,
        phone: true,
        email: true,
        site: { select: { code: true } },
        department: { select: { name: true } },
        position: { select: { title: true } },
      },
    });

    const t = I18N_RESOURCES[locale].translation.employees;
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'WCS-RH';
    workbook.created = new Date();
    const sheet = workbook.addWorksheet(t.title, { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = [
      { header: t.number, key: 'number', width: 14 },
      { header: t.lastName, key: 'lastName', width: 22 },
      { header: t.firstNames, key: 'firstNames', width: 26 },
      { header: t.gender, key: 'gender', width: 8 },
      { header: t.birthDate, key: 'birthDate', width: 14 },
      { header: t.nationality, key: 'nationality', width: 12 },
      { header: t.site, key: 'site', width: 10 },
      { header: t.department, key: 'department', width: 24 },
      { header: t.position, key: 'position', width: 24 },
      { header: t.population, key: 'population', width: 14 },
      { header: t.hireDate, key: 'hireDate', width: 14 },
      { header: t.status, key: 'status', width: 12 },
      { header: t.exitDate, key: 'exitDate', width: 14 },
      { header: t.phone, key: 'phone', width: 16 },
      { header: t.email, key: 'email', width: 28 },
    ];
    sheet.getRow(1).font = { bold: true };
    for (const r of rows) {
      sheet.addRow({
        number: r.employeeNumber,
        lastName: r.lastName,
        firstNames: r.firstNames,
        gender: r.gender,
        birthDate: formatDate(r.birthDate),
        nationality: r.nationality,
        site: r.site.code,
        department: r.department?.name ?? '',
        position: r.position?.title ?? '',
        population: t.populations[r.population],
        hireDate: formatDate(r.hireDate),
        status: t.statuses[r.status],
        exitDate: r.exitDate ? formatDate(r.exitDate) : '',
        phone: r.phone ?? '',
        email: r.email ?? '',
      });
    }
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: sheet.columns.length },
    };

    await this.audit.record({
      actor: actorOf(user),
      action: 'EXPORT',
      entity: 'employee',
      meta: { rows: rows.length, truncated: rows.length === EXPORT_MAX_ROWS, filters: query },
    });
    return Buffer.from(await workbook.xlsx.writeBuffer());
  }
}
