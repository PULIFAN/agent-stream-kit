# ADR 003: Edge BFF with Zero-Buffer Passthrough

## Context

The browser must not talk to FastAPI directly (CORS, URL exposure, secret injection, later auth). A classic Next.js Node BFF easily becomes a buffering proxy: reaching for `await res.text()` or any line-based transformation adds a full-response latency floor and destroys token-level streaming.

## Decision

The BFF routes under `app/api/chat/*` run on the **Edge runtime** and forward `upstreamResponse.body` **unmodified** into `new Response(upstream.body, …)`. Only request headers are filtered/forwarded (`Last-Event-ID`, BYOK `X-LLM-*`, an injected internal secret). Response headers are forced to `text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`.

The routes are deliberately dumb: no JSON parsing of the stream, no aggregation, no persistence.

## Consequences

- End-to-end latency equals direct browser→FastAPI; the BFF adds no first-byte or per-frame cost.
- Secrets (internal secret) stay server-side; BYOK keys flow through headers without ever touching disk or logs.
- Edge runtime limits apply (no Node APIs in these routes); anything that needs Node must live in the FastAPI service, which keeps the architecture honest.
