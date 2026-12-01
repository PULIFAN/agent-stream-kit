/**
 * Edge BFF: zero-buffer passthrough for the HITL `/action` resume stream.
 * The response is a brand-new SSE stream that continues the same `message_id`.
 */

export const runtime = 'edge';

const AGENT_API_URL = process.env.AGENT_API_URL ?? 'http://127.0.0.1:8000';

const SSE_HEADERS: Record<string, string> = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  'X-Accel-Buffering': 'no',
};

export async function POST(request: Request): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const lastEventId = request.headers.get('last-event-id');
  if (lastEventId) headers['last-event-id'] = lastEventId;
  const internalSecret = process.env.AGENT_API_INTERNAL_SECRET;
  if (internalSecret) headers['x-internal-secret'] = internalSecret;

  const upstream = await fetch(`${AGENT_API_URL}/api/v1/agent/action`, {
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
