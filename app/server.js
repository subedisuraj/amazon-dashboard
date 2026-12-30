import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fetchSnapshot } from "./fetch.js";
import { render, renderOrders } from "./render.js";
import { renderStock } from "./stock.js";
import { startAdsSync, tick as adsTick } from "./adsync.js";
import { renderAds, renderAdsDetails, adAlerts, exportCsv, adsJson } from "./adsrender.js";
import { syncStatus } from "./adsdb.js";
import { startReviews, tick as reviewsTick, setEnabled as setReviewsEnabled, reviewStats } from "./reviews.js";
import { renderReviews } from "./reviewsrender.js";
import { startEconomics, setCost, econStatus } from "./economics.js";
import { renderProfit } from "./profitrender.js";
import { apply, undo, cancel } from "./adsactions.js";
import * as chat from "./chat.js";
import { renderChat } from "./chatrender.js";
import { signedIn, signIn, signOut, loginPage, safeNext } from "./auth.js";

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
    const s = await fetchSnapshot(snapshot);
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
startEconomics();

// Form posts must come from this site (being signed in does not stop a cross-site form).
function sameOrigin(req) {
  const o = req.headers.origin;
  if (!o) return true;
  try { return new URL(o).host === req.headers.host; } catch { return false; }
}
function readBody(req, max = 4096) {
  return new Promise((resolve) => { let b = ""; req.on("data", (c) => { if (b.length < max) b += c; }); req.on("end", () => resolve(new URLSearchParams(b))); });
}

function adsHealth() {
  try { const s = syncStatus(); return { lastTick: s.lastTick, pending: s.pending, lastImport: s.lastImport, lastError: s.lastError }; }
  catch (e) { return { error: e.message }; }
}

function profitHealth() {
  try { const s = econStatus(); return { syncedAt: s.syncedAt, lastDay: s.max, lastError: s.lastError }; }
  catch (e) { return { error: e.message }; }
}

// Compressed when the browser allows it: the search term list is about 500 KB of HTML.
function sendHtml(req, res, html) {
  const gz = /\bgzip\b/.test(req.headers["accept-encoding"] || "");
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", Vary: "Accept-Encoding", ...(gz ? { "Content-Encoding": "gzip" } : {}) });
  res.end(gz ? zlib.gzipSync(html) : html);
}

// Chat's JSON calls. confirm and undo are the only ways to change a live ad from this app, and both need the user's tap.
async function chatApi(req, res, what) {
  const reply = (code, body) => { res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(body)); };
  if (what === "state" && req.method === "GET") return reply(200, chat.state());
  if (req.method !== "POST") return reply(404, { error: "not found" });
  if (!sameOrigin(req)) return reply(403, { error: "cross-site request refused" });
  const b = await readBody(req, 32768);
  try {
    if (what === "new") { chat.clear(); res.writeHead(303, { Location: "/chat" }); return res.end(); }
    if (what === "send") { if (!chat.send(b.get("text"), () => snapshot)) return reply(409, { error: "Still working on the last message." }); return reply(200, chat.state()); }
    const act = { confirm: apply, undo, cancel }[what], id = Number(b.get("id"));
    if (!act) return reply(404, { error: "not found" });
    if (!Number.isInteger(id) || !chat.hasCard(id)) return reply(400, { error: "That card is no longer here." });
    await act(id);
    return reply(200, chat.state());
  } catch (e) {
    console.error("chat call failed:", what, e.message);
    return reply(400, { error: String(e.message || e).slice(0, 200) });
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/health") {
    const ageMin = snapshot ? (Date.now() - Date.parse(snapshot.fetchedAt)) / 60000 : null;
    const ok = snapshot && ageMin < 60;
    res.writeHead(ok ? 200 : 503, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ ok: !!ok, fetchedAt: snapshot?.fetchedAt || null, ageMinutes: ageMin && Math.round(ageMin), lastError, bulkError: snapshot?.bulkError || null, ads: adsHealth(), profit: profitHealth(), chatConnected: chat.isConnected() }));
  }
  // Everything below needs a sign-in; only /health above is open.
  if (url.pathname === "/login" && req.method === "POST") {
    if (!sameOrigin(req)) { res.writeHead(403, { "Content-Type": "text/plain" }); return res.end("cross-site request refused"); }
    return signIn(req, res, await readBody(req));
  }
  if (!(await signedIn(req, res))) {
    if (url.pathname === "/login") return loginPage(res, safeNext(url.searchParams.get("next")));
    if (req.method === "GET" && /text\/html/.test(req.headers.accept || "")) { res.writeHead(303, { Location: "/login?next=" + encodeURIComponent(req.url), "Cache-Control": "no-store" }); return res.end(); }
    res.writeHead(401, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ error: "Sign in again, then retry." }));
  }
  if (url.pathname === "/login") { res.writeHead(303, { Location: "/" }); return res.end(); }
  if (url.pathname === "/logout" && req.method === "POST") {
    if (!sameOrigin(req)) { res.writeHead(403, { "Content-Type": "text/plain" }); return res.end("cross-site request refused"); }
    return signOut(req, res);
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
  if (url.pathname === "/ads" || url.pathname === "/ads/details") {
    try {
      const html = url.pathname === "/ads" ? renderAds(url, snapshot) : renderAdsDetails(url, snapshot);
      return sendHtml(req, res, html);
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
      return sendHtml(req, res, renderReviews());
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
  if (url.pathname === "/profit" || url.pathname === "/chat") {
    try {
      return sendHtml(req, res, url.pathname === "/profit" ? renderProfit(url, snapshot) : renderChat());
    } catch (e) {
      console.error(`${url.pathname} page failed:`, e);
      res.writeHead(500, { "Content-Type": "text/plain" });
      return res.end("page failed: " + e.message);
    }
  }
  if (url.pathname === "/profit/cost" && req.method === "POST") {
    if (!sameOrigin(req)) { res.writeHead(403, { "Content-Type": "text/plain" }); return res.end("cross-site request refused"); }
    const b = await readBody(req), raw = (b.get("cost") || "").trim();
    try {
      if (b.get("do") !== "reset" && !raw) throw new Error("enter a cost");
      setCost(b.get("asin"), b.get("do") === "reset" ? null : Number(raw), b.get("from") === "all" ? "all" : "today");
    } catch (e) { res.writeHead(400, { "Content-Type": "text/plain" }); return res.end("cost not saved: " + e.message); }
    res.writeHead(303, { Location: "/profit?range=" + encodeURIComponent(b.get("range") || "30") });
    return res.end();
  }
  if (url.pathname.startsWith("/chat/")) return chatApi(req, res, url.pathname.slice(6));
  if (url.pathname === "/" || url.pathname === "/orders" || url.pathname === "/stock") {
    let html;
    if (url.pathname === "/orders") html = renderOrders(snapshot, lastError);
    else if (url.pathname === "/stock") html = renderStock(snapshot, lastError);
    else {
      let alerts = [];
      try { alerts = adAlerts(snapshot); } catch (e) { console.error("ad alerts failed:", e.message); } // sales must load even if ads data is broken
      let reviews = null;
      try { reviews = reviewStats(process.env.DASHBOARD_TZ || "America/Los_Angeles"); } catch (e) { console.error("review stats failed:", e.message); }
      html = render(snapshot, lastError, alerts, reviews);
    }
    return sendHtml(req, res, html);
  }
  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("not found");
});

server.listen(PORT, () => console.log(`amazon-dashboard listening on :${PORT}, refresh every ${REFRESH_MS / 60000} min`));
