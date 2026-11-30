import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CreateUserRequest,
  ListUsersQuery,
  Paginated,
  ResetPasswordRequest,
  UpdateUserRequest,
  UserSummary,
  createUserRequestSchema,
  listUsersQuerySchema,
  resetPasswordRequestSchema,
  updateUserRequestSchema,
} from '@wcs-rh/shared';
import { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiZodBody, ApiZodQuery } from '../common/zod/openapi';
import { ZodValidationPipe } from '../common/zod/zod-validation.pipe';
import { RequirePermissions } from '../rbac/permissions.decorator';
import { UsersService } from './users.service';

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequirePermissions('user:read')
  @ApiZodQuery(listUsersQuerySchema)
  list(
    @Query(new ZodValidationPipe(listUsersQuerySchema)) query: ListUsersQuery,
  ): Promise<Paginated<UserSummary>> {
    return this.users.list(query);
  }

  @Post()
  @RequirePermissions('user:manage')
  @ApiZodBody(createUserRequestSchema)
  create(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodValidationPipe(createUserRequestSchema)) body: CreateUserRequest,
  ): Promise<UserSummary> {
    return this.users.create(actor, body);
  }

  @Patch(':id')
  @RequirePermissions('user:manage')
  @ApiZodBody(updateUserRequestSchema)
  update(
    @CurrentUser() actor: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(updateUserRequestSchema)) body: UpdateUserRequest,
  ): Promise<UserSummary> {
    return this.users.update(actor, id, body);
  }

  @Post(':id/reset-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('user:manage')
  @ApiZodBody(resetPasswordRequestSchema)
  resetPassword(
    @CurrentUser() actor: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(resetPasswordRequestSchema)) body: ResetPasswordRequest,
  ): Promise<void> {
    return this.users.resetPassword(actor, id, body);
  }
}
