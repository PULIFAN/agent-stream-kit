import type { NextRequest } from 'next/server';

export const runtime = 'nodejs';
// 必须动态：SSE 不能被任何静态化/缓存环节接管
export const dynamic = 'force-dynamic';

const UPSTREAM = process.env.AGENT_API_URL ?? 'http://127.0.0.1:8000';
const UPSTREAM_PATH = '/api/v1/agent/stream';

/**
 * 同源代理：浏览器 → Next（本路由）→ FastAPI。
 *
 * 这样做的三个理由：
 * 1. 后端不用对公网暴露，CORS 也不参与真实链路；
 * 2. `Last-Event-ID` 这类自定义头由服务端转发，前端无需关心后端地址；
 * 3. 把 `req.signal` 透给 upstream，浏览器中断时后端能立刻停止生成。
 */
export async function POST(req: NextRequest): Promise<Response> {
  const body = await req.text();
  const lastEventId = req.headers.get('last-event-id');

  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'text/event-stream',
  };
  if (lastEventId) headers['last-event-id'] = lastEventId;

  let upstream: Response;
  try {
    upstream = await fetch(`${UPSTREAM}${UPSTREAM_PATH}`, {
      method: 'POST',
      headers,
      body,
      cache: 'no-store',
      signal: req.signal,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : '未知错误';
    return Response.json(
      {
        code: 'upstream_unreachable',
        message: `连不上后端 ${UPSTREAM}，请确认 uvicorn 已启动。（${message}）`,
        retryable: true,
      },
      { status: 502 },
    );
  }

  // 410 = 续传窗口失效，原样把结构化错误透给前端
  if (!upstream.ok || !upstream.body) {
    const detail = await upstream.text().catch(() => '');
    return new Response(detail || `upstream ${upstream.status}`, {
      status: upstream.status,
      headers: {
        'content-type': upstream.headers.get('content-type') ?? 'application/json',
      },
    });
  }

  return new Response(upstream.body, {
    status: 200,
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    },
  });
}
