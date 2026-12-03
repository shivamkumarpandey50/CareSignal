import { type NextRequest, NextResponse } from 'next/server';
import { TOKEN_COOKIE } from '@/lib/config';
import { jwtExpiresAt } from '@/lib/jwt';

/**
 * Runs before every page (Next.js 16 "proxy", formerly "middleware").
 * Only a fast, friendly check: no cookie or an expired token -> go to the login page.
 * It is NOT the security check; the API verifies the token and the role on every request.
 */
export function proxy(request: NextRequest) {
  const token = request.cookies.get(TOKEN_COOKIE)?.value;
  const expiresAt = token ? jwtExpiresAt(token) : null;
  if (token && expiresAt && expiresAt > Date.now()) return NextResponse.next();

  const login = new URL('/login', request.url);
  if (token) login.searchParams.set('expired', '1');
  const response = NextResponse.redirect(login);
  response.cookies.delete(TOKEN_COOKIE);
  return response;
}

export const config = {
  // Every page except the login page, our API routes and static files.
  matcher: ['/((?!login|api|_next/static|_next/image|favicon.ico).*)'],
};
