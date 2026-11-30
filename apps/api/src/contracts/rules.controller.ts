import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  type CreateRuleSetRequest,
  type RuleSetView,
  createRuleSetRequestSchema,
} from '@wcs-rh/shared';
import { AuthUser } from '../auth/auth-user';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { ApiZodBody } from '../common/zod/openapi';
import { ZodValidationPipe } from '../common/zod/zod-validation.pipe';
import { RequirePermissions } from '../rbac/permissions.decorator';
import { RulesService } from './rules.service';

/** Fixed-term contract and trial period rules, versioned by effective date (CT-03). */
@ApiTags('contract rules')
@ApiBearerAuth()
@Controller('contract-rules')
export class RulesController {
  constructor(private readonly rules: RulesService) {}

  @Get()
  @RequirePermissions('contract:read')
  list(): Promise<RuleSetView[]> {
    return this.rules.list();
  }

  @Post()
  @RequirePermissions('rule:approve')
  @ApiZodBody(createRuleSetRequestSchema)
  create(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(createRuleSetRequestSchema)) body: CreateRuleSetRequest,
  ): Promise<RuleSetView> {
    return this.rules.create(user, body);
  }

  @Post(':id/validate')
  @HttpCode(200)
  @RequirePermissions('rule:approve')
  validate(
    @CurrentUser() user: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<RuleSetView> {
    return this.rules.validate(user, id);
  }
}
