import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '../../generated/prisma/enums';
import type { AuthUser } from '../types/auth-user';
import { RolesGuard } from './roles.guard';

class FakeController {}
function fakeHandler() {}

function contextWithUser(user?: AuthUser): ExecutionContext {
  return {
    getHandler: () => fakeHandler,
    getClass: () => FakeController,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as unknown as ExecutionContext;
}

const doctor: AuthUser = { id: 'u1', email: 'd@caresignal.test', name: 'Doc', role: Role.DOCTOR };

describe('RolesGuard', () => {
  const reflector = new Reflector();
  const guard = new RolesGuard(reflector);

  afterEach(() => jest.restoreAllMocks());

  it('allows any logged-in user when the route has no @Roles()', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(undefined);
    expect(guard.canActivate(contextWithUser(doctor))).toBe(true);
  });

  it('allows a user whose role is in the list', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue([Role.ADMIN, Role.DOCTOR]);
    expect(guard.canActivate(contextWithUser(doctor))).toBe(true);
  });

  it('throws 403 when the role is not in the list', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue([Role.ADMIN, Role.COORDINATOR]);
    expect(() => guard.canActivate(contextWithUser(doctor))).toThrow(ForbiddenException);
  });

  it('throws 403 when there is no user on a role-restricted route', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue([Role.ADMIN]);
    expect(() => guard.canActivate(contextWithUser(undefined))).toThrow(ForbiddenException);
  });
});
