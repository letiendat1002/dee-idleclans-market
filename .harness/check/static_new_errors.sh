#!/usr/bin/env bash
# Report the TypeScript findings a change introduces, relative to a base ref.
#
# Runs the repo's own commands (typecheck, lint, tests) in the worktree and in
# the base tree, keys every finding by tool + file + message, and prints only
# the keys the worktree has and the base tree does not. Positions are dropped
# from the key, so a finding that only moved lines is not reported again.
#
# usage: static_new_errors.sh <worktree> <base-ref>
# HARNESS_TOOLS picks the tools (default: tsc lint test) — CI runs `tsc lint`
# because the test suite needs Postgres and Redis, which the tests workflow owns.
# exit 0 = no new finding (no output), 1 = new findings printed, 2 = harness error
set -uo pipefail

PROG="${0##*/}"

harness_error() {
  printf '%s: %s\n' "$PROG" "$1" >&2
  exit 2
}

[ "$#" -eq 2 ] || harness_error "usage: $PROG <worktree> <base-ref>"
WORKTREE="$1"
BASE="$2"

for tool in git tar node npm; do
  command -v "$tool" >/dev/null 2>&1 || harness_error "missing required tool: $tool"
done
[ -d "$WORKTREE" ] || harness_error "worktree not found: $WORKTREE"
WT="$(cd "$WORKTREE" && pwd)" || harness_error "cannot enter worktree: $WORKTREE"
cd "$WT" || harness_error "cannot enter worktree: $WT"
git rev-parse --git-dir >/dev/null 2>&1 || harness_error "not a git worktree: $WT"
git rev-parse --verify --quiet "$BASE" >/dev/null 2>&1 \
  || harness_error "cannot resolve base ref: $BASE"

TMP="$(mktemp -d /tmp/static_new_errors.XXXXXX)" || harness_error "cannot create temp dir"
trap 'rm -rf "$TMP"' EXIT INT TERM

BASE_TREE="$TMP/base"
mkdir -p "$BASE_TREE" || harness_error "cannot create base tree: $BASE_TREE"
git archive "$BASE" | tar -x -C "$BASE_TREE" || harness_error "cannot extract base ref: $BASE"
TOOLS="${HARNESS_TOOLS:-tsc lint test}"
for tool in $TOOLS; do
  case " tsc lint test " in
    *" $tool "*) ;;
    *) harness_error "unknown tool in HARNESS_TOOLS: $tool" ;;
  esac
done
[ -d "$WT/node_modules" ] || harness_error "node_modules missing in the worktree: run npm ci first"
ln -s "$WT/node_modules" "$BASE_TREE/node_modules" \
  || harness_error "cannot link node_modules into the base tree"
# The base tree runs on the worktree's node_modules, so a dependency change
# makes its findings approximate. Say so instead of pretending it is exact.
git diff --quiet "$BASE" -- package-lock.json 2>/dev/null \
  || printf '%s: note: package-lock.json differs from %s; the base tree runs on the worktree node_modules\n' "$PROG" "$BASE" >&2

keys() {
  # A tool that cannot run returns 4: the caller runs keys outside a pipeline, so
  # harness_error exits the script instead of a subshell.
  local tree="$1" tool="$2" out rc k
  out="$(cd "$tree" && case "$tool" in
    tsc)  npm run typecheck 2>&1 ;;
    lint) npm run lint 2>&1 ;;
    test) npx vitest run 2>&1 ;;
    *) return 4 ;;
  esac)"; rc=$?
  out="$(printf '%s\n' "$out" | sed -E $'s/\x1b\\[[0-9;]*m//g')"
  case "$tool" in
    tsc)  k="$(printf '%s\n' "$out" | sed -nE 's/^((src|tests|scripts)\/[^(:]+)\([0-9]+,[0-9]+\): (error|warning) (.*)$/\1|\3 \4/p')" ;;
    lint) k="$(printf '%s\n' "$out" | sed -nE 's/^((src|tests|scripts)\/[^:]+):[0-9]+:[0-9]+: (warning|error) (.*)$/\1|\3 \4/p')" ;;
    test) k="$(printf '%s\n' "$out" | sed -nE 's/^ *FAIL +([^ ]+) > (.+)$/\1|\2/p' | sed -E 's/ [0-9]+ms$//')" ;;
  esac
  if [ "$rc" -ne 0 ] && [ -z "$k" ]; then
    case "$out" in
      *"npm ERR!"*|*"npm error"*|*"could not determine executable"*|"") return 4 ;;
    esac
    printf '%s\n' "$out" | sed "s/^/$tool?|/"
    return 0
  fi
  [ -n "$k" ] && printf '%s\n' "$k" | sed "s/^/$tool|/"
  return 0
}

for tree_label in base patch; do
  if [ "$tree_label" = base ]; then tree="$BASE_TREE"; else tree="$WT"; fi
  : > "$TMP/$tree_label.keys"
  for tool in $TOOLS; do
    keys "$tree" "$tool" >> "$TMP/$tree_label.keys" \
      || harness_error "cannot run $tool in the $tree_label tree"
  done
  sort -u -o "$TMP/$tree_label.keys" "$TMP/$tree_label.keys"
done

NEW="$(comm -13 "$TMP/base.keys" "$TMP/patch.keys")"
if [ -n "$NEW" ]; then
  printf '%s\n' "$NEW"
  exit 1
fi
exit 0
