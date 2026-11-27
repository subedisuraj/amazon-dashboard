// Server-side HTML for the review requests page. Tokens and components follow DESIGN.md.
import { CSS } from "./render.js";
import { reviewStats } from "./reviews.js";

const TZ = process.env.DASHBOARD_TZ || "America/Los_Angeles";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtDate = (ymd, opts) => new Date(ymd + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", ...opts });
const when = (iso) => (iso ? new Date(iso).toLocaleString("en-US", { timeZone: TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—");
const ago = (iso) => {
  if (!iso) return "never";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 1 ? "just now" : m < 90 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

const STATUS = {
  sent: ["good", "Requested"], waiting: ["", "Waiting"], unavailable: ["", "Not offered"],
  refunded: ["warning", "Skipped, refund"], paused: ["warning", "Held"], error: ["danger", "Error"],
};

const REV_CSS = `
.btn{font:inherit;font-size:12px;font-weight:500;padding:6px 12px;border:1px solid var(--border-strong);border-radius:6px;background:var(--surface);color:var(--fg);cursor:pointer;text-decoration:none;display:inline-block}
.btn:hover{background:var(--surface-muted)}
.btn:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
.btn[disabled]{opacity:.5;cursor:default}
.actions{display:flex;gap:8px 12px;align-items:center;flex-wrap:wrap}
.actions form{margin:0}
.rules{font-size:13px;color:var(--fg-2);display:grid;gap:8px;max-width:75ch}
.rules b{color:var(--fg);font-weight:500}
.rules ul{margin:0;padding-left:18px;display:grid;gap:4px}
td.note{color:var(--fg-2);max-width:380px}
.dot.paused{background:var(--warning)}
`;

function chart(days) {
  const W = 760, H = 180, PL = 32, PR = 8, PT = 16, PB = 28;
  const mx = Math.max(1, ...days.map((d) => d.sent));
  const step = mx <= 4 ? 1 : mx <= 10 ? 2 : mx <= 25 ? 5 : mx <= 50 ? 10 : 25;
  const ymax = Math.ceil(mx / step) * step || step;
  const slot = (W - PL - PR) / days.length, bw = Math.min(24, slot - 2);
  const y = (v) => PT + (H - PT - PB) * (1 - v / ymax);
  let out = "";
  for (let v = 0; v <= ymax; v += step) out += `<line class="grid" x1="${PL}" x2="${W - PR}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text class="tick" x="${PL - 8}" y="${(y(v) + 4).toFixed(1)}">${v}</text>`;
  days.forEach((d, i) => {
    const x = PL + i * slot + (slot - bw) / 2, top = y(d.sent), h = H - PB - top, rad = Math.min(4, h);
    const lbl = `${fmtDate(d.date, { weekday: "short", month: "short", day: "numeric" })}: ${d.sent} requested`;
    out += `<g class="slot"><title>${lbl}</title><rect class="hit" x="${(PL + i * slot).toFixed(1)}" y="${PT}" width="${slot.toFixed(1)}" height="${H - PT - PB}"/>`;
    if (d.sent) out += `<path class="bar" d="M${x.toFixed(1)},${H - PB} V${(top + rad).toFixed(1)} Q${x.toFixed(1)},${top.toFixed(1)} ${(x + rad).toFixed(1)},${top.toFixed(1)} H${(x + bw - rad).toFixed(1)} Q${(x + bw).toFixed(1)},${top.toFixed(1)} ${(x + bw).toFixed(1)},${(top + rad).toFixed(1)} V${H - PB} Z"/>`;
    out += `</g>`;
    if (new Date(d.date + "T12:00:00Z").getUTCDay() === 1) out += `<text class="tick x" x="${(PL + i * slot + slot / 2).toFixed(1)}" y="${H - 8}">${fmtDate(d.date, { month: "short", day: "numeric" })}</text>`;
  });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Review requests sent per day, last 30 days">${out}</svg>`;
}

export function renderReviews() {
  const s = reviewStats(TZ);
  const c = s.counts;
  const total = Object.values(c).reduce((a, b) => a + b, 0);
  const closed = (s.settled.sent || 0) + (s.settled.unavailable || 0) + (s.settled.refunded || 0);
  const coverage = closed ? Math.round(((s.settled.sent || 0) / closed) * 100) : null;
  const dotCls = s.lastError ? "err" : s.enabled ? "" : "paused";

  const rows = s.recent.map((o) => {
    const [cls, lbl] = STATUS[o.status] || ["", o.status];
    const age = Math.floor((Date.now() - Date.parse(o.purchase_date)) / 864e5);
    return `<tr><td class="mono">${esc(o.order_id)}</td><td>${when(o.purchase_date)}</td><td class="n">${age} d</td><td style="padding-left:16px"><span class="chip ${cls}">${lbl}</span></td><td class="note">${esc(o.note || "")}</td><td class="muted">${ago(o.sent_at || o.last_checked_at)}</td></tr>`;
  }).join("");

  const empty = `<div class="empty"><b>No orders checked yet</b>The first check starts about 90 seconds after the service starts and takes a few minutes for a month of orders. This page reloads itself.</div>`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>My Store Review Requests</title><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap"><style>${CSS}${REV_CSS}</style></head><body><div class="wrap"><nav class="tabs" aria-label="Pages"><a href="/">Sales</a><a href="/ads">Ad spend</a><a href="/reviews" aria-current="page">Reviews</a></nav>
<header>
  <div><div class="eyebrow">Amazon.com · Request a Review</div><h1>Review requests</h1></div>
  <div class="actions">
    <div class="meta"><span class="dot ${dotCls}" aria-hidden="true"></span>${s.enabled ? "Automation on" : "Automation paused"} · ${s.running ? "checking now" : "checked " + ago(s.lastTick)}</div>
    <form method="post" action="/reviews/run"><button class="btn" type="submit"${s.running ? " disabled" : ""}>Check now</button></form>
    <form method="post" action="/reviews/toggle"><input type="hidden" name="enabled" value="${s.enabled ? "0" : "1"}"><button class="btn" type="submit">${s.enabled ? "Pause sending" : "Resume sending"}</button></form>
  </div>
</header>
${s.lastError ? `<div class="err">Last check failed ${ago(s.lastError.at)}: ${esc(s.lastError.message)}. It retries on the next hourly run.</div>` : ""}
${!s.enabled ? `<div class="err" style="border-color:var(--warning);background:var(--warning-bg);color:var(--warning)">Sending is paused. Eligible orders are held and go out when you resume, as long as Amazon's 30-day window is still open.</div>` : ""}

<section class="summary" aria-label="Summary">
  <div class="card hero">
    <div><div class="eyebrow">Requested, last 30 days</div><div class="sub">Sent by this dashboard</div></div>
    <div class="value num">${s.sent30}</div>
    <div class="row num"><span><b>${s.sent7}</b> in the last 7 days</span>${coverage != null ? `<span><b>${coverage}%</b> of closed orders</span>` : ""}</div>
  </div>
  <div class="card tile"><div class="eyebrow">Waiting on Amazon</div><div class="value num">${c.waiting || 0}</div><div class="sub num">${s.dueNow} due for a check now</div></div>
  <div class="card tile"><div class="eyebrow">Not offered</div><div class="value num">${c.unavailable || 0}</div><div class="sub">Window closed, request never offered</div></div>
  <div class="card tile"><div class="eyebrow">Skipped or held</div><div class="value num">${(c.refunded || 0) + (c.paused || 0) + (c.error || 0)}</div><div class="sub num">${c.refunded || 0} refunded · ${c.paused || 0} held · ${c.error || 0} errors</div></div>
</section>

<section class="card" aria-label="Requests per day">
  <div class="card-head"><div><h2>Requests sent per day</h2><div class="sub">Last 30 days, Pacific time</div></div><div class="sub num">${total} orders tracked</div></div>
  ${chart(s.days)}
</section>

<section class="card" aria-label="Recent activity">
  <div class="card-head"><div><h2>Recent activity</h2><div class="sub">Requested, held and skipped orders first, then the latest checks</div></div></div>
  ${rows ? `<div class="tscroll"><table style="min-width:760px"><thead><tr><th>Order</th><th>Purchased</th><th class="n">Age</th><th style="padding-left:16px">Status</th><th>Detail</th><th>Updated</th></tr></thead><tbody>${rows}</tbody></table></div>` : empty}
</section>

<section class="card" aria-label="How it works">
  <div class="card-head" style="margin-bottom:8px"><h2>How it works</h2></div>
  <div class="rules">
    <div>This sends Amazon's own <b>Request a Review</b> message, the same one as the button in Seller Central. Amazon writes the message and asks for a product review and seller feedback together. Nothing in it can be customized.</div>
    <ul>
      <li>Every hour, newly shipped orders are added and due orders are checked, starting <b>${s.config.minAgeDays} days after purchase</b>.</li>
      <li>A request goes out the moment Amazon offers it, which is <b>5 to 30 days after delivery</b>, once per order.</li>
      <li>Orders with a <b>refund, A-to-z claim or chargeback</b> are skipped. Replacement orders are skipped.</li>
      <li><b>Not offered</b> means Amazon never made the request available before the window closed. That happens when another tool or a manual click already requested it, or the buyer opted out.</li>
    </ul>
  </div>
</section>
<footer><span>Source: Selling Partner API · Solicitations v1, Orders v0, Finances v0</span><span>Checks run every ${s.config.tickMinutes} minutes</span></footer>
<script>setTimeout(function(){location.reload()}, ${s.running ? 20000 : 5 * 60 * 1000});</script>
</div></body></html>`;
}
