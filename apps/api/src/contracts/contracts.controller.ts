import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiProduces, ApiTags } from '@nestjs/swagger';
import {
  type ContractChainView,
  type ContractView,
  type ConversionView,
  type ConversionsQuery,
  type CreateAmendmentRequest,
  type CreateContractRequest,
  type DeadlineView,
  type DeadlinesQuery,
  type DecisionRequest,
  type GenerateContractRequest,
  type UpdateContractRequest,
  DEFAULT_LOCALE,
  cancelContractRequestSchema,
  conversionsQuerySchema,
  createAmendmentRequestSchema,
  createContractRequestSchema,
  deadlinesQuerySchema,
  decisionRequestSchema,
  generateContractRequestSchema,
  isLocale,
  updateContractRequestSchema,
} from '@wcs-rh/shared';
import { FastifyReply } from 'fastify';
import { z } from 'zod';
import { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiZodBody, ApiZodQuery } from '../common/zod/openapi';
import { ZodValidationPipe } from '../common/zod/zod-validation.pipe';
import { RequirePermissions } from '../rbac/permissions.decorator';
import { ContractsService, DocumentKind } from './contracts.service';
import { DeadlinesService } from './deadlines.service';
import { sendFile } from './templates.controller';
import { attachment, uploadName } from './uploaded-file';

const chainQuerySchema = z.object({ employeeId: z.string().uuid() });
const documentKindSchema = z.enum(['docx', 'pdf', 'signed']);
const rawBody = { schema: { type: 'string', format: 'binary' } } as const;

@ApiTags('contracts')
@ApiBearerAuth()
@Controller('contracts')
export class ContractsController {
  constructor(
    private readonly contracts: ContractsService,
    private readonly deadlinesService: DeadlinesService,
  ) {}

  @Get()
  @RequirePermissions('contract:read')
  @ApiZodQuery(chainQuerySchema)
  chain(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(chainQuerySchema)) query: z.infer<typeof chainQuerySchema>,
  ): Promise<ContractChainView> {
    return this.contracts.chain(user, query.employeeId);
  }

  @Post()
  @RequirePermissions('contract:write')
  @ApiZodBody(createContractRequestSchema)
  create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createContractRequestSchema)) body: CreateContractRequest,
  ): Promise<ContractView> {
    return this.contracts.create(user, body);
  }

  @Get('deadlines')
  @RequirePermissions('contract:read')
  @ApiZodQuery(deadlinesQuerySchema)
  deadlines(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(deadlinesQuerySchema)) query: DeadlinesQuery,
  ): Promise<DeadlineView[]> {
    return this.deadlinesService.deadlines(user, query);
  }

  @Get('conversions')
  @RequirePermissions('contract:read')
  @ApiZodQuery(conversionsQuerySchema)
  conversions(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(conversionsQuerySchema)) query: ConversionsQuery,
  ): Promise<ConversionView[]> {
    return this.deadlinesService.conversions(user, query);
  }

  @Get('conversions/export')
  @RequirePermissions('contract:read')
  @ApiZodQuery(conversionsQuerySchema)
  @ApiProduces('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  async exportConversions(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(conversionsQuerySchema)) query: ConversionsQuery,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const buffer = await this.deadlinesService.exportConversions(
      user,
      query,
      isLocale(query.lang) ? query.lang : DEFAULT_LOCALE,
    );
    void reply
      .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', attachment(`conversions_${query.from}_${query.to}.xlsx`))
      .header('Cache-Control', 'no-store')
      .send(buffer);
  }

  // ---------------------------------------------------------------------------
  // Amendments (declared before ':id' routes)
  // ---------------------------------------------------------------------------

  @Post('amendments/:amendmentId/generate')
  @HttpCode(200)
  @RequirePermissions('contract:write')
  @ApiZodBody(generateContractRequestSchema)
  generateAmendment(
    @CurrentUser() user: AuthUser,
    @Param('amendmentId', new ParseUUIDPipe()) amendmentId: string,
    @Body(new ZodValidationPipe(generateContractRequestSchema)) body: GenerateContractRequest,
  ): Promise<ContractView> {
    return this.contracts.generateAmendment(user, amendmentId, body.templateId);
  }

  @Post('amendments/:amendmentId/signed')
  @HttpCode(200)
  @RequirePermissions('contract:write')
  @ApiConsumes('application/octet-stream')
  @ApiBody(rawBody)
  signAmendment(
    @CurrentUser() user: AuthUser,
    @Param('amendmentId', new ParseUUIDPipe()) amendmentId: string,
    @Headers('x-file-name') fileName: unknown,
    @Body() body: Buffer,
  ): Promise<ContractView> {
    return this.contracts.signAmendment(user, amendmentId, {
      fileName: uploadName(fileName, 'avenant_signe.pdf'),
      data: body,
    });
  }

  @Post('amendments/:amendmentId/cancel')
  @HttpCode(200)
  @RequirePermissions('contract:write')
  cancelAmendment(
    @CurrentUser() user: AuthUser,
    @Param('amendmentId', new ParseUUIDPipe()) amendmentId: string,
  ): Promise<ContractView> {
    return this.contracts.cancelAmendment(user, amendmentId);
  }

  @Get('amendments/:amendmentId/documents/:kind')
  @RequirePermissions('contract:read')
  async amendmentDocument(
    @CurrentUser() user: AuthUser,
    @Param('amendmentId', new ParseUUIDPipe()) amendmentId: string,
    @Param('kind', new ZodValidationPipe(documentKindSchema)) kind: DocumentKind,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    sendFile(reply, await this.contracts.amendmentDocument(user, amendmentId, kind));
  }

  // ---------------------------------------------------------------------------
  // One contract
  // ---------------------------------------------------------------------------

  @Get(':id')
  @RequirePermissions('contract:read')
  get(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<ContractView> {
    return this.contracts.get(user, id);
  }

  @Patch(':id')
  @RequirePermissions('contract:write')
  @ApiZodBody(updateContractRequestSchema)
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(updateContractRequestSchema)) body: UpdateContractRequest,
  ): Promise<ContractView> {
    return this.contracts.update(user, id, body);
  }

  @Post(':id/generate')
  @HttpCode(200)
  @RequirePermissions('contract:write')
  @ApiZodBody(generateContractRequestSchema)
  generate(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(generateContractRequestSchema)) body: GenerateContractRequest,
  ): Promise<ContractView> {
    return this.contracts.generate(user, id, body.templateId);
  }

  @Post(':id/send')
  @HttpCode(200)
  @RequirePermissions('contract:write')
  send(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<ContractView> {
    return this.contracts.send(user, id);
  }

  /** Signed copy (PDF, JPEG or PNG) in the body; its name in the X-File-Name header. */
  @Post(':id/signed')
  @HttpCode(200)
  @RequirePermissions('contract:write')
  @ApiConsumes('application/octet-stream')
  @ApiBody(rawBody)
  attachSigned(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('x-file-name') fileName: unknown,
    @Body() body: Buffer,
  ): Promise<ContractView> {
    return this.contracts.attachSigned(user, id, {
      fileName: uploadName(fileName, 'contrat_signe.pdf'),
      data: body,
    });
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermissions('contract:approve')
  @ApiZodBody(cancelContractRequestSchema)
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(cancelContractRequestSchema))
    body: z.infer<typeof cancelContractRequestSchema>,
  ): Promise<ContractView> {
    return this.contracts.cancel(user, id, body.reason);
  }

  @Get(':id/documents/:kind')
  @RequirePermissions('contract:read')
  async document(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('kind', new ZodValidationPipe(documentKindSchema)) kind: DocumentKind,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    sendFile(reply, await this.contracts.document(user, id, kind));
  }

  @Post(':id/amendments')
  @RequirePermissions('contract:write')
  @ApiZodBody(createAmendmentRequestSchema)
  createAmendment(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(createAmendmentRequestSchema)) body: CreateAmendmentRequest,
  ): Promise<ContractView> {
    return this.contracts.createAmendment(user, id, body);
  }

  @Post(':id/decisions')
  @HttpCode(200)
  @RequirePermissions('contract:write')
  @ApiZodBody(decisionRequestSchema)
  decide(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(decisionRequestSchema)) body: DecisionRequest,
  ): Promise<ContractView> {
    return this.contracts.decide(user, id, body);
  }
}
