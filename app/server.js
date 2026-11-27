import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fetchSnapshot } from "./fetch.js";
import { render } from "./render.js";
import { startAdsSync, tick as adsTick } from "./adsync.js";
import { renderAds, exportCsv, adsJson } from "./adsrender.js";
import { syncStatus } from "./adsdb.js";
import { startReviews, tick as reviewsTick, setEnabled as setReviewsEnabled, reviewStats } from "./reviews.js";
import { renderReviews } from "./reviewsrender.js";

const PORT = Number(process.env.PORT || 8500);
const DATA_DIR = process.env.DATA_DIR || "./data";
const SNAP = path.join(DATA_DIR, "snapshot.json");
const REFRESH_MS = Number(process.env.REFRESH_MS || 15 * 60 * 1000);

fs.mkdirSync(DATA_DIR, { recursive: true });

let snapshot = null;
let lastError = null;
let refreshing = false;
try { snapshot = JSON.parse(fs.readFileSync(SNAP, "utf8")); console.log("loaded cached snapshot from", snapshot.fetchedAt); } catch {}

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  const t0 = Date.now();
  try {
    const s = await fetchSnapshot();
    snapshot = s; lastError = null;
    fs.writeFileSync(SNAP + ".tmp", JSON.stringify(s));
    fs.renameSync(SNAP + ".tmp", SNAP);
    console.log(`refreshed in ${((Date.now() - t0) / 1000).toFixed(1)}s: ${s.daily.length} days, ${s.orders.length} orders, ${s.products.length} products`);
  } catch (e) {
    lastError = { at: new Date().toISOString(), message: String(e.message || e) };
    console.error("refresh failed:", lastError.message);
  } finally { refreshing = false; }
}

refresh();
setInterval(refresh, REFRESH_MS);
startAdsSync();
startReviews();

// Form posts must come from this site (basic auth alone does not stop a cross-site form).
function sameOrigin(req) {
  const o = req.headers.origin;
  if (!o) return true;
  try { return new URL(o).host === req.headers.host; } catch { return false; }
}
function readBody(req) {
  return new Promise((resolve) => { let b = ""; req.on("data", (c) => { if (b.length < 4096) b += c; }); req.on("end", () => resolve(new URLSearchParams(b))); });
}

function adsHealth() {
  try { const s = syncStatus(); return { lastTick: s.lastTick, pending: s.pending, lastImport: s.lastImport, lastError: s.lastError }; }
  catch (e) { return { error: e.message }; }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/health") {
    const ageMin = snapshot ? (Date.now() - Date.parse(snapshot.fetchedAt)) / 60000 : null;
    const ok = snapshot && ageMin < 60;
    res.writeHead(ok ? 200 : 503, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ ok: !!ok, fetchedAt: snapshot?.fetchedAt || null, ageMinutes: ageMin && Math.round(ageMin), lastError, ads: adsHealth() }));
  }
  if (url.pathname === "/api/snapshot") {
    res.writeHead(snapshot ? 200 : 503, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    return res.end(JSON.stringify(snapshot || { error: "no data yet", lastError }));
  }
  if (url.pathname === "/refresh" && req.method === "POST") {
    refresh();
    res.writeHead(202, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ started: !refreshing || true }));
  }
  if (url.pathname === "/ads") {
    try {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(renderAds(url, snapshot));
    } catch (e) {
      console.error("ads page failed:", e);
      res.writeHead(500, { "Content-Type": "text/plain" });
      return res.end("ads page failed: " + e.message);
    }
  }
  if (url.pathname === "/ads/export.csv") {
    const csv = exportCsv(url);
    if (!csv) { res.writeHead(400, { "Content-Type": "text/plain" }); return res.end("kind must be daily, campaigns, products or searchterms"); }
    res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${csv.name}"` });
    return res.end(csv.body);
  }
  if (url.pathname === "/api/ads") {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    return res.end(JSON.stringify(adsJson(url)));
  }
  if (url.pathname === "/ads/refresh" && req.method === "POST") {
    adsTick({ force: true });
    res.writeHead(202, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ started: true }));
  }
  if (url.pathname === "/reviews" && req.method === "GET") {
    try {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(renderReviews());
    } catch (e) {
      console.error("reviews page failed:", e);
      res.writeHead(500, { "Content-Type": "text/plain" });
      return res.end("reviews page failed: " + e.message);
    }
  }
  if (url.pathname === "/api/reviews") {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    return res.end(JSON.stringify(reviewStats(process.env.DASHBOARD_TZ || "America/Los_Angeles")));
  }
  if ((url.pathname === "/reviews/toggle" || url.pathname === "/reviews/run") && req.method === "POST") {
    if (!sameOrigin(req)) { res.writeHead(403, { "Content-Type": "text/plain" }); return res.end("cross-site request refused"); }
    if (url.pathname === "/reviews/toggle") setReviewsEnabled((await readBody(req)).get("enabled") === "1");
    else reviewsTick();
    res.writeHead(303, { Location: "/reviews" });
    return res.end();
  }
  if (url.pathname === "/") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(render(snapshot, lastError));
  }
  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("not found");
});

server.listen(PORT, () => console.log(`amazon-dashboard listening on :${PORT}, refresh every ${REFRESH_MS / 60000} min`));
