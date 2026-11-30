import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { RequirePermissions } from '../rbac/permissions.decorator';
import { ScopeService } from '../rbac/scope.service';

export interface SiteView {
  id: string;
  code: string;
  name: string;
  offlineEnabled: boolean;
}

@ApiTags('sites')
@ApiBearerAuth()
@Controller('sites')
export class SitesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
  ) {}

  @Get()
  @RequirePermissions('site:read')
  async list(@CurrentUser() user: AuthUser): Promise<SiteView[]> {
    return this.prisma.site.findMany({
      where: this.scope.siteWhere(user),
      orderBy: { code: 'asc' },
      select: { id: true, code: true, name: true, offlineEnabled: true },
    });
  }
}
