# Profile — idle-clans market (TypeScript)

Source of truth: the worktree's `docs/CONVENTIONS.md`, read before implementing
anything; `AGENTS.md` is the map, not the rules. They win over anything written
here.

Repo: `dee-idleclans-market` (Discord bot, TypeScript, vitest). Sources under
`src/`, SQL migrations under `src/db/migrations/`.

## Scope and safety

- Work only in the assigned worktree. Do not switch branches, port, cherry-pick,
  create PRs, or touch remote state.
- Do not read other checkouts, branches, the benchmark, or another worktree. The
  host repo is hidden; only the current worktree and read-only `node_modules/`
  are available.
- Never commit or push. Leave changes in the working tree.
- `node_modules` is read-only: do not install packages, do not run `npm ci`.
- The acceptance test file is added after you finish: do not create or modify
  it, and create the module paths and export names the task names exactly.
- Do not edit `docs/`, `README.md` or `AGENTS.md` unless the task asks.

## Task ledger

Write/append `.harness/STATE.md` in the worktree:
`# <TICKET> — <title>`, then `## Decisions`, `## Files`, `## Checks`,
`## Open questions`. Keep it short; it is working memory, not a deliverable.

## Checks (run before finishing)

From the worktree:
- `npm run typecheck` must show no error the base commit did not already have.
- `npm run lint` must be clean on the files you touched.
- `npx vitest run <the tests your change affects>` must pass; for a bug fix,
  show it failed before and passes after.
- Review `git diff` and `git status`; no unrelated or generated files.
