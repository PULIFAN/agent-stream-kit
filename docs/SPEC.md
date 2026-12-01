# Technical Specification: `agent-stream-kit`

## 1. Problem Statement & Goal

Build a production-oriented open-source **Generative UI & AI Agent streaming full-stack template repository (GitHub Template Repository)**.

It targets four core engineering pain points of existing AI chat demos:

1. **State chaos**: thinking, tool calls, dynamic UI cards and streamed text are mixed into one string with no strict state machine or block-level model.
2. **Disconnect/token paradox**: you cannot simultaneously have lossless resume on flaky networks (`Last-Event-ID`) and millisecond-level upstream cancellation when the user presses Stop.
3. **Long-connection gateway timeouts**: keeping the SSE connection open while a Human-in-the-Loop approval pends gets killed by gateway timeouts, and state is lost on refresh.
4. **Streaming render flicker**: unclosed Markdown code blocks and tables re-layout the AST while streaming, plus long-session scroll jank and scroll hijacking.

---

## 2. Scope Boundaries

### In Scope

- **Monorepo architecture (`pnpm` workspaces)**:
  - `packages/stream-core`: zero-UI-dependency pure TypeScript core (SSE frame parser, idempotent dedup, reconnect coordinator, `chatReducer` message state machine).
  - `apps/web`: Next.js 15 (App Router) + TypeScript + TailwindCSS + Shadcn-style UI demo app (Edge BFF, virtual list, anti-flicker Markdown, Generative UI registry, memory-only BYOK panel).
  - `apps/agent-api`: Python FastAPI + Pydantic v2 backend (dual-runner, in-memory ring event buffer, SSE resume, explicit cancel, stateless approval resume).
- **Dual-runner inference engine**:
  - `MockScenarioRunner` (default): zero-cost, deterministic replay of 4 core showcase scenarios.
  - `OpenAICompatibleRunner` (optional): real ReAct tool-calling loop driven by local `.env` or browser BYOK (Bring Your Own Key).
- **Engineering governance**:
  - Sub-45-second GitHub Actions CI (`tsc`, `vitest`, `ruff`, `pytest`).
  - `docs/adr/` English architecture decision records (ADR 001–005), PR template, root `docker-compose.yml`.

### Out of Scope

- Publishing `packages/stream-core` to the public npm registry (no Changesets, no ESM/CJS dual builds; internal `workspace:*` references only).
- Mandatory external middleware at startup (local runs need no Redis, PostgreSQL or Supabase).
- Multi-tenant accounts, quotas, billing (future standalone SaaS extension).
- WebSocket duplex, multi-user chat rooms, realtime voice streaming.
- Heavy browser E2E tests in CI (Playwright / Cypress).

---

## 3. Repository Structure

```text
agent-stream-kit/
├── .github/
│   ├── workflows/ci.yml              # <45s parallel static checks + unit tests
│   └── pull_request_template.md
├── packages/
│   └── stream-core/                  # headless core (Zero React/DOM dependency)
│       ├── src/
│       │   ├── types.ts              # end-to-end event protocol + state machine types
│       │   ├── sseParser.ts          # ReadableStream-based standard SSE frame parser
│       │   ├── reducer.ts            # pure message state machine (idempotent, in-place resume)
│       │   ├── client.ts             # reconnect backoff, AbortController, explicit cancel
│       │   └── index.ts
│       ├── __tests__/                # Vitest unit tests
│       ├── package.json
│       └── tsconfig.json
├── apps/
│   ├── web/                          # Next.js 15 (App Router)
│   │   └── src/
│   │       ├── app/
│   │       │   ├── api/chat/route.ts        # Edge Runtime: zero-buffer /stream passthrough
│   │       │   ├── api/chat/cancel/route.ts # Edge Runtime: forwards /cancel
│   │       │   ├── api/chat/action/route.ts # Edge Runtime: zero-buffer /action passthrough
│   │       │   └── page.tsx
│   │       ├── components/
│   │       │   ├── chat/                    # MessageList, StreamMarkdown, ThinkingBlock, ScenarioBar, ...
│   │       │   ├── gen-ui/                  # Registry, ChartCard, ActionConfirmCard
│   │       │   └── settings/ByokModal.tsx   # memory-only API key panel
│   │       └── hooks/useAgentChat.ts        # bridges stream-core ↔ React + localStorage
│   └── agent-api/                    # Python 3.11+ & FastAPI
│       ├── app/
│       │   ├── main.py               # FastAPI entry, routes, lifespan
│       │   ├── schemas/events.py     # Pydantic v2 discriminated unions
│       │   ├── core/                 # event_store.py, sse.py
│       │   └── agent/                # base.py, mock_runner.py, openai_runner.py, tools.py
│       ├── tests/                    # pytest contract + resume tests
│       └── pyproject.toml
├── docs/
│   ├── SPEC.md
│   ├── ARCHITECTURE.md
│   └── adr/                          # ADR 001 ~ 005 (English)
├── docker-compose.yml
└── pnpm-workspace.yaml
```

---

## 4. Data Models & Wire Protocol

### 4.1 SSE Wire Format

All streaming endpoints return `Content-Type: text/event-stream; charset=utf-8`. Every frame carries an integer-string `id` that is monotonically increasing per `message_id`, starting at `"1"`:

```text
id: 1
event: message
data: {"event_id":"1","message_id":"msg_01","type":"thinking_delta","payload":{"delta":"Analyzing request..."}}

: ping
```

- When idle for more than `15s` without business events, the server sends a `: ping\n\n` comment frame as keepalive.

### 4.2 End-to-End Event Payloads (TypeScript & Pydantic aligned)

```typescript
// packages/stream-core/src/types.ts

export type ChartCardPayload = {
  componentName: 'ChartCard';
  title: string;
  chartType: 'line' | 'bar';
  xKey: string;
  yKeys: string[];
  data: Record<string, string | number>[];
};

export type ActionConfirmCardPayload = {
  componentName: 'ActionConfirmCard';
  toolCallId: string;
  title: string;
  description: string;
  severity: 'low' | 'high';
  argsPreview: Record<string, unknown>;
};

export type GenUIPayload = ChartCardPayload | ActionConfirmCardPayload;

export type StreamEvent =
  | { event_id: string; message_id: string; type: 'thinking_delta'; payload: { delta: string } }
  | { event_id: string; message_id: string; type: 'tool_start'; payload: { tool_call_id: string; tool_name: string; args: Record<string, unknown> } }
  | { event_id: string; message_id: string; type: 'tool_result'; payload: { tool_call_id: string; result: unknown; is_error?: boolean } }
  | { event_id: string; message_id: string; type: 'ui_component'; payload: GenUIPayload }
  | { event_id: string; message_id: string; type: 'text_delta'; payload: { delta: string } }
  | { event_id: string; message_id: string; type: 'done'; payload: { reason: 'completed' | 'awaiting_action' } }
  | { event_id: string; message_id: string; type: 'error'; payload: { code: 'RESUMPTION_EXPIRED' | 'UPSTREAM_ERROR' | 'RATE_LIMITED' | 'INTERNAL_ERROR'; message: string; recoverable: boolean } };
```

The backend `apps/agent-api/app/schemas/events.py` must mirror these structures strictly with Pydantic v2 `Annotated[Union[...], Field(discriminator="type")]` and `Field(discriminator="componentName")`.

### 4.3 Frontend Message & Block State Machine

```typescript
export type MessageStatus =
  | 'idle' | 'connecting' | 'thinking' | 'calling_tool' | 'streaming'
  | 'awaiting_action' | 'completed' | 'interrupted' | 'error';

export type ContentBlock =
  | { id: string; type: 'thinking'; content: string }
  | { id: string; type: 'tool_call'; toolCallId: string; toolName: string; args: Record<string, unknown>; status: 'running' | 'success' | 'failed' | 'rejected'; result?: unknown }
  | { id: string; type: 'gen_ui'; payload: GenUIPayload; decision?: 'approve' | 'reject' }
  | { id: string; type: 'text'; content: string };

export interface AgentMessage {
  id: string;
  role: 'user' | 'assistant';
  status: MessageStatus;
  blocks: ContentBlock[];
  lastEventId: number; // starts at 0; strict idempotency: Number(event.event_id) > lastEventId
  errorMessage?: string;
  createdAt: number;
}
```

#### State transition rules (`reducer.ts`)

1. **Idempotency guard**: any `StreamEvent` with `Number(event.event_id) <= message.lastEventId` is dropped, state unchanged.
2. `SEND_START` → create or wake the target `message_id`, status `connecting`.
3. `thinking_delta` → status `thinking`; append `delta` to a trailing `thinking` block or push a new one.
4. `tool_start` → status `calling_tool`; push a `tool_call` block with `status: 'running'`.
5. `tool_result` → update the matching `tool_call` block's `status` (`success`/`failed`/`rejected`) and `result` by `tool_call_id`.
6. `ui_component` → push a `gen_ui` block.
7. `text_delta` → status `streaming`; append `delta` to a trailing `text` block or push a new one.
8. `done` → `awaiting_action` if `payload.reason === 'awaiting_action'`, else `completed`.
9. Explicit user stop → `interrupted`, all rendered blocks preserved.
10. Unrecoverable `error` or exhausted retries → `error` with `errorMessage`.

---

## 5. API Contracts & Core Workflows

### 5.1 Backend Endpoints (`apps/agent-api`)

1. **`POST /api/v1/agent/stream`**
   - **Headers**: `Last-Event-ID` (optional resume cursor), `X-Internal-Secret` (optional BFF auth), `X-LLM-API-Key` / `X-LLM-Base-URL` / `X-LLM-Model` (optional BYOK passthrough; a present key routes to `OpenAICompatibleRunner`, otherwise the `MockScenarioRunner`).
   - **Body**: `{ "session_id", "message_id", "prompt", "scenario_id", "history" }`
   - **Behavior**:
     - With `Last-Event-ID`: replay every buffered frame with `event_id > Last-Event-ID`, then seamlessly subscribe to the live producer task. If the buffer expired, return a single `error` frame (`code: "RESUMPTION_EXPIRED"`, `recoverable: false`).
     - Without: spawn a background producer `asyncio.Task` writing into `InMemoryEventBuffer`; the HTTP request subscribes as a consumer.

2. **`POST /api/v1/agent/cancel`**
   - **Body**: `{ "message_id" }`
   - **Behavior**: immediately `task.cancel()` the producer, mark the message cancelled, drop the buffer, return `200 {"cancelled": true}`.

3. **`POST /api/v1/agent/action`**
   - **Body**: `{ "session_id", "message_id", "tool_call_id", "decision" }`
   - **Behavior**: reject duplicate submissions with `409 Conflict`. Continue ids from the message's last `event_id`, open a **brand-new SSE stream** pushing `tool_result → text_delta → done(completed)`.

4. **`GET /healthz`** → `200 {"status": "ok"}`.

### 5.2 Next.js Edge BFF (`apps/web/src/app/api/chat/*`)

- Every route declares `export const runtime = 'edge';`.
- **Zero-buffer passthrough**: feed `upstreamResponse.body` straight into `new Response(upstreamResponse.body, …)`. Never `await res.text()` or line-parse JSON in the BFF.
- Forced response headers: `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`.

### 5.3 Four Deterministic Showcase Scenarios (`MockScenarioRunner`)

1. `metrics-chart`: `thinking_delta → tool_start(query_revenue) → tool_result → ui_component(ChartCard) → text_delta → done(completed)`.
2. `hitl-confirm`: sensitive op `thinking_delta → tool_start(delete_production_cache) → ui_component(ActionConfirmCard) → done(awaiting_action)`; the stream closes normally and `/action` resumes the same message in place.
3. `markdown-stress`: 20 ms/chunk long text with unclosed code fences, GFM tables and truncated bold — validates zero-flicker parsing and the scroll lock.
4. `network-drop`: the server cuts the HTTP stream at `event_id = "12"` while the producer keeps generating to `"35"` into the buffer; the frontend auto-reconnects with `Last-Event-ID: 12`, demonstrating the lossless replay loop.

---

## 6. Edge Cases, Security & Non-Functional Requirements

### 6.1 Disconnect vs. Cancel Lifecycle

- **Implicit disconnect**: the producer keeps writing into the buffer with a **30 s grace period (completed buffers keep a 60 s TTL)**, max 1000 frames per `message_id` to bound memory.
- **Explicit cancel**: Stop triggers `AbortController.abort()` + `fetch('/api/chat/cancel')`; `pagehide` uses `navigator.sendBeacon('/api/chat/cancel')` as a fallback.
- **Reconnect policy**: when a non-terminal message drops, `stream-core` retries at `500ms → 1000ms → 2000ms` (max 3) carrying `Last-Event-ID`.

### 6.2 Anti-Flicker Streaming Markdown & Scroll Lock

- **Unclosed-syntax tolerance (`StreamMarkdown.tsx`)**: complete open fences/inline marks on a *render copy* only; the raw buffer is never mutated. No DOM-structure jumps from half-written code blocks.
- **Smart scroll lock (`MessageList.tsx`)**: virtualized message list; auto-stick while streaming only within 48 px of the bottom; scrolling up locks the position and shows a "jump to latest" button.

### 6.3 Persistence & Security

- **HITL survives refresh**: `useAgentChat` syncs messages to `localStorage` (structure only, size-capped). A message in `awaiting_action` can still be approved after F5.
- **Keys never touch disk**: BYOK keys live in React memory only — never `localStorage`, URLs, or logs.

### 6.4 Documentation & ADR Deliverables

Five concise English ADRs in `docs/adr/` (Context / Decision / Consequences):

- `001-sse-over-websocket.md`
- `002-dual-agent-runner.md`
- `003-edge-bff-zero-buffer-passthrough.md`
- `004-decoupled-ringbuffer-and-explicit-cancel.md`
- `005-stateless-two-phase-hitl-resume.md`

---

## 7. Verifiable Acceptance Criteria

### Milestone 1: Core SSE, State Machine & Replay (`M1`)

- [x] `pnpm --filter @agent-stream-kit/stream-core test` green: out-of-order/duplicate `event_id` drops, `awaiting_action` in-place resume, `RESUMPTION_EXPIRED` flow.
- [x] `pytest apps/agent-api` green: fresh stream, `Last-Event-ID: 5` replays exactly from `"6"`, `/cancel` terminates the producer `< 100ms`, duplicate `/action` returns `409`.
- [x] The `network-drop` scenario auto-reconnects after `#12` and stitches `#13–35` with no missing or duplicated characters.
- [x] Pressing Stop mid-stream cancels the producer immediately (not run-to-completion); the message freezes in `interrupted`.

### Milestone 2: Generative UI, HITL & Streaming UX (`M2`)

- [x] `metrics-chart` renders a collapsible `ThinkingBlock`, tool status strip and an interactive `ChartCard`.
- [x] `hitl-confirm`: the first `/api/chat` request closes normally (not pending); F5 keeps `ActionConfirmCard` clickable; approving calls `/api/chat/action` and appends results into the same bubble.
- [x] `markdown-stress`: no code-block flicker; scrolling up instantly stops auto-stick.

### Milestone 3: Engineering Polish, CI & Launch (`M3`)

- [x] GitHub Actions `ci.yml`: frontend (`tsc --noEmit` + `vitest`) and backend (`ruff check` + `pytest`) jobs in parallel, total runtime `< 45s`.
- [x] `docker compose up --build` starts `web` (:3000) and `agent-api` (:8000) with zero config.
- [x] `docs/adr/001–005`, `docs/ARCHITECTURE.md` (Mermaid state + sequence diagrams) and an English `README.md` with no hardcoded secrets.

---

## 8. Default Technical Choices (Resolved Open Items)

- **Virtual list**: `virtua` (dynamic-height message measurement).
- **Charts**: `ChartCard` uses `recharts` with Tailwind theme colors.
- **Markdown**: `react-markdown` + `remark-gfm` over a completed render copy.
- **BYOK default gateway**: Base URL prefills `https://api.openai.com/v1`; users can point it at DeepSeek / OpenRouter / local Ollama or any OpenAI-compatible endpoint.
