# ADR 002: Dual Agent Runner (Deterministic Mock + OpenAI-compatible)

## Context

The template must demo advanced streaming behavior (replay, HITL pause, anti-flicker markdown, cancel) deterministically and at zero cost, while also being a credible starting point for real agents against any OpenAI-compatible endpoint.

## Decision

Implement a `BaseAgentRunner` with two implementations selected per request:

- **`MockScenarioRunner` (default)** — replays four deterministic showcase scenarios with fixed pacing. No network, no key, identical on every machine; used by CI and by the scenario bar in the UI.
- **`OpenAICompatibleRunner` (optional)** — a real ReAct loop with streaming tool calls, activated only when an API key is present (server env or browser BYOK headers).

Both runners emit the same `(EventModel, payload)` drafts; ids, buffering and terminal-event guarantees live in one producer loop (`drive`), so cancel/error handling is written once.

## Consequences

- CI and local dev need no credentials and produce byte-identical streams, making flaky-test triage trivial.
- The demo can never silently drift from the protocol: the mock runner is a protocol regression suite in disguise.
- The ReAct loop is intentionally minimal (8 steps max, 3 tools) — it is a reference implementation, not a framework.
