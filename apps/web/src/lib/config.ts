/** Name of the httpOnly cookie that holds the API token. Browser JavaScript can never read it. */
export const TOKEN_COOKIE = 'cs_token';

/**
 * Where the Next.js SERVER reaches the API. The browser never calls the API directly:
 * it calls /api/backend/... on this app, which adds the token and forwards the request.
 * In Docker the API is http://api:4000; on your machine http://localhost:4000.
 */
export const API_URL = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';
