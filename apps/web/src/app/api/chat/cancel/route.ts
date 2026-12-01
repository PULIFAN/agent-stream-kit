/** Edge BFF: forward the explicit-cancel call to FastAPI (`/agent/cancel`). */

export const runtime = 'edge';

const AGENT_API_URL = process.env.AGENT_API_URL ?? 'http://127.0.0.1:8000';

export async function POST(request: Request): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const internalSecret = process.env.AGENT_API_INTERNAL_SECRET;
  if (internalSecret) headers['x-internal-secret'] = internalSecret;

  try {
    const upstream = await fetch(`${AGENT_API_URL}/api/v1/agent/cancel`, {
      method: 'POST',
      headers,
      body: await request.text(),
      cache: 'no-store',
    });
    return new Response(upstream.body, {
      status: upstream.status,
      headers: { 'content-type': upstream.headers.get('content-type') ?? 'application/json' },
    });
  } catch {
    // The backend grace-period TTL is the safety net when the API is unreachable.
    return Response.json({ cancelled: false });
  }
}
