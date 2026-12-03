// Used only in Server Components (pages). Reads the token from the cookie on the server.
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { API_URL, TOKEN_COOKIE } from './config';
import { toApiError } from './errors';
import type { User } from './types';

/** GET from the API as the logged-in user. Not logged in or token expired -> login page. */
export async function serverGet<T>(path: string): Promise<T> {
  const token = (await cookies()).get(TOKEN_COOKIE)?.value;
  if (!token) redirect('/login');

  const res = await fetch(`${API_URL}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store', // patient data must always be fresh
  });
  if (res.status === 401) redirect('/login?expired=1');
  if (!res.ok) throw await toApiError(res);
  return (await res.json()) as T;
}

/** cache(): the layout and the page can both ask for the user; the API is called once per request. */
export const getCurrentUser = cache(() => serverGet<User>('/auth/me'));
