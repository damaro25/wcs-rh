import { ExecutionContext, createParamDecorator } from '@nestjs/common';
import { AuthUser, RequestWithUser } from '../../auth/auth-user';

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser => {
    const request = ctx.switchToHttp().getRequest<RequestWithUser>();
    if (!request.user) throw new Error('CurrentUser used on a public route');
    return request.user;
  },
);
