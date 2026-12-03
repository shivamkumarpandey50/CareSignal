/**
 * Reads the expiry time from a JWT WITHOUT checking its signature.
 * Fine for user experience (redirect to login before the token runs out, set the cookie's lifetime);
 * never for security decisions. The API verifies the signature on every request.
 */
export function jwtExpiresAt(token: string): number | null {
  try {
    const payload = token.split('.')[1];
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
    const { exp } = JSON.parse(json) as { exp?: number };
    return typeof exp === 'number' ? exp * 1000 : null;
  } catch {
    return null;
  }
}
