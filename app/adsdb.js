// SQLite store for Amazon Ads report rows. Amounts are kept in each profile's own currency;
// queries convert to USD with the latest FX rates saved in kv('fx').
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import fs from "node:fs";

const DATA_DIR = process.env.DATA_DIR || "./data";
fs.mkdirSync(DATA_DIR, { recursive: true });
export const db = new DatabaseSync(path.join(DATA_DIR, "ads.sqlite"));

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS profiles (
  profile_id TEXT PRIMARY KEY, country TEXT, currency TEXT, timezone TEXT, name TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS report_jobs (
  report_id TEXT PRIMARY KEY, profile_id TEXT, kind TEXT, purpose TEXT, start_date TEXT, end_date TEXT,
  status TEXT, rows INTEGER, error TEXT, created_at TEXT, updated_at TEXT
);
CREATE INDEX IF NOT EXISTS report_jobs_status ON report_jobs(status);
-- One row per campaign per day, for every ad type (SP / SB / SD).
CREATE TABLE IF NOT EXISTS ad_campaign_daily (
  profile_id TEXT, ad_product TEXT, date TEXT, campaign_id TEXT, campaign_name TEXT, status TEXT, budget REAL,
  impressions INTEGER, clicks INTEGER, cost REAL, orders INTEGER, sales REAL, units INTEGER,
  PRIMARY KEY (profile_id, ad_product, date, campaign_id)
);
CREATE INDEX IF NOT EXISTS ad_campaign_daily_date ON ad_campaign_daily(date);
-- Sponsored Products spend per advertised ASIN/SKU per day.
CREATE TABLE IF NOT EXISTS ad_product_daily (
  profile_id TEXT, date TEXT, campaign_id TEXT, campaign_name TEXT, ad_group_id TEXT, ad_group_name TEXT,
  asin TEXT, sku TEXT, impressions INTEGER, clicks INTEGER, cost REAL, orders INTEGER, sales REAL, units INTEGER,
  PRIMARY KEY (profile_id, date, campaign_id, ad_group_id, asin, sku)
);
CREATE INDEX IF NOT EXISTS ad_product_daily_date ON ad_product_daily(date);
-- Sponsored Products customer search terms per day.
CREATE TABLE IF NOT EXISTS ad_search_term_daily (
  profile_id TEXT, date TEXT, campaign_id TEXT, campaign_name TEXT, ad_group_id TEXT, ad_group_name TEXT,
  keyword_id TEXT, keyword TEXT, match_type TEXT, search_term TEXT,
  impressions INTEGER, clicks INTEGER, cost REAL, orders INTEGER, sales REAL, units INTEGER,
  PRIMARY KEY (profile_id, date, campaign_id, ad_group_id, keyword_id, search_term)
);
CREATE INDEX IF NOT EXISTS ad_search_term_daily_date ON ad_search_term_daily(date);
`);

export function kvGet(k, dflt = null) {
  const r = db.prepare("SELECT v FROM kv WHERE k = ?").get(k);
  return r ? JSON.parse(r.v) : dflt;
}
export function kvSet(k, v) {
  db.prepare("INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").run(k, JSON.stringify(v));
}

export function tx(fn) {
  db.exec("BEGIN");
  try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; }
}

// ---------- reads for the dashboard ----------

// Multiplier to USD per profile, from the profile currency and the stored FX table (USD base).
function usdRates() {
  const fx = kvGet("fx", {}) || {};
  const out = {};
  for (const p of db.prepare("SELECT profile_id, currency, country FROM profiles").all()) {
    out[p.profile_id] = p.currency === "USD" || !p.currency ? 1 : fx[p.currency] ? 1 / fx[p.currency] : 0;
  }
  return out;
}
const toUsd = (rows, rates, keys = ["cost", "sales"]) => {
  for (const r of rows) { const m = rates[r.profile_id] ?? 1; for (const k of keys) if (r[k] != null) r[k] = r[k] * m; }
  return rows;
};
const countryOf = () => Object.fromEntries(db.prepare("SELECT profile_id, country FROM profiles").all().map((p) => [p.profile_id, p.country]));

// Filters shared by every query: date range, optional country, ad type and campaign list (used by the product filter).
function where(f, alias = "") {
  const a = alias ? alias + "." : "";
  const parts = [`${a}date BETWEEN ? AND ?`];
  const args = [f.from, f.to];
  if (f.profile) { parts.push(`${a}profile_id = ?`); args.push(f.profile); }
  if (f.campaignIds) { parts.push(`${a}campaign_id IN (SELECT value FROM json_each(?))`); args.push(JSON.stringify(f.campaignIds)); }
  return { sql: parts.join(" AND "), args };
}

export function dailyTotals(f) {
  const w = where(f);
  const ap = f.adProduct ? " AND ad_product = ?" : "";
  const rows = db.prepare(`SELECT profile_id, ad_product, date, SUM(impressions) impressions, SUM(clicks) clicks, SUM(cost) cost,
      SUM(orders) orders, SUM(sales) sales, SUM(units) units
    FROM ad_campaign_daily WHERE ${w.sql}${ap} GROUP BY profile_id, ad_product, date`).all(...w.args, ...(f.adProduct ? [f.adProduct] : []));
  toUsd(rows, usdRates());
  const byDate = new Map();
  for (const r of rows) {
    const d = byDate.get(r.date) || { date: r.date, impressions: 0, clicks: 0, cost: 0, orders: 0, sales: 0, units: 0, SP: 0, SB: 0, SD: 0 };
    for (const k of ["impressions", "clicks", "cost", "orders", "sales", "units"]) d[k] += r[k] || 0;
    d[r.ad_product] += r.cost || 0;
    byDate.set(r.date, d);
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

export function campaigns(f) {
  const w = where(f);
  const ap = f.adProduct ? " AND ad_product = ?" : "";
  const rows = db.prepare(`SELECT profile_id, ad_product, campaign_id, MAX(date) last_date, campaign_name, status, budget,
      SUM(impressions) impressions, SUM(clicks) clicks, SUM(cost) cost, SUM(orders) orders, SUM(sales) sales, SUM(units) units
    FROM ad_campaign_daily WHERE ${w.sql}${ap}
    GROUP BY profile_id, ad_product, campaign_id HAVING SUM(impressions) > 0 OR SUM(cost) > 0
    ORDER BY SUM(cost) DESC`).all(...w.args, ...(f.adProduct ? [f.adProduct] : []));
  const rates = usdRates(), c = countryOf();
  for (const r of rows) { r.country = c[r.profile_id]; r.budgetUsd = r.budget != null ? r.budget * (rates[r.profile_id] ?? 1) : null; }
  return toUsd(rows, rates);
}

export function products(f) {
  if (f.adProduct && f.adProduct !== "SP") return [];
  const w = where(f);
  const rows = db.prepare(`SELECT profile_id, asin, GROUP_CONCAT(DISTINCT sku) skus, COUNT(DISTINCT campaign_id) campaigns,
      SUM(impressions) impressions, SUM(clicks) clicks, SUM(cost) cost, SUM(orders) orders, SUM(sales) sales, SUM(units) units
    FROM ad_product_daily WHERE ${w.sql} GROUP BY profile_id, asin ORDER BY SUM(cost) DESC`).all(...w.args);
  const c = countryOf();
  for (const r of rows) r.country = c[r.profile_id];
  return toUsd(rows, usdRates());
}

export function searchTerms(f, limit = 500) {
  if (f.adProduct && f.adProduct !== "SP") return { rows: [], total: 0, wasted: { terms: 0, cost: 0 } };
  const w = where(f);
  const rows = db.prepare(`SELECT profile_id, search_term, keyword, match_type, COUNT(DISTINCT campaign_id) campaigns,
      MAX(campaign_name) campaign_name,
      SUM(impressions) impressions, SUM(clicks) clicks, SUM(cost) cost, SUM(orders) orders, SUM(sales) sales, SUM(units) units
    FROM ad_search_term_daily WHERE ${w.sql}
    GROUP BY profile_id, search_term, keyword, match_type ORDER BY SUM(cost) DESC ${limit ? "LIMIT " + Number(limit) : ""}`).all(...w.args);
  const rates = usdRates();
  toUsd(rows, rates);
  const agg = db.prepare(`SELECT profile_id, COUNT(*) n, SUM(c) cost, SUM(CASE WHEN o = 0 AND c > 0 THEN 1 ELSE 0 END) wn,
      SUM(CASE WHEN o = 0 THEN c ELSE 0 END) wc
    FROM (SELECT profile_id, search_term, keyword, match_type, SUM(cost) c, SUM(orders) o FROM ad_search_term_daily WHERE ${w.sql}
          GROUP BY profile_id, search_term, keyword, match_type) GROUP BY profile_id`).all(...w.args);
  let total = 0, wterms = 0, wcost = 0;
  for (const a of agg) { const m = rates[a.profile_id] ?? 1; total += a.n; wterms += a.wn; wcost += (a.wc || 0) * m; }
  const c = countryOf();
  for (const r of rows) r.country = c[r.profile_id];
  return { rows, total, wasted: { terms: wterms, cost: wcost } };
}

export function profiles() {
  return db.prepare("SELECT * FROM profiles ORDER BY country").all();
}

export function dataRange() {
  return db.prepare("SELECT MIN(date) min, MAX(date) max, COUNT(*) n FROM ad_campaign_daily").get();
}

export function syncStatus() {
  const jobs = db.prepare(`SELECT kind, purpose, status, COUNT(*) n, MAX(updated_at) last FROM report_jobs GROUP BY kind, purpose, status`).all();
  const lastImport = db.prepare(`SELECT kind, MAX(updated_at) last FROM report_jobs WHERE status = 'IMPORTED' GROUP BY kind`).all();
  const pending = db.prepare(`SELECT COUNT(*) n FROM report_jobs WHERE status = 'PENDING'`).get().n;
  const recentErrors = db.prepare(`SELECT kind, purpose, start_date, end_date, error, updated_at FROM report_jobs
    WHERE status = 'FAILED' ORDER BY updated_at DESC LIMIT 5`).all();
  return { jobs, lastImport: Object.fromEntries(lastImport.map((r) => [r.kind, r.last])), pending, recentErrors, lastTick: kvGet("lastTick"), lastError: kvGet("lastError") };
}
