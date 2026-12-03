import { createParamDecorator, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import type { AppRequest, AuthUser } from '../types/auth-user';

/** Injects the logged-in user into a controller method: `me(@CurrentUser() user: AuthUser)`. */
export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthUser => {
  const request = ctx.switchToHttp().getRequest<AppRequest>();
  if (!request.user) {
    // Only happens if this decorator is used on a @Public() route by mistake.
    throw new UnauthorizedException();
  }
  return request.user;
});
