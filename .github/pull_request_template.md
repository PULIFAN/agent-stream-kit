<!-- Titles follow Conventional Commits, e.g. `feat(web): ...`, `fix(api): ...` -->

## What

<!-- What does this PR change? One or two sentences. -->

## Why

<!-- Link the issue: Closes #<issue> -->

## How

<!-- Key implementation decisions worth reviewing. -->

## Checklist

- [ ] Conventional Commits title and English commit messages
- [ ] No secrets, no `.env` files, no generated artifacts committed
- [ ] `pnpm -r typecheck` and `pnpm --filter @agent-stream-kit/stream-core test` pass
- [ ] `ruff check .` and `pytest` pass under `apps/agent-api`
- [ ] Wire-protocol changes (if any) updated in BOTH `packages/stream-core/src/types.ts` and `apps/agent-api/app/schemas/events.py`
