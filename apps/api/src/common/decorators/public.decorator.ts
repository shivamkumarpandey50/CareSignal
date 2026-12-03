import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

/**
 * Every route needs a valid JWT by default (JwtAuthGuard is global).
 * @Public() is the explicit opt-out, e.g. for login and health checks.
 * Secure by default: forgetting a decorator locks a route, it never opens one.
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
