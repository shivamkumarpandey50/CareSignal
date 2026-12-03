import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';
import { TOKEN_COOKIE } from '@/lib/config';
import { fakeJwt } from '@/test-utils';
import { POST } from './route';

function loginRequest(extraHeaders: Record<string, string> = {}) {
  return new NextRequest('http://localhost:3000/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...extraHeaders },
    body: JSON.stringify({ email: 'doctor@caresignal.test', password: 'test-password' }),
  });
}

describe('POST /api/auth/login', () => {
  it('puts the token in an httpOnly cookie and never in the response body', async () => {
    const token = fakeJwt(3600);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ accessToken: token, user: { id: 'u1', name: 'Dr. Test', role: 'DOCTOR' } })),
    );

    const res = await POST(loginRequest());

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ user: { id: 'u1', name: 'Dr. Test', role: 'DOCTOR' } });
    expect(JSON.stringify(body)).not.toContain(token);

    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toContain(`${TOKEN_COOKIE}=${token}`);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(cookie).not.toMatch(/Secure/i); // plain http in local development
    // The cookie lives as long as the token (about one hour).
    const maxAge = Number(/Max-Age=(\d+)/i.exec(cookie)?.[1]);
    expect(maxAge).toBeGreaterThan(3590);
    expect(maxAge).toBeLessThanOrEqual(3600);
  });

  it('marks the cookie Secure behind an HTTPS proxy (Caddy ends HTTPS, then calls us over http)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ accessToken: fakeJwt(3600), user: {} })));

    const res = await POST(loginRequest({ 'x-forwarded-proto': 'https' }));

    expect(res.headers.get('set-cookie')).toMatch(/;\s*Secure/i);
  });

  it('forwards the user IP so the API rate limit and audit log see the real client', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ accessToken: fakeJwt(60), user: {} }));
    vi.stubGlobal('fetch', fetchMock);

    await POST(loginRequest({ 'x-forwarded-for': '203.0.113.7' }));

    const init = fetchMock.mock.calls[0][1];
    expect(new Headers(init.headers).get('x-forwarded-for')).toBe('203.0.113.7');
  });

  it('passes a failed login through and sets no cookie', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ statusCode: 401, message: 'Invalid email or password' }, { status: 401 })));

    const res = await POST(loginRequest());

    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ message: 'Invalid email or password' });
    expect(res.headers.get('set-cookie')).toBeNull();
  });
});
