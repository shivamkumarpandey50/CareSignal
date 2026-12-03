import { type NextRequest, NextResponse } from 'next/server';
import { API_URL, TOKEN_COOKIE } from '@/lib/config';

/**
 * Forwards /api/backend/<path> to the API with the token from the httpOnly cookie.
 * The browser only ever talks to this app; it never holds the token.
 * Responses are streamed through unchanged, so Server-Sent Events (alerts/stream) work too.
 */
async function forward(request: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;

  // CSRF defence for cookie auth: a state-changing request must come from our own pages.
  // (sameSite=lax on the cookie already blocks most cross-site POSTs; this is a second layer.)
  if (request.method !== 'GET' && !isSameOrigin(request)) {
    return NextResponse.json({ statusCode: 403, message: 'Cross-site request refused' }, { status: 403 });
  }

  const token = request.cookies.get(TOKEN_COOKIE)?.value;
  if (!token) return NextResponse.json({ statusCode: 401, message: 'Not logged in' }, { status: 401 });

  const headers = new Headers({ Authorization: `Bearer ${token}` });
  for (const name of ['content-type', 'accept']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  const upstream = await fetch(`${API_URL}/${path.map(encodeURIComponent).join('/')}${request.nextUrl.search}`, {
    method: request.method,
    headers,
    // Bodies are small (notes at most 2 MB, FHIR bundles at most 5 MB), so reading them fully is simpler than streaming.
    body: request.method === 'GET' ? undefined : await request.arrayBuffer(),
    signal: request.signal, // browser closes the page -> we stop waiting (and the SSE stream closes)
    cache: 'no-store',
  });

  const responseHeaders = new Headers();
  const contentType = upstream.headers.get('content-type');
  if (contentType) responseHeaders.set('content-type', contentType);
  if (contentType?.includes('text/event-stream')) {
    // no-transform: do not gzip or buffer the stream, or events would arrive late or all at once.
    responseHeaders.set('cache-control', 'no-cache, no-transform');
    responseHeaders.set('x-accel-buffering', 'no');
  }
  return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
}

/**
 * The page that sent the request (Origin) must be on the same host the browser asked for (Host).
 * Not compared with request.nextUrl: in Docker the server only knows its inside address
 * (localhost:3000), while the browser uses the mapped port (localhost:3002).
 * A browser always sends the real Host, and a page on another site cannot change it.
 */
function isSameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true; // same-origin GET/HEAD and non-browser clients; the cookie is still SameSite=Lax
  try {
    return new URL(origin).host === request.headers.get('host');
  } catch {
    return false; // "null" or a malformed Origin
  }
}

export const GET = forward;
export const POST = forward;
