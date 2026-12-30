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
  if [ "$#" -ne 4 ] || [ "${2:-}" != --format ] || [ "${3:-}" != '{{.Config.Image}}' ]; then
    echo "stub: unexpected inspect arguments: $*" >&2
    exit 2
  fi
  printf '%s\n' "${4:-}" >>"${STUB_INSPECT_LOG:-/dev/null}"
  file="${STUB_IMAGE_STATE:?}/$4"
  if [ ! -f "$file" ]; then
    echo "stub: no image recorded for $4" >&2
    exit 2
  fi
  cat "$file"
  exit 0
fi
if [ "${1:-}" = compose ]; then
  case "${2:-}" in
    ps)
      if [ "$#" -ne 4 ] || [ "${3:-}" != -q ]; then
        echo "stub: unexpected ps arguments: $*" >&2
        exit 2
      fi
      printf 'cid-%s\n' "$4"
      ;;
    build)
      if [ "$#" -ne 3 ] || [ "$3" != bot ]; then
        echo "stub: unexpected build arguments: $*" >&2
        exit 2
      fi
      if [ "${STUB_FAIL:-}" = build ]; then echo 'stub: build failed' >&2; exit 1; fi
      ;;
    up)
      if [ "${STUB_FAIL:-}" = up ]; then echo 'stub: up failed' >&2; exit 1; fi
      if [ "$#" -ne 4 ] && [ "$#" -ne 6 ]; then
        echo "stub: unexpected up arguments: $*" >&2
        exit 2
      fi
      if [ "${3:-}" != -d ] || [ "${4:-}" != --wait ]; then
        echo "stub: up must wait for health: $*" >&2
        exit 2
      fi
      if [ "$#" -eq 6 ] && { [ "$5" != bot ] || [ "$6" != collector ]; }; then
        echo "stub: unexpected up services: $*" >&2
        exit 2
      fi
      image="dee-idleclans-helper:${IMAGE_TAG:-local}"
      if [ -n "${STUB_UP_IMAGE_ALWAYS:-}" ]; then
        image="$STUB_UP_IMAGE_ALWAYS"
      elif [ -n "${STUB_UP_IMAGE:-}" ] && [ -n "${STUB_UP_BAD_ONCE:-}" ] && [ -f "$STUB_UP_BAD_ONCE" ]; then
        image="$STUB_UP_IMAGE"
        rm -f "$STUB_UP_BAD_ONCE"
      fi
      printf '%s\n' "$image" >"${STUB_IMAGE_STATE:?}/cid-bot"
      printf '%s\n' "$image" >"${STUB_IMAGE_STATE:?}/cid-collector"
      ;;
    exec)
      printf '%s\n' "${STUB_SCHEMA:-}"
      ;;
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
  local images="$work/$name.images"
  git clone -q "$origin" "$dir"
  # One commit ahead of origin/production, so the deploy has something to move from.
  git -C "$dir" -c user.email=t@example.invalid -c user.name=test commit -q --allow-empty -m 'fixture: previous release'
  printf 'DISCORD_TOKEN=stub\nDIH_UPDATES_WEBHOOK=https://example.invalid/hook\n' >"$dir/.env"
  before=$(git -C "$dir" rev-parse HEAD)
  printf '%s\n' "$before" >"$dir/.deployed-sha"
  mkdir -p "$images"
  printf 'dee-idleclans-helper:sha-%s\n' "${before:0:8}" >"$images/cid-bot"
  printf 'dee-idleclans-helper:sha-%s\n' "${before:0:8}" >"$images/cid-collector"
  : >"$hook"

  set +e
  ( cd "$dir" && env PATH="$stubs:$PATH" TMPDIR="$work/tmp" REPO_DIR="$dir" STUB_CURL_LOG="$hook" \
      STUB_IMAGE_STATE="$images" STUB_INSPECT_LOG="$work/$name.inspect" \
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
  if [ "$name" = image ]; then
    local restored_bot restored_collector
    restored_bot=$(cat "$images/cid-bot")
    restored_collector=$(cat "$images/cid-collector")
    if [ "$restored_bot" != "dee-idleclans-helper:sha-${before:0:8}" ] ||
       [ "$restored_collector" != "dee-idleclans-helper:sha-${before:0:8}" ]; then
      echo "FAIL $name: rollback image was $restored_bot / $restored_collector"
      status=1
      return
    fi
  fi
  if [ "$name" = health ]; then
    if grep -qF 'Rolled back' "$hook"; then
      echo 'FAIL health: rollback announced success after the up failed'
      status=1
    elif grep -qF 'rollback finished' "$out"; then
      echo 'FAIL health: rollback logged success after the up failed'
      status=1
    elif ! grep -qF 'rollback up failed' "$out"; then
      echo 'FAIL health: no rollback up failure log'
      status=1
    fi
  fi
  if [ "$name" = rollback-mismatch ]; then
    if grep -qF 'Rolled back' "$hook"; then
      echo 'FAIL rollback-mismatch: announced success while the rollback image stayed wrong'
      status=1
    elif grep -qF 'rollback finished' "$out"; then
      echo 'FAIL rollback-mismatch: logged success while the rollback image stayed wrong'
      status=1
    elif ! grep -qF 'rollback image gate failed' "$out"; then
      echo 'FAIL rollback-mismatch: no rollback image gate failure log'
      status=1
    elif ! grep -qF 'the rollback failed' "$hook"; then
      echo 'FAIL rollback-mismatch: rollback failure was not notified'
      status=1
    fi
  fi
  echo "ok   $name: exited $rc, notified '$reason', release not recorded"
}

run_case build 'the build failed' STUB_FAIL=build
run_case health 'the health gate failed' STUB_FAIL=up
run_case rollback-mismatch 'the image gate failed' STUB_UP_IMAGE_ALWAYS=dee-idleclans-helper:sha-00000000
run_case schema 'the schema gate failed' STUB_SCHEMA=012_vault_deliveries
  : >"$work/up-bad-once"
run_case image 'the image gate failed' STUB_UP_IMAGE=dee-idleclans-helper:sha-00000000 STUB_UP_BAD_ONCE="$work/up-bad-once"

# The rollback drill rebuilds the deployed release and swaps onto it. It must
# end with the same version, post nothing, and refuse when origin has moved.
run_drill() { # <name> <sha-or-ref-to-record> <expected line in the log> <expected rc>
  local name=$1 sha=$2 expect=$3 want=$4
  shift 4
  local dir="$work/$name" out="$work/$name.log" hook="$work/$name.hook" rc
  local images="$work/$name.images"
  git clone -q "$origin" "$dir"
  printf 'DISCORD_TOKEN=stub\nDIH_UPDATES_WEBHOOK=https://example.invalid/hook\n' >"$dir/.env"
  if [ "$sha" = ADVANCE ]; then
    git -C "$dir" rev-parse HEAD >"$dir/.deployed-sha"
    git -C "$dir" -c user.email=t@example.invalid -c user.name=test commit -q --allow-empty -m 'fixture: a release the host has not seen'
    git -C "$dir" push -q origin HEAD:production
  else
    git -C "$dir" rev-parse "$sha" >"$dir/.deployed-sha"
  fi
  mkdir -p "$images"
  printf '%s\n' "$release_image" >"$images/cid-bot"
  printf '%s\n' "$release_image" >"$images/cid-collector"
  : >"$hook"

  set +e
  ( cd "$dir" && env PATH="$stubs:$PATH" TMPDIR="$work/tmp" REPO_DIR="$dir" STUB_CURL_LOG="$hook" \
      STUB_IMAGE_STATE="$images" STUB_INSPECT_LOG="$work/$name.inspect" "$@" ROLLBACK_DRILL=1 bash scripts/deploy.sh ) >"$out" 2>&1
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
run_drill drill-image-fail HEAD 'rollback image gate failed' 1 STUB_UP_IMAGE_ALWAYS=dee-idleclans-helper:sha-00000000
run_drill drill-up-fail HEAD 'rollback up failed' 1 STUB_FAIL=up
run_drill drill-build-fail HEAD 'rollback build failed' 1 STUB_FAIL=build
run_drill drill-refused ADVANCE 'rollback drill refused' 1
if [ "$(cat "$work/drill/.deployed-sha")" != "$(git -C "$work/drill" rev-parse HEAD)" ]; then
  echo 'FAIL drill: the recorded release changed'
  status=1
fi
if [ "$(cat "$work/drill.images/cid-bot")" != "$release_image" ] ||
   [ "$(cat "$work/drill.images/cid-collector")" != "$release_image" ]; then
  echo 'FAIL drill: rollback did not restore both containers'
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
success_images="$work/success.images"
mkdir -p "$success_images"
success_image="dee-idleclans-helper:sha-$(git -C "$origin" rev-parse production | cut -c1-8)"

set +e
( cd "$success_dir" && env PATH="$stubs:$PATH" TMPDIR="$work/tmp" REPO_DIR="$success_dir" \
    STUB_CURL_LOG="$success_hook" STUB_SCHEMA="$schema_name" STUB_IMAGE_STATE="$success_images" \
    STUB_INSPECT_LOG="$work/success.inspect" bash scripts/deploy.sh ) \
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
  if ! grep -qF 'cid-bot' "$work/success.inspect" || ! grep -qF 'cid-collector' "$work/success.inspect"; then
    echo 'FAIL success: image gate did not inspect both services'
    status=1
  elif [ "$(cat "$success_images/cid-bot")" != "$success_image" ] ||
       [ "$(cat "$success_images/cid-collector")" != "$success_image" ]; then
    echo 'FAIL success: containers did not end on the release image'
    status=1
  else
    echo 'ok   success: exited 0, posted start and live, release recorded'
  fi
fi

# target == current must not silently call a stale running image deployed.
idle_dir="$work/idle-drift"
idle_hook="$work/idle-drift.hook"
git clone -q "$origin" "$idle_dir"
idle_images="$work/idle-drift.images"
mkdir -p "$idle_images"
printf 'dee-idleclans-helper:sha-00000000\n' >"$idle_images/cid-bot"
printf 'dee-idleclans-helper:sha-00000000\n' >"$idle_images/cid-collector"
printf 'DISCORD_TOKEN=stub\nDIH_UPDATES_WEBHOOK=https://example.invalid/hook\n' >"$idle_dir/.env"
git -C "$origin" rev-parse production >"$idle_dir/.deployed-sha"
: >"$idle_hook"
set +e
( cd "$idle_dir" && env PATH="$stubs:$PATH" TMPDIR="$work/tmp" REPO_DIR="$idle_dir" \
    STUB_CURL_LOG="$idle_hook" STUB_IMAGE_STATE="$idle_images" STUB_INSPECT_LOG="$work/idle-drift.inspect" \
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

# The boot helper starts the stack with the image tag recorded by .deployed-sha.
stack_repo="$work/stack-repo"
stack_images="$work/stack.images"
mkdir -p "$stack_repo" "$stack_images"
printf '0123456789abcdef0123456789abcdef01234567\n' >"$stack_repo/.deployed-sha"
set +e
( cd "$stack_repo" && env PATH="$stubs:$PATH" REPO_DIR="$stack_repo" STUB_IMAGE_STATE="$stack_images" \
    bash "$root/scripts/stack-image.sh" ) >"$work/stack.log" 2>&1
stack_rc=$?
set -e
if [ "$stack_rc" -ne 0 ]; then
  echo "FAIL stack-image: exited $stack_rc"
  sed 's/^/    /' "$work/stack.log" | tail -6
  status=1
elif [ "$(cat "$stack_images/cid-bot")" != "dee-idleclans-helper:sha-01234567" ] ||
     [ "$(cat "$stack_images/cid-collector")" != "dee-idleclans-helper:sha-01234567" ]; then
  echo 'FAIL stack-image: did not start both services on the recorded image'
  status=1
else
  echo 'ok   stack-image: started both services on the image from .deployed-sha'
fi

stack_bad="$work/stack-bad"
mkdir -p "$stack_bad"
set +e
( cd "$stack_bad" && env PATH="$stubs:$PATH" REPO_DIR="$stack_bad" STUB_IMAGE_STATE="$stack_images" \
    bash "$root/scripts/stack-image.sh" ) >"$work/stack-missing.log" 2>&1
missing_rc=$?
set -e
if [ "$missing_rc" -ne 78 ]; then
  echo "FAIL stack-image-missing: exited $missing_rc, wanted 78"
  status=1
elif ! grep -qF 'cannot read' "$work/stack-missing.log"; then
  echo 'FAIL stack-image-missing: no refusal log'
  status=1
else
  echo 'ok   stack-image-missing: refused to boot without the marker'
fi

printf 'not-a-sha\n' >"$stack_bad/.deployed-sha"
set +e
( cd "$stack_bad" && env PATH="$stubs:$PATH" REPO_DIR="$stack_bad" STUB_IMAGE_STATE="$stack_images" \
    bash "$root/scripts/stack-image.sh" ) >"$work/stack-malformed.log" 2>&1
malformed_rc=$?
set -e
if [ "$malformed_rc" -ne 78 ]; then
  echo "FAIL stack-image-malformed: exited $malformed_rc, wanted 78"
  status=1
elif ! grep -qF 'malformed' "$work/stack-malformed.log"; then
  echo 'FAIL stack-image-malformed: no refusal log'
  status=1
else
  echo 'ok   stack-image-malformed: refused a malformed marker'
fi

if grep -qF 'ExecStart=/usr/local/bin/dee-idleclans-stack-image.sh' "$root/deploy/dee-idleclans-stack.service" &&
   grep -qF 'Environment=REPO_DIR=/opt/apps/dee/dih' "$root/deploy/dee-idleclans-stack.service" &&
   grep -qF 'IMAGE_TAG="sha-' "$root/scripts/stack-image.sh" &&
   grep -qF '.deployed-sha' "$root/scripts/stack-image.sh"; then
  echo 'ok   stack-unit: calls the boot helper deriving IMAGE_TAG from .deployed-sha'
else
  echo 'FAIL stack-unit: boot unit can fall back to :local'
  status=1
fi

[ "$status" -eq 0 ] || echo 'deploy paths: see the FAIL lines above'
exit "$status"
