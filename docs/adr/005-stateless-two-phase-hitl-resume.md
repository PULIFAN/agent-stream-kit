# ADR 005: Stateless Two-Phase HITL Resume

## Context

Human-in-the-loop approval can take minutes — far beyond any gateway's idle timeout. Holding the SSE connection open (heartbeats or not) gets the stream killed, and a browser refresh loses the client-side run state entirely.

## Decision

Make the pause **a first-class terminal state instead of a blocked connection**:

1. When a destructive tool needs approval, the producer emits `ui_component(ActionConfirmCard)` then `done(awaiting_action)` and *ends the HTTP stream normally*. The paused tool call, the transcript and the run state are persisted on the server's buffer (and survive its TTL window).
2. When the user approves or rejects — seconds or minutes later, possibly after an F5 — the client POSTs `/action` with `(message_id, tool_call_id, decision)`. The server validates it (409 on duplicate decision or tool mismatch, 410 when the window expired), then opens a **brand-new SSE stream** that continues the same `message_id` with monotonically increasing `event_id`s: `tool_result → text_delta → done`.

The client reducer treats the action stream exactly like a reconnect: events above the cursor are appended in place, so the approval result lands inside the original message bubble.

## Consequences

- No gateway can kill the pause: there is nothing to keep alive.
- Refresh survival is free — the decision UI renders from persisted message state (localStorage), and approval is a stateless POST.
- The server keeps paused buffers for a bounded TTL only; expired approvals return `410 RESUMPTION_EXPIRED` and the client starts a fresh message, which keeps memory finite without a scheduler-heavy design.
