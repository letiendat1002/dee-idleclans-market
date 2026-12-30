#!/usr/bin/env bash
#
# Drive the failure paths of deploy.sh against stubs: a gate that rolls back
# without telling anyone, or a step that dies before a gate runs, is invisible on
# the host until the release is already broken. Nothing here touches Docker, the
# network, or the real checkout — the repo is cloned into a temp dir, the backup
# script is replaced by a no-op commit, and `docker`/`curl`/`npm` are stubs.
#
# Usage: bash scripts/deploy.failure.test.sh   (exit 0 = every case behaved)
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/dih-deploy-test.XXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/bin" "$work/tmp"
stubs="$work/bin"

cat >"$stubs/docker" <<'STUB'
#!/usr/bin/env bash
if [ "${1:-}" = inspect ]; then
  printf '%s\n' "${STUB_RUNNING_IMAGE:-dee-idleclans-helper:local}"
  exit 0
fi
if [ "${1:-}" = compose ]; then
  case "${2:-}" in
    ps) if [ "${3:-}" = "-q" ]; then printf 'cid-%s\n' "${4:-}"; fi ;;
    build) if [ "${STUB_FAIL:-}" = build ]; then echo 'stub: build failed' >&2; exit 1; fi ;;
    up)    if [ "${STUB_FAIL:-}" = up ];    then echo 'stub: up failed' >&2;    exit 1; fi ;;
    exec)  printf '%s\n' "${STUB_SCHEMA:-}"; exit 0 ;;
  esac
fi
exit 0
STUB

# The webhook body arrives as `--data @file`, so the stub has to copy the payload,
# not just the arguments, into the log the cases assert on.
cat >"$stubs/curl" <<'STUB'
#!/usr/bin/env bash
for arg in "$@"; do
  case "$arg" in
    @*) [ -f "${arg#@}" ] && cat "${arg#@}" >>"${STUB_CURL_LOG:?}" ;;
  esac
done
printf '\n' >>"${STUB_CURL_LOG:?}"
exit 0
STUB

cat >"$stubs/npm" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB
chmod +x "$stubs"/*

# A bare origin built from the working tree, not from HEAD: the cases must run
# the code about to be committed, and a harness that read HEAD would pass against
# a tree that no longer exists. Nothing here reaches the network.
stage="$work/stage"
mkdir -p "$stage"
tar -C "$root" -c \
  --exclude=./node_modules --exclude=./.git --exclude=./dist \
  --exclude=./.env --exclude=./.deployed-sha --exclude=./deploy.log \
  --exclude=./graphify-out --exclude=./.superpowers . | tar -x -C "$stage"
printf '#!/usr/bin/env bash\nexit 0\n' >"$stage/scripts/backup-db.sh"
git -C "$stage" init -q -b develop
git -C "$stage" add -A
git -C "$stage" -c user.email=t@example.invalid -c user.name=test commit -qm 'fixture: release tree'
origin="$work/origin"
git init -q --bare "$origin"
git -C "$stage" push -q "$origin" develop:refs/heads/develop develop:refs/heads/production
git -C "$origin" symbolic-ref HEAD refs/heads/develop
release_sha=$(git -C "$origin" rev-parse production)
release_image="dee-idleclans-helper:sha-${release_sha:0:8}"

status=0
run_case() { # <name> <text the webhook must carry> [env assignment ...]
  local name=$1 reason=$2
  shift 2
  local dir="$work/$name" out="$work/$name.log" hook="$work/$name.hook" before after rc
  git clone -q "$origin" "$dir"
  # One commit ahead of origin/production, so the deploy has something to move from.
  git -C "$dir" -c user.email=t@example.invalid -c user.name=test commit -q --allow-empty -m 'fixture: previous release'
  printf 'DISCORD_TOKEN=stub\nDIH_UPDATES_WEBHOOK=https://example.invalid/hook\n' >"$dir/.env"
  before=$(git -C "$dir" rev-parse HEAD)
  printf '%s\n' "$before" >"$dir/.deployed-sha"
  : >"$hook"

  set +e
  ( cd "$dir" && env PATH="$stubs:$PATH" TMPDIR="$work/tmp" REPO_DIR="$dir" STUB_CURL_LOG="$hook" \
      STUB_RUNNING_IMAGE="${STUB_RUNNING_IMAGE:-$release_image}" \
      "$@" bash scripts/deploy.sh ) >"$out" 2>&1
  rc=$?
  set -e

  after=$(cat "$dir/.deployed-sha")
  if [ "$rc" -eq 0 ]; then
    echo "FAIL $name: exited 0"
    status=1
    return
  fi
  if [ "$after" != "$before" ]; then
    echo "FAIL $name: recorded a release despite failing"
    status=1
    return
  fi
  if ! grep -qF "$reason" "$hook"; then
    echo "FAIL $name: the webhook never said '$reason'"
    sed 's/^/    /' "$out" | tail -6
    status=1
    return
  fi
  echo "ok   $name: exited $rc, notified '$reason', release not recorded"
}

run_case build 'the build failed' STUB_FAIL=build
run_case health 'the health gate failed' STUB_FAIL=up
run_case schema 'the schema gate failed' STUB_SCHEMA=012_vault_deliveries
run_case image 'the image gate failed' STUB_RUNNING_IMAGE=dee-idleclans-helper:sha-00000000

# The rollback drill rebuilds the deployed release and swaps onto it. It must
# end with the same version, post nothing, and refuse when origin has moved.
run_drill() { # <name> <sha-or-ref-to-record> <expected line in the log> <expected rc>
  local name=$1 sha=$2 expect=$3 want=$4
  local dir="$work/$name" out="$work/$name.log" hook="$work/$name.hook" rc
  git clone -q "$origin" "$dir"
  printf 'DISCORD_TOKEN=stub\nDIH_UPDATES_WEBHOOK=https://example.invalid/hook\n' >"$dir/.env"
  if [ "$sha" = ADVANCE ]; then
    git -C "$dir" rev-parse HEAD >"$dir/.deployed-sha"
    git -C "$dir" -c user.email=t@example.invalid -c user.name=test commit -q --allow-empty -m 'fixture: a release the host has not seen'
    git -C "$dir" push -q origin HEAD:production
  else
    git -C "$dir" rev-parse "$sha" >"$dir/.deployed-sha"
  fi
  : >"$hook"

  set +e
  ( cd "$dir" && env PATH="$stubs:$PATH" TMPDIR="$work/tmp" REPO_DIR="$dir" STUB_CURL_LOG="$hook" \
      ROLLBACK_DRILL=1 bash scripts/deploy.sh ) >"$out" 2>&1
  rc=$?
  set -e

  if [ "$rc" -ne "$want" ]; then
    echo "FAIL $name: exited $rc, wanted $want"
    sed 's/^/    /' "$out" | tail -8
    status=1
    return
  fi
  if ! grep -qF "$expect" "$out"; then
    echo "FAIL $name: the log never said '$expect'"
    sed 's/^/    /' "$out" | tail -8
    status=1
    return
  fi
  if [ -s "$hook" ]; then
    echo "FAIL $name: posted a notice during a drill"
    status=1
    return
  fi
  echo "ok   $name: exited $rc, '$expect', nothing posted"
}

run_drill drill HEAD 'rollback finished' 0
run_drill drill-refused ADVANCE 'rollback drill refused' 1
if [ "$(cat "$work/drill/.deployed-sha")" != "$(git -C "$work/drill" rev-parse HEAD)" ]; then
  echo 'FAIL drill: the recorded release changed'
  status=1
fi

# The success path is what tells the channel a release went live. A deploy that
# posts nothing on success leaves "Deploying" as the last word in the channel.
success_dir="$work/success"
success_hook="$work/success.hook"
git clone -q "$origin" "$success_dir"
printf 'DISCORD_TOKEN=stub\nDIH_UPDATES_WEBHOOK=https://example.invalid/hook\n' >"$success_dir/.env"
: >"$success_hook"
schema_name=$(basename "$(printf '%s\n' "$stage"/src/db/migrations/*.sql | sort | tail -1)" .sql)
success_image="dee-idleclans-helper:sha-$(git -C "$origin" rev-parse production | cut -c1-8)"

set +e
( cd "$success_dir" && env PATH="$stubs:$PATH" TMPDIR="$work/tmp" REPO_DIR="$success_dir" \
    STUB_CURL_LOG="$success_hook" STUB_SCHEMA="$schema_name" STUB_RUNNING_IMAGE="$success_image" bash scripts/deploy.sh ) \
  >"$work/success.log" 2>&1
success_rc=$?
set -e

if [ "$success_rc" -ne 0 ]; then
  echo "FAIL success: exited $success_rc"
  sed 's/^/    /' "$work/success.log" | tail -8
  status=1
elif ! grep -qF 'Deploying' "$success_hook"; then
  echo 'FAIL success: no deploy-start notice'
  status=1
elif ! grep -qF ' live** ' "$success_hook"; then
  echo 'FAIL success: no deploy-done notice'
  status=1
elif grep -qF '<@&' "$success_hook"; then
  echo 'FAIL success: a status notice mentions a role'
  status=1
elif [ "$(cat "$success_dir/.deployed-sha")" != "$(git -C "$origin" rev-parse production)" ]; then
  echo 'FAIL success: the release was not recorded'
  status=1
else
  echo 'ok   success: exited 0, posted start and live, release recorded'
fi

# target == current must not silently call a stale running image deployed.
idle_dir="$work/idle-drift"
idle_hook="$work/idle-drift.hook"
git clone -q "$origin" "$idle_dir"
printf 'DISCORD_TOKEN=stub\nDIH_UPDATES_WEBHOOK=https://example.invalid/hook\n' >"$idle_dir/.env"
git -C "$origin" rev-parse production >"$idle_dir/.deployed-sha"
: >"$idle_hook"
set +e
( cd "$idle_dir" && env PATH="$stubs:$PATH" TMPDIR="$work/tmp" REPO_DIR="$idle_dir" \
    STUB_CURL_LOG="$idle_hook" STUB_RUNNING_IMAGE=dee-idleclans-helper:sha-00000000 \
    bash scripts/deploy.sh ) >"$work/idle-drift.log" 2>&1
idle_rc=$?
set -e
if [ "$idle_rc" -eq 0 ]; then
  echo 'FAIL idle-drift: exited 0'
  status=1
elif ! grep -qF 'image drift' "$work/idle-drift.log"; then
  echo 'FAIL idle-drift: no image drift log'
  sed 's/^/    /' "$work/idle-drift.log" | tail -6
  status=1
elif [ -s "$idle_hook" ]; then
  echo 'FAIL idle-drift: posted a notice'
  status=1
else
  echo 'ok   idle-drift: refused when the running image disagreed'
fi

if grep -qF 'IMAGE_TAG="sha-' "$root/deploy/dee-idleclans-stack.service" &&
   grep -qF 'cat /opt/apps/dee/dih/.deployed-sha' "$root/deploy/dee-idleclans-stack.service"; then
  echo 'ok   stack-unit: derives IMAGE_TAG from .deployed-sha'
else
  echo 'FAIL stack-unit: boot unit can fall back to :local'
  status=1
fi

[ "$status" -eq 0 ] || echo 'deploy paths: see the FAIL lines above'
exit "$status"
