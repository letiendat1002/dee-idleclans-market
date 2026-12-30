#!/usr/bin/env bash
#
# Start the production compose stack with the image tag recorded by the last
# successful deploy. The boot unit calls this so a reboot cannot silently fall
# back to compose's :local image.
set -euo pipefail

REPO_DIR=${REPO_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}
SHA_FILE=${SHA_FILE:-$REPO_DIR/.deployed-sha}

sha=$(cat "$SHA_FILE" 2>/dev/null) || {
  echo "stack: cannot read $SHA_FILE" >&2
  exit 78
}
if [ "${#sha}" -ne 40 ] || [[ ! "$sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo "stack: malformed .deployed-sha: $sha" >&2
  exit 78
fi
IMAGE_TAG="sha-${sha:0:8}"
export IMAGE_TAG
cd "$REPO_DIR"
exec docker compose up -d --wait
