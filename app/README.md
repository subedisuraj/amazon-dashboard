# My Store daily sales dashboard

Live at https://dashboard.example.com (basic auth, user `admin`, password in `.admin-password.local`).

Dependency-free Node 22. `server.js` refreshes a snapshot from the Selling Partner API every 15 minutes
(Sales v1 daily + hourly, Orders v0 last 7 days, FBA Inventory v1, per-SKU velocity) into `/data/snapshot.json`
and renders the page server-side from it. `/health` is unauthenticated, `/api/snapshot` returns the raw JSON,
`POST /refresh` forces a refresh.

Deploy: `./deploy.sh`. Design tokens: `../DESIGN.md`.

Gotcha: the bcrypt hash in `.env` must escape `$` as `$$`, or Compose interpolates `$chq…` as a variable
and the auth middleware gets a truncated hash.

## Review requests

`reviews.js` automates Amazon's "Request a Review" (Solicitations API). Hourly: ingest newly shipped orders,
sync refunds/claims/chargebacks from `/finances/v0/financialEvents`, then check due orders newest first and send
where Amazon offers the action. Refunded and replacement orders are skipped. State lives in `review_requests` and
`review_refunds` in `ads.sqlite`. Page at `/reviews` (pause/resume and "Check now"), JSON at `/api/reviews`.

Env: `REVIEW_AUTOSEND=off` starts paused (the page toggle then overrides it), `REVIEW_MIN_AGE_DAYS` (5),
`REVIEW_MAX_AGE_DAYS` (35), `REVIEW_TICK_MS` (1 h), `REVIEW_MAX_CHECKS_PER_TICK` (250).
The per-order finance endpoint returns 403 for this app, which is why refunds are synced in bulk.
