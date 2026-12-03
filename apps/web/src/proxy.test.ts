import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { TOKEN_COOKIE } from '@/lib/config';
import { fakeJwt } from '@/test-utils';
import { proxy } from './proxy';

function pageRequest(token?: string) {
  const headers = new Headers();
  if (token) headers.set('cookie', `${TOKEN_COOKIE}=${token}`);
  return new NextRequest('http://localhost:3000/patients', { headers });
}

describe('proxy (login redirect)', () => {
  it('lets a request with a valid token through', () => {
    const res = proxy(pageRequest(fakeJwt(600)));
    expect(res.headers.get('location')).toBeNull();
  });

  it('sends a visitor without a cookie to /login', () => {
    const res = proxy(pageRequest());
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('http://localhost:3000/login');
  });

  it('sends an expired token to /login?expired=1 and deletes the cookie', () => {
    const res = proxy(pageRequest(fakeJwt(-60)));
    expect(res.headers.get('location')).toBe('http://localhost:3000/login?expired=1');
    expect(res.headers.get('set-cookie')).toMatch(new RegExp(`${TOKEN_COOKIE}=;`));
  });

  it('treats a broken token like an expired one', () => {
    const res = proxy(pageRequest('garbage'));
    expect(res.headers.get('location')).toContain('/login?expired=1');
  });
});
