/**
 * Standard SSE frame parsing over `fetch` + `ReadableStream`.
 *
 * Why not `EventSource`: it is GET-only and cannot set custom headers. We need
 * POST + body and an explicit `Last-Event-ID` on reconnect, so we parse frames
 * ourselves. The parser is a pure incremental state machine so it can be unit
 * tested without any network.
 */

export interface SSEFrame {
  id?: string;
  event?: string;
  data: string;
}

/** Find the index of the next line terminator (`\n` or `\r`), or -1. */
function findLineEnd(buffer: string): number {
  const lf = buffer.indexOf('\n');
  const cr = buffer.indexOf('\r');
  if (lf === -1) return cr;
  if (cr === -1) return lf;
  return Math.min(lf, cr);
}

/**
 * Incremental parser. Feed arbitrary string chunks with `push()`; it emits
 * complete frames as they arrive. Handles `\n`, `\r\n` and `\r` line endings,
 * including a CRLF split across two chunks.
 */
export class SSEParser {
  private buffer = '';
  private dataLines: string[] = [];
  private id: string | undefined;
  private event: string | undefined;

  /** Feed a chunk; returns every complete frame it contained. */
  push(chunk: string): SSEFrame[] {
    this.buffer += chunk;
    const frames: SSEFrame[] = [];

    for (;;) {
      const idx = findLineEnd(this.buffer);
      if (idx === -1) break;

      const terminator = this.buffer[idx];
      let lineLength = 1;
      if (terminator === '\r') {
        // A trailing `\r` may be the first half of a `\r\n` pair: wait for more input.
        if (idx === this.buffer.length - 1) break;
        if (this.buffer[idx + 1] === '\n') lineLength = 2;
      }

      const line = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + lineLength);
      const frame = this.processLine(line);
      if (frame) frames.push(frame);
    }

    return frames;
  }

  /** Call once the stream has ended; emits a trailing frame not closed by a blank line. */
  flush(): SSEFrame | null {
    let frame: SSEFrame | null = null;
    if (this.buffer.length > 0) {
      const line = this.buffer.replace(/[\r\n]+$/, '');
      this.buffer = '';
      frame = this.processLine(line) ?? this.dispatch();
    } else {
      frame = this.dispatch();
    }
    return frame;
  }

  private processLine(line: string): SSEFrame | null {
    if (line === '') return this.dispatch();

    // Comment line (heartbeat `: ping`) — ignore.
    if (line.startsWith(':')) return null;

    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);

    switch (field) {
      case 'data':
        this.dataLines.push(value);
        break;
      case 'event':
        this.event = value;
        break;
      case 'id':
        if (!value.includes('\u0000')) this.id = value;
        break;
      default:
        // `retry` and unknown fields are ignored on purpose.
        break;
    }
    return null;
  }

  private dispatch(): SSEFrame | null {
    if (this.dataLines.length === 0) {
      // Per spec, reset the event type buffer on dispatch even if nothing is emitted.
      this.event = undefined;
      return null;
    }
    const frame: SSEFrame = { data: this.dataLines.join('\n') };
    if (this.id !== undefined) frame.id = this.id;
    if (this.event !== undefined) frame.event = this.event;
    this.dataLines = [];
    this.event = undefined;
    return frame;
  }
}

/** Parse one complete frame (already split on blank lines). Mostly for tests and tooling. */
export function parseSSEFrame(raw: string): SSEFrame | null {
  const parser = new SSEParser();
  const frames = parser.push(`${raw}\n\n`);
  return frames[0] ?? null;
}

/**
 * Read a `fetch` response body and yield SSE frames until the stream ends or
 * the signal aborts. Comment frames are swallowed (they only keep the socket warm).
 */
export async function* iterateSSE(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<SSEFrame, void, void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const parser = new SSEParser();

  const abort = () => void reader.cancel().catch(() => undefined);
  signal?.addEventListener('abort', abort, { once: true });

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      for (const frame of parser.push(decoder.decode(value, { stream: true }))) yield frame;
    }
    const tail = parser.push(decoder.decode());
    for (const frame of tail) yield frame;
    const last = parser.flush();
    if (last) yield last;
  } finally {
    signal?.removeEventListener('abort', abort);
    reader.releaseLock();
  }
}
