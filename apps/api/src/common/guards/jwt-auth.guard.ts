import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import type { AppRequest, JwtPayload } from '../types/auth-user';

/**
 * Runs before every route (registered globally in AppModule).
 * Reads "Authorization: Bearer <token>", verifies the signature and expiry,
 * and attaches the user to the request.
 *
 * We trust the claims inside a valid token instead of loading the user from the database
 * on every request. Trade-off: a role change takes effect when the token expires (1 h).
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AppRequest>();
    const token = extractBearerToken(request.headers.authorization);
    if (!token) throw new UnauthorizedException('Missing bearer token');

    try {
      const payload = await this.jwt.verifyAsync<JwtPayload>(token);
      request.user = { id: payload.sub, email: payload.email, name: payload.name, role: payload.role };
    } catch {
      // Same message for "expired" and "tampered": do not tell an attacker which one it was.
      throw new UnauthorizedException('Invalid or expired token');
    }
    return true;
  }
}

export function extractBearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, token] = header.split(' ');
  return scheme === 'Bearer' && token ? token : null;
}
