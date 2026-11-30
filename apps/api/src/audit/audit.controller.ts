import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { Paginated, paginationQuerySchema, toSkipTake } from '@wcs-rh/shared';
import { z } from 'zod';
import { ApiZodQuery } from '../common/zod/openapi';
import { ZodValidationPipe } from '../common/zod/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { RequirePermissions } from '../rbac/permissions.decorator';
import { AuditService } from './audit.service';

const listAuditQuerySchema = paginationQuerySchema.extend({
  actorId: z.string().uuid().optional(),
  entity: z.string().max(60).optional(),
  entityId: z.string().max(64).optional(),
  action: z.string().max(60).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
type ListAuditQuery = z.infer<typeof listAuditQuerySchema>;

export interface AuditEntryView {
  seq: string;
  occurredAt: string;
  actorLogin: string | null;
  actorRole: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  siteId: string | null;
  before: unknown;
  after: unknown;
  meta: unknown;
}

@ApiTags('audit')
@ApiBearerAuth()
@Controller('audit')
export class AuditController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermissions('audit:read')
  @ApiZodQuery(listAuditQuerySchema)
  async list(
    @Query(new ZodValidationPipe(listAuditQuerySchema)) query: ListAuditQuery,
  ): Promise<Paginated<AuditEntryView>> {
    const where: Prisma.AuditLogWhereInput = {
      actorId: query.actorId,
      entity: query.entity,
      entityId: query.entityId,
      action: query.action,
      occurredAt: query.from || query.to ? { gte: query.from, lte: query.to } : undefined,
    };
    const [total, rows] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({ where, orderBy: { seq: 'desc' }, ...toSkipTake(query) }),
    ]);
    return {
      total,
      page: query.page,
      pageSize: query.pageSize,
      items: rows.map((r) => ({
        seq: r.seq.toString(),
        occurredAt: r.occurredAt.toISOString(),
        actorLogin: r.actorLogin,
        actorRole: r.actorRole,
        action: r.action,
        entity: r.entity,
        entityId: r.entityId,
        siteId: r.siteId,
        before: r.before,
        after: r.after,
        meta: r.meta,
      })),
    };
  }

  @Get('verify')
  @RequirePermissions('audit:read')
  verify(): Promise<{ checked: number; brokenAtSeq: string | null }> {
    return this.audit.verifyChain();
  }
}
