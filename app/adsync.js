// Keeps the ads SQLite store current. Amazon Ads reports are asynchronous (request → poll → download),
// so every tick: (1) request any windows that are due, (2) poll pending reports, (3) import finished ones.
//
// Windows per profile and report kind:
//   recent   last 3 days incl. today, every ADS_RECENT_HOURS (default 2)
//   restate  days 3–14 back, once a day — Amazon keeps updating attributed sales for ~14 days
//   backfill everything Amazon still retains (SP 95 days, SB/SD 60), once, in 30-day chunks
// Every import replaces the rows for its date range, so re-pulls overwrite instead of double counting.
import zlib from "node:zlib";
import { ads, adsConfigured } from "./ads.js";
import { db, kvGet, kvSet, tx } from "./adsdb.js";

const TICK_MS = Number(process.env.ADS_TICK_MS || 5 * 60 * 1000);
const RECENT_HOURS = Number(process.env.ADS_RECENT_HOURS || 2);
const MAX_PENDING = 12;
const STALE_HOURS = 6; // a report still pending after this is abandoned and re-requested

const SP_METRICS = ["impressions", "clicks", "cost", "purchases7d", "sales7d", "unitsSoldClicks7d"];
const SBD_METRICS = ["impressions", "clicks", "cost", "purchases", "sales", "unitsSold"];
const CAMPAIGN_COLS = ["date", "campaignId", "campaignName", "campaignStatus", "campaignBudgetAmount"];

const KINDS = {
  sp_campaigns: {
    adProduct: "SP", retention: 95,
    config: { adProduct: "SPONSORED_PRODUCTS", reportTypeId: "spCampaigns", groupBy: ["campaign"], columns: [...CAMPAIGN_COLS, ...SP_METRICS] },
  },
  sp_products: {
    adProduct: "SP", retention: 95,
    config: {
      adProduct: "SPONSORED_PRODUCTS", reportTypeId: "spAdvertisedProduct", groupBy: ["advertiser"],
      columns: ["date", "campaignId", "campaignName", "adGroupId", "adGroupName", "advertisedAsin", "advertisedSku", ...SP_METRICS],
    },
  },
  sp_search_terms: {
    adProduct: "SP", retention: 95,
    config: {
      adProduct: "SPONSORED_PRODUCTS", reportTypeId: "spSearchTerm", groupBy: ["searchTerm"],
      columns: ["date", "campaignId", "campaignName", "adGroupId", "adGroupName", "keywordId", "keyword", "matchType", "searchTerm", ...SP_METRICS],
    },
  },
  sb_campaigns: {
    adProduct: "SB", retention: 60,
    config: { adProduct: "SPONSORED_BRANDS", reportTypeId: "sbCampaigns", groupBy: ["campaign"], columns: [...CAMPAIGN_COLS, ...SBD_METRICS] },
  },
  sd_campaigns: {
    adProduct: "SD", retention: 60,
    config: { adProduct: "SPONSORED_DISPLAY", reportTypeId: "sdCampaigns", groupBy: ["campaign"], columns: [...CAMPAIGN_COLS, ...SBD_METRICS] },
  },
};

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), "[ads]", ...a);
const nowIso = () => new Date().toISOString();

function localDate(tz, d = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
function addDays(ymd, n) {
  const d = new Date(ymd + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ---------- profiles, campaign presence, FX ----------

async function refreshProfiles() {
  const { body } = await ads("GET", "/v2/profiles");
  const up = db.prepare(`INSERT INTO profiles (profile_id, country, currency, timezone, name, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(profile_id) DO UPDATE SET country = excluded.country, currency = excluded.currency, timezone = excluded.timezone,
      name = excluded.name, updated_at = excluded.updated_at`);
  for (const p of body || []) {
    if (p.accountInfo?.type !== "seller" && p.accountInfo?.type !== "vendor") continue;
    up.run(String(p.profileId), p.countryCode, p.currencyCode, p.timezone, p.accountInfo?.name || "", nowIso());
  }
  // Which ad types each profile actually runs. No campaigns → no reports requested for that type.
  const active = {};
  for (const p of db.prepare("SELECT profile_id FROM profiles").all()) {
    const id = p.profile_id;
    const sp = await ads("POST", "/sp/campaigns/list", { profileId: id, body: { maxResults: 1 }, contentType: "application/vnd.spCampaign.v3+json" });
    const sb = await ads("POST", "/sb/v4/campaigns/list", { profileId: id, body: { maxResults: 1 }, contentType: "application/vnd.sbcampaignresource.v4+json" });
    const sd = await ads("GET", "/sd/campaigns?count=1", { profileId: id });
    active[id] = {
      SP: (sp.body?.campaigns || []).length > 0,
      SB: (sb.body?.campaigns || []).length > 0,
      SD: Array.isArray(sd.body) && sd.body.length > 0,
    };
  }
  kvSet("active", active);
  kvSet("profilesAt", nowIso());
  log("profiles", JSON.stringify(active));
}

async function refreshFx() {
  try {
    const r = await fetch("https://api.frankfurter.app/latest?from=USD");
    const j = await r.json();
    if (j.rates) { kvSet("fx", { USD: 1, ...j.rates }); kvSet("fxAt", nowIso()); }
  } catch (e) { log("FX lookup failed:", e.message); }
}

// ---------- requesting ----------

async function requestReport(profileId, kind, purpose, start, end) {
  const k = KINDS[kind];
  const body = {
    name: `${kind} ${start}..${end}`,
    startDate: start, endDate: end,
    configuration: { ...k.config, timeUnit: "DAILY", format: "GZIP_JSON" },
  };
  const r = await ads("POST", "/reporting/reports", { profileId, body, contentType: "application/vnd.createasyncreportrequest.v3+json" });
  // 425 = Amazon already has this exact report queued; track that one instead.
  const id = r.body?.reportId || String(r.body?.detail || "").match(/[0-9a-f]{8}-[0-9a-f-]{27}/)?.[0];
  if (!id) throw new Error(`no reportId for ${kind} ${start}..${end}: ${JSON.stringify(r.body).slice(0, 200)}`);
  db.prepare(`INSERT INTO report_jobs (report_id, profile_id, kind, purpose, start_date, end_date, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)
    ON CONFLICT(report_id) DO UPDATE SET status = CASE WHEN status = 'IMPORTED' THEN 'PENDING' ELSE status END, updated_at = excluded.updated_at`)
    .run(id, String(profileId), kind, purpose, start, end, nowIso(), nowIso());
  log("requested", kind, purpose, start, "..", end, r.status === 425 ? "(duplicate, reusing)" : "");
}

const pendingCount = () => db.prepare("SELECT COUNT(*) n FROM report_jobs WHERE status = 'PENDING'").get().n;

async function planRequests() {
  const active = kvGet("active", {});
  const now = Date.now();
  for (const p of db.prepare("SELECT * FROM profiles").all()) {
    const today = localDate(p.timezone || "America/Los_Angeles");
    for (const [kind, k] of Object.entries(KINDS)) {
      if (!active[p.profile_id]?.[k.adProduct]) continue;
      const key = `${p.profile_id}:${kind}`;

      const lastRecent = Date.parse(kvGet(`recent:${key}`, 0)) || 0;
      if (now - lastRecent >= RECENT_HOURS * 3600e3 && pendingCount() < MAX_PENDING) {
        await requestReport(p.profile_id, kind, "recent", addDays(today, -2), today);
        kvSet(`recent:${key}`, nowIso());
      }

      if (kvGet(`restate:${key}`) !== today && pendingCount() < MAX_PENDING) {
        await requestReport(p.profile_id, kind, "restate", addDays(today, -14), addDays(today, -3));
        kvSet(`restate:${key}`, today);
      }

      // Backfill one 30-day chunk at a time, oldest first, until we reach the restate window.
      let cursor = kvGet(`backfill:${key}`, addDays(today, -(k.retention - 1)));
      const stop = addDays(today, -15);
      while (cursor <= stop && pendingCount() < MAX_PENDING) {
        const end = addDays(cursor, 29) < stop ? addDays(cursor, 29) : stop;
        await requestReport(p.profile_id, kind, "backfill", cursor, end);
        cursor = addDays(end, 1);
        kvSet(`backfill:${key}`, cursor);
      }
    }
  }
}

// ---------- importing ----------

const num = (x) => (x == null || x === "" ? 0 : Number(x));

function importRows(job, rows) {
  const { profile_id: pid, kind, start_date: s, end_date: e } = job;
  const ap = KINDS[kind].adProduct;
  tx(() => {
    if (kind.endsWith("_campaigns")) {
      db.prepare("DELETE FROM ad_campaign_daily WHERE profile_id = ? AND ad_product = ? AND date BETWEEN ? AND ?").run(pid, ap, s, e);
      const ins = db.prepare(`INSERT OR REPLACE INTO ad_campaign_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      for (const r of rows) {
        const sp = ap === "SP";
        ins.run(pid, ap, r.date, String(r.campaignId), r.campaignName ?? null, r.campaignStatus ?? null, r.campaignBudgetAmount ?? null,
          num(r.impressions), num(r.clicks), num(r.cost),
          num(sp ? r.purchases7d : r.purchases), num(sp ? r.sales7d : r.sales), num(sp ? r.unitsSoldClicks7d : r.unitsSold));
      }
    } else if (kind === "sp_products") {
      db.prepare("DELETE FROM ad_product_daily WHERE profile_id = ? AND date BETWEEN ? AND ?").run(pid, s, e);
      const ins = db.prepare(`INSERT OR REPLACE INTO ad_product_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      for (const r of rows) {
        ins.run(pid, r.date, String(r.campaignId), r.campaignName ?? null, String(r.adGroupId), r.adGroupName ?? null,
          r.advertisedAsin ?? "", r.advertisedSku ?? "", num(r.impressions), num(r.clicks), num(r.cost),
          num(r.purchases7d), num(r.sales7d), num(r.unitsSoldClicks7d));
      }
    } else if (kind === "sp_search_terms") {
      db.prepare("DELETE FROM ad_search_term_daily WHERE profile_id = ? AND date BETWEEN ? AND ?").run(pid, s, e);
      const ins = db.prepare(`INSERT OR REPLACE INTO ad_search_term_daily VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
      for (const r of rows) {
        ins.run(pid, r.date, String(r.campaignId), r.campaignName ?? null, String(r.adGroupId), r.adGroupName ?? null,
          String(r.keywordId ?? ""), r.keyword ?? null, r.matchType ?? null, r.searchTerm ?? "",
          num(r.impressions), num(r.clicks), num(r.cost), num(r.purchases7d), num(r.sales7d), num(r.unitsSoldClicks7d));
      }
    }
  });
}

async function pollJobs() {
  const jobs = db.prepare("SELECT * FROM report_jobs WHERE status = 'PENDING' ORDER BY created_at").all();
  const setStatus = db.prepare("UPDATE report_jobs SET status = ?, rows = ?, error = ?, updated_at = ? WHERE report_id = ?");
  for (const job of jobs) {
    try {
      const { body: st } = await ads("GET", `/reporting/reports/${job.report_id}`, { profileId: job.profile_id });
      if (st.status === "COMPLETED") {
        const buf = Buffer.from(await (await fetch(st.url)).arrayBuffer());
        const rows = JSON.parse(zlib.gunzipSync(buf).toString("utf8"));
        importRows(job, rows);
        setStatus.run("IMPORTED", rows.length, null, nowIso(), job.report_id);
        log("imported", job.kind, job.purpose, job.start_date, "..", job.end_date, rows.length, "rows");
      } else if (st.status === "FAILED") {
        setStatus.run("FAILED", null, st.failureReason || "failed", nowIso(), job.report_id);
        retryLater(job);
        log("report failed", job.kind, job.start_date, st.failureReason);
      } else if (Date.now() - Date.parse(job.created_at) > STALE_HOURS * 3600e3) {
        setStatus.run("FAILED", null, `still ${st.status} after ${STALE_HOURS}h`, nowIso(), job.report_id);
        retryLater(job);
      }
    } catch (e) {
      log("poll error", job.report_id, e.message);
    }
  }
}

// A failed window is re-requested on a later tick.
function retryLater(job) {
  const key = `${job.profile_id}:${job.kind}`;
  if (job.purpose === "recent") kvSet(`recent:${key}`, 0);
  if (job.purpose === "restate") kvSet(`restate:${key}`, null);
  if (job.purpose === "backfill") {
    const cur = kvGet(`backfill:${key}`);
    if (!cur || job.start_date < cur) kvSet(`backfill:${key}`, job.start_date);
  }
}

// ---------- loop ----------

let running = false;
export async function tick({ force = false } = {}) {
  if (running || !adsConfigured()) return;
  running = true;
  try {
    const day = new Date().toISOString().slice(0, 10);
    if (force || kvGet("profilesAt", "").slice(0, 10) !== day) await refreshProfiles();
    if (force || kvGet("fxAt", "").slice(0, 10) !== day) await refreshFx();
    if (force) {
      // "Pull now": make every recent window due immediately.
      for (const r of db.prepare("SELECT k FROM kv WHERE k LIKE 'recent:%'").all()) kvSet(r.k, 0);
    }
    await pollJobs();
    await planRequests();
    kvSet("lastTick", nowIso());
    kvSet("lastError", null);
  } catch (e) {
    kvSet("lastError", { at: nowIso(), message: String(e.message || e) });
    log("tick failed:", e.message);
  } finally { running = false; }
}

export function startAdsSync() {
  if (!adsConfigured()) { log("ADS_* credentials not set; ads sync disabled"); return; }
  log(`sync every ${TICK_MS / 60000} min, recent window every ${RECENT_HOURS}h`);
  tick();
  setInterval(tick, TICK_MS);
}
