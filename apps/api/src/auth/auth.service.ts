import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ClientType, Prisma, UserAccount } from '@prisma/client';
import {
  AuthResponse,
  ChangePasswordRequest,
  LOCKOUT_MINUTES,
  LoginRequest,
  MAX_FAILED_LOGINS,
  SessionUser,
  newId,
  permissionsOf,
} from '@wcs-rh/shared';
import { AuditService } from '../audit/audit.service';
import { RequestMeta } from '../common/request-meta';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from './auth-user';
import { PasswordService } from './password.service';
import { TokenService } from './token.service';

type UserWithSites = UserAccount & { siteScopes: { siteId: string }[] };

export interface IssuedSession extends AuthResponse {
  refreshToken: string;
  refreshExpiresAt: Date;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
  ) {}

  async login(
    input: LoginRequest,
    clientType: ClientType,
    meta: RequestMeta,
  ): Promise<IssuedSession> {
    const login = input.login.trim().toLowerCase();
    const user = await this.prisma.userAccount.findFirst({
      where: { OR: [{ login }, { email: login }] },
      include: { siteScopes: { select: { siteId: true } } },
    });
    const anonymousActor = { id: null, login, role: null };

    if (user?.lockedUntil && user.lockedUntil > new Date()) {
      const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
      await this.audit.record({
        actor: anonymousActor,
        action: 'LOGIN_LOCKED',
        entity: 'user_account',
        entityId: user.id,
        ip: meta.ip,
      });
      throw new HttpException(
        { code: 'ACCOUNT_LOCKED', message: 'auth.locked', minutes },
        HttpStatus.LOCKED,
      );
    }

    const valid = await this.passwords.verify(user?.passwordHash ?? null, input.password);
    if (!user || !valid) {
      if (user) await this.registerFailedLogin(user.id);
      await this.audit.record({
        actor: anonymousActor,
        action: 'LOGIN_FAILED',
        entity: 'user_account',
        entityId: user?.id ?? null,
        ip: meta.ip,
      });
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'auth.invalidCredentials',
      });
    }

    if (!user.isActive) {
      await this.audit.record({
        actor: anonymousActor,
        action: 'LOGIN_DISABLED',
        entity: 'user_account',
        entityId: user.id,
        ip: meta.ip,
      });
      throw new ForbiddenException({ code: 'ACCOUNT_DISABLED', message: 'auth.disabled' });
    }

    const updated = await this.prisma.userAccount.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
      include: { siteScopes: { select: { siteId: true } } },
    });
    const session = await this.issueSession(updated, clientType, newId(), meta);
    await this.audit.record({
      actor: { id: user.id, login: user.login, role: user.role },
      action: 'LOGIN',
      entity: 'user_account',
      entityId: user.id,
      meta: { clientType },
      ip: meta.ip,
    });
    return session;
  }

  /** Rotates the refresh token. Reusing an already rotated token revokes the whole session family. */
  async refresh(refreshToken: string | undefined, meta: RequestMeta): Promise<IssuedSession> {
    if (!refreshToken) throw this.sessionExpired();
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: TokenService.hashRefresh(refreshToken) },
      include: { user: { include: { siteScopes: { select: { siteId: true } } } } },
    });
    if (!stored) throw this.sessionExpired();

    if (stored.revokedAt) {
      await this.prisma.refreshToken.updateMany({
        where: { familyId: stored.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.record({
        actor: { id: stored.userId, login: stored.user.login, role: stored.user.role },
        action: 'REFRESH_TOKEN_REUSE',
        entity: 'refresh_token',
        entityId: stored.familyId,
        ip: meta.ip,
      });
      throw this.sessionExpired();
    }
    if (stored.expiresAt <= new Date() || !stored.user.isActive) throw this.sessionExpired();

    return this.prisma.$transaction(async (tx) => {
      const session = await this.issueSession(
        stored.user,
        stored.clientType,
        stored.familyId,
        meta,
        tx,
      );
      const claimed = await tx.refreshToken.updateMany({
        where: { id: stored.id, revokedAt: null },
        data: { revokedAt: new Date(), replacedById: session.refreshTokenId },
      });
      // A concurrent refresh already consumed this token: treat as reuse.
      if (claimed.count !== 1) throw this.sessionExpired();
      return session;
    });
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return;
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: TokenService.hashRefresh(refreshToken) },
    });
    if (!stored) return;
    await this.prisma.refreshToken.updateMany({
      where: { familyId: stored.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.audit.record({
      actor: { id: stored.userId, login: null, role: null },
      action: 'LOGOUT',
      entity: 'user_account',
      entityId: stored.userId,
    });
  }

  async me(userId: string): Promise<SessionUser> {
    const user = await this.prisma.userAccount.findUniqueOrThrow({
      where: { id: userId },
      include: { siteScopes: { select: { siteId: true } } },
    });
    return toSessionUser(user);
  }

  /** Changing the password ends every other session of the user and returns a fresh one. */
  async changePassword(
    authUser: AuthUser,
    input: ChangePasswordRequest,
    clientType: ClientType,
    meta: RequestMeta,
  ): Promise<IssuedSession> {
    const user = await this.prisma.userAccount.findUniqueOrThrow({ where: { id: authUser.id } });
    if (!(await this.passwords.verify(user.passwordHash, input.currentPassword))) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'auth.invalidCredentials',
      });
    }
    const passwordHash = await this.passwords.hash(input.newPassword);
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      const u = await tx.userAccount.update({
        where: { id: user.id },
        data: { passwordHash, mustChangePassword: false, tokenVersion: { increment: 1 } },
        include: { siteScopes: { select: { siteId: true } } },
      });
      await this.audit.record(
        {
          actor: { id: user.id, login: user.login, role: user.role },
          action: 'PASSWORD_CHANGED',
          entity: 'user_account',
          entityId: user.id,
          ip: meta.ip,
        },
        tx,
      );
      return u;
    });
    return this.issueSession(updated, clientType, newId(), meta);
  }

  private async registerFailedLogin(userId: string): Promise<void> {
    const user = await this.prisma.userAccount.update({
      where: { id: userId },
      data: { failedLoginCount: { increment: 1 } },
      select: { failedLoginCount: true },
    });
    if (user.failedLoginCount >= MAX_FAILED_LOGINS) {
      await this.prisma.userAccount.update({
        where: { id: userId },
        data: { failedLoginCount: 0, lockedUntil: new Date(Date.now() + LOCKOUT_MINUTES * 60_000) },
      });
    }
  }

  private async issueSession(
    user: UserWithSites,
    clientType: ClientType,
    familyId: string,
    meta: RequestMeta,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<IssuedSession & { refreshTokenId: string }> {
    const sessionUser = toSessionUser(user);
    const accessToken = await this.tokens.signAccess({
      sub: user.id,
      role: user.role,
      sites: sessionUser.siteIds,
      emp: user.employeeId,
      ver: user.tokenVersion,
    });
    const { token, hash } = this.tokens.newRefreshToken();
    const refreshExpiresAt = new Date(Date.now() + this.tokens.refreshTtlMs);
    const refreshTokenId = newId();
    await tx.refreshToken.create({
      data: {
        id: refreshTokenId,
        userId: user.id,
        familyId,
        tokenHash: hash,
        clientType,
        userAgent: meta.userAgent,
        ip: meta.ip,
        expiresAt: refreshExpiresAt,
      },
    });
    return {
      accessToken,
      expiresIn: this.tokens.accessTtlSeconds,
      user: sessionUser,
      refreshToken: token,
      refreshExpiresAt,
      refreshTokenId,
    };
  }

  private sessionExpired(): UnauthorizedException {
    return new UnauthorizedException({ code: 'SESSION_EXPIRED', message: 'auth.sessionExpired' });
  }
}

export function toSessionUser(user: UserWithSites): SessionUser {
  return {
    id: user.id,
    login: user.login,
    displayName: user.displayName,
    role: user.role,
    siteIds: user.siteScopes.map((s) => s.siteId),
    employeeId: user.employeeId,
    locale: user.locale,
    mustChangePassword: user.mustChangePassword,
    permissions: permissionsOf(user.role),
  };
}
