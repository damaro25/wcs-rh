import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ClientType } from '@prisma/client';
import {
  AuthResponse,
  ChangePasswordRequest,
  LoginRequest,
  RefreshRequest,
  SessionUser,
  changePasswordRequestSchema,
  loginRequestSchema,
  refreshRequestSchema,
} from '@wcs-rh/shared';
import { FastifyReply, FastifyRequest } from 'fastify';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AllowWhilePasswordChangePending, Public } from '../common/decorators/public.decorator';
import { requestMeta } from '../common/request-meta';
import { ApiZodBody } from '../common/zod/openapi';
import { ZodValidationPipe } from '../common/zod/zod-validation.pipe';
import { AppConfig } from '../config/app-config.service';
import { AuthUser } from './auth-user';
import { AuthService, IssuedSession } from './auth.service';

export const REFRESH_COOKIE = 'wcs_rt';
const REFRESH_COOKIE_PATH = '/api/v1/auth';

@ApiTags('auth')
@ApiHeader({
  name: 'X-Client-Type',
  required: false,
  description: '"desktop" to receive the refresh token in the body',
})
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: AppConfig,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({
    default: { limit: Number(process.env.LOGIN_RATE_LIMIT_PER_MINUTE ?? 10), ttl: 60_000 },
  })
  @ApiZodBody(loginRequestSchema)
  async login(
    @Body(new ZodValidationPipe(loginRequestSchema)) body: LoginRequest,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AuthResponse> {
    const clientType = clientTypeOf(req);
    const session = await this.auth.login(body, clientType, requestMeta(req));
    return this.respond(session, clientType, reply);
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(refreshRequestSchema)
  async refresh(
    @Body(new ZodValidationPipe(refreshRequestSchema)) body: RefreshRequest,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AuthResponse> {
    const token = body.refreshToken ?? req.cookies?.[REFRESH_COOKIE];
    const session = await this.auth.refresh(token, requestMeta(req));
    return this.respond(session, clientTypeOf(req), reply);
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(refreshRequestSchema)
  async logout(
    @Body(new ZodValidationPipe(refreshRequestSchema)) body: RefreshRequest,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    await this.auth.logout(body.refreshToken ?? req.cookies?.[REFRESH_COOKIE]);
    void reply.clearCookie(REFRESH_COOKIE, { path: REFRESH_COOKIE_PATH });
  }

  @ApiBearerAuth()
  @AllowWhilePasswordChangePending()
  @Get('me')
  me(@CurrentUser() user: AuthUser): Promise<SessionUser> {
    return this.auth.me(user.id);
  }

  @ApiBearerAuth()
  @AllowWhilePasswordChangePending()
  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(changePasswordRequestSchema)
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(changePasswordRequestSchema)) body: ChangePasswordRequest,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AuthResponse> {
    const clientType = clientTypeOf(req);
    const session = await this.auth.changePassword(user, body, clientType, requestMeta(req));
    return this.respond(session, clientType, reply);
  }

  private respond(
    session: IssuedSession,
    clientType: ClientType,
    reply: FastifyReply,
  ): AuthResponse {
    const base: AuthResponse = {
      accessToken: session.accessToken,
      expiresIn: session.expiresIn,
      user: session.user,
    };
    if (clientType === ClientType.DESKTOP) {
      return { ...base, refreshToken: session.refreshToken };
    }
    void reply.setCookie(REFRESH_COOKIE, session.refreshToken, {
      httpOnly: true,
      secure: this.config.get('COOKIE_SECURE'),
      sameSite: 'strict',
      path: REFRESH_COOKIE_PATH,
      expires: session.refreshExpiresAt,
    });
    return base;
  }
}

function clientTypeOf(req: FastifyRequest): ClientType {
  return String(req.headers['x-client-type'] ?? '').toLowerCase() === 'desktop'
    ? ClientType.DESKTOP
    : ClientType.WEB;
}
