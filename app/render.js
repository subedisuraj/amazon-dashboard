// Server-side HTML for the Today page and the Sales and orders page. The chart is drawn client-side from the embedded snapshot.
import { BRAND, esc, money, int, nf, tip, sum, fmtDate, json, chip, chev, seg, shell, topBar, backBar, shortName, chartHtml, CHART_JS, reloadJs } from "./ui.js";
import { stockStatus, coverText, REORDER_AT } from "./stock.js";

function delta(cur, prev, vs) {
  if (!prev) return "";
  const p = Math.round(((cur - prev) / prev) * 100);
  return `<div class="sub ${p > 0 ? "good-t" : p < 0 ? "danger-t" : ""}">${p > 0 ? "+" : ""}${p}% vs ${vs}</div>`;
}
const loading = (title, lastError) => shell({
  title, current: "/", header: topBar("Today", "Waiting for Amazon"),
  body: `<div class="sec empty"><b>Loading sales data from Amazon</b>The first refresh takes about a minute. This page reloads itself.</div>${lastError ? `<div class="err">Last refresh failed: ${esc(lastError.message)}</div>` : ""}`,
  script: "setTimeout(function(){location.reload()},15000)",
});

// adAlerts: rows worth a look on the ads side, from adsrender.js.
export function render(s, lastError, adAlerts = [], reviews = null) {
  if (!s) return loading(`${BRAND} Today`, lastError);
  const daily = s.daily, today = daily[daily.length - 1];
  const fetched = new Date(s.fetchedAt), ageMin = Math.round((Date.now() - fetched) / 60000);
  const nowLbl = fetched.toLocaleTimeString("en-US", { timeZone: s.tz, hour: "numeric", minute: "2-digit" });

  const alert = (href, name, detail, label, kind, why) => `<a class="row" href="${esc(href)}"${tip(why)}><div class="l"><b>${esc(name)}</b><div class="sub">${esc(detail)}</div></div>${chip(label, kind)}${chev}</a>`;
  const stock = s.products.map((p) => ({ p, x: stockStatus(p, s.today) })).filter(({ x }) => x.state === "danger" || x.state === "warning").sort((a, b) => a.x.rank - b.x.rank)
    .map(({ p, x }) => {
      const ordered = x.label === "Ordered";
      return alert("/stock#" + encodeURIComponent(p.sku), shortName(p), ordered ? `${coverText(x.here)} in stock, ${nf(x.bulkComing)} on the way` : `${coverText(x.cover)} of stock left`, x.label, x.state,
        ordered ? `${nf(x.onHand + x.coming + x.bulk)} units last ${coverText(x.here)}. Another ${nf(x.bulkComing)} are in a shipment Amazon has not received yet.` : `Everything on hand and inbound lasts ${coverText(x.cover)}. Your reorder point is ${REORDER_AT} days.`);
    });
  const alerts = [...stock, ...adAlerts.map((a) => alert(a.href, a.name, a.detail, a.label, a.kind, a.why))];

  const ptot = sum(s.products, "sales30") || 1;
  const mix = s.products.map((p) => { const w = Math.round((p.sales30 / ptot) * 100); return `<div class="mix"${tip(`${shortName(p)} brought in ${money(p.sales30)} from ${int(p.units30)} units in the last 30 days. That is ${w}% of all sales.`)}><div class="pair"><b>${esc(shortName(p))}</b><b>${money(p.sales30)}</b></div><div class="mixb"><div class="track"><i style="width:${w}%"></i></div><span class="sub">${int(p.units30)} units, ${w}%</span></div></div>`; }).join("");
  const series = Object.fromEntries([["all", daily], ...(s.series || []).map((g) => [g.id, g.daily])].map(([k, v]) => [k, v.map((d) => ({ d: d.date, s: d.sales, o: d.orders, u: d.units }))]));

  return shell({
    title: `${BRAND} Today`, current: "/", grid: true,
    css: `.snap{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:16px}.snap .v{font-size:32px;line-height:1.15;font-weight:600;letter-spacing:-.03em}.links{padding-top:4px;padding-bottom:4px}.links .row:first-child{border-top:0}.links .row:last-child{margin-bottom:0}.byday .sec-h{align-items:center}.byday select{max-width:62%;font-size:14px}
.mix{padding:12px 0;border-top:1px solid var(--border)}.mix b{font-weight:500}.mix b+b{font-weight:600}.mix:last-child{padding-bottom:0}.mixb{display:flex;align-items:center;gap:12px;margin-top:6px}.mixb .track{flex:1;height:6px}.mixb .sub{width:112px;text-align:right}
@media(min-width:900px){.byday>.seg{max-width:420px}}`,
    header: topBar("Today", fmtDate(today.date, { weekday: "short", month: "short", day: "numeric" }), `<div class="meta"><span class="dot ${lastError ? "err" : ageMin > 45 ? "stale" : ""}" aria-hidden="true"></span>Updated ${nowLbl}</div>`)
      + (lastError ? `<div class="err">Last refresh failed: ${esc(lastError.message)}. Showing data from ${nowLbl}.</div>` : ""),
    body: `<section class="sec wide byday"><div class="sec-h"><h2>Sales</h2>${(s.series || []).length ? `<select class="fld" id="product" aria-label="Product"><option value="all">All products</option>${s.series.map((g) => `<option value="${esc(g.id)}">${esc(g.label)}</option>`).join("")}</select>` : ""}</div>
${seg("Date range", [7, 14, 30, 60, 90].map((n) => `<button type="button" data-range="${n}" aria-pressed="false">${n}d</button>`).join(""))}
<div class="snap"><div id="tot-tip"${tip("")}><div class="v" id="tot"></div><div class="sub" id="cmp"></div></div>${seg("Measure", `<button type="button" data-metric="u" aria-pressed="false">Units</button><button type="button" data-metric="s" aria-pressed="false">Sales</button>`)}</div>
${chartHtml("Bar chart by day")}<div class="foot"><span${tip("Orders placed in this range. One order can have more than one unit. Today is not included.")}>Orders <b id="ords"></b></span><span id="avg-tip"${tip("")}>Average per day <b id="avg"></b></span></div></section>
<section class="sec wide"><div class="sec-h"><h2>Needs attention</h2><span class="sub"${tip("How many stock and ad items need a look right now.")}>${alerts.length || ""}</span></div>${alerts.join("") || `<div class="row"><div class="sub">Nothing right now. Stock and ads are within your limits.</div></div>`}</section>
<section class="sec"><div class="sec-h"><h2>Product mix</h2><span class="sub">Last 30 days</span></div>${mix}</section>
<section class="sec links"><a class="row" href="/orders"><div class="l"><b>Sales and orders</b><div class="sub">Yesterday, 7 and 30 day totals, recent orders</div></div>${chev}</a>${reviews ? `<a class="row" href="/reviews"${tip("Review requests Amazon sent to your customers in the last 30 days. Tap to open the list and the on/off switch.")}><div class="l"><b>Review requests</b><div class="sub">${nf(reviews.sent30)} sent in the last 30 days, ${nf(reviews.counts.waiting)} waiting</div></div>${chev}</a>` : ""}</section>
<footer class="wide">Hold any number, on any screen, to see what it means. Refreshes every 15 minutes, Pacific time.<form method="post" action="/logout" style="margin-top:12px"><button class="btn">Sign out on this device</button></form></footer>`,
    script: `${CHART_JS}
(function(){
  var S=${json(series)}, get=function(k,d){try{return localStorage.getItem(k)||d}catch(e){return d}}, put=function(k,v){try{localStorage.setItem(k,v)}catch(e){}};
  var range=+get('range','7'), metric=get('measure','u')==='s'?'s':'u', product=get('product','all'), pick=$('product');
  if([7,14,30,60,90].indexOf(range)<0)range=7; if(!S[product])product='all'; if(pick)pick.value=product;
  function f(v){return metric==='s'?money(v):(Math.round(v*10)/10).toLocaleString('en-US')}
  function draw(){
    // The range is full days; today's partial bar is drawn after them but left out of the totals.
    var all=S[product], full=all.slice(-range-1,-1), old=all.slice(-2*range-1,-range-1), rows=full.concat(all.slice(-1)), add=function(a,r){return a+r[metric]}, tot=full.reduce(add,0), was=old.length===range?old.reduce(add,0):0;
    drawChart(rows,function(r){return [[r[metric],'']]},function(r,last){var d=last?'Today so far':lbl(r.d,{weekday:'short',month:'short',day:'numeric'});
      return metric==='s'?[money(r.s),d+', '+r.u+' units, '+r.o+' orders']:[r.u+' units',d+', '+money(r.s)+', '+r.o+' orders']},metric==='s');
    $('tot').textContent=f(tot); $('avg').textContent=f(tot/full.length); $('ords').textContent=full.reduce(function(a,r){return a+r.o},0).toLocaleString('en-US');
    $('tot-tip').dataset.tip=(metric==='s'?'Sales':'Units')+' in the last '+range+' full days. '+(was?'The '+range+' days before that had '+f(was)+'.':'There is no earlier period to compare.')+' Today is not included.'; $('avg-tip').dataset.tip=f(tot)+' divided by '+full.length+' full days. Today is left out because it is not finished.';
    var p=was?Math.round((tot/was-1)*100):null, c=$('cmp'); c.textContent=p===null?'Last '+range+' full days':(p>0?'+':'')+p+'% vs prior '+range+' days'; c.className='sub'+(p>0?' good-t':p<0?' danger-t':'');
    document.querySelectorAll('[data-range]').forEach(function(b){b.setAttribute('aria-pressed',String(+b.dataset.range===range))});
    document.querySelectorAll('[data-metric]').forEach(function(b){b.setAttribute('aria-pressed',String(b.dataset.metric===metric))});
  }
  document.querySelectorAll('[data-range]').forEach(function(b){b.onclick=function(){range=+b.dataset.range;put('range',range);draw()}});
  document.querySelectorAll('[data-metric]').forEach(function(b){b.onclick=function(){metric=b.dataset.metric;put('measure',metric);draw()}});
  if(pick)pick.onchange=function(){product=pick.value;put('product',product);draw()};
  draw();
})();${reloadJs(5 * 60 * 1000)}`,
  });
}

// Yesterday, 7 and 30 day totals against the period before.
function recentSales(daily) {
  const yday = daily[daily.length - 2], sameLW = daily[daily.length - 9];
  const l7 = daily.slice(-8, -1), p7 = daily.slice(-15, -8), l30 = daily.slice(-31, -1), p30 = daily.slice(-61, -31), avg = sum(l7, "sales") / 7;
  const period = (label, detail, v, d, why) => `<div class="row"${tip(why)}><div class="l"><b>${label}</b><div class="sub">${detail}</div></div><div class="r"><div class="v">${v}</div>${d}</div></div>`;
  return `<section class="sec"><div class="sec-h"><h2>Recent sales</h2></div>
${period("Yesterday", `${int(yday.orders)} orders, ${int(yday.units)} units`, money(yday.sales), sameLW ? delta(yday.sales, sameLW.sales, "last " + fmtDate(sameLW.date, { weekday: "long" })) : "", `${money(yday.sales)} in sales.${sameLW ? ` The ${fmtDate(sameLW.date, { weekday: "long" })} before had ${money(sameLW.sales)}.` : ""}`)}
${period("Last 7 days", `${int(sum(l7, "orders"))} orders, ${money(avg)} a day`, money(sum(l7, "sales")), delta(sum(l7, "sales"), sum(p7, "sales"), "prior 7"), `${money(sum(l7, "sales"))} in sales. The 7 days before had ${money(sum(p7, "sales"))}. Today is not included.`)}
${period("Last 30 days", `${int(sum(l30, "orders"))} orders, ${money(sum(l30, "sales") / 30)} a day`, money(sum(l30, "sales")), delta(sum(l30, "sales"), sum(p30, "sales"), "prior 30"), `${money(sum(l30, "sales"))} in sales. The 30 days before had ${money(sum(p30, "sales"))}. Today is not included.`)}</section>`;
}

const WHY = { Shipped: "Shipped to the customer.", Pending: "Amazon has not confirmed payment yet, so the total can be missing.", Unshipped: "Paid for, but not shipped yet.", Canceled: "Canceled, so there is no charge." };
const KIND = { Shipped: "good", Pending: "warning", Unshipped: "warning", Canceled: "danger" };
export function renderOrders(s, lastError) {
  if (!s) return loading("Sales and orders", lastError);
  const n = (...k) => s.orders.filter((o) => k.includes(o.status)).length;
  const rows = s.orders.slice(0, 50).map((o) => {
    const t = new Date(o.purchased).toLocaleString("en-US", { timeZone: s.tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    const total = o.total != null ? money(o.total) : o.status === "Canceled" ? "No charge" : "No total yet";
    return `<div class="row"${tip(WHY[o.status] || o.status)}><div class="l"><b>${t}</b><div class="sub">${[o.state, `${o.items} item${o.items === 1 ? "" : "s"}`].filter(Boolean).map(esc).join(", ")}</div><div class="sub">${esc(o.id)}</div></div><div class="r"><div style="font-weight:600;margin-bottom:4px">${total}</div>${chip(o.status, KIND[o.status])}</div></div>`;
  }).join("");
  return shell({
    title: "Sales and orders", current: "/", header: backBar("/", "Sales and orders", fmtDate(s.today, { weekday: "short", month: "short", day: "numeric" })),
    css: `.three{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;padding-bottom:16px}.three b{display:block;font-size:24px;font-weight:600;letter-spacing:-.02em}`,
    body: `${recentSales(s.daily)}
<section class="sec"><div class="sec-h"><h2>Orders</h2><span class="sub">Last 7 days</span></div><div class="three"><div${tip("Orders from the last 7 days that have shipped.")}><b>${n("Shipped")}</b><span class="sub">Shipped</span></div><div${tip("Orders from the last 7 days that are not confirmed or not shipped yet.")}><b>${n("Pending", "Unshipped")}</b><span class="sub">Pending</span></div><div${tip("Orders from the last 7 days that were canceled.")}><b>${n("Canceled")}</b><span class="sub">Canceled</span></div></div>${rows || `<div class="empty"><b>No orders in the last 7 days</b></div>`}</section><footer>Showing the latest ${Math.min(50, s.orders.length)} of ${s.orders.length}.</footer>`,
    script: reloadJs(5 * 60 * 1000),
  });
}
