import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { API_URL, TOKEN_COOKIE } from '@/lib/config';
import { streamResponse } from '@/test-utils';
import { GET, POST } from './route';

const APP = 'http://localhost:3000';

function request(
  path: string,
  init: { method?: string; cookie?: string; origin?: string; body?: string; contentType?: string } = {},
) {
  const headers = new Headers({ 'content-type': init.contentType ?? 'application/json' });
  if (init.cookie) headers.set('cookie', `${TOKEN_COOKIE}=${init.cookie}`);
  if (init.origin) headers.set('origin', init.origin);
  return new NextRequest(`${APP}/api/backend/${path}`, { method: init.method ?? 'GET', headers, body: init.body });
}

const context = (...path: string[]) => ({ params: Promise.resolve({ path }) });

describe('/api/backend proxy', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
  });

  it('turns the cookie into a Bearer header and keeps the query string', async () => {
    const res = await GET(request('patients?tier=HIGH&page=2', { cookie: 'token-123' }), context('patients'));

    expect(res.status).toBe(200);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${API_URL}/patients?tier=HIGH&page=2`);
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer token-123');
    expect(new Headers(init.headers).get('cookie')).toBeNull(); // cookies are not forwarded
  });

  it('answers 401 without calling the API when there is no cookie', async () => {
    const res = await GET(request('patients'), context('patients'));
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a POST from another site (CSRF) without calling the API', async () => {
    const res = await POST(
      request('alerts/a1/resolve', { method: 'POST', cookie: 'token-123', origin: 'https://evil.example' }),
      context('alerts', 'a1', 'resolve'),
    );
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('forwards a same-origin POST with its body', async () => {
    await POST(
      request('alerts/a1/snooze', { method: 'POST', cookie: 'token-123', origin: APP, body: '{"minutes":60}' }),
      context('alerts', 'a1', 'snooze'),
    );
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${API_URL}/alerts/a1/snooze`);
    expect(init.method).toBe('POST');
    expect(new TextDecoder().decode(init.body)).toBe('{"minutes":60}');
  });

  it('keeps the FHIR media type, so the API applies its FHIR body parser', async () => {
    const bundle = '{"resourceType":"Bundle","type":"collection","entry":[]}';
    await POST(
      request('fhir/import', { method: 'POST', cookie: 'token-123', origin: APP, body: bundle, contentType: 'application/fhir+json' }),
      context('fhir', 'import'),
    );
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${API_URL}/fhir/import`);
    expect(new Headers(init.headers).get('content-type')).toBe('application/fhir+json');
    expect(new TextDecoder().decode(init.body)).toBe(bundle);
  });

  it('passes the API status through (e.g. 409 when an alert was already resolved)', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ statusCode: 409, message: 'Conflict' }, { status: 409 }));
    const res = await POST(
      request('alerts/a1/resolve', { method: 'POST', cookie: 'token-123', origin: APP }),
      context('alerts', 'a1', 'resolve'),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ message: 'Conflict' });
  });

  it('streams Server-Sent Events through without buffering', async () => {
    fetchMock.mockResolvedValueOnce(streamResponse(['event: ping\ndata: \n\n']));
    const res = await GET(request('alerts/stream', { cookie: 'token-123' }), context('alerts', 'stream'));

    expect(res.headers.get('content-type')).toBe('text/event-stream');
    expect(res.headers.get('cache-control')).toBe('no-cache, no-transform');
    expect(res.headers.get('x-accel-buffering')).toBe('no');
    expect(await res.text()).toBe('event: ping\ndata: \n\n');
  });

  it('encodes each path part, so a part cannot add its own query string', async () => {
    await GET(request('notes/x', { cookie: 't' }), context('notes', 'x?view=all'));
    expect(fetchMock.mock.calls[0][0]).toBe(`${API_URL}/notes/x%3Fview%3Dall`);
  });
});
