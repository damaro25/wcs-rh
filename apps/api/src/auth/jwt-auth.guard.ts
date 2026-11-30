import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  ALLOW_PASSWORD_CHANGE_PENDING_KEY,
  IS_PUBLIC_KEY,
} from '../common/decorators/public.decorator';
import { PrismaService } from '../prisma/prisma.service';
import { RequestWithUser } from './auth-user';
import { TokenService } from './token.service';

/**
 * Authenticates every non-public route. Role and sites are re-read from the database on each request,
 * so that a disabled account or a role change takes effect immediately, not when the token expires.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;

    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw unauthenticated();

    let claims;
    try {
      claims = await this.tokens.verifyAccess(header.slice(7));
    } catch {
      throw unauthenticated();
    }

    const user = await this.prisma.userAccount.findUnique({
      where: { id: claims.sub },
      select: {
        id: true,
        login: true,
        role: true,
        employeeId: true,
        isActive: true,
        tokenVersion: true,
        mustChangePassword: true,
        siteScopes: { select: { siteId: true } },
      },
    });
    if (!user || !user.isActive || user.tokenVersion !== claims.ver) throw unauthenticated();

    request.user = {
      id: user.id,
      login: user.login,
      role: user.role,
      employeeId: user.employeeId,
      siteIds: user.siteScopes.map((s) => s.siteId),
      mustChangePassword: user.mustChangePassword,
    };

    if (
      user.mustChangePassword &&
      !this.reflector.getAllAndOverride<boolean>(ALLOW_PASSWORD_CHANGE_PENDING_KEY, targets)
    ) {
      throw new ForbiddenException({
        code: 'PASSWORD_CHANGE_REQUIRED',
        message: 'auth.mustChangeHelp',
      });
    }
    return true;
  }
}

function unauthenticated(): UnauthorizedException {
  return new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'auth.sessionExpired' });
}
