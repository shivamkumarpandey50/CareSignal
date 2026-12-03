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
    secure: isHttps(request), // the browser only sends a Secure cookie over HTTPS
    path: '/',
    maxAge: expiresAt ? Math.max(0, Math.floor((expiresAt - Date.now()) / 1000)) : 60 * 60,
  });
  return response;
}

/**
 * Was the page opened over HTTPS? In production a reverse proxy (Caddy) ends HTTPS and talks plain
 * HTTP to this server, so our own URL always says http. The proxy reports the original protocol in
 * X-Forwarded-Proto (and overwrites any value a client sent), so that header is asked first.
 */
function isHttps(request: NextRequest): boolean {
  const forwarded = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  return (forwarded ?? request.nextUrl.protocol.replace(':', '')) === 'https';
}
