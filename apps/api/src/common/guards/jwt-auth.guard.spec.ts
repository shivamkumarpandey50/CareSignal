import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Role } from '../../generated/prisma/enums';
import type { AppRequest, JwtPayload } from '../types/auth-user';
import { extractBearerToken, JwtAuthGuard } from './jwt-auth.guard';

const SECRET = 'test-secret-at-least-16-chars';
const payload: JwtPayload = { sub: 'user-1', email: 'doc@caresignal.test', name: 'Doc', role: Role.DOCTOR };

// Stand-ins for a controller class and its route method (metadata is read from these).
class FakeController {}
function fakeHandler() {}

function contextFor(request: Partial<AppRequest>): ExecutionContext {
  return {
    getHandler: () => fakeHandler,
    getClass: () => FakeController,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('extractBearerToken', () => {
  it.each([
    ['Bearer abc.def.ghi', 'abc.def.ghi'],
    [undefined, null],
    ['', null],
    ['Basic abc', null],
    ['Bearer', null],
  ])('%p -> %p', (header, expected) => {
    expect(extractBearerToken(header)).toBe(expected);
  });
});

describe('JwtAuthGuard', () => {
  const jwt = new JwtService({ secret: SECRET });
  const reflector = new Reflector();
  const guard = new JwtAuthGuard(jwt, reflector);

  afterEach(() => jest.restoreAllMocks());

  it('lets @Public() routes through without a token', async () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(true);
    await expect(guard.canActivate(contextFor({ headers: {} }))).resolves.toBe(true);
  });

  it('rejects a request with no token', async () => {
    await expect(guard.canActivate(contextFor({ headers: {} }))).rejects.toThrow(UnauthorizedException);
  });

  it('attaches the user for a valid token', async () => {
    const token = await jwt.signAsync(payload);
    const request: Partial<AppRequest> = { headers: { authorization: `Bearer ${token}` } };

    await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);
    expect(request.user).toEqual({ id: 'user-1', email: payload.email, name: 'Doc', role: Role.DOCTOR });
  });

  it('rejects a token signed with a different secret', async () => {
    const forged = await new JwtService({ secret: 'some-other-secret-value' }).signAsync(payload);
    const request = { headers: { authorization: `Bearer ${forged}` } };
    await expect(guard.canActivate(contextFor(request))).rejects.toThrow('Invalid or expired token');
  });

  it('rejects an expired token', async () => {
    const expired = await jwt.signAsync(payload, { expiresIn: -10 });
    const request = { headers: { authorization: `Bearer ${expired}` } };
    await expect(guard.canActivate(contextFor(request))).rejects.toThrow(UnauthorizedException);
  });
});
