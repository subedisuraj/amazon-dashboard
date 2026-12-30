// Server-side HTML for the review requests page. Layout and tokens come from ui.js.
import { BRAND, esc, fmtDate, ago, chip, tip, shell, backBar, reloadJs } from "./ui.js";
import { reviewStats } from "./reviews.js";

const TZ = process.env.DASHBOARD_TZ || "America/Los_Angeles";
const day = (iso) => new Date(iso).toLocaleDateString("en-US", { timeZone: TZ, month: "short", day: "numeric" });
const WHY = {
  sent: "Amazon sent this customer a review request.", waiting: "Not eligible yet. The app keeps checking until Amazon allows the request.", unavailable: "Amazon did not allow a review request for this order.",
  refunded: "Skipped because the order had a refund, claim or chargeback.", paused: "Held because sending was paused.", error: "The last try failed.",
};
const STATUS = {
  sent: ["good", "Requested"], waiting: ["", "Waiting"], unavailable: ["", "Not offered"],
  refunded: ["warning", "Skipped, refund"], paused: ["warning", "Held"], error: ["danger", "Error"],
};

export function renderReviews() {
  const s = reviewStats(TZ), c = s.counts;
  const total = Object.values(c).reduce((a, b) => a + b, 0);
  const closed = (s.settled.sent || 0) + (s.settled.unavailable || 0) + (s.settled.refunded || 0);
  const mx = Math.max(1, ...s.days.map((d) => d.sent));
  const bars = s.days.map((d) => `<div title="${fmtDate(d.date)}: ${d.sent} requested">${d.sent ? `<i class="top" style="height:${((d.sent / mx) * 96).toFixed(1)}%"></i>` : ""}</div>`).join("");
  const rows = s.recent.map((o) => {
    const [kind, label] = STATUS[o.status] || ["", o.status];
    return `<div class="row"${tip(WHY[o.status] || label)}><div class="l"><b>${esc(o.order_id)}</b><div class="sub">Bought ${day(o.purchase_date)}, ${o.sent_at ? "sent" : "checked"} ${ago(o.sent_at || o.last_checked_at)}</div>${o.note ? `<div class="sub">${esc(o.note)}</div>` : ""}</div>${chip(label, kind)}</div>`;
  }).join("");
  const count = (v, label, why, sub) => `<div${tip(why)}><b>${v}</b><span class="sub">${label}${sub ? "<br>" + sub : ""}</span></div>`;

  return shell({
    title: `${BRAND} review requests`, current: "/", grid: true,
    header: backBar("/", "Review requests", `${total} orders tracked`)
      + (s.lastError ? `<div class="err">Last check failed ${ago(s.lastError.at)}: ${esc(s.lastError.message)}. It retries on the next hourly run.</div>` : "")
      + (!s.enabled ? `<div class="err warn">Sending is paused. Eligible orders are held and go out when you resume, as long as Amazon's 30-day window is still open.</div>` : ""),
    css: `.auto{display:flex;align-items:center;justify-content:space-between;gap:12px}form{margin:0}.switch{display:flex;align-items:center;width:56px;height:44px;padding:0;border:0;background:none;cursor:pointer}.switch span{display:flex;width:56px;height:32px;padding:3px;border-radius:16px;background:var(--border-strong)}.switch i{width:26px;height:26px;border-radius:50%;background:#fff}.switch[aria-checked="true"] span{justify-content:flex-end;background:var(--accent)}
.three{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:20px}.three b{display:block;font-size:24px;font-weight:600;letter-spacing:-.02em}.three span{display:block;line-height:1.3}.sec .bars{height:88px;margin-top:20px}.rules{display:grid;gap:8px;margin:0 0 8px;padding-left:18px;color:var(--fg-2)}`,
    body: `<section class="sec"><div class="auto"><div><h2>${s.enabled ? "Sending automatically" : "Paused"}</h2><div class="sub"><span class="dot ${s.lastError ? "err" : s.enabled ? "" : "paused"}" style="display:inline-block;margin-right:6px" aria-hidden="true"></span>${s.running ? "Checking now" : "Checked " + ago(s.lastTick)}</div></div>
<form method="post" action="/reviews/toggle"><input type="hidden" name="enabled" value="${s.enabled ? "0" : "1"}"><button class="switch" type="submit" role="switch" aria-checked="${s.enabled}" aria-label="Send review requests automatically"><span><i></i></span></button></form></div>
<form method="post" action="/reviews/run" style="margin-top:16px"><button class="btn full" type="submit"${s.running ? " disabled" : ""}>${s.running ? "Checking now" : "Check for due orders now"}</button></form></section>
<section class="sec"><div class="sub">Requested, last 30 days</div><div class="big"${tip("Review requests Amazon sent to your customers in the last 30 days. Each order gets one at most.")}>${s.sent30}</div><div class="sub"${tip("Requests sent in the last 7 days, and the share of finished orders that got one.")}>${s.sent7} in the last 7 days${closed ? `, ${Math.round(((s.settled.sent || 0) / closed) * 100)}% of closed orders` : ""}</div>
<div class="bars static"${tip(`Requests sent each day. The busiest day had ${mx}.`)} role="img" aria-label="Requests sent per day, last 30 days">${bars}</div><div class="axis"><span>${fmtDate(s.days[0].date)}</span><span>Today</span></div>
<div class="three">${count(c.waiting || 0, "Waiting on Amazon", "Orders that are not eligible yet. The app keeps checking them.", s.dueNow ? s.dueNow + " due now" : "")}${count(c.unavailable || 0, "Not offered", "Orders where Amazon did not allow a review request.")}${count((c.refunded || 0) + (c.paused || 0) + (c.error || 0), "Skipped or held", "Orders with a refund or claim, orders held while sending was paused, and failed tries.", [c.paused && c.paused + " held", c.error && c.error + " errors"].filter(Boolean).join(", "))}</div></section>
<section class="sec wide"><div class="sec-h"><h2>Recent activity</h2></div>${rows || `<div class="empty"><b>No orders checked yet</b>The first check starts about 90 seconds after the service starts.</div>`}</section>
<section class="sec wide"><details><summary>How it works<span class="more"><span class="c">Show</span><span class="o">Hide</span></span></summary><p class="sub" style="margin-bottom:12px">This sends Amazon's own Request a Review message, the same one as the button in Seller Central. The wording can't be changed.</p><ul class="rules">
<li>Orders are checked every ${s.config.tickMinutes} minutes, starting ${s.config.minAgeDays} days after purchase.</li><li>A request goes out once per order, as soon as Amazon offers it: 5 to 30 days after delivery.</li><li>Orders with a refund, claim or chargeback are skipped. So are replacements.</li><li>Not offered means the window closed first. Another tool may have asked already, or the buyer opted out.</li></ul></details></section>`,
    script: reloadJs(s.running ? 20000 : 5 * 60 * 1000),
  });
}
