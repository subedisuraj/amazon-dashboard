# My Store daily sales dashboard

Live at https://dashboard.example.com (user `admin`, password in `.admin-password.local`).

Node 22, server-rendered HTML, no build step. Only Chat uses npm packages. `server.js` refreshes a snapshot from the Selling Partner API every 15 minutes
(Sales v1 daily + hourly, Orders v0 last 7 days, FBA Inventory v1, AWD stock and open shipments, per-SKU velocity) into `/data/snapshot.json`
and renders the page server-side from it. `/health` is unauthenticated, `/api/snapshot` returns the raw JSON,
`POST /refresh` forces a refresh.

Pages: `/` Today, `/orders`, `/ads`, `/ads/details`, `/profit`, `/stock`, `/reviews` (opened from Today), `/chat`.
Shared layout, tokens, chart and press-and-hold tooltips are in `ui.js`; each page has its own render file.

Deploy: `./deploy.sh` (needs rsync), or copy the changed files with scp and run `docker compose up -d --build` in
`/opt/amazon-dashboard`. Design tokens: `../DESIGN.md`.

Never run a second copy with real credentials: both would send review requests.

Gotcha: the bcrypt hash in `.env` must escape `$` as `$$`, or Compose interpolates `$chq…` as a variable
and the auth middleware gets a truncated hash.

## Sign-in

`auth.js` shows the login page and keeps each device signed in for a year with a cookie (`sessions` in `ads.sqlite` holds only
a hash of it). The username and bcrypt hash come from `DASH_BASIC_AUTH`; changing it signs every device out, and without it
every page stays locked. Eight wrong passwords from one address block it for 15 minutes. Only `/health` is open. Scripts can
still send the login as a basic auth header.

## Profit

`economics.js` pulls Amazon's seller economics report (Data Kiosk) into `econ_daily` in `ads.sqlite`: a full year the first
time, then the last 60 days every 12 hours, because fees and refunds post late. Unit costs come from Seller Central
(`econ_cost`); a cost typed on the page goes to `cost_override` with a start date and wins.

The report leaves out Sponsored Brands and Display ads and the monthly plan, so both are added: ads from
`ad_campaign_daily`, the plan and storage spread over the days of the month. Amazon keeps Brands history for a limited time.
For days before the stored history, kv `econ:brandAdsDaily` holds a daily estimate per month
(`{"2026-07": 70.46}` = billed ads minus Sponsored Products, divided by the days). Without it those days count as zero.

Env: `ECON_SYNC_HOURS` (12), `SELLER_PLAN_FEE` (39.99).

## Stock

Total stock = FBA on hand + FBA inbound + AWD stored + AWD inbound. `REORDER_DAYS` (70) is the reorder point and covers
everything from placing the order to being on sale. Units moving from AWD to FBA are counted once, as FBA inbound.

## Chat

`chat.js` sends each message to Claude through the Claude Agent SDK. Claude has no files, commands or web access: only the
tools in that file, which read this app's data or call `propose()`. A proposal becomes a card. `adsactions.js` changes the
live account only when the card is confirmed in the browser: it re-reads the live values, skips anything that changed since,
writes, reads back, and stores old and new values in `ad_actions` for Undo and as a log.

Sign-in, for the owner's own use only (other users would need an API key):

1. On a computer with Claude Code, run `claude setup-token` and approve it in the browser. The token lasts one year.
2. On the server, open `/opt/amazon-dashboard/.env` and add a line `CLAUDE_CODE_OAUTH_TOKEN=` followed by the token.
3. In that folder run `docker compose up -d`.

Env: `CHAT_MODEL` (claude-opus-5-6), `CHAT_MAX_BUDGET` (50 dollars a day), `CHAT_MAX_BID` (3 dollars), `CHAT_MAX_ITEMS` (100).
`deploy.sh` copies the local `.env` over the server's, so keep the token in both or deploy with scp.

## Review requests

`reviews.js` automates Amazon's "Request a Review" (Solicitations API). Hourly: ingest newly shipped orders,
sync refunds/claims/chargebacks from `/finances/v0/financialEvents`, then check due orders newest first and send
where Amazon offers the action. Refunded and replacement orders are skipped. State lives in `review_requests` and
`review_refunds` in `ads.sqlite`. Page at `/reviews` (pause/resume and "Check now"), JSON at `/api/reviews`.

Env: `REVIEW_AUTOSEND=off` starts paused (the page toggle then overrides it), `REVIEW_MIN_AGE_DAYS` (5),
`REVIEW_MAX_AGE_DAYS` (35), `REVIEW_TICK_MS` (1 h), `REVIEW_MAX_CHECKS_PER_TICK` (250).
The per-order finance endpoint returns 403 for this app, which is why refunds are synced in bulk.
