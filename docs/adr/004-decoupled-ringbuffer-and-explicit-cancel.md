# ADR 004: Decoupled Ring-Buffer Event Store and Explicit Cancel

## Context

Two failure modes fight each other:

1. **Implicit disconnect** (weak network, tab backgrounding): if the HTTP connection is the run, the agent work dies with it and nothing can be replayed.
2. **Explicit cancel** (user presses Stop): the opposite requirement — the upstream LLM must be cut within milliseconds or we pay for tokens nobody will read.

A naive single-consumer stream couples these two: connection death equals run death.

## Decision

Split production from consumption. Each `message_id` gets a background `asyncio.Task` (producer) that writes encoded SSE frames into a per-message **in-memory ring buffer** (`deque(maxlen=1000)`), and the HTTP request is just one subscriber. Store lifecycle is TTL-based:

- running with consumers: never expires;
- running without consumers: 30 s grace period, then the producer is cancelled;
- `awaiting_action`: kept for a longer TTL so a reload can still approve;
- completed: kept briefly for late reconnects;
- cancelled: dropped immediately.

**Explicit cancel** is a separate `POST /cancel` endpoint that calls `task.cancel()` on the producer and drops the buffer. The browser fires it on Stop clicks and via `sendBeacon` on `pagehide`.

## Consequences

- Disconnects are invisible to the agent; reconnects replay from the buffer with `Last-Event-ID` and continue seamlessly.
- Cancel latency is one event-loop hop (milliseconds), not bounded by the LLM stream.
- Memory is bounded per message (1000 frames) and overall (TTLs); production deployments can swap the `EventStore` interface for Redis Streams without touching runners or endpoints.
