import { describe, expect, it, vi } from 'vitest';
import { streamResponse } from '@/test-utils';
import { readSse, type SseMessage } from './sse';

/** Runs readSse against a fake stream and collects what it delivers. */
async function collect(chunks: string[]) {
  vi.stubGlobal('fetch', vi.fn(async () => streamResponse(chunks)));
  const messages: SseMessage[] = [];
  const onOpen = vi.fn();
  await readSse('/stream', { onOpen, onMessage: (m) => messages.push(m) }, new AbortController().signal);
  return { messages, onOpen };
}

describe('readSse', () => {
  it('parses named events and calls onOpen once the stream is connected', async () => {
    const { messages, onOpen } = await collect(['event: alert.created\ndata: {"id":"a1"}\n\n']);
    expect(onOpen).toHaveBeenCalledOnce();
    expect(messages).toEqual([{ event: 'alert.created', data: '{"id":"a1"}' }]);
  });

  it('joins messages that are split across network chunks', async () => {
    // One message cut in the middle of a word, the next one in the same chunk as the end of the first.
    const { messages } = await collect(['event: alert.upd', 'ated\ndata: {"id":', '"a2"}\n\nevent: ping\ndata: \n', '\n']);
    expect(messages).toEqual([
      { event: 'alert.updated', data: '{"id":"a2"}' },
      { event: 'ping', data: '' },
    ]);
  });

  it('accepts Windows line endings, skips comments, and joins multi-line data', async () => {
    const { messages } = await collect([': keep-alive comment\r\n\r\ndata: line one\r\ndata: line two\r\n\r\n']);
    expect(messages).toEqual([{ event: 'message', data: 'line one\nline two' }]);
  });

  it('ignores an unfinished message when the stream ends', async () => {
    const { messages } = await collect(['event: alert.created\ndata: {"id":"a3"}\n\n', 'event: alert.created\ndata: {"id":"cut']);
    expect(messages).toHaveLength(1);
  });

  it('rejects when the server answers with an error, so the caller can retry', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 502 })));
    const onOpen = vi.fn();
    await expect(readSse('/stream', { onOpen, onMessage: vi.fn() }, new AbortController().signal)).rejects.toThrow('502');
    expect(onOpen).not.toHaveBeenCalled();
  });
});
