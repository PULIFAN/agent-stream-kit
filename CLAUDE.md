# CLAUDE.md

Engineering collaboration rules for **agent-stream-kit**.
These rules are mandatory for every contributor, human or AI.

---

## 1. Language policy

All repository artifacts must be written in **English**:

- commit messages
- branch names
- pull request titles and descriptions
- issue titles and descriptions
- code comments and docstrings
- documentation (`README.md`, `docs/**`)

Chinese (or any other language) is only allowed in **user-facing product copy**
(e.g. demo prompt text inside the mock agent script) and in local chat.

## 2. Commit messages — Conventional Commits

Format:

```
<type>(<scope>): <subject>

[optional body]

[optional footer(s)]
```

Allowed types and scopes:

| Type | Use for | Example |
| --- | --- | --- |
| `feat(web)` | new UI / frontend capability | `feat(web): add auto-scroll lock to message list` |
| `feat(api)` | new backend / stream capability | `feat(api): stream tool_result events` |
| `fix(web)` | frontend bug fix | `fix(web): keep last block order after replay` |
| `fix(api)` | backend bug fix | `fix(api): return 410 for expired resume cursor` |
| `refactor(shared)` | changes touching the shared event contract | `refactor(shared): narrow ui_component payload union` |
| `docs` | documentation only | `docs: document Last-Event-ID replay semantics` |
| `test` | tests only | `test(api): cover resume window eviction` |
| `chore` | tooling, deps, config | `chore: add pnpm workspace config` |

Rules:

- Subject line in imperative mood, lowercase, no trailing period, <= 72 chars.
- One logical change per commit. Do not mix refactor and feature in one commit.
- Breaking changes: add `!` after the scope (`feat(api)!: ...`) and a
  `BREAKING CHANGE:` footer.

## 3. Branching and pull requests

- **Never commit new features directly to `main`.** `main` is always releasable.
- Cut a short-lived branch from up-to-date `main` for every module/issue:

  ```bash
  git switch main && git pull --ff-only
  git switch -c feat/stream-replay
  ```

  Branch naming: `<type>/<module-name>`, where `<type>` matches the commit type
  and `<module-name>` is kebab-case (e.g. `feat/web-virtual-list`,
  `fix/api-resume-cursor`, `docs/readme-gif`).

- Open a PR when the branch is reviewable. The PR description must contain:

  ```
  Closes #<issue-number>
  ```

  so the issue closes automatically on merge.

- Keep PRs small (target < 400 changed lines). Rebase on `main` instead of
  merging `main` into the branch.
- Merge with **squash merge**; the squashed title must follow Conventional
  Commits.

## 4. Pre-commit checklist

Before every `git commit`, confirm all of the following:

1. **No secrets or local env files staged** — run `git status` and
   `git diff --cached --name-only`. `.env`, `.env.local`, `.env.*.local`,
   `.venv/`, `node_modules/`, `.next/` must never appear.
2. **No build or type errors**:

   ```bash
   pnpm --filter @agent-stream-kit/web typecheck   # tsc --noEmit
   pnpm --filter @agent-stream-kit/web build
   ```

3. **Contract changes are symmetric** — if you touch the SSE event contract,
   update both sides in the same commit:
   - `apps/agent-api/app/schemas/{events,components}.py`
   - `apps/web/src/store/protocol.ts`
   - `apps/web/src/components/gen-ui/GenUIBlock.tsx` (renderer switch)
   Use `refactor(shared):` as the commit type.
4. **No `console.log` / `print()` debugging left behind.**
5. **Commit message passes** `grep -E '^(feat|fix|refactor|docs|test|chore)\(?.*'`.

## 5. Repository layout

```
apps/agent-api/   FastAPI + Pydantic SSE backend
apps/web/         Next.js App Router frontend
docs/             Architecture and protocol documentation
```

## 6. Local development

```bash
# terminal 1 — backend
cd apps/agent-api && python3 -m venv .venv \
  && .venv/bin/pip install -r requirements.txt \
  && .venv/bin/uvicorn app.main:app --reload --port 8000

# terminal 2 — frontend
cd apps/web && corepack pnpm install && corepack pnpm dev
```

## 7. Issue and milestone hygiene

- Every issue title is prefixed with its milestone: `[M1] ...`, `[M2] ...`.
- Every issue has: a one-line goal, acceptance criteria as a checklist, and the
  milestone it belongs to.
- Discussion happens in the issue, not in chat — decisions must be traceable.
