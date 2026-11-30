import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, UserAccount } from '@prisma/client';
import {
  CreateUserRequest,
  EMPLOYEE_BOUND_ROLES,
  ListUsersQuery,
  Paginated,
  ResetPasswordRequest,
  Role,
  SITE_BOUND_ROLES,
  UpdateUserRequest,
  UserSummary,
  newId,
  toSkipTake,
} from '@wcs-rh/shared';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth-user';
import { PasswordService } from '../auth/password.service';
import { PrismaService } from '../prisma/prisma.service';

type UserWithSites = UserAccount & { siteScopes: { siteId: string }[] };

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListUsersQuery): Promise<Paginated<UserSummary>> {
    const where: Prisma.UserAccountWhereInput = {
      role: query.role,
      OR: query.search
        ? [
            { login: { contains: query.search, mode: 'insensitive' } },
            { displayName: { contains: query.search, mode: 'insensitive' } },
          ]
        : undefined,
    };
    const [total, rows] = await Promise.all([
      this.prisma.userAccount.count({ where }),
      this.prisma.userAccount.findMany({
        where,
        include: { siteScopes: { select: { siteId: true } } },
        orderBy: { login: 'asc' },
        ...toSkipTake(query),
      }),
    ]);
    return { total, page: query.page, pageSize: query.pageSize, items: rows.map(toSummary) };
  }

  async create(actor: AuthUser, input: CreateUserRequest): Promise<UserSummary> {
    await this.checkBindings(input.role, input.siteIds, input.employeeId);
    const id = newId();
    const passwordHash = await this.passwords.hash(input.temporaryPassword);
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.userAccount.create({
        data: {
          id,
          login: input.login,
          email: input.email ?? null,
          displayName: input.displayName,
          role: input.role,
          employeeId: input.employeeId,
          locale: input.locale,
          passwordHash,
          mustChangePassword: true,
          siteScopes: { create: input.siteIds.map((siteId) => ({ siteId })) },
        },
        include: { siteScopes: { select: { siteId: true } } },
      });
      const summary = toSummary(user);
      await this.audit.record(
        {
          actor: actorOf(actor),
          action: 'CREATE',
          entity: 'user_account',
          entityId: id,
          after: summary,
        },
        tx,
      );
      return summary;
    });
  }

  async update(actor: AuthUser, id: string, input: UpdateUserRequest): Promise<UserSummary> {
    const current = await this.findOrThrow(id);
    if (id === actor.id && (input.role !== undefined || input.isActive === false)) {
      throw new BadRequestException({ code: 'SELF_LOCKOUT', message: 'users.cannotDemoteSelf' });
    }
    const role = input.role ?? current.role;
    const siteIds = input.siteIds ?? current.siteScopes.map((s) => s.siteId);
    const employeeId = input.employeeId === undefined ? current.employeeId : input.employeeId;
    await this.checkBindings(role, siteIds, employeeId);

    const securityChanged =
      input.role !== undefined ||
      input.siteIds !== undefined ||
      input.isActive === false ||
      input.employeeId !== undefined;

    return this.prisma.$transaction(async (tx) => {
      if (input.siteIds) {
        await tx.userSiteScope.deleteMany({ where: { userId: id } });
        await tx.userSiteScope.createMany({
          data: input.siteIds.map((siteId) => ({ userId: id, siteId })),
        });
      }
      if (input.isActive === false) {
        await tx.refreshToken.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      const updated = await tx.userAccount.update({
        where: { id },
        data: {
          displayName: input.displayName,
          email: input.email,
          role: input.role,
          employeeId: input.employeeId,
          locale: input.locale,
          isActive: input.isActive,
          tokenVersion: securityChanged ? { increment: 1 } : undefined,
          updatedAt: new Date(),
        },
        include: { siteScopes: { select: { siteId: true } } },
      });
      const after = toSummary(updated);
      await this.audit.record(
        {
          actor: actorOf(actor),
          action: 'UPDATE',
          entity: 'user_account',
          entityId: id,
          before: toSummary(current),
          after,
        },
        tx,
      );
      return after;
    });
  }

  async resetPassword(actor: AuthUser, id: string, input: ResetPasswordRequest): Promise<void> {
    await this.findOrThrow(id);
    const passwordHash = await this.passwords.hash(input.temporaryPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.refreshToken.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.userAccount.update({
        where: { id },
        data: {
          passwordHash,
          mustChangePassword: true,
          failedLoginCount: 0,
          lockedUntil: null,
          tokenVersion: { increment: 1 },
        },
      });
      await this.audit.record(
        { actor: actorOf(actor), action: 'PASSWORD_RESET', entity: 'user_account', entityId: id },
        tx,
      );
    });
  }

  private async findOrThrow(id: string): Promise<UserWithSites> {
    const user = await this.prisma.userAccount.findUnique({
      where: { id },
      include: { siteScopes: { select: { siteId: true } } },
    });
    if (!user) throw new NotFoundException({ code: 'NOT_FOUND', message: 'errors.notFound' });
    return user;
  }

  private async checkBindings(
    role: Role,
    siteIds: string[],
    employeeId: string | null,
  ): Promise<void> {
    if (SITE_BOUND_ROLES.includes(role) && siteIds.length === 0) {
      throw new BadRequestException({ code: 'SITE_REQUIRED', message: 'users.siteRequired' });
    }
    if (EMPLOYEE_BOUND_ROLES.includes(role) && !employeeId) {
      throw new BadRequestException({
        code: 'EMPLOYEE_REQUIRED',
        message: 'users.employeeRequired',
      });
    }
    if (siteIds.length > 0) {
      const found = await this.prisma.site.count({ where: { id: { in: siteIds } } });
      if (found !== new Set(siteIds).size)
        throw new BadRequestException({ code: 'UNKNOWN_SITE', message: 'errors.validation' });
    }
    if (employeeId) {
      const found = await this.prisma.employee.count({
        where: { id: employeeId, deletedAt: null },
      });
      if (found === 0)
        throw new BadRequestException({ code: 'UNKNOWN_EMPLOYEE', message: 'errors.validation' });
    }
  }
}

function toSummary(user: UserWithSites): UserSummary {
  return {
    id: user.id,
    login: user.login,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    siteIds: user.siteScopes.map((s) => s.siteId),
    employeeId: user.employeeId,
    locale: user.locale,
    isActive: user.isActive,
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
  };
}

function actorOf(user: AuthUser): { id: string; login: string; role: Role } {
  return { id: user.id, login: user.login, role: user.role };
}
