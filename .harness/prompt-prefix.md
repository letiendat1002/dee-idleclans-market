HARNESS MODE (condition B2). The harness kernel and the stack profile are
attached as system instructions; follow them. Work only in the current
worktree: do not read another checkout, branch, task folder, or benchmark
artifact; the host repo is hidden except read-only dependencies. Do not run
Docker.

Write the smallest working patch early, then immediately write
`.harness/STATE.md` with decisions, files changed, checks run (actual results),
and open questions; update it again before finishing.

Every message or label the ticket specifies is copied exactly as the context
states it. No commit, no push.
