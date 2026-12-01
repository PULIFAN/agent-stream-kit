# ADR 001: Server-Sent Events over WebSockets

## Context

The template must stream agent events (thinking deltas, tool calls, Generative UI cards, text) from a Python backend to a browser. Two bidirectional-looking candidates: WebSockets and SSE.

Agent chat is not truly bidirectional: the upstream direction is tiny (a prompt, an approval, a cancel), while the downstream is a high-frequency event firehose. WebSockets also lose the free HTTP semantics the template depends on: standard proxies, HTTP/2 multiplexing, `Last-Event-ID`-style resume conventions, and platform `fetch` streaming in Edge runtimes.

## Decision

Use **SSE over HTTP POST** (`text/event-stream` responses to `POST` requests parsed with a custom incremental parser, not `EventSource`, which is GET-only). Every frame carries a monotonically increasing integer `id:` per `message_id`. Upstream control signals (cancel, approval) are separate POST endpoints.

## Consequences

- Reconnect-and-replay is a plain HTTP request with a `Last-Event-ID` header — no sticky sessions, no protocol upgrade negotiation.
- The Edge BFF can proxy streams with zero buffering using the standard `fetch` body.
- We accept one-way-downstream-only semantics; if a future feature truly needs server push without a request (e.g. multi-user presence), that layer will be added separately.
