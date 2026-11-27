# My Store daily sales dashboard

Live at https://dashboard.example.com (basic auth, user `admin`, password in `.admin-password.local`).

Dependency-free Node 22. `server.js` refreshes a snapshot from the Selling Partner API every 15 minutes
(Sales v1 daily + hourly, Orders v0 last 7 days, FBA Inventory v1, per-SKU velocity) into `/data/snapshot.json`
and renders the page server-side from it. `/health` is unauthenticated, `/api/snapshot` returns the raw JSON,
`POST /refresh` forces a refresh.

Deploy: `./deploy.sh`. Design tokens: `../DESIGN.md`.

Gotcha: the bcrypt hash in `.env` must escape `$` as `$$`, or Compose interpolates `$chq…` as a variable
and the auth middleware gets a truncated hash.
