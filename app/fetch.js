// Pulls everything the dashboard needs from SP-API into one snapshot object.
import { get, sleep } from "./spapi.js";

const MKT = process.env.SP_API_MARKETPLACE_ID || "ATVPDKIKX0DER";
const TZ = process.env.DASHBOARD_TZ || "America/Los_Angeles";
const DAYS = 90;
// SKUs that are one product for the chart's product picker. Unmatched live SKUs get their own entry.
const PRODUCT_GROUPS = [
  { id: "desk-lamp", label: "Desk lamp", match: /^LAMP/ },
  { id: "monitor-arm", label: "Monitor arm", match: /^ARM/ },
  { id: "cable-organizer", label: "Cable organizer", match: /^CABLE/ },
];

// Date math in the marketplace time zone. Amazon wants an explicit offset in the interval.
function tzOffset(date) {
  const s = new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "longOffset" })
    .formatToParts(date).find((p) => p.type === "timeZoneName").value; // "GMT-07:00"
  const m = s.match(/([+-])(\d{2}):(\d{2})/);
  return m ? `${m[1]}${m[2]}:${m[3]}` : "+00:00";
}
function localDate(date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}
function addDays(ymd, n) {
  const d = new Date(ymd + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function interval(startYmd, endYmd) {
  const off = tzOffset(new Date());
  return `${startYmd}T00:00:00${off}--${endYmd}T00:00:00${off}`;
}

async function orderMetrics(q) {
  const r = await get("/sales/v1/orderMetrics", { marketplaceIds: MKT, ...q });
  return r.payload || [];
}

// Amazon bulk storage (AWD). Units moving from AWD to FBA already show as FBA inbound, so only stored and arriving units count here.
async function awdStock() {
  const out = {};
  let q = { details: "SHOW", maxResults: 200 };
  for (let page = 0; page < 10; page++) {
    const r = await get("/awd/2024-05-09/inventory", q);
    for (const x of r.inventory || []) out[x.sku] = { awd: x.totalOnhandQuantity || 0, awdInbound: x.totalInboundQuantity || 0 };
    if (!r.nextToken) break;
    q = { ...q, nextToken: r.nextToken };
    await sleep(1000);
  }
  return out;
}

// Open shipments to AWD and FBA. stage: "created" until Amazon checks the shipment in, then "checked".
const STAGES = {
  CREATED: ["created", "Created"], WORKING: ["created", "Created"], READY_TO_SHIP: ["created", "Created"],
  SHIPPED: ["created", "On the way"], IN_TRANSIT: ["created", "On the way"], DELIVERED: ["created", "Delivered"],
  CHECKED_IN: ["checked", "Checked in"], RECEIVING: ["checked", "Receiving"],
};
const qty = (x) => x?.quantity || 0;
async function openShipments() {
  const out = [];
  let q = { sortBy: "CREATED_AT", sortOrder: "DESCENDING", maxResults: 25 };
  for (let page = 0; page < 4; page++) {
    const r = await get("/awd/2024-05-09/inboundShipments", q);
    for (const s of r.shipments || []) {
      const st = STAGES[s.shipmentStatus];
      if (!st) continue;
      const d = await get(`/awd/2024-05-09/inboundShipments/${s.shipmentId}`, { skuQuantities: "SHOW" });
      await sleep(600);
      // AWD counts in cases, so convert to units with the case size of each SKU.
      const perCase = {};
      for (const c of d.shipmentContainerQuantities || []) for (const p of c.distributionPackage?.contents?.products || []) perCase[p.sku] = p.quantity;
      for (const x of d.shipmentSkuQuantities || []) {
        const m = x.expectedQuantity?.unitOfMeasurement === "CASES" ? perCase[x.sku] || 1 : 1;
        out.push({ id: s.shipmentId, to: "AWD storage", sku: x.sku, created: s.createdAt.slice(0, 10), units: qty(x.expectedQuantity) * m, received: qty(x.receivedQuantity) * m, stage: st[0], label: st[1] });
      }
    }
    if (!r.nextToken) break;
    q = { ...q, nextToken: r.nextToken };
    await sleep(1000);
  }
  let fq = { QueryType: "SHIPMENT", MarketplaceId: MKT, ShipmentStatusList: "WORKING,READY_TO_SHIP,SHIPPED,IN_TRANSIT,DELIVERED,CHECKED_IN,RECEIVING" };
  for (let page = 0; page < 5; page++) {
    const p = (await get("/fba/inbound/v0/shipments", fq)).payload || {};
    for (const s of p.ShipmentData || []) {
      const st = STAGES[s.ShipmentStatus];
      if (!st) continue;
      const items = (await get(`/fba/inbound/v0/shipments/${s.ShipmentId}/items`, { MarketplaceId: MKT })).payload?.ItemData || [];
      await sleep(600);
      const m = String(s.ShipmentName || "").match(/\((\d+)\/(\d+)\/(\d{4})/); // the API has no created date; Amazon puts it in the default name
      const created = m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : null;
      for (const x of items) out.push({ id: s.ShipmentId, to: "FBA", sku: x.SellerSKU, created, units: x.QuantityShipped || 0, received: x.QuantityReceived || 0, stage: st[0], label: st[1] });
    }
    if (!p.NextToken) break;
    fq = { QueryType: "NEXT_TOKEN", MarketplaceId: MKT, NextToken: p.NextToken };
    await sleep(1000);
  }
  return out.filter((x) => x.units > x.received);
}

// prev: the last good snapshot. AWD and shipments fall back to it, so a problem there never blocks fresh sales numbers.
export async function fetchSnapshot(prev = null) {
  const now = new Date();
  const today = localDate(now);
  const tomorrow = addDays(today, 1);

  // 1. Daily series, DAYS days + today (partial)
  const daily = (await orderMetrics({ interval: interval(addDays(today, -DAYS), tomorrow), granularity: "Day", granularityTimeZone: TZ }))
    .map((d) => ({ date: d.interval.slice(0, 10), sales: d.totalSales.amount, orders: d.orderCount, units: d.unitCount, avg: d.averageUnitPrice.amount }));
  await sleep(1200);

  // 2. Hourly, today
  const hourly = (await orderMetrics({ interval: interval(today, tomorrow), granularity: "Hour", granularityTimeZone: TZ }))
    .map((d) => ({ hour: d.interval.slice(11, 16), sales: d.totalSales.amount, orders: d.orderCount }));
  await sleep(1200);

  // 3. Orders, last 7 days
  const orders = [];
  let q = { MarketplaceIds: MKT, CreatedAfter: new Date(now.getTime() - 7 * 864e5).toISOString(), MaxResultsPerPage: 100 };
  for (let page = 0; page < 5; page++) {
    const r = await get("/orders/v0/orders", q);
    const p = r.payload || {};
    for (const o of p.Orders || []) {
      orders.push({
        id: o.AmazonOrderId, status: o.OrderStatus, purchased: o.PurchaseDate, channel: o.FulfillmentChannel,
        total: o.OrderTotal ? Number(o.OrderTotal.Amount) : null, currency: o.OrderTotal?.CurrencyCode,
        items: (o.NumberOfItemsShipped || 0) + (o.NumberOfItemsUnshipped || 0),
        state: o.ShippingAddress?.StateOrRegion || null, prime: !!o.IsPrime, business: !!o.IsBusinessOrder,
      });
    }
    if (!p.NextToken) break;
    q = { NextToken: p.NextToken };
    await sleep(1000);
  }
  orders.sort((a, b) => (a.purchased < b.purchased ? 1 : -1));

  // 4. FBA inventory, all SKUs
  const inv = [];
  let iq = { granularityType: "Marketplace", granularityId: MKT, marketplaceIds: MKT, details: "true" };
  for (let page = 0; page < 10; page++) {
    const r = await get("/fba/inventory/v1/summaries", iq);
    for (const s of r.payload?.inventorySummaries || []) {
      const d = s.inventoryDetails || {};
      inv.push({
        sku: s.sellerSku, asin: s.asin, fnsku: s.fnSku, name: s.productName || "",
        total: s.totalQuantity || 0, fulfillable: d.fulfillableQuantity || 0,
        reserved: d.reservedQuantity?.totalReservedQuantity || 0,
        inbound: (d.inboundWorkingQuantity || 0) + (d.inboundShippedQuantity || 0) + (d.inboundReceivingQuantity || 0),
        unfulfillable: d.unfulfillableQuantity?.totalUnfulfillableQuantity || 0,
        usedGrade: s.sellerSku.startsWith("amzn.gr."),
      });
    }
    const nt = r.pagination?.nextToken;
    if (!nt) break;
    iq = { ...iq, nextToken: nt };
    await sleep(1000);
  }

  // 4b. Bulk storage and open shipments
  let bulkError = null, shipments = prev?.shipments || [], bulk = Object.fromEntries((prev?.products || []).map((p) => [p.sku, { awd: p.awd || 0, awdInbound: p.awdInbound || 0 }]));
  try { bulk = await awdStock(); shipments = await openShipments(); }
  catch (e) { bulkError = String(e.message || e).slice(0, 200); console.error("AWD or shipment read failed:", bulkError); }
  for (const s of inv) Object.assign(s, { awd: 0, awdInbound: 0 }, bulk[s.sku]);

  // 5. Per-SKU velocity for the live (new-condition, stocked or recently sold) SKUs
  const liveSkus = inv.filter((s) => !s.usedGrade && (s.total > 0 || s.inbound > 0 || s.awd > 0 || s.awdInbound > 0));
  const products = [];
  for (const s of liveSkus) {
    const [d7, d30] = [];
    const m7 = (await orderMetrics({ interval: interval(addDays(today, -7), today), granularity: "Total", sku: s.sku }))[0] || {};
    await sleep(1200);
    const m30 = (await orderMetrics({ interval: interval(addDays(today, -30), today), granularity: "Total", sku: s.sku }))[0] || {};
    await sleep(1200);
    const dDaily = (await orderMetrics({ interval: interval(addDays(today, -DAYS), tomorrow), granularity: "Day", granularityTimeZone: TZ, sku: s.sku }))
      .map((d) => ({ date: d.interval.slice(0, 10), sales: d.totalSales.amount, orders: d.orderCount, units: d.unitCount }));
    await sleep(1200);
    const used = inv.filter((u) => u.usedGrade && u.asin === s.asin).reduce((a, u) => a + u.fulfillable, 0);
    products.push({
      ...s, usedFulfillable: used, daily: dDaily,
      units7: m7.unitCount || 0, sales7: m7.totalSales?.amount || 0,
      units30: m30.unitCount || 0, sales30: m30.totalSales?.amount || 0,
    });
  }
  products.sort((a, b) => b.sales30 - a.sales30);

  // 6. Daily series per product group (colour variants of one product share a group), for the chart's product picker
  const groups = new Map();
  for (const p of products) {
    const g = PRODUCT_GROUPS.find((x) => x.match.test(p.sku)) || { id: p.sku, label: p.name.slice(0, 40) || p.sku };
    if (!groups.has(g.id)) groups.set(g.id, { id: g.id, label: g.label, byDate: new Map() });
    const bd = groups.get(g.id).byDate;
    for (const d of p.daily) {
      const t = bd.get(d.date) || { sales: 0, orders: 0, units: 0 };
      t.sales += d.sales; t.orders += d.orders; t.units += d.units; bd.set(d.date, t);
    }
    delete p.daily;
  }
  const rank = (id) => { const i = PRODUCT_GROUPS.findIndex((x) => x.id === id); return i < 0 ? 99 : i; };
  const series = [...groups.values()].sort((a, b) => rank(a.id) - rank(b.id)).map((g) => ({
    id: g.id, label: g.label,
    daily: daily.map((d) => { const t = g.byDate.get(d.date) || { sales: 0, orders: 0, units: 0 }; return { date: d.date, sales: Math.round(t.sales * 100) / 100, orders: t.orders, units: t.units }; }),
  }));

  return { fetchedAt: now.toISOString(), tz: TZ, marketplace: MKT, today, daily, hourly, orders, products, series, shipments, bulkError, inventoryCount: inv.length };
}
