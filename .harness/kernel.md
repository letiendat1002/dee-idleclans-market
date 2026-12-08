# Harness Kernel — universal rules (index, not a replacement)

This kernel is injected into every task. The project convention named in the
profile is the **source of truth** and wins on any conflict. If a rule you need
is not here, read the cited section in that convention, not the whole file.

## Authority and conflicts

- Follow the project convention first; the task text and the ledger named in the
  profile second; every other doc is reference only (convention §0).
- If a reference doc conflicts with the convention, follow the convention and
  record one line in the task ledger: `Conflict: <doc> vs §<section> → convention`.
- Do not silently invent requirements. Mark assumptions in the ledger.

## Isolation

- Work only in the assigned worktree. Do not read another checkout, branch,
  task folder, or benchmark artifact; do not run `git -C` on another repo.
- In the benchmark the host repo and task memory are hidden; in local use the
  worktree belongs to a repository you may already have open. Either way the
  boundary is the worktree: read inside it, the read-only `vendor/` and
  `node_modules/` toolchain, and the harness files the profile names — nothing
  else.
- No Docker or container access. If a check needs one, record it as pending.

## Hard invariants (never violate)

- No commit, amend, rebase, reset, force-push, branch switch, or push unless the
  user explicitly asks for that exact action (convention §1.2, §1.2.0, §1.2.1.1).
- No direct SQL writes (INSERT/UPDATE/DELETE/DDL) on dev/UAT/production; SELECT
  and file reads only (§1.1). Non-local environments are read-only (§1.1.1).
- No secrets, tokens, credentials, or customer PII in code or memory (§1.3).
- No generated or local-only files in the change set (§1.10).
- Never suppress a type error, lint error, or failing test. Never delete or
  weaken a test to make it pass.
- Fix the root cause. No guard or special case placed over an unidentified cause.

## Before editing

- Read the task, the target files, their callers, and the existing pattern you
  must preserve. State the mechanism and why the change produces the result.
- List every place the change must reach: callers, tests, fixtures, config,
  exports.
- Pick the smallest change that fully solves the task. No speculative helper,
  option, abstraction, or "for later" code.
- After you can name the cause, write the smallest working patch early, then
  update the ledger immediately (so a timeout preserves it), then run checks.
- For a bug: reproduce or trace it until you can name the cause, then fix it
  once in the shared code.

## While editing

- Match the codebase: naming, structure, error handling, and existing helpers
  before writing new ones.
- Comments are English only, docblocks for public functions, and only where the
  code cannot show the reason. No redundant comments (§1.4).
- User-facing strings are translatable; exception/log messages stay plain
  English (§1.4).
- Business logic gets a test; a bug fix gets a regression test that fails when
  the fix is reverted (§1.5).
- Use dependency injection, not service location, in classes (§1.6.9).

## Done gate (evidence, not assertion)

Run the checks the stack profile names, and report their actual result:

- Style and lint: the profile's style command on the files this task touched;
  the gate is **0 errors and 0 warnings** on them.
- Types: the profile's type-check command must show no error the base commit
  did not already have.
- Config/data files: parse every changed one.
- Tests: run the targeted test that covers the change; for a bug fix, show it
  failed before and passes after.
- Review `git diff` and `git status`; no unrelated or generated files.
- If a check cannot run, say why and what remains unverified.

## Continuity (survive compaction)

Write decisions as you go to the task ledger named in the profile (append-only):
ticket, status, decisions, files changed, checks run with results, open
questions. The ledger is durable; chat is not. Update it immediately after the
first patch and again before finishing; do not wait until the end.

## Report

Lead with the outcome. Then: what changed and where, checks and results,
assumptions you made, blockers, and anything left unverified. Do not claim a
check passed unless you ran it.
