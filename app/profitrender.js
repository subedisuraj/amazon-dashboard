// Server-side HTML for the profit page. All the maths is in economics.js.
import { BRAND, esc, signed, nf, tip, seg, shell, topBar, shortName, fmtDate, ago, reloadJs } from "./ui.js";
import { profit, econStatus, RANGES } from "./economics.js";

const LINES = [
  ["revenue", "Revenue", "What customers paid for your products, before refunds and fees."],
  ["ads", "Ads", "Sponsored Products, Sponsored Brands and Sponsored Display together."],
  ["fba", "Amazon fulfillment (FBA)", "What Amazon charges to pick, pack and ship your orders."],
  ["cogs", "Product costs", "Units kept by customers times your cost per unit."],
  ["referral", "Amazon referral fees", "The share of each sale Amazon keeps for selling on its site."],
  ["refunds", "Refunds", "Money returned to customers."],
  ["storage", "Storage and subscription", "Warehouse storage plus the monthly seller plan, spread across the days."],
  ["other", "Other fees and credits", "Coupons, deals, returns and removals, minus money Amazon paid you back."],
  ["net", "Net profit", "Revenue minus every line above."],
];
const TITLE = { 7: "by day", 14: "by day", 30: "every 5 days", "3m": "by week", "6m": "by month", "1y": "by month" };
const year = (a, b) => (a.slice(0, 4) === b.slice(0, 4) ? undefined : { month: "short", day: "numeric", year: "numeric" });
const span = (a, b) => (a === b ? fmtDate(a) : `${fmtDate(a, year(a, b))} to ${fmtDate(b, year(a, b))}`);
const usd2 = (v) => (v < 0 ? "-$" : "$") + Math.abs(v).toFixed(2);

function chart(p, key) {
  const V = p.buckets.map((b) => b[key]), n = V.length, dense = n > 7, hi = Math.max(0, ...V), lo = Math.min(0, ...V);
  const scale = (hi > 0 && lo < 0 ? 136 : 152) / (hi - lo || 1), zero = (hi > 0 ? 20 : 2) + hi * scale;
  const short = (v) => { const q = Math.abs(v); return (v < 0 ? "-" : "") + (dense ? "" : "$") + (q >= 9950 ? Math.round(q / 1000) + "k" : q >= 1000 ? (q / 1000).toFixed(1) + "k" : Math.round(q)); };
  const label = (b, i) => (p.range === "7" ? fmtDate(b.from, { weekday: "short" }) : p.range === "14" || p.range === "3m" ? (i % 2 === (n - 1) % 2 ? fmtDate(b.to) : "") : p.range === "30" ? fmtDate(b.to) : fmtDate(b.to, { month: "short" }));
  const bars = p.buckets.map((b, i) => {
    const v = b[key], h = Math.max(2, Math.abs(v) * scale), neg = v < 0, when = span(b.from, b.to);
    const why = key === "revenue" ? `${when}: ${signed(v)} of revenue.` : `${when}: ${signed(v)} of profit on ${signed(b.revenue)} of revenue.`;
    return `<button type="button" aria-label="${when}, ${signed(v)}" data-read="${esc(`${when}: ${signed(v)}`)}"${tip(why)}><b style="top:${(neg ? zero + h + 2 : zero - h - 18).toFixed(1)}px">${short(v)}</b><i class="${neg ? "neg" : ""}" style="top:${(neg ? zero : zero - h).toFixed(1)}px;height:${h.toFixed(1)}px"></i><span>${label(b, i)}</span></button>`;
  }).join("");
  const total = `Total ${signed(p.totals[key])}`;
  return `<div class="pchart" data-chart="${key}"${key === "net" ? "" : " hidden"}><div class="sec-h"><h2>${key === "net" ? "Profit" : "Revenue"} ${TITLE[p.range]}</h2><span class="sub" data-total="${total}"${tip("All the bars added together, or the bar you picked.")}>${total}</span></div><div class="pbars${dense ? " dense" : ""}"><u style="top:${zero.toFixed(1)}px"></u>${bars}</div></div>`;
}

export function renderProfit(url, snapshot) {
  const range = RANGES[url.searchParams.get("range")] ? url.searchParams.get("range") : "30", p = profit(range), st = econStatus();
  const tabs = `<div class="range">${seg("Date range", Object.keys(RANGES).map((r) => `<a href="/profit?range=${r}"${r === range ? ' aria-current="true"' : ""}>${/\d$/.test(r) ? r + "d" : r}</a>`).join(""))}</div>`;
  const err = st.lastError ? `<div class="err">Last profit update failed ${ago(st.lastError.at)}: ${esc(st.lastError.message)}. It tries again every hour.</div>` : "";
  if (!p) return shell({ title: `${BRAND} profit`, current: "/profit", header: topBar("Profit", "Waiting for Amazon") + err, body: `<div class="sec empty"><b>Waiting for Amazon's first profit report</b>It covers a full year and usually takes a few minutes. This page reloads itself.</div>`, script: "setTimeout(function(){location.reload()},30000)" });

  const t = p.totals, prev = p.previous, diff = prev ? t.net - prev.net : 0, kept = t.revenue ? (t.net / t.revenue) * 100 : 0;
  const share = (v) => { const r = t.revenue ? Math.round((v / t.revenue) * 100) : 0; return `${r}%`; };
  const name = (asin) => { const x = snapshot?.products?.find((q) => q.asin === asin && !q.usedGrade); return x ? shortName(x) : asin; };
  const lines = LINES.map(([k, label, why]) => {
    const total = k === "revenue" || k === "net", pc = share(total ? t[k] : Math.abs(t[k]));
    return `<div class="line${total ? " t" : ""}"${tip(why + (k === "revenue" ? "" : ` It is ${pc} of revenue.`))}><span>${label}</span><b class="${k === "net" && t.net < 0 ? "danger-t" : ""}">${signed(t[k])}</b><span class="sub">${pc}</span></div>`;
  }).join("");
  const products = p.products.map((x) => {
    const n = name(x.asin), own = x.ownCost != null;
    const cost = own ? `Cost ${usd2(x.cost)} a unit, yours${x.amazonCost != null ? ` (Amazon has ${usd2(x.amazonCost)})` : ""}` : x.amazonCost != null ? `Cost ${usd2(x.cost)} a unit, from Amazon` : `<span class="warning-t">No cost saved in Amazon</span>`;
    return `<div class="prod"><div class="pair"${tip(`${nf(x.units)} units sold and kept by customers. Profit is after fees, refunds, product cost and Sponsored Products ads, but before brand ads.`)}><div><b>${esc(n)}</b><div class="sub">${nf(x.units)} sold</div></div><div style="text-align:right"><b class="v ${x.profit < 0 ? "danger-t" : ""}">${signed(x.profit)}</b><div class="sub">${x.units > 0 ? usd2(x.profit / x.units) + " each" : ""}</div></div></div>
<details class="cost"><summary><span class="sub"${tip("What one unit costs you, including freight to Amazon. It comes from Seller Central unless you change it here.")}>${cost}</span><span class="more"><span class="c">Change</span><span class="o">Close</span></span></summary>
<form method="post" action="/profit/cost"><input type="hidden" name="asin" value="${esc(x.asin)}"><input type="hidden" name="range" value="${range}">
<label>Cost per unit in dollars<input class="fld" type="number" name="cost" inputmode="decimal" min="0" max="9999" step="0.01" required value="${x.cost ? x.cost.toFixed(2) : ""}"></label>
<label>Use it for<select class="fld" name="from"><option value="today">Sales from today on</option><option value="all">All sales, past ones too</option></select></label>
<div class="acts"><button class="btn primary" name="do" value="save">Save</button>${own && x.amazonCost != null ? `<button class="btn" name="do" value="reset" formnovalidate>Use Amazon's ${usd2(x.amazonCost)}</button>` : ""}</div></form></details></div>`;
  }).join("");

  return shell({
    title: `${BRAND} profit`, current: "/profit", grid: true,
    header: topBar("Profit", span(p.from, p.to)) + tabs + err + (p.complete ? "" : `<div class="err warn">Amazon's report does not cover all of this range yet.</div>`),
    css: `.range{padding:0 20px 20px}.pchart[hidden]{display:none}.pswitch{margin-bottom:12px}
.pbars{position:relative;display:flex;height:198px}.pbars u{position:absolute;left:0;right:0;height:1px;background:var(--border-strong)}.pbars button{position:relative;flex:1 1 0;min-width:0;height:100%;padding:0;border:0;background:none;cursor:pointer}.pbars b,.pbars span{position:absolute;left:50%;transform:translateX(-50%);white-space:nowrap}.pbars b{font-size:13px;line-height:16px;font-weight:600}.pbars.dense b{font-size:12px}.pbars span{bottom:0;font-size:12px;color:var(--fg-2)}.pbars i{position:absolute;left:16%;right:16%;border-radius:3px;background:var(--accent)}.pbars i.neg{background:var(--danger)}.pbars.picked button:not([aria-pressed="true"]) i{opacity:.45}.pbars.picked button:not([aria-pressed="true"]) b{color:var(--fg-2)}
.line{display:flex;align-items:center;gap:12px;min-height:44px;border-top:1px solid var(--border)}.line>span:first-child{flex:1}.line b{font-weight:600}.line .sub{width:44px;text-align:right}.line.t>span:first-child{font-weight:600}
.prod{padding-top:12px;border-top:1px solid var(--border)}.prod b{font-weight:600}.prod .v{font-size:18px}.cost form{display:grid;gap:12px;padding:4px 0 16px}.cost label{display:grid;gap:6px;font-size:13px;font-weight:500}.cost .acts{display:flex;flex-wrap:wrap;gap:8px}.cost .acts .btn{flex:1}
@media(min-width:900px){.range{max-width:420px;padding:0 0 16px}}`,
    body: `<section class="sec wide"><div class="sub">Net profit</div><div class="pair" style="align-items:flex-end"><div class="big ${t.net < 0 ? "danger-t" : ""}"${tip(`What is left of ${signed(t.revenue)} revenue after ads, Amazon fees, refunds and product costs. Expenses outside Amazon are not included.`)}>${signed(t.net)}</div><div class="sub" style="text-align:right;padding-bottom:4px"${tip(`You ${t.net < 0 ? "lost" : "kept"} ${Math.abs(kept).toFixed(1)} cents of every dollar of revenue.${prev ? ` The period before made ${signed(prev.net)}.` : ""}`)}>${share(t.net)} of revenue<br>${prev ? `<span class="${diff >= 0 ? "good-t" : "danger-t"}">${diff >= 0 ? "+" : ""}${signed(diff)} vs prior ${RANGES[range]}</span>` : "No earlier period yet"}</div></div><div class="sub" style="margin-top:8px">After Amazon fees, ads, refunds and product costs</div></section>
<section class="sec wide"><div class="pswitch">${seg("Chart shows", `<button type="button" data-show="net" aria-pressed="true">Profit</button><button type="button" data-show="revenue" aria-pressed="false">Revenue</button>`)}</div>${chart(p, "net")}${chart(p, "revenue")}</section>
<section class="sec"><div class="sec-h"><h2>Where the money went</h2><span class="sub">Share of revenue</span></div>${lines}</section>
<section class="sec"><div class="sec-h"><h2>By product</h2><span class="sub">Before brand ads</span></div>${products}</section>
<footer class="wide">Costs come from Seller Central. Units that were refunded are not charged a product cost. ${p.estimated ? "Brand ads before their stored history starts are estimated from the monthly bill. " : ""}Amazon posts some fees and refunds late, so recent days can still change. Updated ${ago(st.syncedAt)}.</footer>`,
    script: `(function(){
  var show=function(k){document.querySelectorAll('[data-chart]').forEach(function(c){c.hidden=c.dataset.chart!==k});document.querySelectorAll('[data-show]').forEach(function(b){b.setAttribute('aria-pressed',String(b.dataset.show===k))})};
  var get=function(){try{return localStorage.getItem('profit-chart')}catch(e){}}, put=function(v){try{localStorage.setItem('profit-chart',v)}catch(e){}};
  document.querySelectorAll('[data-show]').forEach(function(b){b.onclick=function(){show(b.dataset.show);put(b.dataset.show)}}); if(get()==='revenue')show('revenue');
  document.querySelectorAll('.pchart').forEach(function(c){var t=c.querySelector('[data-total]'),w=c.querySelector('.pbars');
    w.querySelectorAll('button').forEach(function(b){b.setAttribute('aria-pressed','false');b.onclick=function(){var on=b.getAttribute('aria-pressed')!=='true';w.querySelectorAll('button').forEach(function(x){x.setAttribute('aria-pressed',String(on&&x===b))});w.classList.toggle('picked',on);t.textContent=on?b.dataset.read:t.dataset.total}})});
})();${reloadJs(30 * 60 * 1000)}`,
  });
}
