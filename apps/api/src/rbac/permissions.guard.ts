import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Permission, can } from '@wcs-rh/shared';
import { RequestWithUser } from '../auth/auth-user';
import { AuditService } from '../audit/audit.service';
import { PERMISSIONS_KEY } from './permissions.decorator';

/** Checks the action ("may this role do this?"). The record scope is enforced by ScopeService. */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<Permission[] | undefined>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const user = request.user;
    if (!user) return true; // public route: nothing to check here

    const missing = required.filter((p) => !can(user.role, p));
    if (missing.length === 0) return true;

    await this.audit.record({
      actor: { id: user.id, login: user.login, role: user.role },
      action: 'ACCESS_DENIED',
      entity: 'route',
      entityId: `${request.method} ${request.routeOptions?.url ?? request.url}`.slice(0, 64),
      meta: { missing },
      ip: request.ip,
    });
    throw new ForbiddenException({ code: 'FORBIDDEN', message: 'errors.forbidden', missing });
  }
}
