import type { ApiErrorBody } from './types';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Reads the API's error body; validation errors arrive as a list of messages. */
export async function toApiError(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => null)) as ApiErrorBody | null;
  const message = Array.isArray(body?.message) ? body.message.join('. ') : (body?.message ?? res.statusText);
  return new ApiError(res.status, message || 'Request failed');
}
