import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  EmployeeDetail,
  EmployeeSummary,
  ListEmployeesQuery,
  Paginated,
  listEmployeesQuerySchema,
} from '@wcs-rh/shared';
import { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiZodQuery } from '../common/zod/openapi';
import { ZodValidationPipe } from '../common/zod/zod-validation.pipe';
import { RequirePermissions } from '../rbac/permissions.decorator';
import { EmployeesService } from './employees.service';

@ApiTags('employees')
@ApiBearerAuth()
@Controller('employees')
export class EmployeesController {
  constructor(private readonly employees: EmployeesService) {}

  @Get()
  @RequirePermissions('employee:read')
  @ApiZodQuery(listEmployeesQuerySchema)
  list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(listEmployeesQuerySchema)) query: ListEmployeesQuery,
  ): Promise<Paginated<EmployeeSummary>> {
    return this.employees.list(user, query);
  }

  @Get(':id')
  @RequirePermissions('employee:read')
  get(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<EmployeeDetail> {
    return this.employees.get(user, id);
  }
}
