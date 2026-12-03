'use client';

import { toApiError } from './errors';

/**
 * For Client Components. Calls our own Next.js server (/api/backend/...), which adds the
 * token from the httpOnly cookie and forwards to the API. The token never reaches browser JS.
 */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const isForm = init.body instanceof FormData;
  const res = await fetch(`/api/backend${path}`, {
    ...init,
    headers: isForm || !init.body ? init.headers : { 'Content-Type': 'application/json', ...init.headers },
  });
  if (res.status === 401) {
    window.location.href = '/login?expired=1';
    throw await toApiError(res);
  }
  if (!res.ok) throw await toApiError(res);
  return (await res.json()) as T;
}

export const postJson = <T>(path: string, body?: unknown) =>
  api<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
