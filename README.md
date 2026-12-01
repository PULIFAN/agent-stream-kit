# ⚡ Agent Stream Kit

**A production-grade, open-source template for Generative UI and streaming AI-agent interaction.**

Not another chat demo. This kit solves the four engineering problems that break real streaming agents:

| Pain point | How this kit solves it |
|---|---|
| 🧠 **State chaos** — thinking, tool calls, UI cards and text mashed into one string | A strict per-message **block state machine** (`chatReducer`) with an idempotency guard on monotonic `event_id`s |
| 📉 **Reconnect vs. token waste** — resume without paying for orphaned LLM output | Decoupled **ring-buffer event store** (`Last-Event-ID` replay) + **explicit cancel** that kills the producer in < 100 ms |
| ⏳ **HITL timeouts** — approval pauses kill the connection and lose state | Approval is a terminal state: stream closes normally, `/action` opens a fresh stream that continues **the same message** — survives F5 |
| ✨ **Streaming flicker** — half-open code fences re-layout the whole page | Anti-flicker Markdown renderer (unclosed-syntax completion) + virtualized list with a 48 px scroll lock |

## Quickstart

Prerequisites: Node 22 + pnpm 10 (`corepack enable`), Python 3.11+.

```bash
# 1. Backend (mock runner, no API key needed)
cd apps/agent-api
uv venv .venv && uv pip install -e ".[dev]"   # or: pip install -e ".[dev]"
.venv/bin/uvicorn app.main:app --port 8000

# 2. Frontend (new terminal)
cd apps/web
pnpm install && pnpm dev                       # http://localhost:3000
```

Or with Docker:

```bash
docker compose up --build                      # web :3000, api :8000
```

Open http://localhost:3000 and click a scenario chip:

| Scenario | Demonstrates |
|---|---|
| **Metrics chart** | thinking → tool call → streamed `ChartCard` (Generative UI) |
| **Approval (HITL)** | destructive tool pauses with `ActionConfirmCard`; approve and the same bubble continues |
| **Markdown stress** | 20 ms chunks with unclosed fences/tables — zero flicker, scroll lock |
| **Network drop** | server cuts the stream at `#12`, auto-reconnect replays `#13–35` losslessly |

## Using a real model (BYOK)

Click **🔑 Use my API key**. The key lives in tab memory only — never `localStorage`, URLs or logs. Any OpenAI-compatible endpoint works (OpenAI, DeepSeek, OpenRouter, local Ollama). No key? The deterministic mock runner runs everything for free.

## Repository layout

```text
packages/stream-core   # headless core: SSE parser, idempotent reducer, reconnect client (no React/DOM)
apps/web               # Next.js 15: Edge BFF (zero-buffer), virtualized list, anti-flicker markdown, Gen-UI registry
apps/agent-api         # FastAPI: dual runners (mock / OpenAI-compatible), ring buffer, replay + cancel + HITL action
docs/adr/              # 5 architecture decision records
docs/ARCHITECTURE.md   # protocol, state machine and sequence diagrams (Mermaid)
```

## Development

```bash
pnpm install                 # workspace setup
pnpm -r typecheck            # tsc for core + web
pnpm --filter @agent-stream-kit/stream-core test   # vitest
cd apps/agent-api && ruff check . && pytest -q     # backend
```

CI runs both tracks in parallel and finishes in well under a minute.

## Contributing

- English everywhere: commits, branches, PRs, issues, comments.
- Strict [Conventional Commits](https://www.conventionalcommits.org): `feat(web):`, `feat(api):`, `fix(web):`, `refactor(shared):`, `docs:`, `test:`, `chore:`.
- Never push features to `main`; branch as `feat/<module>`, open a PR that links `Closes #<issue>`.
- Wire-protocol changes must update **both** `packages/stream-core/src/types.ts` and `apps/agent-api/app/schemas/events.py` in the same PR.
- Verify no secrets and a clean build before every push (see [CLAUDE.md](./CLAUDE.md)).

## License

MIT
