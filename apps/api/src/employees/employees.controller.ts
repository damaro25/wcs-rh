import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiProduces, ApiTags } from '@nestjs/swagger';
import {
  type BulkMovementRequest,
  type BulkMovementResult,
  type CreateEmployeeRequest,
  type DuplicateCandidate,
  type EmployeeDetail,
  type EmployeeMovementView,
  type EmployeeSituation,
  type EmployeeSummary,
  type ExitRequest,
  type ListEmployeesQuery,
  type MovementRequest,
  type Paginated,
  type UpdateEmployeeRequest,
  DEFAULT_LOCALE,
  bulkMovementRequestSchema,
  createEmployeeRequestSchema,
  exitRequestSchema,
  isLocale,
  isoDateSchema,
  listEmployeesQuerySchema,
  movementRequestSchema,
  updateEmployeeRequestSchema,
} from '@wcs-rh/shared';
import { FastifyReply } from 'fastify';
import { z } from 'zod';
import { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiZodBody, ApiZodQuery } from '../common/zod/openapi';
import { ZodValidationPipe } from '../common/zod/zod-validation.pipe';
import { RequirePermissions } from '../rbac/permissions.decorator';
import { EmployeesExportService } from './employees-export.service';
import { EmployeesService } from './employees.service';

const exportQuerySchema = listEmployeesQuerySchema.omit({ page: true, pageSize: true }).extend({
  lang: z.string().optional(),
});
const situationQuerySchema = z.object({ date: isoDateSchema });
const duplicatesRequestSchema = createEmployeeRequestSchema
  .pick({ employeeNumber: true, lastName: true, firstNames: true, birthDate: true, idNumber: true })
  .partial()
  .extend({ excludeId: z.string().uuid().optional() });

@ApiTags('employees')
@ApiBearerAuth()
@Controller('employees')
export class EmployeesController {
  constructor(
    private readonly employees: EmployeesService,
    private readonly exporter: EmployeesExportService,
  ) {}

  @Get()
  @RequirePermissions('employee:read')
  @ApiZodQuery(listEmployeesQuerySchema)
  list(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(listEmployeesQuerySchema)) query: ListEmployeesQuery,
  ): Promise<Paginated<EmployeeSummary>> {
    return this.employees.list(user, query);
  }

  @Get('export')
  @RequirePermissions('employee:export')
  @ApiZodQuery(exportQuerySchema)
  @ApiProduces('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  async export(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(exportQuerySchema)) query: z.infer<typeof exportQuerySchema>,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const { lang, ...filters } = query;
    const buffer = await this.exporter.export(
      user,
      filters,
      isLocale(lang) ? lang : DEFAULT_LOCALE,
    );
    const name = `employes_${new Date().toISOString().slice(0, 10)}.xlsx`;
    void reply
      .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', `attachment; filename="${name}"`)
      .header('Cache-Control', 'no-store')
      .send(buffer);
  }

  @Post()
  @RequirePermissions('employee:create')
  @ApiZodBody(createEmployeeRequestSchema)
  create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createEmployeeRequestSchema)) body: CreateEmployeeRequest,
  ): Promise<EmployeeDetail> {
    return this.employees.create(user, body);
  }

  /** Checks a draft for possible duplicates while the form is being filled in. */
  @Post('duplicates')
  @HttpCode(200)
  @RequirePermissions('employee:create')
  @ApiZodBody(duplicatesRequestSchema)
  duplicates(
    @Body(new ZodValidationPipe(duplicatesRequestSchema))
    body: z.infer<typeof duplicatesRequestSchema>,
  ): Promise<DuplicateCandidate[]> {
    return this.employees.findDuplicates(body);
  }

  @Post('bulk-movement')
  @HttpCode(200)
  @RequirePermissions('employee:update')
  @ApiZodBody(bulkMovementRequestSchema)
  bulkMove(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(bulkMovementRequestSchema)) body: BulkMovementRequest,
  ): Promise<BulkMovementResult> {
    return this.employees.bulkMove(user, body);
  }

  @Get(':id')
  @RequirePermissions('employee:read')
  get(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<EmployeeDetail> {
    return this.employees.get(user, id);
  }

  @Patch(':id')
  @RequirePermissions('employee:update')
  @ApiZodBody(updateEmployeeRequestSchema)
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(updateEmployeeRequestSchema)) body: UpdateEmployeeRequest,
  ): Promise<EmployeeDetail> {
    return this.employees.update(user, id, body);
  }

  @Get(':id/movements')
  @RequirePermissions('employee:read')
  movements(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<EmployeeMovementView[]> {
    return this.employees.movements(user, id);
  }

  @Post(':id/movements')
  @RequirePermissions('employee:update')
  @ApiZodBody(movementRequestSchema)
  move(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(movementRequestSchema)) body: MovementRequest,
  ): Promise<EmployeeDetail> {
    return this.employees.move(user, id, body);
  }

  @Get(':id/situation')
  @RequirePermissions('employee:read')
  @ApiZodQuery(situationQuerySchema)
  situation(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query(new ZodValidationPipe(situationQuerySchema)) query: z.infer<typeof situationQuerySchema>,
  ): Promise<EmployeeSituation | null> {
    return this.employees.situation(user, id, query.date);
  }

  @Post(':id/exit')
  @HttpCode(200)
  @RequirePermissions('employee:update')
  @ApiZodBody(exitRequestSchema)
  exit(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(exitRequestSchema)) body: ExitRequest,
  ): Promise<EmployeeDetail> {
    return this.employees.exit(user, id, body);
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermissions('employee:update')
  archive(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<EmployeeDetail> {
    return this.employees.archive(user, id);
  }
}
