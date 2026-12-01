/**
 * Edge BFF: zero-buffer passthrough to the FastAPI `/stream` endpoint.
 *
 * The upstream `ReadableStream` is forwarded untouched — no `await res.text()`,
 * no per-line JSON decoding here. Any buffering in this layer would destroy
 * token-level streaming latency.
 */

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

const AGENT_API_URL = process.env.AGENT_API_URL ?? 'http://127.0.0.1:8000';

const SSE_HEADERS: Record<string, string> = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  'X-Accel-Buffering': 'no',
};

/** Browser → BFF headers that must reach the FastAPI service. */
const FORWARDED_HEADERS = [
  'last-event-id',
  'x-llm-api-key',
  'x-llm-base-url',
  'x-llm-model',
] as const;

export async function POST(request: Request): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  for (const name of FORWARDED_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers[name] = value;
  }
  const internalSecret = process.env.AGENT_API_INTERNAL_SECRET;
  if (internalSecret) headers['x-internal-secret'] = internalSecret;

  const upstream = await fetch(`${AGENT_API_URL}/api/v1/agent/stream`, {
    method: 'POST',
    headers,
    body: await request.text(),
    cache: 'no-store',
  });

  if (!upstream.ok || !upstream.body) {
    return new Response(upstream.body, {
      status: upstream.status,
      headers: { 'content-type': upstream.headers.get('content-type') ?? 'application/json' },
    });
  }
  return new Response(upstream.body, { status: upstream.status, headers: SSE_HEADERS });
}
