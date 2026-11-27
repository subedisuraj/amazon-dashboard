#!/usr/bin/env bash
# Deploy the dashboard to the VPS. Run from app/. .env travels (holds SP-API creds + basic-auth hash).
set -euo pipefail
cd "$(dirname "$0")"
rsync -az --delete --exclude .playwright-mcp --exclude data --exclude .admin-password.local --exclude node_modules \
  ./ user@your-server.example.com:/opt/amazon-dashboard/
ssh user@your-server.example.com "cd /opt/amazon-dashboard && docker compose up -d --build"
sleep 5
curl -s https://dashboard.example.com/health; echo
