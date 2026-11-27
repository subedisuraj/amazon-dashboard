// Pulls everything the dashboard needs from SP-API into one snapshot object.
import { get, sleep } from "./spapi.js";

const MKT = process.env.SP_API_MARKETPLACE_ID || "ATVPDKIKX0DER";
const TZ = process.env.DASHBOARD_TZ || "America/Los_Angeles";
const DAYS = 90;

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

export async function fetchSnapshot() {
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

  // 5. Per-SKU velocity for the live (new-condition, stocked or recently sold) SKUs
  const liveSkus = inv.filter((s) => !s.usedGrade && (s.total > 0 || s.inbound > 0));
  const products = [];
  for (const s of liveSkus) {
    const [d7, d30] = [];
    const m7 = (await orderMetrics({ interval: interval(addDays(today, -7), today), granularity: "Total", sku: s.sku }))[0] || {};
    await sleep(1200);
    const m30 = (await orderMetrics({ interval: interval(addDays(today, -30), today), granularity: "Total", sku: s.sku }))[0] || {};
    await sleep(1200);
    const used = inv.filter((u) => u.usedGrade && u.asin === s.asin).reduce((a, u) => a + u.fulfillable, 0);
    products.push({
      ...s, usedFulfillable: used,
      units7: m7.unitCount || 0, sales7: m7.totalSales?.amount || 0,
      units30: m30.unitCount || 0, sales30: m30.totalSales?.amount || 0,
    });
  }
  products.sort((a, b) => b.sales30 - a.sales30);

  return { fetchedAt: now.toISOString(), tz: TZ, marketplace: MKT, today, daily, hourly, orders, products, inventoryCount: inv.length };
}
