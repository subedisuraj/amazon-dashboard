// Server-side HTML for the ad spend page. Reads the ads SQLite store; tokens follow DESIGN.md.
import { CSS } from "./render.js";
import * as q from "./adsdb.js";

const TZ = process.env.DASHBOARD_TZ || "America/Los_Angeles";
const TARGET_ACOS = Number(process.env.ADS_TARGET_ACOS || 30);
const TYPES = { SP: "Sponsored Products", SB: "Sponsored Brands", SD: "Sponsored Display" };

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (x) => (x == null ? "—" : Math.abs(x) >= 1000 ? "$" + Math.round(x).toLocaleString("en-US") : "$" + Number(x).toFixed(2));
const int = (x) => Math.round(x || 0).toLocaleString("en-US");
const pct = (x, d = 1) => (x == null || !isFinite(x) ? "—" : x.toFixed(d) + "%");
const ratio = (a, b) => (b ? a / b : null);
const fmtDate = (ymd, opts) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", ...opts });
const localDate = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
function addDays(ymd, n) { const d = new Date(ymd + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1;
const isYmd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "");

// Filters from the query string. Default: last 30 days including today.
export function parseFilters(url) {
  const today = localDate();
  const n = Number(url.searchParams.get("days")) || 0;
  let from = url.searchParams.get("from"), to = url.searchParams.get("to");
  if (n || !isYmd(from) || !isYmd(to)) { to = today; from = addDays(today, -((n || 30) - 1)); }
  if (from > to) [from, to] = [to, from];
  const ap = url.searchParams.get("type");
  return {
    from, to, days: n || null, today,
    profile: url.searchParams.get("profile") || "",
    adProduct: TYPES[ap] ? ap : "",
  };
}

function totals(rows) {
  const t = { impressions: 0, clicks: 0, cost: 0, orders: 0, sales: 0, units: 0 };
  for (const r of rows) for (const k in t) t[k] += r[k] || 0;
  t.acos = ratio(t.cost, t.sales) != null ? (t.cost / t.sales) * 100 : null;
  t.roas = ratio(t.sales, t.cost);
  t.cpc = ratio(t.cost, t.clicks);
  t.ctr = t.impressions ? (t.clicks / t.impressions) * 100 : null;
  t.cvr = t.clicks ? (t.orders / t.clicks) * 100 : null;
  return t;
}
function delta(cur, prev, { lowerIsBetter = false, points = false } = {}) {
  if (cur == null || prev == null || (!points && !prev)) return `<div class="delta flat"><b>—</b> vs prior period</div>`;
  const v = points ? cur - prev : ((cur - prev) / prev) * 100;
  const good = lowerIsBetter ? v < 0 : v > 0;
  const dir = Math.abs(v) < 0.05 ? "flat" : good ? "up" : "down";
  const txt = (v > 0 ? "+" : "") + v.toFixed(points ? 1 : 0) + (points ? " pts" : "%");
  return `<div class="delta ${dir}"><b>${txt}</b> vs prior ${points ? "period" : "period"}</div>`;
}
const acosCell = (a) => {
  if (a == null) return `<td class="n muted" data-v="-1">—</td>`;
  const cls = a > TARGET_ACOS * 1.5 ? "danger-t" : a > TARGET_ACOS ? "warning-t" : "";
  return `<td class="n ${cls}" data-v="${a.toFixed(2)}">${pct(a)}</td>`;
};
const metricCells = (r) => {
  const acos = r.sales ? (r.cost / r.sales) * 100 : r.cost ? Infinity : null;
  return `<td class="n" data-v="${r.cost}">${money(r.cost)}</td><td class="n" data-v="${r.sales}">${money(r.sales)}</td>${acos === Infinity ? `<td class="n danger-t" data-v="99999">no sales</td>` : acosCell(acos)}<td class="n" data-v="${r.impressions}">${int(r.impressions)}</td><td class="n" data-v="${r.clicks}">${int(r.clicks)}</td><td class="n" data-v="${r.clicks ? r.cost / r.clicks : 0}">${r.clicks ? money(r.cost / r.clicks) : "—"}</td><td class="n" data-v="${r.orders}">${int(r.orders)}</td><td class="n" data-v="${r.clicks ? r.orders / r.clicks : 0}">${r.clicks ? pct((r.orders / r.clicks) * 100) : "—"}</td>`;
};
const metricHeads = `<th class="n" data-sort="num">Spend</th><th class="n" data-sort="num">Sales</th><th class="n" data-sort="num">ACoS</th><th class="n" data-sort="num">Impr.</th><th class="n" data-sort="num">Clicks</th><th class="n" data-sort="num">CPC</th><th class="n" data-sort="num">Orders</th><th class="n" data-sort="num">CVR</th>`;

const ADS_CSS = `
.filters{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center}
.seg a{font-size:12px;font-weight:500;padding:6px 12px;color:var(--fg-2);text-decoration:none;display:inline-block}
.seg a+a{border-left:1px solid var(--border)}
.seg a[aria-current="true"]{background:var(--surface-muted);color:var(--fg)}
.seg a:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.filters input,.filters select,.tbar input{font:inherit;font-size:12px;padding:5px 8px;border:1px solid var(--border);border-radius:6px;background:var(--surface);color:var(--fg)}
.filters input:focus-visible,.filters select:focus-visible,.tbar input:focus-visible,.btn:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
.btn{font:inherit;font-size:12px;font-weight:500;padding:6px 12px;border:1px solid var(--border-strong);border-radius:6px;background:var(--surface);color:var(--fg);cursor:pointer;text-decoration:none;display:inline-block}
.btn:hover{background:var(--surface-muted)}
.kpis{display:grid;gap:16px;grid-template-columns:1fr 1fr}
@media(min-width:720px){.kpis{grid-template-columns:1.4fr 1fr 1fr 1fr}}
.kpis .hero{grid-row:span 2}
@media(max-width:719px){.kpis .hero{grid-column:1/-1;grid-row:auto}}
.tile .sub b{color:var(--fg);font-weight:500}
.danger-t{color:var(--danger)}.warning-t{color:var(--warning)}
th[data-sort]{cursor:pointer;user-select:none}
th[data-sort]:hover{color:var(--fg)}
th[aria-sort="descending"]::after{content:" ↓"}th[aria-sort="ascending"]::after{content:" ↑"}
.tbar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.tbar input{min-width:200px}
.card td.t{max-width:440px}
.more{margin-top:12px;display:flex;gap:12px;align-items:center;font-size:12px;color:var(--fg-2)}
.bar.sb{opacity:.6}.bar.sd{opacity:.3}
.legend .sb i{opacity:.6}.legend .sd i{opacity:.3}
.split{display:grid;gap:16px;grid-template-columns:1fr}
@media(min-width:900px){.split{grid-template-columns:2fr 1fr}}
.sync{font-size:12px;color:var(--fg-2);display:grid;gap:4px}
.sync b{color:var(--fg);font-weight:500}
`;

function head(title) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap"><style>${CSS}${ADS_CSS}</style></head><body><div class="wrap"><nav class="tabs" aria-label="Pages"><a href="/">Sales</a><a href="/ads" aria-current="page">Ad spend</a><a href="/reviews">Reviews</a></nav>`;
}

function filterBar(f, profiles) {
  const qs = (o) => {
    const p = new URLSearchParams();
    const m = { profile: f.profile, type: f.adProduct, ...o };
    for (const [k, v] of Object.entries(m)) if (v) p.set(k, v);
    return "?" + p.toString();
  };
  const presets = [7, 14, 30, 60, 90].map((n) => `<a href="${qs({ days: n })}" aria-current="${f.days === n || (!f.days && days(f.from, f.to) === n && f.to === f.today)}">${n}d</a>`).join("");
  const opt = (v, l, cur) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(l)}</option>`;
  return `<div class="filters">
    <div class="seg" role="group" aria-label="Date range">${presets}</div>
    <form class="filters" method="get" action="/ads">
      <label class="sub" for="from">From</label><input type="date" id="from" name="from" value="${f.from}">
      <label class="sub" for="to">to</label><input type="date" id="to" name="to" value="${f.to}">
      <select name="profile" aria-label="Marketplace">${opt("", "All marketplaces", f.profile)}${profiles.map((p) => opt(p.profile_id, p.country, f.profile)).join("")}</select>
      <select name="type" aria-label="Ad type">${opt("", "All ad types", f.adProduct)}${Object.entries(TYPES).map(([k, v]) => opt(k, v, f.adProduct)).join("")}</select>
      <button class="btn" type="submit">Apply</button>
    </form>
  </div>`;
}

const ago = (iso) => {
  if (!iso) return "never";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 1 ? "just now" : m < 90 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

export function renderAds(url, salesSnapshot) {
  const f = parseFilters(url);
  const profiles = q.profiles();
  const range = q.dataRange();
  const sync = q.syncStatus();
  const n = days(f.from, f.to);
  const prev = { ...f, from: addDays(f.from, -n), to: addDays(f.from, -1) };

  const daily = q.dailyTotals(f);
  const t = totals(daily), pt = totals(q.dailyTotals(prev));
  const camps = q.campaigns(f);
  const prods = q.products(f);
  const st = q.searchTerms(f, 500);

  // TACoS: ad spend over total ordered sales. The sales snapshot covers Amazon.com only.
  let tacos = null;
  const usOnly = !f.profile || profiles.find((p) => p.profile_id === f.profile)?.country === "US";
  if (salesSnapshot?.daily && usOnly) {
    const us = profiles.find((p) => p.country === "US");
    const usSpend = us ? totals(q.dailyTotals({ ...f, profile: us.profile_id })).cost : 0;
    const s = salesSnapshot.daily.filter((d) => d.date >= f.from && d.date <= f.to);
    const covered = s.length && s[0].date <= f.from;
    const total = s.reduce((a, d) => a + d.sales, 0);
    if (covered && total) tacos = { v: (usSpend / total) * 100, total };
  }

  const exportQs = (kind) => `/ads/export.csv?kind=${kind}&from=${f.from}&to=${f.to}${f.profile ? "&profile=" + f.profile : ""}${f.adProduct ? "&type=" + f.adProduct : ""}`;
  const lastSync = Object.values(sync.lastImport).sort().pop();

  const header = `<header>
  <div><div class="eyebrow">Amazon Ads · ${profiles.map((p) => esc(p.country)).join(", ") || "North America"}</div><h1>My Store ad spend</h1></div>
  <div class="meta"><span class="dot ${sync.lastError ? "err" : !lastSync || Date.now() - Date.parse(lastSync) > 4 * 3600e3 ? "stale" : ""}" aria-hidden="true"></span>Last report imported ${ago(lastSync)}${sync.pending ? ` · ${sync.pending} report${sync.pending > 1 ? "s" : ""} being built by Amazon` : ""}</div>
</header>
${filterBar(f, profiles)}
${sync.lastError ? `<div class="err">Last sync failed ${ago(sync.lastError.at)}: ${esc(sync.lastError.message)}</div>` : ""}`;

  if (!range.n) {
    return `${head("My Store ad spend")}${header}
<div class="card empty"><b>Waiting for Amazon's first ad reports</b>Amazon builds ad reports in the background, which usually takes 10–60 minutes (sometimes a few hours) for the first batch. ${sync.pending} report${sync.pending === 1 ? "" : "s"} requested so far. This page reloads itself.</div>
${footer(sync)}<script>setTimeout(()=>location.reload(),60000)</script></div></body></html>`;
  }

  // ---- spend by ad type ----
  const byType = {};
  for (const c of camps) { const b = (byType[c.ad_product] ||= []); b.push(c); }
  const typeRows = Object.keys(TYPES).filter((k) => byType[k]).map((k) => {
    const tt = totals(byType[k]);
    const share = t.cost ? (tt.cost / t.cost) * 100 : 0;
    return `<tr><td>${TYPES[k]}</td><td class="n">${money(tt.cost)}</td><td class="n">${money(tt.sales)}</td>${acosCell(tt.acos)}<td class="n share"><span class="trk"><i style="width:${share.toFixed(0)}%"></i></span>${share.toFixed(0)}%</td></tr>`;
  }).join("");

  // ---- tables ----
  const campRows = camps.map((c) => `<tr data-type="${c.ad_product}"><td class="t"><span class="title" title="${esc(c.campaign_name)}">${esc(c.campaign_name || c.campaign_id)}</span><span class="sub">${c.ad_product} · ${esc(c.country || "")} · ${esc((c.status || "").toLowerCase())}${c.budgetUsd != null ? ` · ${money(c.budgetUsd)}/day budget` : ""}</span></td>${metricCells(c)}</tr>`).join("");

  const names = {};
  for (const p of salesSnapshot?.products || []) names[p.asin] ||= p.name;
  const prodRows = prods.map((p) => `<tr><td class="t"><span class="title" title="${esc(names[p.asin] || "")}">${esc(names[p.asin] || p.asin)}</span><span class="sub">${esc(p.asin)} · ${esc(p.country || "")} · ${p.campaigns} campaign${p.campaigns === 1 ? "" : "s"}</span></td>${metricCells(p)}</tr>`).join("");

  const stRows = st.rows.map((r) => `<tr><td class="t"><span class="title" title="${esc(r.search_term)}">${esc(r.search_term)}</span><span class="sub">${esc(r.keyword || "auto / product target")}${r.match_type ? " · " + esc(r.match_type.toLowerCase()) : ""}${r.campaigns > 1 ? ` · ${r.campaigns} campaigns` : " · " + esc(r.campaign_name || "")}</span></td>${metricCells(r)}<td style="padding-left:16px">${r.orders ? "" : r.cost > 0 ? `<span class="chip danger">No orders</span>` : ""}</td></tr>`).join("");

  const table = (id, rows, firstHead, extraHead = "", minW = 860) => `<div class="tscroll"><table id="${id}" style="min-width:${minW}px"><thead><tr><th data-sort="text">${firstHead}</th>${metricHeads}${extraHead}</tr></thead><tbody>${rows}</tbody></table></div>`;

  const chartData = daily.map((d) => ({ d: d.date, c: +d.cost.toFixed(2), s: +d.sales.toFixed(2), sp: +d.SP.toFixed(2), sb: +d.SB.toFixed(2), sd: +d.SD.toFixed(2), k: d.clicks, o: d.orders }));
  const hasTypes = new Set(camps.map((c) => c.ad_product));
  const peak = daily.reduce((a, r) => (r.cost > (a?.cost || 0) ? r : a), null);

  return `${head("My Store ad spend")}${header}

<section class="kpis" aria-label="Summary">
  <div class="card hero">
    <div><div class="eyebrow">Ad spend</div><div class="sub">${fmtDate(f.from, { month: "short", day: "numeric" })} – ${fmtDate(f.to, { month: "short", day: "numeric", year: "numeric" })} · ${n} days${f.to === f.today ? ", today partial" : ""}</div></div>
    <div class="value num">${money(t.cost)}</div>
    <div class="row num"><span><b>${money(t.cost / n)}</b>/day</span><span><b>${money(t.sales)}</b> ad sales</span><span>ACoS <b>${pct(t.acos)}</b></span></div>
    ${delta(t.cost, pt.cost, { lowerIsBetter: true })}
  </div>
  <div class="card tile"><div class="eyebrow">Ad sales</div><div class="value num">${money(t.sales)}</div><div class="sub num"><b>${int(t.orders)}</b> orders · <b>${int(t.units)}</b> units</div>${delta(t.sales, pt.sales)}</div>
  <div class="card tile"><div class="eyebrow">ACoS</div><div class="value num">${pct(t.acos)}</div><div class="sub num">ROAS <b>${t.roas ? t.roas.toFixed(2) + "×" : "—"}</b> · target ${TARGET_ACOS}%</div>${delta(t.acos, pt.acos, { lowerIsBetter: true, points: true })}</div>
  <div class="card tile"><div class="eyebrow">TACoS${f.profile ? "" : " · US"}</div><div class="value num">${tacos ? pct(tacos.v) : "—"}</div><div class="sub num">${tacos ? `US spend ÷ <b>${money(tacos.total)}</b> total sales` : "Needs sales data for the whole range (last 90 days)"}</div></div>
  <div class="card tile"><div class="eyebrow">Clicks</div><div class="value num">${int(t.clicks)}</div><div class="sub num">CPC <b>${money(t.cpc)}</b></div>${delta(t.cpc, pt.cpc, { lowerIsBetter: true }).replace("vs prior period", "CPC vs prior")}</div>
  <div class="card tile"><div class="eyebrow">Impressions</div><div class="value num">${int(t.impressions)}</div><div class="sub num">CTR <b>${pct(t.ctr, 2)}</b></div>${delta(t.impressions, pt.impressions)}</div>
  <div class="card tile"><div class="eyebrow">Conversion</div><div class="value num">${pct(t.cvr)}</div><div class="sub num">orders per click</div>${delta(t.cvr, pt.cvr, { points: true })}</div>
</section>

<section class="split">
  <div class="card" aria-label="Daily ad spend">
    <div class="card-head"><div><h2>Daily ad spend</h2><div class="sub">Hover a day for sales, ACoS and the split by ad type.</div></div>${peak ? `<div class="sub num">Peak ${money(peak.cost)} on ${fmtDate(peak.date, { month: "short", day: "numeric" })}</div>` : ""}</div>
    <div class="chart-wrap"><svg class="chart" id="chart" role="img" aria-label="Stacked bar chart of daily ad spend"></svg><div class="tip" id="tip"></div></div>
    <div class="legend">${hasTypes.has("SP") ? "<span><i></i>Sponsored Products</span>" : ""}${hasTypes.has("SB") ? '<span class="sb"><i></i>Sponsored Brands</span>' : ""}${hasTypes.has("SD") ? '<span class="sd"><i></i>Sponsored Display</span>' : ""}</div>
  </div>
  <div class="card">
    <div class="card-head"><div><h2>By ad type</h2><div class="sub">Share of spend</div></div><a class="btn" href="${exportQs("daily")}">Daily CSV</a></div>
    <div class="tscroll"><table><thead><tr><th>Type</th><th class="n">Spend</th><th class="n">Sales</th><th class="n">ACoS</th><th class="n">Share</th></tr></thead><tbody>${typeRows || `<tr><td colspan="5" class="empty">No spend in this range.</td></tr>`}</tbody></table></div>
  </div>
</section>

<section class="card" aria-label="Campaigns">
  <div class="card-head"><div><h2>Campaigns</h2><div class="sub">${camps.length} with impressions or spend in this range. Click a column to sort.</div></div>
    <div class="tbar"><input type="search" placeholder="Filter campaigns" data-filter="camps" aria-label="Filter campaigns"><a class="btn" href="${exportQs("campaigns")}">CSV</a></div></div>
  ${table("camps", campRows || `<tr><td colspan="9" class="empty">No campaign activity in this range.</td></tr>`, "Campaign")}
  <div class="more" data-more="camps"></div>
</section>

<section class="card" aria-label="Advertised products">
  <div class="card-head"><div><h2>Advertised products</h2><div class="sub">Sponsored Products spend by ASIN, 7-day attribution</div></div><a class="btn" href="${exportQs("products")}">CSV</a></div>
  ${table("prods", prodRows || `<tr><td colspan="9" class="empty">No Sponsored Products activity in this range.</td></tr>`, "Product")}
</section>

<section class="card" aria-label="Search terms">
  <div class="card-head"><div><h2>Search terms</h2><div class="sub">${int(st.total)} customer search terms${st.total > st.rows.length ? `, top ${st.rows.length} by spend shown (CSV has all)` : ""}. <b class="danger-t">${int(st.wasted.terms)} terms spent ${money(st.wasted.cost)} with no orders</b>${t.cost ? ` (${pct((st.wasted.cost / t.cost) * 100, 0)} of spend)` : ""}.</div></div>
    <div class="tbar"><input type="search" placeholder="Filter search terms" data-filter="terms" aria-label="Filter search terms"><label class="sub"><input type="checkbox" data-noorders="terms"> No orders only</label><a class="btn" href="${exportQs("searchterms")}">CSV</a></div></div>
  ${table("terms", stRows || `<tr><td colspan="10" class="empty">No search term data in this range.</td></tr>`, "Search term", `<th style="padding-left:16px"></th>`, 940)}
  <div class="more" data-more="terms"></div>
</section>

${footer(sync, range)}
<script>
(function(){
  var DAILY=${JSON.stringify(chartData)};
  var svg=document.getElementById('chart'), tip=document.getElementById('tip'), W=760, H=220, PL=48, PR=8, PT=16, PB=28;
  function money(n){return n>=1000?'$'+Math.round(n).toLocaleString('en-US'):'$'+n.toFixed(2)}
  function lbl(ymd,o){return new Date(ymd+'T12:00:00Z').toLocaleDateString('en-US',Object.assign({timeZone:'UTC'},o))}
  function draw(){
    var rows=DAILY, n=rows.length; if(!n)return;
    var mx=Math.max.apply(null,rows.map(function(r){return r.c}))||1;
    var steps=[10,25,50,100,250,500,1000,2500,5000], step=steps.find(function(s){return mx/s<=5})||10000, ymax=(Math.floor(mx/step)+1)*step;
    var slot=(W-PL-PR)/n, bw=Math.min(24,slot-2); if(bw<2)bw=Math.max(1,slot*0.7);
    var y=function(v){return PT+(H-PT-PB)*(1-v/ymax)};
    var out='';
    for(var v=0;v<=ymax;v+=step){out+='<line class="grid" x1="'+PL+'" x2="'+(W-PR)+'" y1="'+y(v).toFixed(1)+'" y2="'+y(v).toFixed(1)+'"/><text class="tick" x="'+(PL-8)+'" y="'+(y(v)+4).toFixed(1)+'">$'+v.toLocaleString('en-US')+'</text>'}
    rows.forEach(function(r,i){
      var x=PL+i*slot+(slot-bw)/2, base=H-PB, g='<g class="slot" data-i="'+i+'"><rect class="hit" x="'+(PL+i*slot).toFixed(1)+'" y="'+PT+'" width="'+slot.toFixed(1)+'" height="'+(H-PT-PB)+'"/>';
      var parts=[['',r.sp],['sb',r.sb],['sd',r.sd]].filter(function(p){return p[1]>0}), acc=0;
      parts.forEach(function(p,j){
        var y0=y(acc), y1=y(acc+p[1]); acc+=p[1];
        var top=j===parts.length-1, rad=top?Math.min(4,y0-y1,bw/2):0, h=y0-y1;
        var d=rad?'M'+x.toFixed(1)+','+y0.toFixed(1)+' V'+(y1+rad).toFixed(1)+' Q'+x.toFixed(1)+','+y1.toFixed(1)+' '+(x+rad).toFixed(1)+','+y1.toFixed(1)+' H'+(x+bw-rad).toFixed(1)+' Q'+(x+bw).toFixed(1)+','+y1.toFixed(1)+' '+(x+bw).toFixed(1)+','+(y1+rad).toFixed(1)+' V'+y0.toFixed(1)+' Z'
          :'M'+x.toFixed(1)+','+y0.toFixed(1)+' V'+y1.toFixed(1)+' H'+(x+bw).toFixed(1)+' V'+y0.toFixed(1)+' Z';
        g+='<path class="bar '+p[0]+'" d="'+d+'"/>';
      });
      out+=g+'</g>';
    });
    var every=n<=14?1:n<=35?7:14;
    rows.forEach(function(r,i){ if(n<=14||(n-1-i)%every===0) out+='<text class="tick x" x="'+(PL+i*slot+slot/2).toFixed(1)+'" y="'+(H-8)+'">'+lbl(r.d,n<=14?{weekday:'short'}:{month:'short',day:'numeric'})+'</text>'});
    svg.setAttribute('viewBox','0 0 '+W+' '+H); svg.innerHTML=out;
    svg.querySelectorAll('.slot').forEach(function(g){
      g.addEventListener('mouseenter',function(){var i=+g.dataset.i,d=rows[i],r=svg.getBoundingClientRect(),sx=r.width/W;
        var split=[['SP',d.sp],['SB',d.sb],['SD',d.sd]].filter(function(p){return p[1]>0}).map(function(p){return p[0]+' '+money(p[1])}).join(' · ');
        tip.innerHTML='<b>'+money(d.c)+'</b> spend · '+money(d.s)+' sales · ACoS '+(d.s?(d.c/d.s*100).toFixed(1)+'%':'—')+'<br>'+lbl(d.d,{weekday:'short',month:'short',day:'numeric'})+' · '+d.k+' clicks · '+d.o+' orders'+(split?'<br>'+split:'');
        tip.style.left=((PL+i*slot+slot/2)*sx)+'px'; tip.style.top=(y(d.c)*sx)+'px'; tip.style.display='block'});
      g.addEventListener('mouseleave',function(){tip.style.display='none'});
    });
  }
  draw();

  // Sortable, filterable tables. Long tables show 50 rows until expanded.
  var LIMIT=50, expanded={};
  function apply(id){
    var tb=document.querySelector('#'+id+' tbody'); if(!tb)return;
    var f=(document.querySelector('[data-filter="'+id+'"]')||{}).value||'', no=(document.querySelector('[data-noorders="'+id+'"]')||{}).checked;
    f=f.toLowerCase(); var shown=0, match=0;
    Array.prototype.forEach.call(tb.rows,function(tr){
      if(tr.cells.length<2)return;
      var ok=(!f||tr.cells[0].textContent.toLowerCase().indexOf(f)>=0)&&(!no||tr.querySelector('.chip.danger'));
      if(ok)match++;
      var vis=ok&&(expanded[id]||shown<LIMIT); if(vis)shown++;
      tr.hidden=!vis;
    });
    var m=document.querySelector('[data-more="'+id+'"]');
    if(m){m.innerHTML=match>LIMIT?'Showing '+shown+' of '+match+' <button class="btn" type="button">'+(expanded[id]?'Show fewer':'Show all')+'</button>':'';
      var b=m.querySelector('button'); if(b)b.onclick=function(){expanded[id]=!expanded[id];apply(id)}}
  }
  document.querySelectorAll('table[id]').forEach(function(t){
    t.querySelectorAll('th[data-sort]').forEach(function(th,ci){
      th.tabIndex=0;
      function sort(){var desc=th.getAttribute('aria-sort')!=='descending';
        t.querySelectorAll('th').forEach(function(x){x.removeAttribute('aria-sort')}); th.setAttribute('aria-sort',desc?'descending':'ascending');
        var rows=Array.prototype.slice.call(t.tBodies[0].rows).filter(function(r){return r.cells.length>1});
        rows.sort(function(a,b){var x=a.cells[ci],y=b.cells[ci];
          if(th.dataset.sort==='num'){var d=(+x.dataset.v||0)-(+y.dataset.v||0);return desc?-d:d}
          var c=x.textContent.localeCompare(y.textContent);return desc?-c:c});
        rows.forEach(function(r){t.tBodies[0].appendChild(r)}); apply(t.id)}
      th.addEventListener('click',sort); th.addEventListener('keydown',function(e){if(e.key==='Enter'||e.key===' '){e.preventDefault();sort()}});
    });
    apply(t.id);
  });
  document.querySelectorAll('[data-filter],[data-noorders]').forEach(function(i){i.addEventListener('input',function(){apply(i.dataset.filter||i.dataset.noorders)})});
  var pull=document.getElementById('pull'); if(pull)pull.addEventListener('click',function(){pull.disabled=true;pull.textContent='Requested';fetch('/ads/refresh',{method:'POST'})});
  setTimeout(function(){location.reload()}, 15*60*1000);
})();
</script>
</div></body></html>`;
}

const KIND_LABEL = { sp_campaigns: "SP campaigns", sp_products: "SP products", sp_search_terms: "SP search terms", sb_campaigns: "SB campaigns", sd_campaigns: "SD campaigns" };
function footer(sync, range) {
  const imports = Object.entries(sync.lastImport).map(([k, v]) => `${KIND_LABEL[k] || k} <b>${ago(v)}</b>`).join(" · ");
  const errs = sync.recentErrors.map((e) => `${KIND_LABEL[e.kind] || e.kind} ${e.start_date}..${e.end_date}: ${esc(e.error)} (${ago(e.updated_at)})`).join("<br>");
  return `<section class="card sync" aria-label="Data sync">
  <div class="card-head" style="margin-bottom:4px"><div><h2>Report sync</h2></div><button class="btn" id="pull" type="button">Pull latest now</button></div>
  <div>Stored history: <b>${range?.min ? `${range.min} → ${range.max}` : "none yet"}</b>. Amazon keeps 95 days of Sponsored Products reports and 60 days of Brands/Display; this database keeps everything from the first pull on.</div>
  <div>Last 3 days re-pulled every ${Number(process.env.ADS_RECENT_HOURS || 2)} hours; days 3–14 re-pulled daily while Amazon finalizes attributed sales. Pending reports: <b>${sync.pending}</b>. Last sync check ${ago(sync.lastTick)}.</div>
  ${imports ? `<div>Last imported: ${imports}</div>` : ""}
  ${errs ? `<div class="danger-t">Recent report failures (retried automatically):<br>${errs}</div>` : ""}
</section>
<footer><span>Source: Amazon Ads API v3 reports · Sponsored Products 7-day attribution, Brands and Display 14-day</span><span>Non-USD marketplaces converted at the latest ECB rate</span></footer>`;
}

// ---------- CSV export ----------
const csvCell = (v) => (v == null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
export function exportCsv(url) {
  const f = parseFilters(url);
  const kind = url.searchParams.get("kind");
  let rows = [], cols = [];
  const metrics = ["impressions", "clicks", "cost", "sales", "orders", "units"];
  if (kind === "daily") { rows = q.dailyTotals(f); cols = ["date", ...metrics, "SP", "SB", "SD"]; }
  else if (kind === "campaigns") { rows = q.campaigns(f); cols = ["country", "ad_product", "campaign_id", "campaign_name", "status", "budgetUsd", ...metrics]; }
  else if (kind === "products") { rows = q.products(f); cols = ["country", "asin", "skus", "campaigns", ...metrics]; }
  else if (kind === "searchterms") { rows = q.searchTerms(f, 0).rows; cols = ["country", "search_term", "keyword", "match_type", "campaigns", "campaign_name", ...metrics]; }
  else return null;
  for (const r of rows) r.acos = r.sales ? +((r.cost / r.sales) * 100).toFixed(2) : "";
  cols.push("acos");
  const body = [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(typeof r[c] === "number" && !Number.isInteger(r[c]) ? r[c].toFixed(2) : r[c])).join(","))].join("\n");
  return { name: `amazon-ads-${kind}-${f.from}-to-${f.to}.csv`, body };
}

export function adsJson(url) {
  const f = parseFilters(url);
  return { filters: f, totals: totals(q.dailyTotals(f)), daily: q.dailyTotals(f), campaigns: q.campaigns(f), products: q.products(f), searchTerms: q.searchTerms(f, 500), sync: q.syncStatus() };
}
