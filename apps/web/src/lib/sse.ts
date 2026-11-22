/**
 * 极简 SSE 解析器（不依赖 eventsource 之类的库）。
 *
 * 为什么不用 EventSource：它是 GET-only，而且不能自定义 header ——
 * 我们要 POST 带 body，还要用 `Last-Event-ID` 主动续传，所以走 fetch + ReadableStream。
 */

export interface SSEFrame {
  id?: string;
  event?: string;
  data: string;
}

/** 解析一个「帧」（已按 \n\n 切好） */
export function parseSSEFrame(raw: string): SSEFrame | null {
  const lines = raw.split('\n');
  const dataLines: string[] = [];
  let id: string | undefined;
  let event: string | undefined;

  for (const line of lines) {
    if (!line || line.startsWith(':')) continue; // 空行 / 注释（heartbeat）

    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);

    if (field === 'data') dataLines.push(value);
    else if (field === 'id') id = value;
    else if (field === 'event') event = value;
  }

  if (dataLines.length === 0) return null;
  return { id, event, data: dataLines.join('\n') };
}

/** 持续读取字节流并按帧回调，直到流结束（或 AbortController 中断） */
export async function readSSE(
  stream: ReadableStream<Uint8Array>,
  onFrame: (frame: SSEFrame) => void,
): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const raw = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const frame = parseSSEFrame(raw);
        if (frame) onFrame(frame);
        boundary = buffer.indexOf('\n\n');
      }
    }

    // 流结束时可能还剩一个没有空行收尾的残帧
    buffer += decoder.decode();
    const tail = parseSSEFrame(buffer.replace(/\r\n/g, '\n'));
    if (tail) onFrame(tail);
  } finally {
    reader.releaseLock();
  }
}
