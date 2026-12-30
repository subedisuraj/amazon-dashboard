// Reorder rule and the stock page.
// Reorder now: stock lasts fewer than 70 days. That number covers everything, so nothing is added to it.
// Reorder soon: that point is less than two weeks away.
import { BRAND, esc, chip, nf, tip, shell, topBar, shortName, reloadJs, fmtDate } from "./ui.js";

const days = (v, d) => (v != null && v !== "" && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : d);
const SOON_DAYS = 14;
export const REORDER_AT = days(process.env.REORDER_DAYS, 70);

const addDays = (ymd, n) => { const d = new Date(ymd + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

export function stockStatus(p, today) {
  const r7 = p.units7 / 7, r30 = p.units30 / 30, rate = Math.max(r7, r30);
  const onHand = p.fulfillable, coming = p.inbound || 0;
  const bulk = p.awd || 0, bulkComing = p.awdInbound || 0; // Amazon bulk storage (AWD): stored there, and on its way there
  const base = { r7, r30, rate, onHand, coming, bulk, bulkComing };
  if (!rate) return { ...base, cover: null, sellable: null, state: "", label: "No sales", rank: 1e9 };
  const sellable = onHand / rate;            // until the shelf is empty
  const here = (onHand + coming + bulk) / rate;        // without the shipment still on its way to bulk storage
  const cover = (onHand + coming + bulk + bulkComing) / rate;
  const left = cover - REORDER_AT;           // days until the reorder point
  const orderBy = addDays(today, Math.floor(left)), runsOut = addDays(today, Math.floor(cover));
  let state = "good", label = "OK";
  if (left < 0) { state = "danger"; label = "Reorder now"; }
  else if (bulkComing && here < REORDER_AT) { state = "warning"; label = "Ordered"; } // fine once it lands, short until then
  else if (left < SOON_DAYS) { state = "warning"; label = "Reorder soon"; }
  else if (cover > 365) { state = ""; label = "Overstocked"; }
  return { ...base, cover, here, landBy: addDays(today, Math.floor(here)), sellable, left, orderBy, runsOut, state, label, rank: cover };
}
export const coverText = (c) => (c == null ? "No sales" : c > 365 ? "1+ year" : `${Math.floor(c)} day${Math.floor(c) === 1 ? "" : "s"}`);

// Inbound units by stage. "checked" is what sits in shipments Amazon has checked in; everything else inbound counts as created.
export function inboundStages(p, x, shipments = []) {
  const total = x.coming + x.bulkComing;
  const checked = Math.min(total, shipments.filter((s) => s.sku === p.sku && s.stage === "checked").reduce((a, s) => a + s.units - s.received, 0));
  return { total, checked, created: total - checked };
}
// Products that need something first, then by days left.
const order = (a, b) => (/danger|warning/.test(b.x.state) - /danger|warning/.test(a.x.state)) || a.x.rank - b.x.rank;
export const stockItems = (s) => s.products.map((p) => { const x = stockStatus(p, s.today); return { p, x, inb: inboundStages(p, x, s.shipments), hand: x.onHand + x.bulk }; }).sort(order);

const kv = (label, value, why, cls = "") => `<div class="kv"${tip(why)}><span>${label}</span><b class="${cls}">${value}</b></div>`;
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

function shipmentBox(z, x, hand) {
  const checked = z.stage === "checked";
  return `<div class="ship"><b>Shipment to ${esc(z.to)}</b>${kv("Status", `<span class="stage"><i class="${z.stage}"></i>${esc(z.label)}</span>`, checked ? "The shipment has reached Amazon and is checked in, but not all its units are counted as received yet." : "You created this shipment. Amazon has not checked it in yet.", z.stage + "-t")}
${kv("Created", [z.created && fmtDate(z.created), `${nf(z.units)} units`].filter(Boolean).join(", "), "The day you created this shipment, and how many units are in it.")}
${kv("Received by Amazon", `${nf(z.received)} of ${nf(z.units)}`, "Units Amazon has counted and added to your stock. They move from inbound to on hand as they are received.")}
${x.label === "Ordered" && z.to !== "FBA" ? kv("Must be on sale by", fmtDate(x.landBy), `The ${nf(hand)} units on hand run out around this day. If the shipment is not on sale by then, you are out of stock.`, "warning-t") : ""}</div>`;
}

export function renderStock(s, lastError) {
  if (!s) return shell({ title: "Stock", current: "/stock", header: topBar("Stock", "Waiting for Amazon"), body: `<div class="sec empty"><b>Loading stock from Amazon</b>This page reloads itself.</div>`, script: "setTimeout(function(){location.reload()},15000)" });
  const cards = stockItems(s).map(({ p, x, inb, hand }) => {
    const sold = x.rate > 0, far = x.cover > 365, span = Math.max(120, Math.min(365, x.cover || 0)), rate = x.rate.toFixed(1);
    const width = (units) => (sold ? Math.min(100, (units / x.rate / span) * 100) : 0), inDays = (units) => (sold ? coverText(units / x.rate) : "No sales");
    const col = (dot, label, big, sub, cls, why) => `<div${tip(why)}><div class="stage sub"><i class="${dot}"></i>${label}</div><div class="n ${cls}">${big}</div><div class="sub">${sub}</div></div>`;
    const stage = !inb.total ? "" : inb.created ? "created" : "checked", late = Math.ceil(-x.left);
    const stageText = !inb.total ? "" : inb.created && inb.checked ? `${nf(inb.created)} created, ${nf(inb.checked)} checked in` : `${nf(inb.total)} units, ${inb.created ? "created" : "checked in"}`;
    const w1 = width(hand), w2 = Math.min(100 - w1, width(inb.checked)), w3 = Math.min(100 - w1 - w2, width(inb.created));
    const next = !sold || far ? "Not needed" : x.left < 0 ? `Now, ${plural(late, "day")} late` : `By ${fmtDate(x.orderBy)}`;
    return `<section class="sec" id="${esc(p.sku)}"><div class="pair" style="align-items:flex-start"><div><h2>${esc(shortName(p))}</h2><div class="sub">${esc(p.sku)}</div></div>${chip(x.label, x.state)}</div>
<div class="split">${col("hand", "On hand", inDays(hand), `${nf(hand)} units`, "good-t", (sold ? `${nf(hand)} units Amazon has received, divided by ${rate} sold a day.` : `${nf(hand)} units Amazon has received. None sold in 30 days.`) + (x.bulk ? ` ${nf(x.onHand)} can sell now. ${nf(x.bulk)} are in AWD storage and must move to FBA first.` : " All of them can sell now."))}
${col(stage, "Inbound", inb.total ? (sold ? "+" + inDays(inb.total) : nf(inb.total)) : "None", inb.total ? stageText : "Nothing on the way", inb.total ? stage + "-t" : "none", inb.total ? `${nf(inb.total)} units in shipments Amazon has not received yet.${sold ? ` At ${rate} sold a day, they add ${inDays(inb.total)}.` : ""}` : "No shipment is on its way to Amazon.")}</div>
<div class="parts" aria-hidden="true"><i class="hand" style="width:${w1.toFixed(1)}%"></i><i class="checked" style="width:${w2.toFixed(1)}%"></i><i class="created" style="width:${w3.toFixed(1)}%"></i>${sold ? `<s style="left:${((REORDER_AT / span) * 100).toFixed(1)}%"></s>` : ""}</div>
${kv("Total", !sold ? `${nf(hand + inb.total)} units` : far ? "1+ year" : `${coverText(x.cover)}, until ${fmtDate(x.runsOut)}`, `On hand plus inbound: ${nf(hand + inb.total)} units. ${!sold ? "None sold in 30 days." : far ? "More than a year of stock at the current pace." : `At ${rate} sold a day, they run out around ${fmtDate(x.runsOut)}.`}`)}
${kv("Place next order", next, !sold || far ? "There is more stock than you need, so there is nothing to order." : x.left < 0 ? `Total stock is already below your ${REORDER_AT}-day reorder point.` : `The day total stock drops to ${REORDER_AT} days, your reorder point. Order by then.`, sold && x.left < 0 ? "danger-t" : "")}
${(s.shipments || []).filter((z) => z.sku === p.sku).map((z) => shipmentBox(z, x, hand)).join("")}
<details><summary><span${tip(`Average units sold a day. It uses the higher of the last 7 days (${x.r7.toFixed(1)}) and the last 30 days (${x.r30.toFixed(1)}).`)}>${rate} sold a day</span><span class="more"><span class="c">Details</span><span class="o">Hide</span></span></summary>
${kv("Ready to sell at FBA", nf(p.fulfillable), "Units a customer can buy right now.")}${kv("In AWD storage", x.bulk ? nf(x.bulk) : "None", "Units in Amazon bulk storage. They must move to FBA before they can sell.")}${kv("Reserved", nf(p.reserved), "Units held for customer orders or moving between Amazon warehouses. Not counted in on hand.")}${kv("Units a day, last 7", x.r7.toFixed(1), `${nf(p.units7)} units sold in the last 7 days, divided by 7.`)}${kv("Units a day, last 30", x.r30.toFixed(1), `${nf(p.units30)} units sold in the last 30 days, divided by 30.`)}${kv("ASIN", esc(p.asin), "Amazon's product code.")}</details></section>`;
  }).join("");
  return shell({
    title: `${BRAND} stock`, current: "/stock", grid: true,
    css: `.split{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin:12px 0}.split .n{font-size:28px;line-height:1.25;font-weight:600;letter-spacing:-.03em}.split .n.none{color:var(--fg-2)}
.stage{display:inline-flex;align-items:center;gap:6px}.stage i{width:8px;height:8px;border-radius:2px;background:var(--border-strong)}.stage i.hand,.parts .hand{background:var(--good)}.stage i.created,.parts .created{background:#8A6FE8}.stage i.checked,.parts .checked{background:var(--accent)}.created-t,.kv .created-t span{color:#AC98F5}.checked-t,.kv .checked-t span{color:#6DA7EC}
.parts{position:relative;display:flex;height:8px;margin-bottom:12px;border-radius:4px;background:var(--muted)}.parts i{height:100%}.parts i:first-child{border-radius:4px 0 0 4px}.parts i+i:not([style="width:0.0%"]){border-left:2px solid var(--surface)}.parts s{position:absolute;top:-4px;width:2px;height:16px;background:var(--fg)}
.ship{margin:8px 0;padding:8px 12px;border:1px solid var(--border);border-radius:6px}.ship>b{font-weight:600}`,
    header: topBar("Stock", "Most urgent first") + (lastError ? `<div class="err">Last refresh failed. Showing older stock numbers.</div>` : "") + (s.bulkError ? `<div class="err warn">Amazon did not answer for bulk storage or shipments, so those numbers may be out of date.</div>` : ""),
    body: (cards || `<div class="sec empty"><b>No stocked SKUs found</b></div>`) + `<footer class="wide">Green is on hand: received by Amazon, including AWD bulk storage. Purple is a shipment you created that Amazon has not checked in. Blue is checked in at Amazon but not received yet. Reorder now means both together last less than ${REORDER_AT} days. Ordered means you are covered, but only once the shipment arrives. Reorder soon means that point is under ${SOON_DAYS} days away. The line on each bar marks the reorder point.</footer>`,
    script: reloadJs(5 * 60 * 1000),
  });
}
