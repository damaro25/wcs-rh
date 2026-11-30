import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  type ResolveConflictRequest,
  type SyncConflictView,
  type SyncManifestResponse,
  type SyncPullResponse,
  type SyncPushRequest,
  type SyncPushResponse,
  resolveConflictRequestSchema,
  syncPullQuerySchema,
  syncPushRequestSchema,
} from '@wcs-rh/shared';
import { z } from 'zod';
import { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiZodBody, ApiZodQuery } from '../common/zod/openapi';
import { ZodValidationPipe } from '../common/zod/zod-validation.pipe';
import { RequirePermissions } from '../rbac/permissions.decorator';
import { SyncService } from './sync.service';

const conflictsQuerySchema = z.object({ status: z.enum(['OPEN', 'ALL']).default('OPEN') });

@ApiTags('sync')
@ApiBearerAuth()
@Controller('sync')
export class SyncController {
  constructor(private readonly sync: SyncService) {}

  @Get('pull')
  @RequirePermissions('employee:read')
  @ApiZodQuery(syncPullQuerySchema)
  pull(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(syncPullQuerySchema)) query: z.infer<typeof syncPullQuerySchema>,
  ): Promise<SyncPullResponse> {
    return this.sync.pull(user, BigInt(query.cursor), query.limit);
  }

  @Get('manifest')
  @RequirePermissions('employee:read')
  manifest(@CurrentUser() user: AuthUser): Promise<SyncManifestResponse> {
    return this.sync.manifest(user);
  }

  /** Each operation is checked against the caller's own permissions and scope. */
  @Post('push')
  @HttpCode(200)
  @RequirePermissions('employee:read')
  @ApiZodBody(syncPushRequestSchema)
  async push(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(syncPushRequestSchema)) body: SyncPushRequest,
  ): Promise<SyncPushResponse> {
    return { results: await this.sync.push(user, body) };
  }

  @Get('conflicts')
  @RequirePermissions('sync.conflict:read')
  @ApiZodQuery(conflictsQuerySchema)
  conflicts(
    @CurrentUser() user: AuthUser,
    @Query(new ZodValidationPipe(conflictsQuerySchema)) query: z.infer<typeof conflictsQuerySchema>,
  ): Promise<SyncConflictView[]> {
    return this.sync.conflicts(user, query.status);
  }

  @Post('conflicts/:id/resolve')
  @HttpCode(200)
  @RequirePermissions('sync.conflict:resolve')
  @ApiZodBody(resolveConflictRequestSchema)
  resolve(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(resolveConflictRequestSchema)) body: ResolveConflictRequest,
  ): Promise<SyncConflictView> {
    return this.sync.resolve(user, id, body.choice);
  }
}
