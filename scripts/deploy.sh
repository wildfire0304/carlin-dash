#!/usr/bin/env bash
set -euo pipefail

HOST="${DEPLOY_HOST:-16.176.169.109}"
USER="${DEPLOY_USER:-ubuntu}"
KEY="${DEPLOY_KEY:-$HOME/.ssh/id_ed25519}"
REMOTE_DIR="${DEPLOY_DIR:-~/carlin-dash}"

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUNDLE_FILE="$(mktemp /tmp/carlin-deploy.XXXXXX.bundle)"
cleanup() { rm -f "$BUNDLE_FILE"; }
trap cleanup EXIT

COMMIT_SHA="$(git -C "$ROOT_DIR" rev-parse --short HEAD)"
echo "==> Packaging commit $COMMIT_SHA ..."
git -C "$ROOT_DIR" bundle create "$BUNDLE_FILE" HEAD

echo "==> Uploading bundle to $USER@$HOST ..."
scp -i "$KEY" -o StrictHostKeyChecking=no "$BUNDLE_FILE" "$USER@$HOST:~/carlin-update.bundle"

echo "==> Rebuilding and restarting carlin-app on $HOST ..."
ssh -i "$KEY" -o StrictHostKeyChecking=no "$USER@$HOST" "
  set -e
  cd $REMOTE_DIR
  git fetch ~/carlin-update.bundle HEAD
  git reset --hard FETCH_HEAD
  rm -f ~/carlin-update.bundle
  docker compose up -d --build app
  docker compose ps
"

echo "==> Waiting for health check at http://$HOST/api/v1/health ..."
for i in $(seq 1 15); do
  if curl -fsS --max-time 5 "http://$HOST/api/v1/health" >/dev/null 2>&1; then
    echo "==> Deploy succeeded! ($COMMIT_SHA is live at http://$HOST)"
    exit 0
  fi
  sleep 2
done

echo "WARNING: health check did not return 200 within 30s; check 'docker compose logs app' on $HOST"
exit 1
