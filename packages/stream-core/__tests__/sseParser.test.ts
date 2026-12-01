import { describe, expect, it } from 'vitest';

import { SSEParser, iterateSSE, parseSSEFrame } from '../src/sseParser';

function encoder() {
  return new TextEncoder();
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<unknown[]> {
  const frames: unknown[] = [];
  for await (const frame of iterateSSE(stream)) frames.push(frame);
  return frames;
}

function byteStream(chunks: string[], split?: number): ReadableStream<Uint8Array> {
  const enc = encoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        const bytes = enc.encode(chunk);
        if (split && bytes.length > split) {
          for (let i = 0; i < bytes.length; i += split) controller.enqueue(bytes.slice(i, i + split));
        } else {
          controller.enqueue(bytes);
        }
      }
      controller.close();
    },
  });
}

describe('parseSSEFrame', () => {
  it('parses id, event and data', () => {
    const frame = parseSSEFrame('id: 1\nevent: message\ndata: {"a":1}');
    expect(frame).toEqual({ id: '1', event: 'message', data: '{"a":1}' });
  });

  it('ignores comment (heartbeat) frames', () => {
    expect(parseSSEFrame(': ping')).toBeNull();
  });

  it('joins multiple data lines with newlines', () => {
    const frame = parseSSEFrame('data: a\ndata: b');
    expect(frame?.data).toBe('a\nb');
  });

  it('accepts a field without a colon as empty value', () => {
    expect(parseSSEFrame('data')?.data).toBe('');
  });
});

describe('SSEParser incremental', () => {
  it('handles a frame split across arbitrary chunk boundaries', () => {
    const parser = new SSEParser();
    const text = 'id: 1\nevent: message\ndata: {"x":1}\n\nid: 2\ndata: {"x":2}\n\n';
    const frames: unknown[] = [];
    for (const char of text) frames.push(...parser.push(char));
    expect(frames).toHaveLength(2);
    expect(frames[1]).toMatchObject({ id: '2', data: '{"x":2}' });
  });

  it('normalizes CRLF and CR line endings, including CRLF split across chunks', () => {
    const parser = new SSEParser();
    expect(parser.push('id: 1\r')).toEqual([]);
    // A trailing lone `\r` waits for the next chunk (it may be half of `\r\n`),
    // so the frame closes one chunk later.
    expect(parser.push('\ndata: a\r\n\r')).toEqual([]);
    expect(parser.push('\n')).toEqual([{ id: '1', data: 'a' }]);
    expect(parser.push('id: 2\rdata: b\r\r')).toEqual([]);
    expect(parser.push('\n')).toEqual([{ id: '2', data: 'b' }]);
  });

  it('emits a trailing frame that is not closed by a blank line on flush', () => {
    const parser = new SSEParser();
    expect(parser.push('id: 9\ndata: tail')).toEqual([]);
    expect(parser.flush()).toEqual({ id: '9', data: 'tail' });
    expect(parser.flush()).toBeNull();
  });

  it('keeps the last id when a frame has no id field', () => {
    const parser = new SSEParser();
    const frames = parser.push('id: 5\ndata: a\n\ndata: b\n\n');
    expect(frames).toEqual([{ id: '5', data: 'a' }, { id: '5', data: 'b' }]);
  });
});

describe('iterateSSE', () => {
  it('yields frames from a byte stream and skips heartbeats', async () => {
    const frames = await collect(
      byteStream([': ping\n\nid: 1\ndata: {"a":1}\n\n: ping\n\nid: 2\ndata: {"b":2}\n\n']),
    );
    expect(frames).toEqual([
      { id: '1', data: '{"a":1}' },
      { id: '2', data: '{"b":2}' },
    ]);
  });

  it('survives multi-byte characters split across chunks', async () => {
    const frames = await collect(byteStream(['id: 1\ndata: {"t":"中文✅"}\n\n'], 1));
    expect(frames).toEqual([{ id: '1', data: '{"t":"中文✅"}' }]);
  });

  it('stops reading when the signal aborts', async () => {
    const controller = new AbortController();
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(encoder().encode('data: one\n\n'));
        setTimeout(() => controller.abort(), 5);
      },
    });
    const frames: unknown[] = [];
    for await (const frame of iterateSSE(stream, controller.signal)) frames.push(frame);
    expect(frames).toEqual([{ data: 'one' }]);
  });
});
