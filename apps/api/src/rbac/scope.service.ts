import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ROLE_SCOPE } from '@wcs-rh/shared';
import { AuthUser } from '../auth/auth-user';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Single place that turns a caller into a data scope. Every query on employee data must go through
 * employeeWhere(): integration tests check each role against it.
 */
@Injectable()
export class ScopeService {
  constructor(private readonly prisma: PrismaService) {}

  async employeeWhere(user: AuthUser): Promise<Prisma.EmployeeWhereInput> {
    const notDeleted: Prisma.EmployeeWhereInput = { deletedAt: null };
    switch (ROLE_SCOPE[user.role]) {
      case 'all':
        return notDeleted;
      case 'sites':
        return { ...notDeleted, siteId: { in: user.siteIds } };
      case 'team': {
        if (!user.employeeId) return { id: { in: [] } };
        const ids = await this.teamEmployeeIds(user.employeeId);
        return { ...notDeleted, id: { in: [user.employeeId, ...ids] } };
      }
      case 'self':
        return user.employeeId ? { ...notDeleted, id: user.employeeId } : { id: { in: [] } };
      case 'none':
      default:
        return { id: { in: [] } };
    }
  }

  /** Sites the caller may see in pick-lists and filters. */
  siteWhere(user: AuthUser): Prisma.SiteWhereInput {
    switch (ROLE_SCOPE[user.role]) {
      case 'sites':
        return { id: { in: user.siteIds } };
      default:
        return {};
    }
  }

  /** Throws 404 (not 403) when the record exists outside the scope, so that ids cannot be probed. */
  async assertEmployeeInScope(user: AuthUser, employeeId: string): Promise<void> {
    const where = await this.employeeWhere(user);
    const found = await this.prisma.employee.count({ where: { AND: [where, { id: employeeId }] } });
    if (found === 0) throw new NotFoundException({ code: 'NOT_FOUND', message: 'errors.notFound' });
  }

  assertSiteInScope(user: AuthUser, siteId: string): void {
    if (ROLE_SCOPE[user.role] === 'sites' && !user.siteIds.includes(siteId)) {
      throw new ForbiddenException({ code: 'OUT_OF_SCOPE', message: 'errors.forbidden' });
    }
  }

  /** Direct and indirect reports of a manager (recursive, cycle-safe). */
  private async teamEmployeeIds(managerEmployeeId: string): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      WITH RECURSIVE team(id, path) AS (
        SELECT e.id, ARRAY[e.id] FROM app.employee e
         WHERE e.manager_id = ${managerEmployeeId}::uuid AND e.deleted_at IS NULL
        UNION ALL
        SELECT e.id, t.path || e.id FROM app.employee e
          JOIN team t ON e.manager_id = t.id
         WHERE e.deleted_at IS NULL AND NOT e.id = ANY(t.path)
      )
      SELECT DISTINCT id::text AS id FROM team`;
    return rows.map((r) => r.id);
  }
}
