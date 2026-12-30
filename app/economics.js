// Profit and loss. Pulls Amazon's seller economics report (Data Kiosk) into ads.sqlite, one row per product per day.
// The report leaves out Sponsored Brands / Display ads and the monthly seller plan, so profit() adds both.
import { get, post, sleep } from "./spapi.js";
import { db, kvGet, kvSet, tx } from "./adsdb.js";

const MKT = process.env.SP_API_MARKETPLACE_ID || "ATVPDKIKX0DER";
const TZ = process.env.DASHBOARD_TZ || "America/Los_Angeles";
const SYNC_HOURS = Number(process.env.ECON_SYNC_HOURS || 12);
const RESTATE_DAYS = 60; // fees and refunds post late, so recent weeks are read again every time
const HISTORY_DAYS = 365; // the most one query returns
const PLAN_FEE = Number(process.env.SELLER_PLAN_FEE || 39.99);
const KIOSK = "/dataKiosk/2023-11-15";

db.exec(`
CREATE TABLE IF NOT EXISTS econ_daily (
  date TEXT, asin TEXT, units INTEGER, refunded INTEGER, revenue REAL, refunds REAL,
  ads REAL, fba REAL, referral REAL, storage REAL, other REAL, PRIMARY KEY (date, asin)
);
CREATE TABLE IF NOT EXISTS econ_cost (asin TEXT PRIMARY KEY, cost REAL, updated_at TEXT);
-- The seller's own unit cost, from start_date on. A null cost means "Amazon's figure again from this date".
CREATE TABLE IF NOT EXISTS cost_override (asin TEXT, start_date TEXT, cost REAL, PRIMARY KEY (asin, start_date));
`);

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), "[profit]", ...a);
const nowIso = () => new Date().toISOString();
export const addDays = (ymd, n) => { const d = new Date(ymd + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const localToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const daysIn = (ym) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();

// ---------- sync ----------

async function runQuery(query) {
  const id = (await post(`${KIOSK}/queries`, {}, { query })).body.queryId;
  for (let i = 0; i < 120; i++) {
    await sleep(10_000);
    const s = await get(`${KIOSK}/queries/${id}`);
    if (s.processingStatus === "IN_QUEUE" || s.processingStatus === "IN_PROGRESS") continue;
    if (s.processingStatus !== "DONE") throw new Error(`profit report ${s.processingStatus}`);
    if (!s.dataDocumentId) return []; // finished with no rows
    const doc = await get(`${KIOSK}/documents/${s.dataDocumentId}`);
    const r = await fetch(doc.documentUrl);
    if (!r.ok) throw new Error(`profit report download ${r.status}`);
    return (await r.text()).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  }
  throw new Error("profit report was not ready after 20 minutes");
}
const economics = (from, to, by, fields) => `query{analytics_economics_2024_03_15{economics(startDate:"${from}",endDate:"${to}",marketplaceIds:["${MKT}"],aggregateBy:${by}){${fields}}}}`;

const amount = (x) => x?.amount || 0;
export function toRow(x) {
  const fee = { fba: 0, referral: 0, storage: 0, other: 0 };
  for (const f of x.fees || []) {
    const v = (f.charges || []).reduce((a, c) => a + amount(c.aggregatedDetail?.totalAmount), 0);
    fee[/Storage/.test(f.feeTypeName) ? "storage" : f.feeTypeName === "FbaFulfilmentFee" ? "fba" : /ReferralFee$/.test(f.feeTypeName) ? "referral" : "other"] += v;
  }
  return {
    date: x.startDate, asin: x.childAsin, units: x.sales?.unitsOrdered || 0, refunded: x.sales?.unitsRefunded || 0,
    revenue: amount(x.sales?.orderedProductSales), refunds: amount(x.sales?.refundedProductSales),
    ads: (x.ads || []).reduce((a, f) => a + amount(f.charge?.totalAmount), 0), ...fee,
  };
}
export function storeRows(from, to, rows) {
  const ins = db.prepare(`INSERT OR REPLACE INTO econ_daily (date, asin, units, refunded, revenue, refunds, ads, fba, referral, storage, other)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  tx(() => {
    db.prepare("DELETE FROM econ_daily WHERE date BETWEEN ? AND ?").run(from, to);
    for (const r of rows) ins.run(r.date, r.asin, r.units, r.refunded, r.revenue, r.refunds, r.ads, r.fba, r.referral, r.storage, r.other);
  });
}
export function storeCosts(rows) {
  const best = new Map(); // one ASIN can have several SKUs (used, repackaged); take the best-selling one that has a cost
  for (const x of rows) {
    const cost = amount(x.cost?.costOfGoodsSold) + amount(x.cost?.fbaCost?.shippingToAmazonCost) + amount(x.cost?.miscellaneousCost);
    const sold = x.sales?.unitsOrdered || 0;
    if (cost > 0 && sold >= (best.get(x.childAsin)?.sold ?? 0)) best.set(x.childAsin, { cost: Math.round(cost * 100) / 100, sold });
  }
  const up = db.prepare("INSERT INTO econ_cost (asin, cost, updated_at) VALUES (?, ?, ?) ON CONFLICT(asin) DO UPDATE SET cost = excluded.cost, updated_at = excluded.updated_at");
  for (const [asin, v] of best) up.run(asin, v.cost, nowIso());
  return best.size;
}

let running = false;
export async function tick() {
  if (running) return;
  running = true;
  try {
    const to = addDays(localToday(), -1), full = !kvGet("econ:syncedAt");
    const from = addDays(to, -(full ? HISTORY_DAYS - 1 : RESTATE_DAYS - 1));
    const rows = await runQuery(economics(from, to, "{date:DAY,productId:CHILD_ASIN}",
      "startDate childAsin sales{unitsOrdered unitsRefunded orderedProductSales{amount} refundedProductSales{amount}} fees{feeTypeName charges{aggregatedDetail{totalAmount{amount}}}} ads{adTypeName charge{totalAmount{amount}}}"));
    if (!rows.length) throw new Error("Amazon returned an empty profit report");
    storeRows(from, to, rows.map(toRow));
    const costs = storeCosts(await runQuery(economics(addDays(to, -89), to, "{date:RANGE,productId:MSKU}",
      "msku childAsin cost{costOfGoodsSold{amount} fbaCost{shippingToAmazonCost{amount}} miscellaneousCost{amount}} sales{unitsOrdered}")));
    kvSet("econ:syncedAt", nowIso());
    kvSet("econ:lastError", null);
    log(`stored ${rows.length} rows, ${from} to ${to}, unit costs for ${costs} products`);
  } catch (e) {
    kvSet("econ:lastError", { at: nowIso(), message: String(e.message || e).slice(0, 240) });
    log("sync failed:", e.message);
  } finally { running = false; }
}
export function startEconomics() {
  const due = () => {
    const at = Date.parse(kvGet("econ:syncedAt", 0)) || 0, err = Date.parse(kvGet("econ:lastError", null)?.at) || 0;
    if (Date.now() - at >= SYNC_HOURS * 3600e3 && Date.now() - err >= 3600e3) tick(); // an hour's pause after a failure
  };
  setTimeout(due, 3 * 60 * 1000); // after the first sales refresh
  setInterval(due, 10 * 60 * 1000);
}
export const econStatus = () => ({ syncedAt: kvGet("econ:syncedAt"), lastError: kvGet("econ:lastError"), running, ...db.prepare("SELECT MIN(date) min, MAX(date) max FROM econ_daily").get() });

// ---------- unit costs ----------

function costBook() {
  const amazon = Object.fromEntries(db.prepare("SELECT asin, cost FROM econ_cost").all().map((r) => [r.asin, r.cost]));
  const own = {};
  for (const r of db.prepare("SELECT * FROM cost_override ORDER BY start_date").all()) (own[r.asin] ||= []).push(r);
  const mine = (asin, date) => { let v = null; for (const r of own[asin] || []) if (r.start_date <= date) v = r.cost; return v; };
  return { amazon: (asin) => amazon[asin] ?? null, mine, at: (asin, date) => mine(asin, date) ?? amazon[asin] ?? 0 };
}
// from: "all" replaces every earlier change; "today" leaves sales before today at their old cost. cost null goes back to Amazon's figure.
export function setCost(asin, cost, from) {
  if (!/^[A-Z0-9]{10}$/.test(asin || "")) throw new Error("unknown product");
  if (cost != null && !(cost >= 0 && cost < 10000)) throw new Error("cost must be a number from 0 to 9,999");
  tx(() => {
    if (from === "all") db.prepare("DELETE FROM cost_override WHERE asin = ?").run(asin);
    if (from === "all" && cost == null) return;
    db.prepare("INSERT OR REPLACE INTO cost_override (asin, start_date, cost) VALUES (?, ?, ?)").run(asin, from === "all" ? "0000-00-00" : localToday(), cost);
  });
}

// ---------- reads ----------

// Ads the report leaves out (Brands, Display), US only, per day. Before the stored history starts, a per-month daily
// estimate from the billed totals is used: kv "econ:brandAdsDaily" = { "2026-07": 70.5, ... } (see README).
function brandAds() {
  const byDay = Object.fromEntries(db.prepare(`SELECT a.date d, SUM(a.cost) c FROM ad_campaign_daily a JOIN profiles p USING (profile_id)
    WHERE p.country = 'US' AND a.ad_product <> 'SP' GROUP BY a.date`).all().map((r) => [r.d, r.c]));
  const first = Object.keys(byDay).sort()[0] || "9999", est = kvGet("econ:brandAdsDaily", {}) || {};
  return { first, on: (d) => (d >= first ? byDay[d] || 0 : est[d.slice(0, 7)] || 0) };
}

const LINES = ["revenue", "refunds", "ads", "fba", "referral", "storage", "other", "cogs"];
// Every stored day as signed amounts: money in is positive, money out is negative. Storage posts on a few days, so it is spread over its month.
export function dailyProfit() {
  const rows = db.prepare("SELECT * FROM econ_daily WHERE date < ? ORDER BY date").all(localToday());
  const stored = {}, book = costBook(), brand = brandAds(), days = new Map();
  for (const r of rows) { const k = r.date.slice(0, 7) + r.asin; stored[k] = (stored[k] || 0) + r.storage; }
  for (const r of rows) {
    const dim = daysIn(r.date), kept = r.units - r.refunded;
    const p = { revenue: r.revenue, refunds: -r.refunds, ads: -r.ads, fba: -r.fba, referral: -r.referral, storage: -(stored[r.date.slice(0, 7) + r.asin] || 0) / dim, other: -r.other, cogs: -kept * book.at(r.asin, r.date) };
    let d = days.get(r.date);
    if (!d) days.set(r.date, d = { date: r.date, revenue: 0, refunds: 0, ads: -brand.on(r.date), fba: 0, referral: 0, storage: -PLAN_FEE / dim, other: 0, cogs: 0, products: {} });
    for (const k of LINES) d[k] += p[k];
    d.products[r.asin] = { units: kept, revenue: r.revenue, profit: LINES.reduce((a, k) => a + p[k], 0) };
  }
  return { days: [...days.values()].map((d) => ({ ...d, net: LINES.reduce((a, k) => a + d[k], 0) })), book, estimatedBefore: brand.first };
}

function monthsBack(ymd, n) { // same day n months earlier, clamped to the month's last day
  const y = +ymd.slice(0, 4), m = +ymd.slice(5, 7) - 1 - n, first = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7);
  return `${first}-${String(Math.min(+ymd.slice(8), daysIn(first))).padStart(2, "0")}`;
}
export const RANGES = { 7: "7 days", 14: "14 days", 30: "30 days", "3m": "3 months", "6m": "6 months", "1y": "1 year" };
const STEP = { 7: 1, 14: 1, 30: 5, "3m": 7 };

// Totals, chart buckets and per-product profit for one range. Ranges end on the last full day stored.
export function profit(range) {
  const { days, book, estimatedBefore } = dailyProfit();
  if (!days.length) return null;
  const last = days[days.length - 1].date, end = addDays(last, 1), first = days[0].date;
  const cuts = [];
  if (STEP[range]) { const n = range === "3m" ? 91 : Number(range); for (let i = n; i >= 0; i -= STEP[range]) cuts.push(addDays(end, -i)); }
  else for (let q = range === "1y" ? 12 : 6; q >= 0; q--) cuts.push(monthsBack(end, q));
  const from = cuts[0], length = Math.round((Date.parse(end) - Date.parse(from)) / 864e5), before = addDays(from, -length);
  const within = (a, b) => days.filter((d) => d.date >= a && d.date < b), add = (rows, k) => rows.reduce((t, d) => t + d[k], 0);
  const cur = within(from, end), old = before >= first ? within(before, from) : null;
  const products = {};
  for (const d of cur) for (const [asin, p] of Object.entries(d.products)) {
    const t = (products[asin] ||= { asin, units: 0, revenue: 0, profit: 0 });
    t.units += p.units; t.revenue += p.revenue; t.profit += p.profit;
  }
  const today = localToday();
  return {
    range, from, to: last, length, complete: from >= first, estimated: from < estimatedBefore,
    totals: Object.fromEntries([...LINES, "net"].map((k) => [k, add(cur, k)])),
    previous: old && { net: add(old, "net"), revenue: add(old, "revenue") },
    buckets: cuts.slice(0, -1).map((a, i) => { const r = within(a, cuts[i + 1]); return { from: a, to: addDays(cuts[i + 1], -1), net: add(r, "net"), revenue: add(r, "revenue") }; }),
    products: Object.values(products).filter((p) => p.units || Math.abs(p.revenue) > 0.005 || Math.abs(p.profit) >= 1).sort((a, b) => b.revenue - a.revenue)
      .map((p) => ({ ...p, cost: book.at(p.asin, today), amazonCost: book.amazon(p.asin), ownCost: book.mine(p.asin, today) })),
  };
}
