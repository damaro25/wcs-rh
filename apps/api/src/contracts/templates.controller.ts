import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import {
  type CreateTemplateRequest,
  type TemplateView,
  createTemplateRequestSchema,
} from '@wcs-rh/shared';
import { FastifyReply } from 'fastify';
import { z } from 'zod';
import { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiZodBody, ApiZodQuery } from '../common/zod/openapi';
import { ZodValidationPipe } from '../common/zod/zod-validation.pipe';
import { StoredFileContent } from '../files/file-store.service';
import { RequirePermissions } from '../rbac/permissions.decorator';
import { TemplatesService } from './templates.service';
import { attachment, uploadName } from './uploaded-file';

const previewQuerySchema = z.object({ format: z.enum(['docx', 'pdf']).default('pdf') });

export function sendFile(reply: FastifyReply, file: StoredFileContent): void {
  void reply
    .header('Content-Type', file.mimeType)
    .header('Content-Disposition', attachment(file.fileName))
    .header('Cache-Control', 'no-store')
    .header('X-Content-Type-Options', 'nosniff')
    .send(file.data);
}

@ApiTags('contract templates')
@ApiBearerAuth()
@Controller('contract-templates')
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Get()
  @RequirePermissions('template:read')
  list(): Promise<TemplateView[]> {
    return this.templates.list();
  }

  @Post()
  @RequirePermissions('template:manage')
  @ApiZodBody(createTemplateRequestSchema)
  create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createTemplateRequestSchema)) body: CreateTemplateRequest,
  ): Promise<TemplateView> {
    return this.templates.create(user, body);
  }

  @Get(':id')
  @RequirePermissions('template:read')
  get(@Param('id', new ParseUUIDPipe()) id: string): Promise<TemplateView> {
    return this.templates.get(id);
  }

  /** Raw Word file in the body; its name in the X-File-Name header (URI-encoded). */
  @Post(':id/versions')
  @RequirePermissions('template:manage')
  @ApiConsumes('application/octet-stream')
  @ApiBody({ schema: { type: 'string', format: 'binary' } })
  addVersion(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('x-file-name') fileName: unknown,
    @Body() body: Buffer,
  ): Promise<TemplateView> {
    return this.templates.addVersion(user, id, {
      fileName: uploadName(fileName, 'modele.docx'),
      data: body,
    });
  }

  @Post('versions/:versionId/publish')
  @HttpCode(200)
  @RequirePermissions('template:manage')
  publish(
    @CurrentUser() user: AuthUser,
    @Param('versionId', new ParseUUIDPipe()) versionId: string,
  ): Promise<TemplateView> {
    return this.templates.publish(user, versionId);
  }

  @Get('versions/:versionId/file')
  @RequirePermissions('template:read')
  async file(
    @Param('versionId', new ParseUUIDPipe()) versionId: string,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    sendFile(reply, await this.templates.versionFile(versionId));
  }

  @Get('versions/:versionId/preview')
  @RequirePermissions('template:read')
  @ApiZodQuery(previewQuerySchema)
  async preview(
    @Param('versionId', new ParseUUIDPipe()) versionId: string,
    @Query(new ZodValidationPipe(previewQuerySchema)) query: z.infer<typeof previewQuerySchema>,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    sendFile(reply, await this.templates.preview(versionId, query.format));
  }
}
