// Server-side HTML for the ad spend pages: the overview (/ads) and the campaign, product and search term lists (/ads/details).
// Reads the ads SQLite store; layout and tokens come from ui.js.
import * as q from "./adsdb.js";
import { FAMILIES, OTHER, familyLabel, campaignFamilies, campaignIdsOf } from "./families.js";
import { BRAND, esc, money, int, pct, tip, fmtDate, ago, json, chev, seg, shell, topBar, backBar, shortName, chartHtml, CHART_JS, reloadJs } from "./ui.js";

const TZ = process.env.DASHBOARD_TZ || "America/Los_Angeles";
const TARGET_ACOS = Number(process.env.ADS_TARGET_ACOS || 30);
const TYPES = { SP: "Sponsored Products", SB: "Sponsored Brands", SD: "Sponsored Display" };
const ratio = (a, b) => (b ? a / b : null);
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
  const ap = url.searchParams.get("type"), pr = url.searchParams.get("product");
  const product = pr === OTHER || FAMILIES.some((x) => x.id === pr) ? pr : "";
  return {
    product, campaignIds: product ? campaignIdsOf(product) : undefined,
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

function delta(cur, prev, { lowerIsBetter = false, points = false, neutral = false } = {}) {
  if (cur == null || prev == null || (!points && !prev)) return "<span>No earlier period stored</span>";
  const v = points ? cur - prev : ((cur - prev) / prev) * 100;
  const flat = Math.abs(v) < (points ? 0.05 : 0.5), good = lowerIsBetter ? v < 0 : v > 0;
  return `<span class="${flat || neutral ? "" : good ? "good-t" : "danger-t"}">${v > 0 ? "+" : ""}${v.toFixed(points ? 1 : 0)}${points ? " pts" : "%"}</span> vs prior period`;
}
function acosMove(cur, prev, n) {
  if (cur == null || prev == null) return "<span>No earlier period</span>";
  const v = cur - prev, flat = Math.abs(v) < 0.05;
  return `<span class="${flat ? "" : v < 0 ? "good-t" : "danger-t"}">${v > 0 ? "+" : ""}${v.toFixed(1)}% vs previous ${n} days</span>`;
}
const acosOf = (r) => (r.sales ? (r.cost / r.sales) * 100 : null);
const acosClass = (a) => (a == null ? "" : a > TARGET_ACOS * 1.5 ? "danger-t" : a > TARGET_ACOS ? "warning-t" : "good-t");
const acosText = (r) => (r.sales ? pct(acosOf(r)) : r.cost ? "No sales" : "—");
const acosRowClass = (r) => (r.sales ? acosClass(acosOf(r)) : r.cost ? "danger-t" : "");

const PRESETS = [7, 14, 30, 60, 90];
const presetOf = (f) => f.days || (f.to === f.today && PRESETS.find((n) => n === days(f.from, f.to))) || null;
// Query string for links that keep the current range and filters.
function link(f, path, extra = {}) {
  const p = new URLSearchParams();
  const n = f.today && presetOf(f), range = n ? { days: n } : { from: f.from, to: f.to };
  for (const [k, v] of Object.entries({ ...range, profile: f.profile, type: f.adProduct, product: f.product, ...extra })) if (v) p.set(k, v);
  return path + "?" + p.toString();
}
// Product choice, kept in the address so it carries over from the Ads page to the lists.
function productPicker(f, path, extra) {
  const ids = [...FAMILIES.map((x) => x.id), ...([...campaignFamilies().values()].includes(OTHER) ? [OTHER] : [])];
  return `<select class="fld" id="product" aria-label="Product">${["", ...ids].map((id) => `<option value="${esc(link({ ...f, product: id }, path, extra))}"${id === f.product ? " selected" : ""}>${familyLabel(id)}</option>`).join("")}</select>`;
}
const PICK_JS = "document.getElementById('product').onchange=function(){location.href=this.value};";
const exportLink = (f, kind) => link({ ...f, days: null, today: null }, "/ads/export.csv", { kind });
const rangeLabel = (f) => `${fmtDate(f.from)} to ${fmtDate(f.to)}`;
const productName = (asin, snapshot) => { const p = snapshot?.products?.find((x) => x.asin === asin); return p ? shortName(p) : asin; };

// Rows for "Needs attention" on the Today page: last 30 days, only where real money is involved.
export function adAlerts(snapshot) {
  const url = new URL("http://x/ads?days=30"), f = parseFilters(url), out = [];
  for (const p of q.products(f)) {
    const a = acosOf(p);
    if (p.cost < 50 || (a != null && a <= TARGET_ACOS * 1.5)) continue;
    out.push({ href: "/ads/details?days=30&tab=products", name: productName(p.asin, snapshot) + " ads", detail: a == null ? `${money(p.cost)} spent with no sales in 30 days` : `ACoS ${pct(a)}, your target is ${TARGET_ACOS}%`, label: "Over target", kind: "warning", why: `${money(p.cost)} of ads brought ${money(p.sales)} of ad sales in the last 30 days. It is listed here when ACoS is over ${TARGET_ACOS * 1.5}%.` });
  }
  const w = q.searchTerms(f, 1).wasted;
  if (w.cost >= 50) out.push({ href: "/ads/details?days=30&tab=terms&noorders=1", name: "Search terms with no orders", detail: `${int(w.terms)} terms in the last 30 days`, label: `${money(Math.round(w.cost)).replace(/\.00$/, "")} spent`, kind: "warning", why: `Ad spend in the last 30 days on ${int(w.terms)} search terms that got clicks but no orders.` });
  return out;
}

export function renderAds(url, salesSnapshot) {
  const f = parseFilters(url);
  const profiles = q.profiles(), range = q.dataRange(), sync = q.syncStatus();
  const n = days(f.from, f.to);
  const lastSync = Object.values(sync.lastImport).sort().pop();
  const stale = !lastSync || Date.now() - Date.parse(lastSync) > 4 * 3600e3;
  const active = [f.profile, f.adProduct, !presetOf(f)].filter(Boolean).length;
  const opt = (v, l, cur) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(l)}</option>`;
  const shown = presetOf(f);
  const presets = PRESETS.map((d) => `<a href="${esc(link({ ...f, days: d }, "/ads"))}"${shown === d ? ' aria-current="true"' : ""}>${d}d</a>`).join("");

  const header = topBar("Ad spend", rangeLabel(f), `<button class="btn" type="button" id="open-filter">Filter${active ? ` (${active})` : ""}</button>`)
    + `<div class="range">${productPicker(f, "/ads")}${seg("Date range", presets)}<div class="meta"><span class="dot ${sync.lastError ? "err" : stale ? "stale" : ""}" aria-hidden="true"></span>Last report ${ago(lastSync)}${sync.pending ? `, ${sync.pending} on the way` : ""}</div></div>`
    + (sync.lastError ? `<div class="err">Last sync failed ${ago(sync.lastError.at)}: ${esc(sync.lastError.message)}</div>` : "");
  const dialog = `<dialog id="filter" aria-label="Filter"><h2>Filter</h2><form class="form" method="get" action="/ads">${f.product ? `<input type="hidden" name="product" value="${f.product}">` : ""}
<label>Marketplace<select class="fld" name="profile">${opt("", "All marketplaces", f.profile)}${profiles.map((p) => opt(p.profile_id, p.country, f.profile)).join("")}</select></label>
<label>Ad type<select class="fld" name="type">${opt("", "All ad types", f.adProduct)}${Object.entries(TYPES).map(([k, v]) => opt(k, v, f.adProduct)).join("")}</select></label>
<div class="two"><label>From<input class="fld" type="date" name="from" value="${f.from}"></label><label>To<input class="fld" type="date" name="to" value="${f.to}"></label></div>
<button class="btn primary full" type="submit">Apply</button>${active ? '<a class="btn full" href="/ads">Clear filters</a>' : ""}<button class="btn full" type="button" data-close>Cancel</button></form></dialog>`;
  const css = ".range{display:grid;gap:12px;padding:0 20px 20px}@media(min-width:900px){.range{display:flex;align-items:center;justify-content:space-between;padding:0 0 16px}.range .meta{margin-left:auto}.range .seg{width:380px}}.legend{display:flex;flex-wrap:wrap;gap:4px 16px;margin-top:12px;font-size:13px;color:var(--fg-2)}.legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;background:var(--accent)}.legend .b2{background:var(--accent-2)}.legend .b3{background:var(--fg-2)}";
  const dlgJs = PICK_JS + "(function(){var d=document.getElementById('filter');document.getElementById('open-filter').onclick=function(){d.showModal()};d.addEventListener('click',function(e){if(e.target===d||e.target.hasAttribute('data-close'))d.close()})})();";

  if (!range.n) return shell({ title: `${BRAND} ad spend`, current: "/ads", header, css, script: dlgJs + "setTimeout(function(){location.reload()},60000)",
    body: `<div class="sec empty"><b>Waiting for Amazon's first ad reports</b>Amazon usually takes 10 to 60 minutes to build the first batch, sometimes a few hours. ${sync.pending} requested so far. This page reloads itself.</div>${syncPanel(sync)}${dialog}` });

  const prev = { ...f, from: addDays(f.from, -n), to: addDays(f.from, -1) };
  const hasPrev = prev.from >= range.min; // a half-stored period would fake a big jump
  const daily = q.dailyTotals(f), t = totals(daily), pt = hasPrev ? totals(q.dailyTotals(prev)) : {};
  const prods = q.products(f), camps = q.campaigns(f), wasted = q.searchTerms(f, 1).wasted;

  // TACoS: ad spend over total ordered sales. The sales snapshot covers Amazon.com only.
  let tacos = null;
  const usOnly = !f.profile || profiles.find((p) => p.profile_id === f.profile)?.country === "US";
  if (salesSnapshot?.daily && usOnly) {
    const us = profiles.find((p) => p.country === "US");
    const usSpend = us ? totals(q.dailyTotals({ ...f, profile: us.profile_id })).cost : 0;
    const series = f.product ? salesSnapshot.series?.find((g) => g.id === f.product)?.daily || [] : salesSnapshot.daily;
    const s = series.filter((d) => d.date >= f.from && d.date <= f.to);
    const total = s.reduce((a, d) => a + d.sales, 0);
    if (s.length && s[0].date <= f.from && total) tacos = { v: (usSpend / total) * 100, total };
  }

  const cell = (label, v, sub, why) => `<div${tip(why)}><span class="sub">${label}</span><b>${v}</b><span class="sub">${sub}</span></div>`;
  const line = (name, r, extra = "") => `<div class="row"${tip(`${name}: ${money(r.cost)} spent, ${money(r.sales)} of ad sales. ACoS is spend divided by sales.`)}><div class="l"><b>${esc(name)}</b><div class="sub">${money(r.cost)} spent${extra}, ${money(r.sales)} sales</div></div><div class="r"><div class="v ${acosRowClass(r)}">${acosText(r)}</div><div class="sub">ACoS</div></div></div>`;
  const types = Object.keys(TYPES).map((k) => [k, totals(camps.filter((c) => c.ad_product === k))]).filter(([, x]) => x.cost || x.impressions);
  const scale = TARGET_ACOS * 2, kind = t.acos == null ? "idle" : t.acos > TARGET_ACOS * 1.5 ? "danger" : t.acos > TARGET_ACOS ? "warning" : "good";
  const data = daily.map((d) => ({ d: d.date, c: +d.cost.toFixed(2), s: +d.sales.toFixed(2), sp: +d.SP.toFixed(2), sb: +d.SB.toFixed(2), sd: +d.SD.toFixed(2), k: d.clicks, o: d.orders }));

  return shell({
    title: `${BRAND} ad spend`, current: "/ads", header, css, grid: true,
    body: `<section class="sec wide"><div class="pair" style="align-items:flex-end"><div${tip(`Ad spend ${money(t.cost)} divided by ad sales ${money(t.sales)}. Lower is better. Your target is ${TARGET_ACOS}%.`)}><div class="sub">ACoS</div><div class="big">${pct(t.acos)}</div></div><div class="sub" style="text-align:right;padding-bottom:4px"${tip("How far ACoS moved from the period before, in percentage points. Green means it went down, red means it went up.")}>Target ${TARGET_ACOS}%<br>${acosMove(t.acos, pt.acos, n)}</div></div>
<div class="track" style="margin:12px 0 20px" aria-hidden="true"><i class="${kind}" style="width:${Math.min(100, ((t.acos || 0) / scale) * 100).toFixed(0)}%"></i><s style="left:50%"></s></div>
<div class="cells six">${cell("Spend, " + money(t.cost / n) + " a day", money(t.cost), delta(t.cost, pt.cost, { neutral: true }), "What you paid for ads in this period, across every ad type you have selected.")}${cell("Ad sales, " + int(t.orders) + " orders", money(t.sales), delta(t.sales, pt.sales), "Sales Amazon credits to a click on one of your ads.")}${cell("TACoS, US", tacos ? pct(tacos.v) : "—", tacos ? "of " + money(tacos.total) + " total sales" : "Needs sales for the whole range", "Ad spend divided by all your sales, with or without ads. It shows how much of total sales goes to ads.")}${cell("Conversion", pct(t.cvr), delta(t.cvr, pt.cvr, { points: true }), `Orders divided by clicks: ${int(t.orders)} orders from ${int(t.clicks)} clicks.`)}${cell("Clicks", int(t.clicks), money(t.cpc) + " per click", "Times someone clicked an ad. The line below is spend divided by clicks.")}${cell("Impressions", int(t.impressions), pct(t.ctr, 2) + " clicked", "Times an ad was shown. The line below is the share of those that were clicked.")}</div></section>
<section class="sec wide"><div class="sec-h"><h2>Spend by day</h2><a class="sub" href="${esc(exportLink(f, "daily"))}" style="padding:12px 0;margin:-12px 0">Download CSV</a></div>${daily.length ? chartHtml("Bar chart of ad spend by day") : '<div class="empty">No spend in this range.</div>'}
<div class="legend">${types.map(([k, x]) => `<span${tip({ SP: "Spend on Sponsored Products: ads for a single product in search results and on product pages.", SB: "Spend on Sponsored Brands: banner and video ads that show your brand.", SD: "Spend on Sponsored Display: ads shown on and off Amazon." }[k])}><i class="${{ SP: "", SB: "b2", SD: "b3" }[k]}"></i>${TYPES[k].replace("Sponsored ", "")} ${money(x.cost)}</span>`).join("")}</div></section>
<section class="sec wide"><div class="sec-h"><h2>By product</h2><span class="sub">Sponsored Products</span></div>${prods.slice(0, 8).map((p) => line(productName(p.asin, salesSnapshot), p)).join("") || '<div class="row sub">No activity in this range.</div>'}</section>
<section class="sec wide"><a class="row" href="${esc(link(f, "/ads/details", { tab: "terms" }))}"${tip("Ad spend in this period on search terms that got clicks but no orders.")}><div class="l"><b>Campaigns and search terms</b><div class="sub">${wasted.cost ? `<span class="danger-t">${money(wasted.cost)} went to ${int(wasted.terms)} terms with no orders</span>` : int(camps.length) + " campaigns"}</div></div>${chev}</a></section>
${syncPanel(sync, range)}${dialog}`,
    script: `${CHART_JS}
drawChart(${json(data)},function(r){return [[r.sp,''],[r.sb,'b2'],[r.sd,'b3']]},function(r,last){return [money(r.c),(last?'Today so far':lbl(r.d,{weekday:'short',month:'short',day:'numeric'}))+', '+money(r.s)+' sales, '+(r.s?Math.round(r.c/r.s*100)+'% ACoS':'no sales')]},true,${json(f.today)});
${dlgJs}
document.getElementById('pull').onclick=function(){var b=this;b.disabled=true;b.textContent='Requested';fetch('/ads/refresh',{method:'POST'}).then(function(r){if(!r.ok)throw 0}).catch(function(){b.disabled=false;b.textContent='Failed, try again'})};
${reloadJs(15 * 60 * 1000)}`,
  });
}

const TABS = { terms: ["Search terms", "searchterms"], campaigns: ["Campaigns", "campaigns"], products: ["Products", "products"] };
export function renderAdsDetails(url, salesSnapshot) {
  const f = parseFilters(url);
  const tab = TABS[url.searchParams.get("tab")] ? url.searchParams.get("tab") : "terms";
  const noOrders = url.searchParams.get("noorders") === "1";
  let items = [], note = "";
  if (tab === "terms") {
    const st = q.searchTerms(f, 0);
    // Every term with spend counts toward "no orders", so list all of those plus the top of the rest.
    items = st.rows.filter((r, i) => i < 500 || (!r.orders && r.cost > 0)).map((r) => ({ r, name: r.search_term, sub: [r.keyword || "auto or product target", r.match_type && !/^TARGETING/.test(r.match_type) ? r.match_type.toLowerCase() : "", r.campaigns > 1 ? r.campaigns + " campaigns" : r.campaign_name].filter(Boolean).join(" · ") }));
    note = `${int(st.total)} search terms. ${int(st.wasted.terms)} spent ${money(st.wasted.cost)} with no orders.`;
  } else if (tab === "campaigns") {
    items = q.campaigns(f).map((r) => ({ r, name: String(r.campaign_name || r.campaign_id).replace(/^SO \| /, ""), sub: [TYPES[r.ad_product], r.country, (r.status || "").toLowerCase(), r.budgetUsd != null ? money(r.budgetUsd) + "/day" : ""].filter(Boolean).join(" · ") }));
    note = `${int(items.length)} campaigns with impressions or spend.`;
  } else {
    items = q.products(f).map((r) => ({ r, name: productName(r.asin, salesSnapshot), sub: `${r.asin} · ${r.country || ""} · ${r.campaigns} campaign${r.campaigns === 1 ? "" : "s"}` }));
    note = "Sponsored Products only, 7-day attribution.";
  }
  const rows = items.map(({ r, name, sub }) => {
    const a = acosOf(r), cpc = ratio(r.cost, r.clicks), cvr = r.clicks ? (r.orders / r.clicks) * 100 : null;
    const td = (l, v, sort, cls = "") => `<td data-l="${l}" data-v="${sort}" class="${cls}">${v}</td>`;
    return `<tr${!r.orders && r.cost > 0 ? " data-no" : ""} data-tip="${esc(`${money(r.cost)} of ads brought ${r.orders ? `${money(r.sales)} of sales from ${r.orders} order${r.orders === 1 ? "" : "s"}. ACoS is ${acosText(r)}: spend divided by sales.` : "no orders in this period."}`)}"><td class="name"><button type="button">${esc(name)}</button><span class="sub">${esc(sub)}</span></td>` + td("Spend", money(r.cost), r.cost, "spend") + td("Sales", money(r.sales), r.sales)
      + td("ACoS", acosText(r), a ?? (r.cost ? 1e9 : -1), "acos " + acosRowClass(r)) + td("Orders", int(r.orders), r.orders) + td("Clicks", int(r.clicks), r.clicks) + td("CPC", money(cpc), cpc || 0) + td("Conversion", pct(cvr), cvr || 0) + td("Impressions", int(r.impressions), r.impressions) + "</tr>";
  }).join("");
  const heads = ["Spend", "Sales", "ACoS", "Orders", "Clicks", "CPC", "Conversion", "Impressions"].map((h, i) => `<th scope="col"${i ? "" : ' aria-sort="descending"'}><button type="button" data-col="${i + 1}">${h}</button></th>`).join("");
  return shell({
    title: TABS[tab][0], current: "/ads", header: backBar(link(f, "/ads"), "Where the money went", rangeLabel(f)),
    css: `.tools{display:grid;gap:8px;padding:4px 20px 16px}.tools .two{display:grid;grid-template-columns:minmax(0,1fr) 136px;gap:8px}.tools select{font-size:14px;padding:0 8px}.check{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px;font-weight:500}.check input{width:22px;height:22px;accent-color:var(--accent)}
.sec.list{padding:0}table,tbody{display:block}thead{display:none}
tr{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:0 12px;align-content:center;min-height:72px;padding:10px 20px;border-bottom:1px solid var(--border);cursor:pointer}tr[hidden]{display:none}
td{display:none;padding:0}td.name{display:block;grid-row:1/3}td.name button{padding:0;border:0;background:none;text-align:left;font-weight:500;line-height:1.35;overflow-wrap:anywhere;cursor:pointer}td.name .sub{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;margin-top:2px}
td.spend,td.acos{display:block;text-align:right}td.spend{align-self:end;font-size:16px;font-weight:600}td.acos{font-size:13px;font-weight:500}
#more{padding:16px 20px;text-align:center}#more:empty{display:none}#none{border:0}
@media(min-width:900px){.tools{grid-template-columns:200px 330px minmax(0,1fr) auto auto;align-items:center;gap:12px;padding:0 0 16px}.tools .two{grid-template-columns:1fr}.tools .sort{display:none}
.sec.list{overflow-x:auto}table{display:table;width:100%;border-collapse:collapse;font-size:13px}thead{display:table-header-group}tbody{display:table-row-group}tr{display:table-row}
th{padding:4px 12px;text-align:right;border-bottom:1px solid var(--border);white-space:nowrap}th:first-child{padding-left:20px;text-align:left;font-weight:500;color:var(--fg-2)}th button{min-height:36px;padding:0;border:0;background:none;font-size:13px;font-weight:500;color:var(--fg-2);cursor:pointer}th[aria-sort] button{color:var(--fg)}th[aria-sort="descending"] button::after{content:" ↓"}th[aria-sort="ascending"] button::after{content:" ↑"}
td,td.name,td.spend,td.acos{display:table-cell;padding:10px 12px;text-align:right;font-size:13px;vertical-align:middle;white-space:nowrap}td.name{width:42%;padding-left:20px;text-align:left;white-space:normal}td.spend{font-weight:600}}`,
    body: `<div class="tools">${productPicker(f, "/ads/details", { tab })}${seg("List", Object.entries(TABS).map(([k, [l]]) => `<a href="${esc(link(f, "/ads/details", { tab: k }))}"${k === tab ? ' aria-current="true"' : ""}>${l}</a>`).join(""))}
<div class="two"><input class="fld" type="search" id="find" placeholder="Search" aria-label="Search this list"><select class="fld sort" id="sort" aria-label="Sort by"><option value="1">Most spend</option><option value="3">Worst ACoS</option><option value="2">Most sales</option><option value="4">Most orders</option></select></div>
<label class="check">Only show items with no orders<input type="checkbox" id="only"${noOrders ? " checked" : ""}></label><a class="btn" href="${esc(exportLink(f, TABS[tab][1]))}">Download CSV</a></div>
<section class="sec list"><table><thead><tr><th scope="col">${{ terms: "Search term", campaigns: "Campaign", products: "Product" }[tab]}</th>${heads}</tr></thead><tbody id="rows">${rows}</tbody></table><div class="empty" id="none" hidden>Nothing matches.</div><div id="more"></div></section>
<footer>${note}</footer>
<dialog id="info" aria-labelledby="info-n"><h2 id="info-n"></h2><div class="sub" id="info-s" style="margin:4px 0 16px;overflow-wrap:anywhere"></div><div class="cells" id="info-c"></div><button class="btn primary full" type="button" id="info-x" style="margin-top:16px">Done</button></dialog>`,
    script: `${PICK_JS}(function(){
  var WHY={Spend:'What you paid for these ads in this period.',Sales:'Sales Amazon credits to these ads.',ACoS:'Spend divided by sales. Your target is ${TARGET_ACOS}% or less.',Orders:'Orders that came from a click on these ads.',Clicks:'Times someone clicked.',CPC:'Cost per click: spend divided by clicks.',Conversion:'Orders divided by clicks.',Impressions:'Times the ad was shown.'};
  var $=function(id){return document.getElementById(id)}, tb=$('rows'), LIMIT=50, all=false, info=$('info');
  function apply(){
    var f=$('find').value.trim().toLowerCase(), only=$('only').checked, match=0, shown=0;
    Array.prototype.forEach.call(tb.rows,function(tr){var ok=(!f||tr.cells[0].textContent.toLowerCase().indexOf(f)>=0)&&(!only||tr.hasAttribute('data-no')); if(ok)match++; var vis=ok&&(all||shown<LIMIT); if(vis)shown++; tr.hidden=!vis});
    $('none').hidden=match>0;
    $('more').innerHTML=match>shown?'<button class="btn" type="button">Show all '+match.toLocaleString('en-US')+'</button>':'';
    var b=$('more').firstChild; if(b)b.onclick=function(){all=true;apply()};
  }
  function sort(col,asc){
    var rows=Array.prototype.slice.call(tb.rows); rows.sort(function(a,b){var d=(+a.cells[col].dataset.v)-(+b.cells[col].dataset.v)||(+a.cells[1].dataset.v)-(+b.cells[1].dataset.v); return asc?d:-d});
    rows.forEach(function(r){tb.appendChild(r)});
    document.querySelectorAll('th[aria-sort]').forEach(function(t){t.removeAttribute('aria-sort')}); document.querySelector('[data-col="'+col+'"]').parentNode.setAttribute('aria-sort',asc?'ascending':'descending'); apply();
  }
  document.querySelectorAll('[data-col]').forEach(function(b){b.onclick=function(){sort(+b.dataset.col,b.parentNode.getAttribute('aria-sort')==='descending')}});
  $('sort').onchange=function(){sort(+this.value,false)}; $('find').oninput=apply; $('only').onchange=apply;
  tb.addEventListener('click',function(e){var tr=e.target.closest('tr'); if(!tr)return; if(e.target.tagName!=='BUTTON'&&matchMedia('(min-width:900px)').matches)return;
    $('info-n').textContent=tr.querySelector('button').textContent; $('info-s').textContent=tr.querySelector('.sub').textContent;
    $('info-c').innerHTML=Array.prototype.slice.call(tr.cells,1).map(function(c){return '<div data-tip="'+WHY[c.dataset.l]+'" tabindex="0"><span class="sub">'+c.dataset.l+'</span><b>'+c.textContent+'</b></div>'}).join(''); info.showModal()});
  $('info-x').onclick=function(){info.close()}; info.addEventListener('click',function(e){if(e.target===info)info.close()});
  apply();
})();${reloadJs(15 * 60 * 1000)}`,
  });
}

const KIND_LABEL = { sp_campaigns: "SP campaigns", sp_products: "SP products", sp_search_terms: "SP search terms", sb_campaigns: "SB campaigns", sd_campaigns: "SD campaigns" };
function syncPanel(sync, range) {
  const errs = sync.recentErrors.map((e) => `${esc(KIND_LABEL[e.kind] || e.kind)} ${e.start_date} to ${e.end_date}: ${esc(e.error)} (${ago(e.updated_at)})`).join("<br>");
  return `<section class="sec wide"><details><summary>Report sync<span class="more"><span class="c">Show</span><span class="o">Hide</span></span></summary>
<div class="kv"><span>Stored history</span><b>${range?.min ? `${fmtDate(range.min)} to ${fmtDate(range.max)}` : "None yet"}</b></div><div class="kv"><span>Reports on the way</span><b>${sync.pending}</b></div><div class="kv"><span>Last check</span><b>${ago(sync.lastTick)}</b></div>
${Object.entries(sync.lastImport).map(([k, v]) => `<div class="kv"><span>${esc(KIND_LABEL[k] || k)}</span><b>${ago(v)}</b></div>`).join("")}
<p class="sub" style="margin:8px 0 16px">The last 3 days are pulled again every ${Number(process.env.ADS_RECENT_HOURS || 2)} hours, and days 3 to 14 daily while Amazon finalizes sales. Sponsored Products use 7-day attribution, Brands and Display 14-day. Other currencies convert at the latest ECB rate.</p>
${errs ? `<p class="sub danger-t" style="margin-bottom:16px;overflow-wrap:anywhere">Recent failures, retried automatically:<br>${errs}</p>` : ""}</details><button class="btn full" id="pull" type="button">Pull latest reports</button></section>`;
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
