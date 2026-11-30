import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiZodQuery } from '../common/zod/openapi';
import { ZodValidationPipe } from '../common/zod/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { RequirePermissions } from '../rbac/permissions.decorator';
import { ScopeService } from '../rbac/scope.service';

const departmentsQuery = z.object({ siteId: z.string().uuid().optional() });
const positionsQuery = z.object({
  departmentId: z.string().uuid().optional(),
  siteId: z.string().uuid().optional(),
});

export interface DepartmentView {
  id: string;
  siteId: string;
  code: string;
  name: string;
}

export interface PositionView {
  id: string;
  departmentId: string;
  code: string;
  title: string;
  category: string;
}

/** Pick-lists for forms. Editing referentials (story T-04) comes with the administration module. */
@ApiTags('referentials')
@ApiBearerAuth()
@Controller()
export class ReferentialsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
  ) {}

  @Get('departments')
  @RequirePermissions('referential:read')
  @ApiZodQuery(departmentsQuery)
  departments(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(departmentsQuery)) query: z.infer<typeof departmentsQuery>,
  ): Promise<DepartmentView[]> {
    return this.prisma.department.findMany({
      where: { deletedAt: null, siteId: query.siteId, site: this.scope.siteWhere(user) },
      select: { id: true, siteId: true, code: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  @Get('positions')
  @RequirePermissions('referential:read')
  @ApiZodQuery(positionsQuery)
  positions(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(positionsQuery)) query: z.infer<typeof positionsQuery>,
  ): Promise<PositionView[]> {
    return this.prisma.position.findMany({
      where: {
        deletedAt: null,
        departmentId: query.departmentId,
        department: { siteId: query.siteId, site: this.scope.siteWhere(user) },
      },
      select: { id: true, departmentId: true, code: true, title: true, category: true },
      orderBy: { title: 'asc' },
    });
  }
}
