import { type NextRequest, NextResponse } from 'next/server';
import { API_URL, TOKEN_COOKIE } from '@/lib/config';
import { jwtExpiresAt } from '@/lib/jwt';

/**
 * Login through our own server (the "Backend for Frontend" pattern):
 * the API returns a token, and we put it in an httpOnly cookie instead of giving it to the browser.
 * JavaScript on the page (including any injected script, XSS) can never read that cookie.
 */
export async function POST(request: NextRequest) {
  const credentials = await request.json().catch(() => ({}));

  const headers = new Headers({ 'Content-Type': 'application/json' });
  // So the API's audit log and login rate limit see the user's IP, not this server's.
  const clientIp = request.headers.get('x-forwarded-for');
  if (clientIp) headers.set('X-Forwarded-For', clientIp);

  const res = await fetch(`${API_URL}/auth/login`, { method: 'POST', headers, body: JSON.stringify(credentials) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) return NextResponse.json(body, { status: res.status });

  const token = body.accessToken as string;
  const expiresAt = jwtExpiresAt(token);
  const response = NextResponse.json({ user: body.user }); // the token is NOT in the response body
  response.cookies.set(TOKEN_COOKIE, token, {
    httpOnly: true, // not readable by page JavaScript
    sameSite: 'lax', // not sent on cross-site POSTs, which blocks most CSRF
    secure: request.nextUrl.protocol === 'https:',
    path: '/',
    maxAge: expiresAt ? Math.max(0, Math.floor((expiresAt - Date.now()) / 1000)) : 60 * 60,
  });
  return response;
}
