import { describe, expect, it } from 'vitest';
import { fakeJwt } from '@/test-utils';
import { jwtExpiresAt } from './jwt';

describe('jwtExpiresAt', () => {
  it('reads the exp claim and returns it in milliseconds', () => {
    const before = Date.now();
    const expiresAt = jwtExpiresAt(fakeJwt(3600));
    expect(expiresAt).not.toBeNull();
    // exp is stored in whole seconds, so allow up to 1 s of rounding.
    expect(expiresAt!).toBeGreaterThan(before + 3600_000 - 1000);
    expect(expiresAt!).toBeLessThanOrEqual(Date.now() + 3600_000);
  });

  it('handles base64url characters (- and _) in the payload', () => {
    // A name that encodes to base64 with "+" and "/" (base64url turns them into "-" and "_").
    const payload = Buffer.from(JSON.stringify({ exp: 2_000_000_000, name: '~~~???>>>' })).toString('base64url');
    expect(payload).toMatch(/[-_]/);
    expect(jwtExpiresAt(`x.${payload}.y`)).toBe(2_000_000_000_000);
  });

  it('returns null for anything that is not a usable token', () => {
    expect(jwtExpiresAt('not-a-jwt')).toBeNull();
    expect(jwtExpiresAt('a.%%%.c')).toBeNull();
    const noExp = Buffer.from(JSON.stringify({ sub: 'x' })).toString('base64url');
    expect(jwtExpiresAt(`a.${noExp}.c`)).toBeNull();
  });
});
