# Agent Stream Kit — Architecture

A production-shaped reference implementation of a streaming AI agent conversation: FastAPI emits SSE, a headless TypeScript core turns frames into UI state, and Generative UI components are declared by the backend and rendered by a registry on the client.

See [docs/SPEC.md](./SPEC.md) for the full contract and [docs/adr/](./adr) for the reasoning behind each decision.

## System Overview

```mermaid
graph LR
    subgraph Browser
        UI[React UI<br/>MessageList · StreamMarkdown · Registry]
        HC[useAgentChat]
        SC[stream-core<br/>SSE parser · reducer · reconnect]
        SC --> HC --> UI
    end

    subgraph "Next.js (Edge)"
        BFF["Edge BFF<br/>/api/chat · /cancel · /action<br/>zero-buffer passthrough"]
    end

    subgraph "FastAPI (Python 3.11)"
        EP["/api/v1/agent/*<br/>stream · cancel · action"]
        STORE["EventStore<br/>ring buffer per message_id"]
        PROD["Producer asyncio.Task<br/>drive(runner)"]
        RUNNERS["MockScenarioRunner<br/>OpenAICompatibleRunner"]
    end

    UI -- "POST + SSE" --> BFF
    BFF -- "zero-buffer" --> EP
    EP --> STORE
    PROD --> STORE
    RUNNERS --> PROD
    STORE -- "replay + live" --> EP
```

## Wire Protocol

Every stream is `text/event-stream`. Each frame carries an integer `id:` that is monotonic **per `message_id`**, starting at `1` — the same value as `event_id` inside the JSON payload:

```text
id: 1
event: message
data: {"event_id":"1","message_id":"msg_01","type":"thinking_delta","payload":{"delta":"Analyzing request..."}}

: ping
```

Event types (discriminated unions, mirrored field-by-field in [`packages/stream-core/src/types.ts`](../../packages/stream-core/src/types.ts) and [`apps/agent-api/app/schemas/events.py`](../../apps/agent-api/app/schemas/events.py)):

| type | payload | consumer effect |
|---|---|---|
| `thinking_delta` | `{ delta }` | append to trailing `thinking` block |
| `tool_start` | `{ tool_call_id, tool_name, args }` | new `tool_call` block, status `running` |
| `tool_result` | `{ tool_call_id, result, is_error? }` | update matching block (`success`/`failed`/`rejected`) |
| `ui_component` | `ChartCard` \| `ActionConfirmCard` | new `gen_ui` block via the Registry |
| `text_delta` | `{ delta }` | append to trailing `text` block |
| `done` | `{ reason: completed \| awaiting_action }` | terminal status |
| `error` | `{ code, message, recoverable }` | error status (or reconnect) |

## Message State Machine

```mermaid
stateDiagram-v2
    [*] --> connecting: SEND_START
    connecting --> thinking: thinking_delta
    thinking --> calling_tool: tool_start
    calling_tool --> calling_tool: tool_result
    thinking --> streaming: text_delta
    calling_tool --> streaming: text_delta
    calling_tool --> awaiting_action: done(awaiting_action)
    streaming --> completed: done(completed)
    awaiting_action --> completed: /action stream done(completed)
    connecting --> interrupted: user Stop
    thinking --> interrupted: user Stop
    calling_tool --> interrupted: user Stop
    streaming --> interrupted: user Stop
    streaming --> error: unrecoverable error / retries exhausted
    connecting --> error: RESUMPTION_EXPIRED
    interrupted --> [*]
    completed --> [*]
    error --> [*]
```

Rules enforced by `chatReducer`:

1. **Idempotency guard** — any event with `event_id <= message.lastEventId` is dropped untouched. Replay is therefore free of duplicates by construction.
2. Deltas append to the trailing block of the same kind, otherwise open a new block.
3. Explicit stop (`interrupted`) keeps every rendered block.
4. Recoverable errors do not flip the status; only an exhausted retry budget does.

## Disconnect vs. Cancel

```mermaid
sequenceDiagram
    participant B as Browser
    participant E as Edge BFF
    participant A as FastAPI
    participant P as Producer task
    participant R as Ring buffer

    B->>E: POST /api/chat (scenario)
    E->>A: POST /stream (passthrough)
    A->>P: spawn asyncio.Task
    P->>R: frames #1..#12
    A-->>B: SSE #1..#12
    Note over B,A: connection drops (network-drop scenario)
    P->>R: keeps writing #13..#35 (grace window)
    B->>E: POST /api/chat + Last-Event-ID: 12
    E->>A: replay #13..#35, then live
    A-->>B: #13..#35 + done(completed)

    B->>E: POST /api/chat/cancel (Stop button / pagehide beacon)
    E->>A: POST /cancel
    A->>P: task.cancel() → producer stops < 100ms
    A-->>B: 200 {"cancelled": true}
```

## Human-in-the-Loop Resume

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as FastAPI

    B->>A: POST /stream (hitl-confirm)
    A-->>B: #1 thinking · #2 tool_start · #3 ActionConfirmCard
    A-->>B: #4 done(awaiting_action) — stream closes normally
    Note over B: user may wait minutes, even F5 (state in localStorage)
    B->>A: POST /action {tool_call_id, decision}
    A-->>B: new stream: #5 tool_result · #6.. text_delta · #7 done(completed)
    Note over B: result appends into the SAME message bubble
```

## Repository Layout

| path | role |
|---|---|
| `packages/stream-core` | headless core: SSE parser, idempotent reducer, reconnect client (zero React/DOM deps) |
| `apps/web` | Next.js 15 app: Edge BFF, virtualized list, anti-flicker markdown, Generative UI registry, BYOK modal |
| `apps/agent-api` | FastAPI service: dual runners, ring-buffer event store, replay/cancel/action endpoints |

## Failure-Mode Cheat Sheet

| failure | mechanism | user-visible result |
|---|---|---|
| Weak network drops the socket | background producer + ring buffer + `Last-Event-ID` replay (500ms → 1s → 2s backoff) | seamless continuation, no dup/missing text |
| User presses Stop | `AbortController` + `POST /cancel` (`sendBeacon` on pagehide) | producer cancelled < 100ms, tokens stop burning |
| Gateway would time out a long pause | pause is a terminal `awaiting_action`, stream closed normally | nothing to keep alive; approval works after F5 |
| Replay window expired | single `error(RESUMPTION_EXPIRED)` frame with an id **above** the cursor | UI offers a fresh message |
