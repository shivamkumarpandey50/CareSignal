'use client';

export interface SseMessage {
  event: string;
  data: string;
}

/**
 * Reads a Server-Sent Events stream with fetch() instead of EventSource.
 * Why: EventSource cannot send headers. Here the request goes to our own Next.js proxy,
 * which adds the Bearer token from the httpOnly cookie, so the token never sits in a URL.
 *
 * The SSE text format is simple: lines like "event: x" and "data: y", and a blank line
 * ends one message. Resolves when the stream ends; rejects on a network error.
 */
export async function readSse(
  url: string,
  handlers: { onOpen: () => void; onMessage: (message: SseMessage) => void },
  signal: AbortSignal,
) {
  const res = await fetch(url, { headers: { Accept: 'text/event-stream' }, signal });
  if (res.status === 401) {
    window.location.href = '/login?expired=1';
    return;
  }
  if (!res.ok || !res.body) throw new Error(`Stream failed with ${res.status}`);
  handlers.onOpen();

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';

  while (true) {
    const { value, done } = await reader.read();
    if (done) return;
    // Chunks do not line up with messages: keep the unfinished end in the buffer.
    buffer += value.replace(/\r\n/g, '\n');
    let end: number;
    while ((end = buffer.indexOf('\n\n')) !== -1) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const message = parseBlock(block);
      if (message) handlers.onMessage(message);
    }
  }
}

function parseBlock(block: string): SseMessage | null {
  let event = 'message';
  const data: string[] = [];
  for (const line of block.split('\n')) {
    if (line.startsWith(':')) continue; // a comment line
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
    if (field === 'event') event = value;
    if (field === 'data') data.push(value);
  }
  return data.length || event !== 'message' ? { event, data: data.join('\n') } : null;
}
