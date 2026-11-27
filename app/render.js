// Server-side HTML for the dashboard. Tokens follow DESIGN.md. Chart is drawn client-side from the embedded snapshot.
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (x) => (x >= 1000 ? "$" + Math.round(x).toLocaleString("en-US") : "$" + Number(x).toFixed(2));
const sum = (rows, k) => rows.reduce((a, r) => a + (r[k] || 0), 0);
const fmtDate = (ymd, opts) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", ...opts });

function delta(cur, prev) {
  if (!prev) return { txt: "", dir: "flat" };
  const p = ((cur - prev) / prev) * 100;
  return { txt: (p > 0 ? "+" : "") + p.toFixed(0) + "%", dir: p > 0 ? "up" : p < 0 ? "down" : "flat" };
}
const chip = (s) => `<span class="chip ${{ Shipped: "good", Pending: "warning", Canceled: "danger", Unshipped: "warning" }[s] || ""}">${esc(s)}</span>`;

export const CSS = `
:root{--bg:#FAFAF9;--surface:#FFFFFF;--surface-muted:#F4F4F2;--border:#E6E5E1;--border-strong:#CFCEC8;--fg:#18181B;--fg-2:#6B6B70;--fg-3:#9A9AA0;--accent:#2A78D6;--accent-soft:#E4EFFB;--good:#0CA30C;--good-bg:#E6F6E6;--warning:#B97800;--warning-bg:#FBF1DA;--danger:#D03B3B;--danger-bg:#FBE5E5;--font:Inter,system-ui,-apple-system,sans-serif}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#141413;--surface:#1C1C1B;--surface-muted:#232322;--border:#2E2E2C;--border-strong:#444442;--fg:#F0EFEC;--fg-2:#A6A59E;--fg-3:#75756F;--accent:#3987E5;--accent-soft:#1B2D45;--good:#3FBF3F;--good-bg:#17301A;--warning:#FAB219;--warning-bg:#3A2E10;--danger:#E66767;--danger-bg:#3A1A1A;color-scheme:dark}}
*{box-sizing:border-box}
html,body{margin:0}
body{background:var(--bg);color:var(--fg);font:14px/1.5 var(--font);-webkit-font-smoothing:antialiased}
.wrap{max-width:1120px;margin:0 auto;padding-block:24px 48px;padding-inline:16px;display:grid;gap:32px}
@media(min-width:720px){.wrap{padding-inline:32px}}
header{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:12px 24px}
h1{font-size:20px;font-weight:600;letter-spacing:-.02em;margin:0}
.eyebrow{font-size:12px;font-weight:500;letter-spacing:.04em;text-transform:uppercase;color:var(--fg-2)}
.meta{color:var(--fg-2);font-size:12px;display:flex;align-items:center;gap:8px}
.dot{width:8px;height:8px;border-radius:50%;background:var(--good);display:inline-block}
.dot.stale{background:var(--warning)}.dot.err{background:var(--danger)}
.seg{display:inline-flex;border:1px solid var(--border);border-radius:6px;overflow:hidden;background:var(--surface)}
.seg button{font:inherit;font-size:12px;font-weight:500;padding:6px 12px;border:0;background:transparent;color:var(--fg-2);cursor:pointer}
.seg button+button{border-left:1px solid var(--border)}
.seg button[aria-pressed="true"]{background:var(--surface-muted);color:var(--fg)}
.seg button:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.card{background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:20px;min-width:0}
.card h2{font-size:14px;font-weight:600;letter-spacing:-.01em;margin:0}
.card .sub{color:var(--fg-2);font-size:12px}
.card-head{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:16px;flex-wrap:wrap}
.num{font-variant-numeric:tabular-nums}
.summary{display:grid;gap:16px;grid-template-columns:1fr}
@media(min-width:720px){.summary{grid-template-columns:1.4fr 1fr 1fr 1fr}}
.hero{display:grid;gap:12px}
.hero .value{font-size:40px;line-height:1.05;font-weight:600;letter-spacing:-.02em}
.hero .row{display:flex;gap:20px;color:var(--fg-2);font-size:13px;flex-wrap:wrap}
.hero .row b{color:var(--fg);font-weight:500}
.tile{display:grid;gap:8px;align-content:start}
.tile .value{font-size:24px;font-weight:600;letter-spacing:-.02em;line-height:1.1}
.delta{font-size:12px;color:var(--fg-2);display:flex;gap:6px;align-items:center}
.delta b{font-weight:500;padding:1px 6px;border-radius:6px}
.delta.up b{color:var(--good);background:var(--good-bg)}
.delta.down b{color:var(--danger);background:var(--danger-bg)}
.delta.flat b{color:var(--fg-2);background:var(--surface-muted)}
.hours{display:flex;gap:2px;height:40px;align-items:flex-end;margin-top:4px}
.hb{flex:1;height:100%;display:flex;align-items:flex-end;background:var(--surface-muted);border-radius:2px}
.hb i{display:block;width:100%;background:var(--accent);border-radius:2px 2px 0 0}
.hours-ax{display:flex;justify-content:space-between;font-size:11px;color:var(--fg-3);margin-top:4px}
.chart{width:100%;height:auto;display:block;overflow:visible}
.grid{stroke:var(--border);stroke-width:1}
.tick{font:11px var(--font);fill:var(--fg-3);text-anchor:end;font-variant-numeric:tabular-nums}
.tick.x{text-anchor:middle}
.dl{font:11px var(--font);font-weight:500;fill:var(--fg-2);text-anchor:middle}
.bar{fill:var(--accent)}.bar.partial{opacity:.45}
.hit{fill:transparent}
.slot:hover .bar{opacity:.8}
.tip{position:absolute;pointer-events:none;background:var(--fg);color:var(--bg);font-size:12px;padding:6px 10px;border-radius:6px;white-space:nowrap;transform:translate(-50%,-100%);margin-top:-8px;display:none}
.tip b{font-weight:600}
.chart-wrap{position:relative}
.legend{display:flex;gap:16px;font-size:12px;color:var(--fg-2);margin-top:8px}
.legend i{display:inline-block;width:10px;height:10px;border-radius:2px;background:var(--accent);vertical-align:-1px;margin-right:6px}
.legend .p i{opacity:.45}
.detail{display:grid;gap:16px;grid-template-columns:1fr;align-items:start}
@media(min-width:900px){.detail{grid-template-columns:1fr 1fr}}
.detail .wide{grid-column:1/-1}
table{width:100%;border-collapse:collapse;font-size:13px}
th{text-align:left;font-weight:500;font-size:12px;color:var(--fg-2);padding:0 8px 8px 0;border-bottom:1px solid var(--border);white-space:nowrap}
td{padding:10px 8px 10px 0;border-bottom:1px solid var(--border);vertical-align:middle}
tr:last-child td{border-bottom:0}
th.n,td.n{text-align:right;font-variant-numeric:tabular-nums;padding-right:0;padding-left:8px}
td.t{display:grid;gap:2px;max-width:360px}
.title{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
td .sub{font-size:12px;color:var(--fg-3);font-variant-numeric:tabular-nums}
.share{white-space:nowrap}
.trk{display:inline-block;width:64px;height:6px;background:var(--surface-muted);border-radius:3px;vertical-align:middle;margin-right:8px;overflow:hidden}
.trk i{display:block;height:100%;background:var(--accent)}
.mono{font-variant-numeric:tabular-nums;letter-spacing:.01em}
.muted{color:var(--fg-3)}
.chip{font-size:12px;font-weight:500;padding:2px 8px;border-radius:6px;background:var(--surface-muted);color:var(--fg-2);white-space:nowrap}
.chip.good{background:var(--good-bg);color:var(--good)}
.chip.warning{background:var(--warning-bg);color:var(--warning)}
.chip.danger{background:var(--danger-bg);color:var(--danger)}
.status{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
.status div{display:grid;gap:2px}
.status .v{font-size:20px;font-weight:600;letter-spacing:-.02em}
.status .l{font-size:12px;color:var(--fg-2)}
.tscroll{overflow-x:auto}
.empty{padding:40px 20px;text-align:center;color:var(--fg-2)}
.empty b{display:block;color:var(--fg);font-weight:600;margin-bottom:4px}
.err{border-color:var(--danger);background:var(--danger-bg);color:var(--danger);font-size:13px;padding:12px 16px;border-radius:8px;border:1px solid}
nav.tabs{display:flex;gap:4px;border-bottom:1px solid var(--border);margin-bottom:-16px}
nav.tabs a{font-size:13px;font-weight:500;color:var(--fg-2);text-decoration:none;padding:8px 12px;border-bottom:2px solid transparent;margin-bottom:-1px}
nav.tabs a[aria-current="page"]{color:var(--fg);border-bottom-color:var(--accent)}
nav.tabs a:hover{color:var(--fg)}
nav.tabs a:focus-visible{outline:2px solid var(--accent);outline-offset:-2px;border-radius:6px}
footer{font-size:12px;color:var(--fg-3);display:flex;flex-wrap:wrap;gap:8px 24px;border-top:1px solid var(--border);padding-top:16px}
@media(prefers-reduced-motion:no-preference){.bar,.seg button{transition:opacity .15s ease-out,background .15s ease-out}}
`;

export function render(s, lastError) {
  const head = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>My Store Daily Sales</title><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap"><style>${CSS}</style></head><body><div class="wrap"><nav class="tabs" aria-label="Pages"><a href="/" aria-current="page">Sales</a><a href="/ads">Ad spend</a><a href="/reviews">Reviews</a></nav>`;
  const tail = `</div></body></html>`;

  if (!s) {
    return `${head}<header><div><div class="eyebrow">Amazon.com · Seller Central · FBA</div><h1>My Store daily sales</h1></div></header>
<div class="card empty"><b>Loading sales data from Amazon</b>The first refresh takes about a minute. This page reloads itself.${lastError ? `<div class="err" style="margin-top:16px">Last refresh failed: ${esc(lastError.message)}</div>` : ""}</div>
<script>setTimeout(()=>location.reload(),15000)</script>${tail}`;
  }

  const daily = s.daily;
  const today = daily[daily.length - 1];
  const yday = daily[daily.length - 2];
  const l7 = daily.slice(-8, -1), p7 = daily.slice(-15, -8), l30 = daily.slice(-31, -1), p30 = daily.slice(-61, -31);
  const sameLW = daily[daily.length - 8];
  const dy = delta(yday.sales, sameLW?.sales), d7 = delta(sum(l7, "sales"), sum(p7, "sales")), d30 = delta(sum(l30, "sales"), sum(p30, "sales"));
  const weekday = sameLW ? fmtDate(sameLW.date, { weekday: "long" }) : "";

  const fetched = new Date(s.fetchedAt);
  const ageMin = Math.round((Date.now() - fetched.getTime()) / 60000);
  const nowLbl = fetched.toLocaleTimeString("en-US", { timeZone: s.tz, hour: "numeric", minute: "2-digit" });
  const dotCls = lastError ? "err" : ageMin > 45 ? "stale" : "";
  const ageLbl = ageMin < 1 ? "just now" : `${ageMin} min ago`;

  const hmx = Math.max(1, ...s.hourly.map((h) => h.sales));
  const hbars = s.hourly.map((h) => `<div class="hb" title="${h.hour}: ${money(h.sales)} · ${h.orders} orders"><i style="height:${h.sales ? Math.max(2, (h.sales / hmx) * 100).toFixed(0) : 0}%"></i></div>`).join("");

  const st = {};
  for (const o of s.orders) st[o.status] = (st[o.status] || 0) + 1;
  const fba = s.orders.filter((o) => o.channel === "AFN").length;

  const ptot = sum(s.products, "sales30") || 1;
  const prow = s.products.map((p) => `<tr><td class="t"><span class="title" title="${esc(p.name)}">${esc(p.name)}</span><span class="sub">${esc(p.sku)} · ${esc(p.asin)}</span></td><td class="n">${p.units30}</td><td class="n">${money(p.sales30)}</td><td class="n share"><span class="trk"><i style="width:${((p.sales30 / ptot) * 100).toFixed(0)}%"></i></span>${((p.sales30 / ptot) * 100).toFixed(0)}%</td></tr>`).join("");

  const invRow = s.products.map((p) => {
    const r7 = p.units7 / 7, r30 = p.units30 / 30;
    const rate = Math.max(r7, r30);
    const cover = rate > 0 ? p.fulfillable / rate : null;
    const lo = r7 > 0 ? p.fulfillable / r7 : null, hi = r30 > 0 ? p.fulfillable / r30 : null;
    let state = "good", lbl = "OK";
    if (cover === null) { state = ""; lbl = "No sales"; }
    else if (cover < 21) { state = "danger"; lbl = "Reorder now"; }
    else if (cover < 45) { state = "warning"; lbl = "Reorder soon"; }
    else if (cover > 365) { state = ""; lbl = "Overstocked"; }
    const coverTxt = cover === null ? "—" : cover > 365 ? "1+ yr" : lo && hi && Math.abs(lo - hi) > 5 ? `${Math.round(Math.min(lo, hi))}–${Math.round(Math.max(lo, hi))} d` : `${Math.round(cover)} d`;
    return `<tr><td class="t"><span class="title" title="${esc(p.name)}">${esc(p.name)}</span><span class="sub">${esc(p.sku)}</span></td><td class="n">${p.fulfillable}</td><td class="n muted">${p.reserved}</td><td class="n muted">${p.inbound || "—"}</td><td class="n">${r7.toFixed(1)}</td><td class="n">${r30.toFixed(1)}</td><td class="n"><b>${coverTxt}</b></td><td style="padding-left:16px"><span class="chip ${state}">${lbl}</span></td></tr>`;
  }).join("");

  const orow = s.orders.slice(0, 10).map((o) => {
    const t = new Date(o.purchased).toLocaleString("en-US", { timeZone: s.tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    const tot = o.total != null ? money(o.total) : o.status === "Canceled" ? "<span class='muted'>—</span>" : "<span class='muted'>pending</span>";
    return `<tr><td class="mono">${esc(o.id)}</td><td>${t}</td><td>${esc(o.state || "—")}</td><td class="n">${o.items}</td><td class="n">${tot}</td><td style="padding-left:16px">${chip(o.status)}</td></tr>`;
  }).join("");

  const peak30 = l30.reduce((a, r) => (r.sales > a.sales ? r : a), l30[0]);

  return `${head}
<header>
  <div><div class="eyebrow">Amazon.com · Seller Central · FBA</div><h1>My Store daily sales</h1></div>
  <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap">
    <div class="seg" role="group" aria-label="Date range"><button data-range="7" aria-pressed="false">7d</button><button data-range="35" aria-pressed="true">35d</button><button data-range="90" aria-pressed="false">90d</button></div>
    <div class="meta"><span class="dot ${dotCls}" aria-hidden="true"></span>Refreshed ${ageLbl}</div>
  </div>
</header>
${lastError ? `<div class="err">Last refresh failed at ${new Date(lastError.at).toLocaleTimeString("en-US", { timeZone: s.tz })}: ${esc(lastError.message)}. Showing data from ${nowLbl}.</div>` : ""}

<section class="summary" aria-label="Summary">
  <div class="card hero">
    <div><div class="eyebrow">Today so far</div><div class="sub">${fmtDate(today.date, { weekday: "long", month: "short", day: "numeric" })} · as of ${nowLbl} Pacific</div></div>
    <div class="value num">${money(today.sales)}</div>
    <div class="row num"><span><b>${today.orders}</b> orders</span><span><b>${today.units}</b> units</span><span>avg <b>$${Number(today.avg).toFixed(2)}</b></span></div>
    <div><div class="hours" aria-label="Today by hour">${hbars}</div><div class="hours-ax"><span>12 AM</span><span>6 AM</span><span>12 PM</span><span>6 PM</span><span>12 AM</span></div></div>
  </div>
  <div class="card tile"><div class="eyebrow">Yesterday</div><div class="value num">${money(yday.sales)}</div><div class="sub num">${yday.orders} orders · ${yday.units} units</div><div class="delta ${dy.dir}"><b>${dy.txt || "—"}</b> vs last ${weekday}</div></div>
  <div class="card tile"><div class="eyebrow">Last 7 days</div><div class="value num">${money(sum(l7, "sales"))}</div><div class="sub num">${sum(l7, "orders")} orders · ${money(sum(l7, "sales") / 7)}/day</div><div class="delta ${d7.dir}"><b>${d7.txt || "—"}</b> vs prior 7 days</div></div>
  <div class="card tile"><div class="eyebrow">Last 30 days</div><div class="value num">${money(sum(l30, "sales"))}</div><div class="sub num">${sum(l30, "orders")} orders · ${money(sum(l30, "sales") / 30)}/day</div><div class="delta ${d30.dir}"><b>${d30.txt || "—"}</b> vs prior 30 days</div></div>
</section>

<section class="card" aria-label="Daily sales">
  <div class="card-head"><div><h2>Daily sales</h2><div class="sub" id="chart-sub">Ordered product sales. Today is partial.</div></div><div class="sub num">30-day peak ${money(peak30.sales)} on ${fmtDate(peak30.date, { month: "short", day: "numeric" })}</div></div>
  <div class="chart-wrap"><svg class="chart" id="chart" role="img" aria-label="Bar chart of daily sales"></svg><div class="tip" id="tip"></div></div>
  <div class="legend"><span><i></i>Full day</span><span class="p"><i></i>Today, in progress</span></div>
</section>

<section class="card" aria-label="Inventory">
  <div class="card-head"><div><h2>FBA inventory and days of cover</h2><div class="sub">Fulfillable stock divided by the faster of the 7-day and 30-day sales rate. Reorder now under 21 days, soon under 45.</div></div></div>
  <div class="tscroll"><table style="min-width:760px">
    <thead><tr><th>Product</th><th class="n">Fulfillable</th><th class="n">Reserved</th><th class="n">Inbound</th><th class="n">Units/day 7d</th><th class="n">Units/day 30d</th><th class="n">Cover</th><th style="padding-left:16px">Action</th></tr></thead>
    <tbody>${invRow || `<tr><td colspan="8" class="empty">No stocked SKUs found.</td></tr>`}</tbody>
  </table></div>
</section>

<section class="detail" aria-label="Detail">
  <div class="card">
    <div class="card-head"><div><h2>Orders, last 7 days</h2><div class="sub">${s.orders.length} orders · ${fba === s.orders.length ? "all" : fba} Fulfilled by Amazon</div></div></div>
    <div class="status num">
      <div><span class="v">${st.Shipped || 0}</span><span class="l">Shipped</span></div>
      <div><span class="v">${(st.Pending || 0) + (st.Unshipped || 0)}</span><span class="l">Pending</span></div>
      <div><span class="v">${st.Canceled || 0}</span><span class="l">Canceled</span></div>
    </div>
  </div>
  <div class="card">
    <div class="card-head"><div><h2>Product mix</h2><div class="sub">Last 30 days by sales</div></div></div>
    <div class="tscroll"><table><thead><tr><th>Product</th><th class="n">Units</th><th class="n">Sales</th><th class="n">Share</th></tr></thead><tbody>${prow}</tbody></table></div>
  </div>
  <div class="card wide">
    <div class="card-head"><div><h2>Recent orders</h2><div class="sub">Most recent 10 of ${s.orders.length}</div></div></div>
    <div class="tscroll"><table style="min-width:640px"><thead><tr><th>Order</th><th>Placed</th><th>Ship to</th><th class="n">Items</th><th class="n">Total</th><th style="padding-left:16px">Status</th></tr></thead><tbody>${orow}</tbody></table></div>
  </div>
</section>

<footer>
  <span>Source: Selling Partner API · Sales v1, Orders v0, FBA Inventory v1</span>
  <span>Marketplace ${esc(s.marketplace)} · refreshes every 15 minutes</span>
  <span>Snapshot ${fetched.toLocaleString("en-US", { timeZone: s.tz })} Pacific</span>
</footer>
<script>
(function(){
  var DAILY=${JSON.stringify(daily.map((d) => ({ d: d.date, s: d.sales, o: d.orders, u: d.units })))};
  var svg=document.getElementById('chart'), tip=document.getElementById('tip'), W=760, H=220, PL=44, PR=8, PT=16, PB=28;
  function money(n){return n>=1000?'$'+Math.round(n).toLocaleString('en-US'):'$'+n.toFixed(2)}
  function lbl(ymd,o){return new Date(ymd+'T12:00:00Z').toLocaleDateString('en-US',Object.assign({timeZone:'UTC'},o))}
  function draw(n){
    var rows=DAILY.slice(-n), mx=Math.max.apply(null,rows.map(function(r){return r.s}))||1;
    var step=mx<=1000?250:mx<=2500?500:1000, ymax=(Math.floor(mx/step)+1)*step;
    var slot=(W-PL-PR)/rows.length, bw=Math.min(24,slot-2); if(bw<2)bw=Math.max(1,slot*0.7);
    var y=function(v){return PT+(H-PT-PB)*(1-v/ymax)};
    var out='';
    for(var v=0;v<=ymax;v+=step){out+='<line class="grid" x1="'+PL+'" x2="'+(W-PR)+'" y1="'+y(v).toFixed(1)+'" y2="'+y(v).toFixed(1)+'"/><text class="tick" x="'+(PL-8)+'" y="'+(y(v)+4).toFixed(1)+'">$'+v.toLocaleString('en-US')+'</text>'}
    var peak=0; rows.forEach(function(r,i){if(r.s>rows[peak].s)peak=i});
    rows.forEach(function(r,i){
      var x=PL+i*slot+(slot-bw)/2, top=y(r.s), h=(H-PB)-top, rad=Math.min(4,h,bw/2);
      var p='M'+x.toFixed(1)+','+(H-PB)+' V'+(top+rad).toFixed(1)+' Q'+x.toFixed(1)+','+top.toFixed(1)+' '+(x+rad).toFixed(1)+','+top.toFixed(1)+' H'+(x+bw-rad).toFixed(1)+' Q'+(x+bw).toFixed(1)+','+top.toFixed(1)+' '+(x+bw).toFixed(1)+','+(top+rad).toFixed(1)+' V'+(H-PB)+' Z';
      out+='<g class="slot" data-i="'+i+'"><rect class="hit" x="'+(PL+i*slot).toFixed(1)+'" y="'+PT+'" width="'+slot.toFixed(1)+'" height="'+(H-PT-PB)+'"/><path class="bar'+(i===rows.length-1?' partial':'')+'" d="'+p+'"/></g>';
    });
    var px=PL+peak*slot+slot/2; out+='<text class="dl" x="'+px.toFixed(1)+'" y="'+(y(rows[peak].s)-6).toFixed(1)+'">'+money(rows[peak].s)+'</text>';
    var every=n<=14?1:n<=35?7:14, anchor=rows.length-1;
    rows.forEach(function(r,i){var dd=new Date(r.d+'T12:00:00Z'); if(n<=14||(anchor-i)%every===0||(n>14&&dd.getUTCDay()===1&&every===7)){ if(n>14&&every===7&&dd.getUTCDay()!==1)return; out+='<text class="tick x" x="'+(PL+i*slot+slot/2).toFixed(1)+'" y="'+(H-8)+'">'+lbl(r.d,n<=14?{weekday:'short'}:{month:'short',day:'numeric'})+'</text>'}});
    svg.setAttribute('viewBox','0 0 '+W+' '+H); svg.innerHTML=out;
    document.getElementById('chart-sub').textContent='Ordered product sales, last '+n+' days. Today is partial.';
    svg.querySelectorAll('.slot').forEach(function(g){
      g.addEventListener('mouseenter',function(){var i=+g.dataset.i,d=rows[i],r=svg.getBoundingClientRect(),sx=r.width/W,bb=g.querySelector('.bar').getBBox();
        tip.innerHTML='<b>'+money(d.s)+'</b> · '+d.o+' orders · '+d.u+' units<br>'+lbl(d.d,{weekday:'short',month:'short',day:'numeric'});
        tip.style.left=((PL+i*slot+slot/2)*sx)+'px'; tip.style.top=(bb.y*sx)+'px'; tip.style.display='block'});
      g.addEventListener('mouseleave',function(){tip.style.display='none'});
    });
  }
  var btns=document.querySelectorAll('.seg button'), saved=35; try{saved=+localStorage.getItem('range')||35}catch(e){}
  btns.forEach(function(b){b.setAttribute('aria-pressed',String(+b.dataset.range===saved)); b.addEventListener('click',function(){btns.forEach(function(x){x.setAttribute('aria-pressed','false')}); b.setAttribute('aria-pressed','true'); draw(+b.dataset.range); try{localStorage.setItem('range',b.dataset.range)}catch(e){}})});
  draw(saved);
  setTimeout(function(){location.reload()}, 5*60*1000);
})();
</script>
${tail}`;
}
