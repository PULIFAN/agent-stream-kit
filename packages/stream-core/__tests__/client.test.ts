import { describe, expect, it } from 'vitest';

import { DEFAULT_RECONNECT_DELAYS_MS, StreamClient, type RunOutcome } from '../src/client';
import type { StreamRequest } from '../src/types';

interface Call {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function sseResponse(frames: string[]): Response {
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) controller.enqueue(enc.encode(frame));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const request: StreamRequest = { session_id: 'sess_01', message_id: 'msg_01', prompt: 'hi', history: [] };

function harness(script: Array<(call: Call) => Response | Promise<Response> | never>) {
  const calls: Call[] = [];
  const sleeps: number[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const call: Call = {
      url: String(input),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
    };
    calls.push(call);
    const handler = script[calls.length - 1];
    if (!handler) throw new Error(`unexpected fetch #${calls.length}`);
    return handler(call);
  };
  const client = new StreamClient({ fetch: fetchImpl, sleep: async (ms) => void sleeps.push(ms) });
  return { client, calls, sleeps };
}

async function settle(client: StreamClient, outcome: Promise<RunOutcome>) {
  return outcome;
}

describe('StreamClient — happy path', () => {
  it('delivers events in order and resolves completed', async () => {
    const { client } = harness([
      () =>
        sseResponse([
          'id: 1\ndata: {"event_id":"1","message_id":"msg_01","type":"text_delta","payload":{"delta":"a"}}\n\n',
          ': ping\n\n',
          'id: 2\ndata: {"event_id":"2","message_id":"msg_01","type":"done","payload":{"reason":"completed"}}\n\n',
        ]),
    ]);
    const events: string[] = [];
    const outcome = await client.run({ request }, { onEvent: (e) => events.push(e.type) }).outcome;
    expect(outcome).toBe('completed');
    expect(events).toEqual(['text_delta', 'done']);
    expect(client.isRunning('msg_01')).toBe(false);
  });

  it('skips malformed frames without breaking the stream', async () => {
    const { client } = harness([() => sseResponse(['data: not-json\n\n', 'id: 1\ndata: {"event_id":"1","message_id":"msg_01","type":"done","payload":{"reason":"completed"}}\n\n'])]);
    const outcome = await client.run({ request }, { onEvent: () => undefined }).outcome;
    expect(outcome).toBe('completed');
  });

  it('sends BYOK headers from getHeaders on every request', async () => {
    const { client, calls } = harness([() => sseResponse(['id: 1\ndata: {"event_id":"1","message_id":"msg_01","type":"done","payload":{"reason":"completed"}}\n\n'])]);
    const withHeaders = new StreamClient({
      fetch: async (input, init) => {
        calls.push({ url: String(input), headers: (init?.headers ?? {}) as Record<string, string>, body: {} });
        return sseResponse(['id: 1\ndata: {"event_id":"1","message_id":"msg_01","type":"done","payload":{"reason":"completed"}}\n\n']);
      },
      getHeaders: () => StreamClient.llmHeaders({ apiKey: 'k', baseUrl: 'https://x/v1', model: 'm' }),
      sleep: async () => undefined,
    });
    await settle(withHeaders, withHeaders.run({ request }, { onEvent: () => undefined }).outcome);
    expect(calls[0]?.headers).toMatchObject({ 'X-LLM-API-Key': 'k', 'X-LLM-Base-URL': 'https://x/v1', 'X-LLM-Model': 'm' });
    void client;
  });
});

describe('StreamClient — reconnect with Last-Event-ID', () => {
  it('reconnects with the cursor and resumes seamlessly after a dropped connection', async () => {
    const { client, calls, sleeps } = harness([
      () => sseResponse(['id: 12\ndata: {"event_id":"12","message_id":"msg_01","type":"text_delta","payload":{"delta":"a"}}\n\n']),
      () =>
        sseResponse([
          'id: 12\ndata: {"event_id":"12","message_id":"msg_01","type":"text_delta","payload":{"delta":"a"}}\n\n',
          'id: 13\ndata: {"event_id":"13","message_id":"msg_01","type":"text_delta","payload":{"delta":"b"}}\n\n',
          'id: 14\ndata: {"event_id":"14","message_id":"msg_01","type":"done","payload":{"reason":"completed"}}\n\n',
        ]),
    ]);
    const deltas: string[] = [];
    const reconnects: number[] = [];
    const outcome = await client.run({ request }, {
      onEvent: (e) => e.type === 'text_delta' && deltas.push(e.payload.delta),
      onReconnect: (info) => reconnects.push(info.lastEventId),
    }).outcome;
    expect(outcome).toBe('completed');
    expect(calls[1]?.headers['Last-Event-ID']).toBe('12');
    expect(sleeps).toEqual([500]);
    expect(reconnects).toEqual([12]);
    // The client forwards every frame it receives; the reducer is what makes replay idempotent.
    expect(deltas).toEqual(['a', 'a', 'b']);
  });

  it('uses exponential backoff and gives up after the budget is exhausted', async () => {
    const script = Array.from({ length: 5 }, () => () => sseResponse([]));
    const { client, calls, sleeps } = harness(script);
    const outcome = await client.run({ request }, { onEvent: () => undefined }).outcome;
    expect(outcome).toBe('reconnect_exhausted');
    expect(sleeps).toEqual([...DEFAULT_RECONNECT_DELAYS_MS]);
    expect(calls).toHaveLength(4);
  });

  it('resumes from an explicit cursor when attaching to a live run', async () => {
    const { client, calls } = harness([() => sseResponse(['id: 8\ndata: {"event_id":"8","message_id":"msg_01","type":"done","payload":{"reason":"completed"}}\n\n'])]);
    const outcome = await client.run({ request, lastEventId: 7 }, { onEvent: () => undefined }).outcome;
    expect(outcome).toBe('completed');
    expect(calls[0]?.headers['Last-Event-ID']).toBe('7');
  });
});

describe('StreamClient — cancel and abort', () => {
  it('abort() stops locally and reports aborted', async () => {
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
    const enc = new TextEncoder();
    const { client } = harness([
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              streamController = controller;
              controller.enqueue(enc.encode('id: 1\ndata: {"event_id":"1","message_id":"msg_01","type":"text_delta","payload":{"delta":"a"}}\n\n'));
            },
          }),
          { status: 200 },
        ),
    ]);
    const events: string[] = [];
    const handle = client.run({ request }, { onEvent: (e) => events.push(e.type) });
    await new Promise((r) => setTimeout(r, 5));
    handle.abort();
    expect(await handle.outcome).toBe('aborted');
    expect(events).toEqual(['text_delta']);
    void streamController;
  });

  it('cancel() aborts and posts to the cancel endpoint with the message id', async () => {
    const enc = new TextEncoder();
    const { client, calls } = harness([
      () =>
        new Response(
          new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(enc.encode('id: 1\ndata: {"event_id":"1","message_id":"msg_01","type":"text_delta","payload":{"delta":"a"}}\n\n')) }),
          { status: 200 },
        ),
      () => jsonResponse(200, { cancelled: true }),
    ]);
    const handle = client.run({ request }, { onEvent: () => undefined });
    await new Promise((r) => setTimeout(r, 5));
    await handle.cancel();
    expect(await handle.outcome).toBe('aborted');
    expect(calls[1]?.url).toBe('/api/chat/cancel');
    expect(calls[1]?.body).toEqual({ message_id: 'msg_01' });
  });
});

describe('StreamClient — errors and actions', () => {
  it('reports a non-2xx response through onTransportError', async () => {
    const { client } = harness([() => jsonResponse(409, { code: 'already_decided', message: 'already decided' })]);
    const errors: string[] = [];
    const outcome = await client.run({ request }, { onEvent: () => undefined, onTransportError: (e) => errors.push(e.message) }).outcome;
    expect(outcome).toBe('failed');
    expect(errors).toEqual(['already decided']);
  });

  it('posts the action body first and reconnects through /stream', async () => {
    const { client, calls, sleeps } = harness([
      () => sseResponse(['id: 9\ndata: {"event_id":"9","message_id":"msg_01","type":"text_delta","payload":{"delta":"a"}}\n\n']),
      () => sseResponse(['id: 9\ndata: {"event_id":"9","message_id":"msg_01","type":"text_delta","payload":{"delta":"a"}}\n\n', 'id: 10\ndata: {"event_id":"10","message_id":"msg_01","type":"done","payload":{"reason":"completed"}}\n\n']),
    ]);
    const outcome = await client.run(
      {
        request,
        lastEventId: 8,
        action: { session_id: 'sess_01', message_id: 'msg_01', tool_call_id: 'c9', decision: 'approve' },
      },
      { onEvent: () => undefined },
    ).outcome;
    expect(outcome).toBe('completed');
    expect(calls[0]?.url).toBe('/api/chat/action');
    expect(calls[0]?.body).toMatchObject({ tool_call_id: 'c9', decision: 'approve' });
    expect(calls[0]?.headers['Last-Event-ID']).toBe('8');
    expect(calls[1]?.url).toBe('/api/chat');
    expect(calls[1]?.headers['Last-Event-ID']).toBe('9');
    expect(sleeps).toEqual([500]);
  });

  it('maps HTTP 429 to RATE_LIMITED', async () => {
    const { client } = harness([() => jsonResponse(429, { message: 'slow down' })]);
    const codes: string[] = [];
    await client.run({ request }, { onEvent: () => undefined, onTransportError: (e) => codes.push(e.code) }).outcome;
    expect(codes).toEqual(['RATE_LIMITED']);
  });
});
