// Shared page shell, styles and helpers. Mobile first: the base rules are the phone layout, min-width rules widen it.
// Tokens follow ../DESIGN.md. Dark is the only theme.
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const money = (x) => (x == null ? "—" : Math.abs(x) >= 1000 ? "$" + Math.round(x).toLocaleString("en-US") : "$" + Number(x).toFixed(2));
export const int = (x) => Math.round(x || 0).toLocaleString("en-US");
export const pct = (x, d = 1) => (x == null || !isFinite(x) ? "—" : x.toFixed(d) + "%");
export const sum = (rows, k) => rows.reduce((a, r) => a + (r[k] || 0), 0);
export const fmtDate = (ymd, opts = { month: "short", day: "numeric" }) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", ...opts });
export const ago = (iso) => {
  if (!iso) return "never";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 1 ? "just now" : m < 90 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
// Safe to embed inside a <script> tag.
export const json = (o) => JSON.stringify(o).replace(/</g, "\\u003c");

// Amazon titles are too long for a phone row. Unknown SKUs fall back to the start of the title.
const SHORT = [[/^LAMP3/, "Desk lamp, 3-slot"], [/^LAMP2/, "Desk lamp, 2-slot"], [/^LAMP1/, "Desk lamp, 1-slot"], [/^CABLE\d*-B/, "Cable organizer, black"], [/^CABLE\d*-O/, "Cable organizer, orange"], [/^ARM/, "Monitor arm"]];
export const shortName = (p) => SHORT.find(([re]) => re.test(p.sku || ""))?.[1] || String(p.name || p.sku || p.asin).slice(0, 48);

// Press and hold (or Enter on a keyboard) shows this text. A normal tap keeps doing what it did before.
export const tip = (text) => ` data-tip="${esc(text)}" tabindex="0"`;
export const nf = (v) => Number(v || 0).toLocaleString("en-US");
export const signed = (v) => { const r = Math.round(v); return (r < 0 ? "-$" : "$") + Math.abs(r).toLocaleString("en-US"); };
export const chip = (label, kind = "") => `<span class="chip ${kind}">${esc(label)}</span>`;
export const chev = `<svg class="chev" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3l5 5-5 5"/></svg>`;
export const seg = (label, inner, id = "") => `<div class="seg" role="group" aria-label="${label}"${id ? ` id="${id}"` : ""}>${inner}</div>`;

export const CSS = `
:root{color-scheme:dark;--bg:#141413;--surface:#1C1C1B;--muted:#2A2A28;--border:#2E2E2C;--border-strong:#4A4A47;--fg:#F0EFEC;--fg-2:#A6A59E;--accent:#3987E5;--accent-2:#8DB8EA;--good:#3FBF3F;--good-bg:#17301A;--warning:#FAB219;--warning-bg:#3A2E10;--danger:#F07F7F;--danger-bg:#3A1A1A;--font:Inter,system-ui,-apple-system,sans-serif}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;scroll-padding-top:72px}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 var(--font);font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased;padding-bottom:calc(64px + env(safe-area-inset-bottom))}
button,select,input{font:inherit;color:inherit}
a{color:inherit}h1,h2,p{margin:0}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.sub{font-size:13px;color:var(--fg-2)}.eyebrow{font-size:13px;color:var(--fg-2)}
.good-t{color:var(--good)}.warning-t{color:var(--warning)}.danger-t{color:var(--danger)}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
nav.main{position:fixed;inset:auto 0 0;z-index:5;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));background:var(--surface);border-top:1px solid var(--border);padding-bottom:env(safe-area-inset-bottom)}
nav.main a{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;height:63px;font-size:12px;font-weight:500;color:var(--fg-2);text-decoration:none}
nav.main svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linejoin:round;stroke-linecap:round}
nav.main a[aria-current]{color:var(--fg);font-weight:600}nav.main a[aria-current] svg{stroke:var(--accent)}
nav.main a:focus-visible{outline-offset:-3px}
header.top{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:20px 20px 12px}
header.top.sub-page{justify-content:flex-start;gap:4px;padding:12px 20px 8px 8px}
h1{font-size:20px;font-weight:600;letter-spacing:-.02em}
h2{font-size:16px;font-weight:600;letter-spacing:-.01em}
.back{display:flex;align-items:center;justify-content:center;width:44px;height:44px;flex:none}
.back svg,.chev{fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.chev{flex:none;color:var(--fg-2)}
.meta{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--fg-2);text-align:right}
.dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--good)}.dot.stale,.dot.paused{background:var(--warning)}.dot.err{background:var(--danger)}
main{display:block}
.sec{background:var(--surface);border:solid var(--border);border-width:1px 0;margin-bottom:12px;padding:16px 20px;min-width:0}
.plain{padding:8px 20px 24px}
.sec-h{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:12px}
.row{display:flex;align-items:center;gap:12px;min-height:60px;padding:8px 0;border-top:1px solid var(--border);text-decoration:none}
.row>.l{flex:1;min-width:0}.row .r{text-align:right;flex:none}
.row b{font-weight:600}.row .v{font-size:18px;font-weight:600;letter-spacing:-.02em}
.sec>.row:last-child{margin-bottom:-8px}.sec>.row:only-child{border-top:0;margin:-12px 0}
.chip{flex:none;font-size:12px;font-weight:600;padding:3px 8px;border-radius:6px;background:var(--muted);color:var(--fg-2);white-space:nowrap}
.chip.good{background:var(--good-bg);color:var(--good)}.chip.warning{background:var(--warning-bg);color:var(--warning)}.chip.danger{background:var(--danger-bg);color:var(--danger)}
.hero{font-size:56px;line-height:1;font-weight:600;letter-spacing:-.04em}
.big{font-size:48px;line-height:1.05;font-weight:600;letter-spacing:-.04em}
.track{position:relative;height:8px;border-radius:4px;background:var(--muted)}
.track i{display:block;height:100%;border-radius:4px;background:var(--accent);max-width:100%}
.track i.good{background:var(--good)}.track i.warning{background:var(--warning)}.track i.danger{background:var(--danger)}.track i.idle{background:var(--border-strong)}
.track s{position:absolute;top:-4px;width:2px;height:16px;background:var(--fg)}
.pair{display:flex;justify-content:space-between;gap:12px}
.seg{display:flex;border:1px solid var(--border);border-radius:6px;overflow:hidden;background:var(--surface)}
.seg button,.seg a{flex:1;display:flex;align-items:center;justify-content:center;min-width:44px;height:44px;padding:0 10px;border:0;background:none;font-size:13px;font-weight:600;color:var(--fg-2);text-decoration:none;white-space:nowrap;cursor:pointer}
.seg [aria-pressed="true"],.seg [aria-current]{background:var(--fg);color:var(--bg)}
.seg :focus-visible{outline-offset:-4px}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 16px;border:1px solid var(--border-strong);border-radius:6px;background:var(--surface);font-weight:600;text-decoration:none;cursor:pointer;white-space:nowrap}
.btn[disabled]{opacity:.55;cursor:default}.btn.primary{background:var(--fg);color:var(--bg);border-color:var(--fg)}.btn.full{width:100%}
.fld{height:44px;min-width:0;padding:0 12px;border:1px solid var(--border-strong);border-radius:6px;background-color:var(--surface);font-size:16px}
div.err{margin:0 20px 12px;padding:12px 16px;border:1px solid var(--danger);border-radius:8px;background:var(--danger-bg);color:var(--danger);font-size:13px;overflow-wrap:anywhere}
div.err.warn{border-color:var(--warning);background:var(--warning-bg);color:var(--warning)}
.empty{padding:40px 20px;text-align:center;color:var(--fg-2)}.empty b{display:block;color:var(--fg);font-weight:600;margin-bottom:4px}
.read{display:flex;align-items:center;justify-content:space-between;margin:12px -12px 8px;text-align:center}
.read button{width:44px;height:44px;flex:none;border:0;background:none;cursor:pointer}
.read button svg{fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;vertical-align:middle}
.read b{display:block;font-size:20px;font-weight:600;letter-spacing:-.02em}
.plot{display:flex}.scale{position:relative;flex:none;width:36px;font-size:12px;color:var(--fg-2)}.scale:empty{display:none}.scale span{position:absolute;left:0;transform:translateY(50%)}
.bars{position:relative;flex:1;min-width:0;display:flex;align-items:flex-end;height:160px;border-bottom:1px solid var(--border-strong);touch-action:pan-y;cursor:pointer}
.bars u{position:absolute;left:0;right:0;height:1px;background:var(--border)}
.bars>div{position:relative;flex:1;min-width:0;height:100%;display:flex;flex-direction:column;justify-content:flex-end;align-items:center}
.bars i{flex:none;display:block;width:78%;max-width:28px;background:var(--accent);opacity:.5}.bars .on i,.bars.static i{opacity:1}.bars i.top{border-radius:3px 3px 0 0}.bars i.b2{background:var(--accent-2)}.bars i.b3{background:var(--fg-2)}
.bars b{flex:none;height:17px;font-size:13px;line-height:15px;font-weight:600;white-space:nowrap;color:var(--fg-2)}.bars.dense b{font-size:11px}.bars .on b{color:var(--fg)}.bars b.l{align-self:flex-start}.bars b.r{align-self:flex-end}
.bars.static{cursor:default}
[data-tip]{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}
#tip{position:absolute;z-index:20;width:280px;padding:12px;border:1px solid var(--border-strong);border-radius:8px;background:var(--muted);line-height:1.45;pointer-events:none;overflow-wrap:anywhere}
.axis{display:flex;justify-content:space-between;padding-top:6px;font-size:12px;color:var(--fg-2)}
.foot{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 16px;margin-top:12px;padding-top:12px;border-top:1px solid var(--border);font-size:13px;color:var(--fg-2)}.foot b{color:var(--fg);font-weight:600}
details>summary{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px;cursor:pointer;list-style:none;font-weight:500}
summary::-webkit-details-marker{display:none}
summary .more{font-size:13px;font-weight:600;color:var(--accent-2)}details[open]>summary .more .c,details:not([open])>summary .more .o{display:none}
.kv{display:flex;justify-content:space-between;align-items:center;gap:12px;min-height:36px}.kv span{color:var(--fg-2)}.kv b{font-weight:500}
.cells{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:20px}
.cells>div{padding:12px 0;border-top:1px solid var(--border)}.cells b{display:block;font-size:20px;font-weight:600;letter-spacing:-.02em}
dialog{position:fixed;inset:auto 0 0;width:100%;max-width:none;max-height:88dvh;margin:0;overflow:auto;padding:20px 20px calc(24px + env(safe-area-inset-bottom));border:solid var(--border-strong);border-width:1px 0 0;border-radius:8px 8px 0 0;background:var(--surface);color:var(--fg)}
dialog::backdrop{background:rgba(0,0,0,.6)}
dialog h2{font-size:18px;line-height:1.3;overflow-wrap:anywhere}
.form{display:grid;gap:16px;margin-top:16px}.form label{display:grid;gap:6px;font-size:13px;font-weight:500}.form .two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.form .fld{width:100%}
footer{padding:4px 20px 24px;font-size:13px;color:var(--fg-2)}
@media(min-width:900px){
body{padding:0 0 48px}html{scroll-padding-top:0}
nav.main{position:static;display:flex;gap:4px;padding:0 max(24px,calc(50vw - 536px))}
nav.main a{flex-direction:row;height:52px;padding:0 14px;font-size:14px;border-bottom:2px solid transparent}nav.main a[aria-current]{border-bottom-color:var(--accent)}nav.main svg{display:none}
.page{max-width:1120px;margin:0 auto;padding:0 24px}
header.top{padding:28px 0 16px}header.top.sub-page{padding:20px 0 12px;margin-left:-12px}h1{font-size:24px}
main.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;align-items:start}.wide{grid-column:1/-1}
.sec{border-width:1px;border-radius:8px;margin:0;padding:20px}main:not(.grid)>.sec{margin-bottom:16px}
.plain{padding:8px 0}div.err{margin:0 0 16px}
.bars{height:220px}.bars i{max-width:40px}
.cells.six{grid-template-columns:repeat(3,minmax(0,1fr))}
dialog{inset:0;margin:auto;width:440px;height:fit-content;border-width:1px;border-radius:8px;padding:24px}
footer{padding:16px 0}
}
@media(hover:hover){nav.main a:hover{color:var(--fg)}.btn:not(.primary):not([disabled]):hover{background:var(--muted)}}
`;

const ICONS = {
  "/": '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  "/ads": '<path d="M3 11v3l4 1v4h3v-3l9 3V6l-9 3H5a2 2 0 0 0-2 2z"/>',
  "/stock": '<path d="M3 8l9-5 9 5v9l-9 5-9-5zM3 8l9 5 9-5M12 13v9"/>',
  "/profit": '<path d="M12 2.500v19M16.500 6.500c-.8-1.300-2.400-2-4.500-2-2.600 0-4.500 1.200-4.500 3.300 0 4.700 9.500 2.500 9.500 7.400 0 2.200-2 3.800-5 3.800-2.400 0-4.300-.9-5-2.500"/>',
  "/chat": '<path d="M4 5h16v11H10l-5 4v-4H4z"/>',
};
const NAV = [["/", "Today"], ["/ads", "Ads"], ["/profit", "Profit"], ["/stock", "Stock"], ["/chat", "Chat"]];

// Tooltips by press and hold. Inside a dialog the box is added to the dialog, or it would sit behind it.
const TIP_JS = `(function(){
  var timer=null,box=null,held=false,sx=0,sy=0;
  function stop(){clearTimeout(timer);timer=null}
  function hide(){if(box){box.remove();box=null}}
  function show(el){
    hide(); var d=el.closest('dialog'),r=el.getBoundingClientRect(),w=document.documentElement.clientWidth;
    box=document.createElement('div'); box.id='tip'; box.setAttribute('role','tooltip'); box.textContent=el.dataset.tip; (d||document.body).appendChild(box);
    var dr=d?d.getBoundingClientRect():{left:0,top:0},ox=d?-dr.left+d.scrollLeft:scrollX,oy=d?-dr.top+d.scrollTop:scrollY,h=box.offsetHeight,up=r.top>h+16;
    if(!up&&r.bottom+h+8>innerHeight-64)up=r.top>innerHeight/2;
    box.style.left=(Math.max(16,Math.min(r.left,w-296))+ox)+'px'; box.style.top=(Math.max(8,up?r.top-h-8:Math.min(r.bottom+8,innerHeight-h-72))+oy)+'px';
  }
  function on(n,f){document.addEventListener(n,f,true)}
  on('pointerdown',function(e){held=false;stop();hide();var el=e.target.closest&&e.target.closest('[data-tip]');if(!el||e.button)return;sx=e.clientX;sy=e.clientY;timer=setTimeout(function(){timer=null;held=true;show(el)},450)});
  on('pointermove',function(e){if(timer&&Math.hypot(e.clientX-sx,e.clientY-sy)>10)stop()});
  on('pointerup',stop); on('pointercancel',stop);
  on('click',function(e){if(held){e.preventDefault();e.stopPropagation();held=false}});
  on('contextmenu',function(e){if(e.target.closest&&e.target.closest('[data-tip]')&&(held||timer))e.preventDefault()});
  on('dragstart',function(e){if(e.target.closest&&e.target.closest('[data-tip]'))e.preventDefault()});
  on('scroll',function(){stop();hide()});
  on('keydown',function(e){if(e.key==='Escape')hide();else if(e.key==='Enter'&&e.target.dataset&&e.target.dataset.tip&&!/^(A|BUTTON|SUMMARY)$/.test(e.target.tagName))show(e.target)});
})();`;

export function shell({ title, current, header, body, css = "", script = "", grid = false }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#141413"><meta name="color-scheme" content="dark"><title>${esc(title)}</title><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap" media="print" onload="this.media='all'"><style>${CSS}${css}</style></head><body>
<nav class="main" aria-label="Main">${NAV.map(([h, l]) => `<a href="${h}"${h === current ? ' aria-current="page"' : ""}><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[h]}</svg>${l}</a>`).join("")}</nav>
<div class="page">${header}
<main${grid ? ' class="grid"' : ""}>${body}</main></div>
<script>${TIP_JS}${script}</script></body></html>`;
}
export const topBar = (title, sub, right = "") => `<header class="top"><div><h1>${title}</h1><div class="sub">${sub}</div></div>${right}</header>`;
export const backBar = (href, title, sub) => `<header class="top sub-page"><a class="back" href="${esc(href)}" aria-label="Back"><svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M12 4l-6 6 6 6"/></svg></a><div><h1>${title}</h1><div class="sub">${sub}</div></div></header>`;

// Bar chart read by dragging across it or stepping with the arrows; there is no hover on a phone.
const arrow = (d) => `<svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><path d="${d}"/></svg>`;
export const chartHtml = (label) => `<div class="read"><button type="button" id="prev" aria-label="Previous day">${arrow("M10 3L5 8l5 5")}</button><div id="read" data-tip="" tabindex="0" aria-live="polite"><b id="sel-v"></b><span class="sub" id="sel-t"></span></div><button type="button" id="next" aria-label="Next day">${arrow("M6 3l5 5-5 5")}</button></div>
<div class="plot"><div class="scale" id="scale" aria-hidden="true"></div><div class="bars" id="bars" data-tip="" role="img" aria-label="${label}. Use the previous and next buttons to read each day."></div></div><div class="axis"><span id="ax0"></span><span id="ax1"></span><span id="ax2"></span></div>`;
// drawChart(rows, stacks, read, dollars): stacks(row) returns values bottom to top as [value, class]; read(row, isToday) returns [headline, detail].
// Up to 15 bars each carry their number. Longer ranges get a scale and a number on the highest day only.
export const CHART_JS = `
function money(n){return n>=1000?'$'+Math.round(n).toLocaleString('en-US'):'$'+n.toFixed(2)}
function lbl(ymd,o){return new Date(ymd+'T12:00:00Z').toLocaleDateString('en-US',Object.assign({timeZone:'UTC'},o||{month:'short',day:'numeric'}))}
var $=function(id){return document.getElementById(id)}, cur=null;
function drawChart(rows,stacks,read,dollars,today){
  var el=$('bars'), n=rows.length; if(!el||!n)return;
  var tot=rows.map(function(r){return stacks(r).reduce(function(a,s){return a+s[0]},0)}), mx=Math.max.apply(null,[1].concat(tot)), wide=n>15, pk=tot.indexOf(Math.max.apply(null,tot)), d=dollars?'$':'';
  var step=[1,2,5,10,20,50,100,200,250,500,1000,2000,5000].find(function(x){return mx/x<=4})||10000, top=wide?Math.ceil(mx/step)*step:mx;
  function y(v){return (v/top*88).toFixed(1)+'%'} function sh(v){return v>=1000?(v/1000).toFixed(1).replace('.0','')+'k':String(Math.round(v))}
  var lines='',marks=''; if(wide)for(var t=step;t<=top;t+=step){lines+='<u style="bottom:'+y(t)+'"></u>';marks+='<span style="bottom:'+y(t)+'">'+d+sh(t)+'</span>'}
  $('scale').innerHTML=marks; el.classList.toggle('dense',n>8&&!wide);
  el.innerHTML=lines+rows.map(function(r,i){var s=stacks(r).filter(function(s){return s[0]>0}).reverse();
    return '<div>'+(!wide||i===pk?'<b class="'+(wide&&i<n*.06?'l':wide&&i>n*.94?'r':'')+'">'+(n>8&&!wide?'':d)+sh(tot[i])+'</b>':'')+s.map(function(s,k){return '<i class="'+s[1]+(k?'':' top')+'" style="height:'+y(s[0])+'"></i>'}).join('')+'</div>'}).join('');
  var bars=el.querySelectorAll('div');
  function isToday(i){return i===n-1&&(!today||rows[i].d===today)}
  $('ax0').textContent=lbl(rows[0].d); $('ax1').textContent=n>2?lbl(rows[Math.floor((n-1)/2)].d):''; $('ax2').textContent=isToday(n-1)?'Today':lbl(rows[n-1].d);
  cur={i:n-1,n:n,show:function(i){i=Math.max(0,Math.min(n-1,i)); bars[this.i].className=''; this.i=i; bars[i].className='on'; var t=read(rows[i],isToday(i)); $('sel-v').textContent=t[0]; $('sel-t').textContent=t[1]; el.dataset.tip=$('read').dataset.tip=t[0]+'. '+t[1]+'.'; $('prev').disabled=i===0; $('next').disabled=i===n-1}};
  cur.show(n-1);
}
(function(){var el=$('bars'); if(!el)return;
  function at(e){if(!cur)return; if(e.type==='pointermove'&&e.pointerType==='mouse'&&!e.buttons&&!matchMedia('(hover:hover)').matches)return; var b=el.getBoundingClientRect(); cur.show(Math.floor((e.clientX-b.left)/b.width*cur.n))}
  el.addEventListener('pointerdown',at); el.addEventListener('pointermove',at);
  $('prev').onclick=function(){cur&&cur.show(cur.i-1)}; $('next').onclick=function(){cur&&cur.show(cur.i+1)};
})();
`;
// Reload for fresh data, but never under an open sheet or a half-typed search.
export const reloadJs = (ms) => `(function r(){setTimeout(function(){var a=document.activeElement; if(document.querySelector('dialog[open]')||(a&&/INPUT|SELECT/.test(a.tagName)))return r(); location.reload()},${ms})})();`;
