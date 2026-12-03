import type { Request } from 'express';
import type { Role } from '../../generated/prisma/enums';

/** What we put inside the JWT. Kept small: no patient data, nothing secret. */
export interface JwtPayload {
  sub: string; // user id ("subject" is the standard JWT claim name)
  email: string;
  name: string;
  role: Role;
}

/** The logged-in user, attached to the request by JwtAuthGuard. */
export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

/** Express request plus the two things our middleware and guards add to it. */
export interface AppRequest extends Request {
  user?: AuthUser;
  requestId?: string;
}
