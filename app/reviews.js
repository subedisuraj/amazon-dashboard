// Automates Amazon's own "Request a Review" (Solicitations API, productReviewAndSellerFeedback).
// Amazon decides eligibility: one request per order, 5 to 30 days after delivery. An empty action list
// means "not yet", "already requested" (here or by another tool) or "not allowed"; the API does not say which,
// so an order is re-checked on a backoff until it ages out.
//
// Each tick: (1) pull newly shipped orders into review_requests, (2) check the ones that are due,
// (3) send where Amazon offers the action, unless the order was refunded or automation is paused.
import { get, post, sleep } from "./spapi.js";
import { db, kvGet, kvSet } from "./adsdb.js";

const MKT = process.env.SP_API_MARKETPLACE_ID || "ATVPDKIKX0DER";
const TICK_MS = Number(process.env.REVIEW_TICK_MS || 60 * 60 * 1000);
const MIN_AGE_DAYS = Number(process.env.REVIEW_MIN_AGE_DAYS || 5);   // days since purchase before the first check
const MAX_AGE_DAYS = Number(process.env.REVIEW_MAX_AGE_DAYS || 35);  // past this the 30-day window has closed
const MAX_CHECKS = Number(process.env.REVIEW_MAX_CHECKS_PER_TICK || 250);
const DAY = 864e5;
const ACTION = "productReviewAndSellerFeedback";

db.exec(`
CREATE TABLE IF NOT EXISTS review_requests (
  order_id TEXT PRIMARY KEY, purchase_date TEXT, order_total REAL, is_replacement INTEGER DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'waiting',   -- waiting | sent | unavailable | refunded | paused | error
  checks INTEGER DEFAULT 0, last_checked_at TEXT, next_check_at TEXT, sent_at TEXT, note TEXT, created_at TEXT
);
CREATE INDEX IF NOT EXISTS review_requests_status ON review_requests(status, next_check_at);
CREATE INDEX IF NOT EXISTS review_requests_sent ON review_requests(sent_at);
CREATE TABLE IF NOT EXISTS review_refunds (order_id TEXT PRIMARY KEY, kind TEXT, posted_at TEXT);
`);

const nowIso = () => new Date().toISOString();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), "[reviews]", ...a);

export const isEnabled = () => kvGet("reviews:enabled", (process.env.REVIEW_AUTOSEND || "on") !== "off");
export function setEnabled(on) {
  kvSet("reviews:enabled", !!on);
  // Orders parked while paused become due again as soon as sending resumes.
  if (on) db.prepare("UPDATE review_requests SET status = 'waiting', next_check_at = ? WHERE status = 'paused'").run(nowIso());
  log("automation", on ? "resumed" : "paused");
}

// ---------- 1. ingest shipped orders ----------

async function ingest() {
  const last = kvGet("reviews:ingestAt", null);
  const floor = Date.now() - MAX_AGE_DAYS * DAY;
  // Re-read 3 days of overlap: an order placed earlier can flip to Shipped later.
  const after = new Date(Math.max(floor, last ? Date.parse(last) - 3 * DAY : floor)).toISOString();
  let q = { MarketplaceIds: MKT, CreatedAfter: after, OrderStatuses: "Shipped", MaxResultsPerPage: 100 };
  const ins = db.prepare(`INSERT INTO review_requests (order_id, purchase_date, order_total, is_replacement, status, next_check_at, created_at)
    VALUES (?, ?, ?, ?, 'waiting', ?, ?) ON CONFLICT(order_id) DO NOTHING`);
  let added = 0;
  for (let page = 0; page < 12; page++) {
    const r = await get("/orders/v0/orders", q);
    const p = r.payload || {};
    for (const o of p.Orders || []) {
      const firstCheck = new Date(Date.parse(o.PurchaseDate) + MIN_AGE_DAYS * DAY).toISOString();
      const res = ins.run(o.AmazonOrderId, o.PurchaseDate, o.OrderTotal ? Number(o.OrderTotal.Amount) : null,
        String(o.IsReplacementOrder) === "true" ? 1 : 0, firstCheck, nowIso());
      added += Number(res.changes);
    }
    if (!p.NextToken) break;
    q = { NextToken: p.NextToken };
    await sleep(1500);
  }
  kvSet("reviews:ingestAt", nowIso());
  if (added) log(`ingested ${added} new shipped orders`);
}

// ---------- 2 + 3. check and send ----------

// Refunds, A-to-z claims and chargebacks, pulled in bulk from the Finances API into a local table.
// (The per-order finance endpoint is not permitted for this app; the date-range one is.)
// If this pull fails the tick fails, so nothing is sent on stale refund data.
async function syncRefunds() {
  const last = kvGet("reviews:refundsAt", null);
  const floor = Date.now() - (MAX_AGE_DAYS + 10) * DAY;
  const after = new Date(Math.max(floor, last ? Date.parse(last) - 2 * DAY : floor)).toISOString();
  const started = nowIso();
  const ins = db.prepare("INSERT INTO review_refunds (order_id, kind, posted_at) VALUES (?, ?, ?) ON CONFLICT(order_id) DO NOTHING");
  let q = { PostedAfter: after, MaxResultsPerPage: 100 };
  let added = 0;
  for (let page = 0; page < 60; page++) {
    const r = await get("/finances/v0/financialEvents", q);
    const ev = r.payload?.FinancialEvents || {};
    for (const [list, kind] of [["RefundEventList", "refund"], ["GuaranteeClaimEventList", "claim"], ["ChargebackEventList", "chargeback"]]) {
      for (const e of ev[list] || []) if (e.AmazonOrderId) added += Number(ins.run(e.AmazonOrderId, kind, e.PostedDate || null).changes);
    }
    if (!r.payload?.NextToken) { kvSet("reviews:refundsAt", started); if (added) log(`recorded ${added} refunded orders`); return; }
    q = { NextToken: r.payload.NextToken };
    await sleep(2100); // Finances API: 0.5 requests per second
  }
  throw new Error("refund sync did not finish within 60 pages");
}
const refundStmt = () => db.prepare("SELECT kind FROM review_refunds WHERE order_id = ?");

// When to look again at an order Amazon is not offering yet: twice a day while it is fresh, then daily, then every 3 days.
function nextCheck(purchaseDate) {
  const age = (Date.now() - Date.parse(purchaseDate)) / DAY;
  const hours = age < 12 ? 12 : age < 20 ? 24 : 72;
  return new Date(Date.now() + hours * 3600e3).toISOString();
}

async function processDue() {
  const due = db.prepare(`SELECT * FROM review_requests WHERE status = 'waiting' AND next_check_at <= ? ORDER BY purchase_date DESC LIMIT ?`).all(nowIso(), MAX_CHECKS);
  const upd = db.prepare(`UPDATE review_requests SET status = ?, checks = checks + 1, last_checked_at = ?, next_check_at = ?, sent_at = COALESCE(?, sent_at), note = ? WHERE order_id = ?`);
  const refunded = refundStmt();
  const tally = { sent: 0, unavailable: 0, refunded: 0, waiting: 0, paused: 0, error: 0 };
  for (const o of due) {
    const age = (Date.now() - Date.parse(o.purchase_date)) / DAY;
    try {
      if (o.is_replacement) { upd.run("unavailable", nowIso(), null, null, "Replacement order", o.order_id); tally.unavailable++; continue; }
      if (refunded.get(o.order_id)) { upd.run("refunded", nowIso(), null, null, `Skipped: order has a ${refunded.get(o.order_id).kind}`, o.order_id); tally.refunded++; continue; }
      const r = await get(`/solicitations/v1/orders/${o.order_id}`, { marketplaceIds: MKT });
      const offered = (r._links?.actions || []).some((a) => a.name === ACTION);
      if (!offered) {
        if (age >= MAX_AGE_DAYS - 3) { upd.run("unavailable", nowIso(), null, null, "Window closed without Amazon offering the request. Already requested elsewhere, or not allowed for this order.", o.order_id); tally.unavailable++; }
        else { upd.run("waiting", nowIso(), nextCheck(o.purchase_date), null, "Not offered by Amazon yet", o.order_id); tally.waiting++; }
      } else if (refunded.get(o.order_id)) {
        upd.run("refunded", nowIso(), null, null, `Skipped: order has a ${refunded.get(o.order_id).kind}`, o.order_id); tally.refunded++;
      } else if (!isEnabled()) {
        upd.run("paused", nowIso(), null, null, "Eligible, held while automation is paused", o.order_id); tally.paused++;
      } else {
        await post(`/solicitations/v1/orders/${o.order_id}/solicitations/${ACTION}`, { marketplaceIds: MKT });
        upd.run("sent", nowIso(), null, nowIso(), `Requested ${Math.round(age)} days after purchase`, o.order_id); tally.sent++;
      }
    } catch (e) {
      const msg = String(e.message || e).slice(0, 240);
      // A transient failure is retried in 6 hours; after 5 tries the order is parked as an error.
      if (o.checks >= 4) upd.run("error", nowIso(), null, null, msg, o.order_id);
      else upd.run("waiting", nowIso(), new Date(Date.now() + 6 * 3600e3).toISOString(), null, "Retrying: " + msg, o.order_id);
      tally.error++;
    }
    await sleep(1100); // Solicitations API allows 1 request per second
  }
  return { checked: due.length, ...tally };
}

// ---------- loop ----------

let running = false;
export async function tick() {
  if (running) return;
  running = true;
  try {
    await ingest();
    await syncRefunds();
    const t = await processDue();
    kvSet("reviews:lastTick", nowIso());
    kvSet("reviews:lastRun", t);
    kvSet("reviews:lastError", null);
    if (t.checked) log(`checked ${t.checked}: sent ${t.sent}, not offered yet ${t.waiting}, closed ${t.unavailable}, refunded ${t.refunded}, held ${t.paused}, errors ${t.error}`);
  } catch (e) {
    kvSet("reviews:lastError", { at: nowIso(), message: String(e.message || e) });
    log("tick failed:", e.message);
  } finally { running = false; }
}
export const isRunning = () => running;

export function startReviews() {
  log(`check every ${TICK_MS / 60000} min, automation ${isEnabled() ? "on" : "paused"}`);
  setTimeout(tick, 90 * 1000); // let the sales snapshot take the first Orders API calls
  setInterval(tick, TICK_MS);
}

// ---------- reads for the page ----------

export function reviewStats(tz) {
  const counts = Object.fromEntries(db.prepare("SELECT status, COUNT(*) n FROM review_requests GROUP BY status").all().map((r) => [r.status, r.n]));
  const since = (d) => new Date(Date.now() - d * DAY).toISOString();
  const sentIn = (d) => db.prepare("SELECT COUNT(*) n FROM review_requests WHERE sent_at >= ?").get(since(d)).n;
  const shippedIn = (a, b) => db.prepare("SELECT COUNT(*) n FROM review_requests WHERE purchase_date >= ? AND purchase_date < ?").get(since(a), since(b)).n;
  // Coverage: of orders old enough to have a final answer, how many did this dashboard request.
  const settled = db.prepare("SELECT status, COUNT(*) n FROM review_requests WHERE status IN ('sent','unavailable','refunded') GROUP BY status").all();
  const dueNow = db.prepare("SELECT COUNT(*) n FROM review_requests WHERE status = 'waiting' AND next_check_at <= ?").get(nowIso()).n;
  const daily = db.prepare("SELECT sent_at FROM review_requests WHERE sent_at >= ?").all(since(30));
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
  const byDay = {};
  for (const r of daily) { const k = fmt.format(new Date(r.sent_at)); byDay[k] = (byDay[k] || 0) + 1; }
  const days = [];
  for (let i = 29; i >= 0; i--) { const k = fmt.format(new Date(Date.now() - i * DAY)); days.push({ date: k, sent: byDay[k] || 0 }); }
  const recent = db.prepare(`SELECT * FROM review_requests WHERE last_checked_at IS NOT NULL ORDER BY (status = 'waiting'), (status = 'unavailable'), COALESCE(sent_at, last_checked_at) DESC LIMIT 40`).all();
  return {
    enabled: isEnabled(), running, counts, sent7: sentIn(7), sent30: sentIn(30), shipped30: shippedIn(35, 5), dueNow,
    settled: Object.fromEntries(settled.map((r) => [r.status, r.n])), days, recent,
    lastTick: kvGet("reviews:lastTick", null), lastRun: kvGet("reviews:lastRun", null), lastError: kvGet("reviews:lastError", null),
    config: { minAgeDays: MIN_AGE_DAYS, maxAgeDays: MAX_AGE_DAYS, tickMinutes: TICK_MS / 60000 },
  };
}
