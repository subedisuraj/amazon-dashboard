#!/usr/bin/env bash
# Copies the app to your server and restarts it. Needs rsync and ssh, and deploy.env (see deploy.env.example).
# The server keeps its own .env: this script never copies yours.
set -euo pipefail
cd "$(dirname "$0")"
[ -f deploy.env ] || { echo "deploy.env not found: copy deploy.env.example to deploy.env and fill it in"; exit 1; }
source ./deploy.env
: "${DEPLOY_TO:?}" "${DEPLOY_DIR:?}" "${DASH_URL:?}"
rsync -az --exclude .env --exclude deploy.env --exclude .admin-password.local --exclude data --exclude node_modules --exclude tools \
  ./ "$DEPLOY_TO:$DEPLOY_DIR/"
ssh "$DEPLOY_TO" "cd '$DEPLOY_DIR' && docker compose up -d --build"
sleep 5
curl -s "$DASH_URL/health"; echo
