// Pulls sales, fees, and inventory from SP-API and writes data/dashboard-data.js for dashboard.html.
// Usage: node fetch.mjs [--no-notify | --force-notify]
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { sp, ROOT, env } from './lib/spapi.mjs';
import config from './config.mjs';

const DATA_DIR = path.join(ROOT, 'data');
const CACHE_DIR = path.join(DATA_DIR, 'cache');
mkdirSync(CACHE_DIR, { recursive: true });

const TZ = config.timeZone;
const REFETCH_RECENT_DAYS = 10; // fees can post a few days late, so recent days are re-pulled every run
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ---------- dates (all "days" are calendar days in config.timeZone) ----------
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const partsFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
const today = () => dayFmt.format(new Date());

function tzOffsetMs(ts) {
  const p = Object.fromEntries(partsFmt.formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ts;
}
// UTC instant of local midnight for a YYYY-MM-DD day.
function dayStart(day) {
  const [y, m, d] = day.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  return new Date(guess - tzOffsetMs(guess - tzOffsetMs(guess)));
}
function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
function isoWithOffset(day) {
  const start = dayStart(day).getTime();
  const off = tzOffsetMs(start) / 60000;
  const sign = off < 0 ? '-' : '+';
  const a = Math.abs(off);
  return `${day}T00:00:00${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}
function dayRange(from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

// ---------- currency ----------
let fx = { USD: 1 };
async function loadFx() {
  try {
    const res = await fetch('https://api.frankfurter.app/latest?from=USD');
    const body = await res.json();
    fx = { USD: 1, ...body.rates };
  } catch {
    log('FX lookup failed; non-USD amounts will be skipped');
  }
}
const usd = (amount, code) => (code && code !== 'USD' ? (fx[code] ? +amount / fx[code] : 0) : +amount || 0);

// ---------- products & SKUs ----------
const products = config.products;
const byAsin = new Map(products.flatMap((p) => p.asins.map((a) => [a, p.key])));
const skuToProduct = new Map();

async function fetchInventory() {
  const inv = Object.fromEntries(products.map((p) => [p.key, {
    fulfillable: 0, inbound: 0, awd: 0, transfer: 0, processing: 0, pendingOrders: 0, unfulfillable: 0, researching: 0, gradeResell: 0, skus: [],
  }]));
  for (const [code, mp] of Object.entries(config.marketplaces)) {
    let nextToken;
    do {
      const r = await sp('GET', '/fba/inventory/v1/summaries', {
        query: { details: 'true', granularityType: 'Marketplace', granularityId: mp, marketplaceIds: mp, nextToken },
      });
      for (const s of r.payload.inventorySummaries) {
        const key = byAsin.get(s.asin);
        if (key) skuToProduct.set(s.sellerSku, key);
        else skuToProduct.set(s.sellerSku, null);
        if (!key || !s.totalQuantity) continue;
        const d = s.inventoryDetails || {};
        const res = d.reservedQuantity || {};
        const t = inv[key];
        const fulfillable = d.fulfillableQuantity || 0;
        t.fulfillable += fulfillable;
        if (s.sellerSku.startsWith('amzn.gr.')) t.gradeResell += fulfillable;
        t.inbound += (d.inboundWorkingQuantity || 0) + (d.inboundShippedQuantity || 0) + (d.inboundReceivingQuantity || 0);
        t.transfer += res.fcTransferQuantity || 0;
        t.processing += res.fcProcessingQuantity || 0;
        t.pendingOrders += res.pendingCustomerOrderQuantity || 0;
        t.unfulfillable += d.unfulfillableQuantity?.totalUnfulfillableQuantity || 0;
        t.researching += d.researchingQuantity?.totalResearchingQuantity || 0;
        if (!t.skus.includes(s.sellerSku)) t.skus.push(s.sellerSku);
      }
      nextToken = r.pagination?.nextToken;
    } while (nextToken);
    log(`inventory ${code} done`);
  }
  // Amazon bulk storage (AWD): stored units plus units on their way there. AWD to FBA transfers already count as FBA inbound.
  let nextToken;
  do {
    const r = await sp('GET', '/awd/2024-05-09/inventory', { query: { details: 'SHOW', maxResults: 200, nextToken } });
    for (const s of r.inventory || []) {
      const key = skuToProduct.get(s.sku);
      if (key) inv[key].awd += (s.totalOnhandQuantity || 0) + (s.totalInboundQuantity || 0);
    }
    nextToken = r.nextToken;
  } while (nextToken);
  return inv;
}

// ---------- sales (Sales API, order date) ----------
async function fetchSales(from, to) {
  const sales = {}; // day -> productKey -> { u, s }
  const end = addDays(to, 1);
  for (const [code, mp] of Object.entries(config.marketplaces)) {
    for (const p of products) {
      for (const asin of p.asins) {
        const r = await sp('GET', '/sales/v1/orderMetrics', {
          query: {
            marketplaceIds: mp,
            interval: `${isoWithOffset(from)}--${isoWithOffset(end)}`,
            granularity: 'Day',
            granularityTimeZone: TZ,
            asin,
          },
        });
        for (const row of r.payload) {
          const day = row.interval.slice(0, 10);
          const cell = ((sales[day] ||= {})[p.key] ||= { u: 0, s: 0 });
          cell.u += row.unitCount;
          cell.s += usd(row.totalSales.amount, row.totalSales.currencyCode);
        }
      }
    }
    log(`sales ${code} done`);
  }
  return sales;
}

// ---------- fees (Finances API v0, one request series per day) ----------
const ZERO_PRODUCT = () => ({ rev: 0, promo: 0, referral: 0, fba: 0, otherFee: 0, refund: 0, shipped: 0, refunded: 0 });
const ZERO_ACCOUNT = () => ({ storage: 0, subscription: 0, ads: 0, deals: 0, svcOther: 0, adjust: 0, otherProducts: 0 });

const REVENUE_CHARGES = new Set(['Principal', 'ShippingCharge', 'GiftWrap']);
const REFERRAL_FEES = new Set(['Commission', 'VariableClosingFee', 'FixedClosingFee', 'RefundCommission']);
const FBA_FEES = new Set(['FBAPerUnitFulfillmentFee', 'FBAPerOrderFulfillmentFee', 'FBAWeightBasedFee']);
const isTax = (type) => /tax/i.test(type || '');

function emptyDay() {
  return { p: Object.fromEntries(products.map((p) => [p.key, ZERO_PRODUCT()])), a: ZERO_ACCOUNT(), unhandled: {} };
}
// Product bucket for a SKU, or null for SKUs outside the four tracked products.
function bucketFor(day, sku) {
  const key = skuToProduct.get(sku);
  if (key) return day.p[key];
  const base = sku?.match(/^amzn\.gr\.(.+?)-[A-Za-z0-9_-]{20,}$/)?.[1];
  if (base && skuToProduct.get(base)) return day.p[skuToProduct.get(base)];
  return null;
}
const money = (m) => usd(m?.CurrencyAmount ?? m?.currencyAmount ?? 0, m?.CurrencyCode ?? m?.currencyCode);

function addItemCharges(day, item, sign = 1, isRefund = false) {
  const b = bucketFor(day, item.SellerSKU);
  let net = 0;
  const route = (field, amt) => {
    if (!amt) return;
    if (!b) net += amt;
    else b[isRefund ? 'refund' : field] += amt;
  };
  for (const c of item.ItemChargeList || item.ItemChargeAdjustmentList || []) {
    if (isTax(c.ChargeType)) continue;
    route(REVENUE_CHARGES.has(c.ChargeType) ? 'rev' : 'otherFee', sign * money(c.ChargeAmount));
  }
  for (const f of item.ItemFeeList || item.ItemFeeAdjustmentList || []) {
    const t = f.FeeType;
    route(REFERRAL_FEES.has(t) ? 'referral' : FBA_FEES.has(t) ? 'fba' : 'otherFee', sign * money(f.FeeAmount));
  }
  for (const pr of item.PromotionList || item.PromotionAdjustmentList || []) route('promo', sign * money(pr.PromotionAmount));
  if (b) b[isRefund ? 'refunded' : 'shipped'] += item.QuantityShipped || 0;
  else day.a.otherProducts += net;
}

function addShipmentLike(day, e, isRefund) {
  const items = e.ShipmentItemList || e.ShipmentItemAdjustmentList || [];
  for (const it of items) addItemCharges(day, it, 1, isRefund);
  const orderFees = [...(e.OrderFeeList || e.OrderFeeAdjustmentList || []), ...(e.ShipmentFeeList || e.ShipmentFeeAdjustmentList || [])];
  const firstBucket = items.length ? bucketFor(day, items[0].SellerSKU) : null;
  for (const f of orderFees) {
    const amt = money(f.FeeAmount);
    if (firstBucket) firstBucket[isRefund ? 'refund' : 'otherFee'] += amt;
    else day.a.otherProducts += amt;
  }
}

// Fallback for event types without a dedicated handler: sum every non-tax amount in the event.
function sumAmounts(obj, parentKey = '') {
  if (!obj || typeof obj !== 'object') return 0;
  if ('CurrencyAmount' in obj) return isTax(parentKey) ? 0 : money(obj);
  let total = 0;
  for (const [k, v] of Object.entries(obj)) {
    if (isTax(k)) continue;
    total += Array.isArray(v) ? v.reduce((s, x) => s + sumAmounts(x, k), 0) : sumAmounts(v, k);
  }
  return total;
}

function applyEvents(day, fe) {
  for (const [listName, events] of Object.entries(fe)) {
    if (!events?.length) continue;
    for (const e of events) {
      switch (listName) {
        case 'ShipmentEventList':
          addShipmentLike(day, e, false);
          break;
        case 'RefundEventList':
        case 'ChargebackEventList':
        case 'GuaranteeClaimEventList':
          addShipmentLike(day, e, true);
          break;
        case 'ServiceFeeEventList': {
          const b = e.SellerSKU ? bucketFor(day, e.SellerSKU) : null;
          for (const f of e.FeeList || []) {
            const amt = money(f.FeeAmount);
            if (b) b.otherFee += amt;
            else if (/storage/i.test(f.FeeType)) day.a.storage += amt;
            else if (/subscription/i.test(f.FeeType)) day.a.subscription += amt;
            else day.a.svcOther += amt;
          }
          break;
        }
        case 'ProductAdsPaymentEventList':
          day.a.ads += money(e.transactionValue);
          break;
        case 'AdjustmentEventList':
          day.a.adjust += money(e.AdjustmentAmount);
          break;
        case 'CouponPaymentEventList':
          day.a.deals += money(e.TotalAmount);
          break;
        case 'SellerDealPaymentEventList':
          day.a.deals += money(e.TotalAmount);
          break;
        case 'DebtRecoveryEventList':
        case 'LoanServicingEventList':
        case 'PayWithAmazonEventList':
          break; // money moving between your bank/card and Amazon, not income or expense
        default: {
          day.a.svcOther += sumAmounts(e);
          day.unhandled[listName] = (day.unhandled[listName] || 0) + 1;
        }
      }
    }
  }
}

async function fetchFinanceDay(dayStr) {
  const day = emptyDay();
  const after = dayStart(dayStr).toISOString();
  let before = dayStart(addDays(dayStr, 1));
  const latest = new Date(Date.now() - 3 * 60 * 1000); // API requires PostedBefore >= 2 min in the past
  if (before > latest) before = latest;
  let NextToken;
  do {
    const r = await sp('GET', '/finances/v0/financialEvents', {
      query: NextToken ? { NextToken } : { PostedAfter: after, PostedBefore: before.toISOString(), MaxResultsPerPage: 100 },
    });
    applyEvents(day, r.payload.FinancialEvents || {});
    NextToken = r.payload.NextToken;
  } while (NextToken);
  return day;
}

async function fetchFinances(from, to) {
  const file = path.join(CACHE_DIR, 'finances.json');
  const signature = products.map((p) => `${p.key}:${p.asins.join('+')}`).join(',');
  let cache = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  if (!cache || cache.signature !== signature) {
    if (cache) log('product list changed; rebuilding fee history');
    cache = { signature, days: {} };
  }
  const refetchFrom = addDays(to, -REFETCH_RECENT_DAYS);
  const todo = dayRange(from, to).filter((d) => !cache.days[d] || d >= refetchFrom);
  log(`finances: ${todo.length} day(s) to pull`);
  let n = 0;
  for (const d of todo) {
    cache.days[d] = await fetchFinanceDay(d);
    if (++n % 15 === 0 || n === todo.length) {
      writeFileSync(file, JSON.stringify(cache));
      log(`finances ${n}/${todo.length} (through ${d})`);
    }
  }
  return cache.days;
}

// ---------- assemble ----------
function manualExpensesFor(day) {
  let total = 0;
  const [y, m] = day.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  for (const x of config.otherExpenses || []) {
    if (x.every === 'month') {
      if ((!x.from || day >= x.from) && (!x.to || day <= x.to)) total -= x.amount / daysInMonth;
    } else if (x.date === day) total -= x.amount;
  }
  return total;
}

const avg = (arr) => (arr.length ? arr.reduce((s, x) => s + x, 0) / arr.length : 0);

function forecast(inv, days, todayStr) {
  const out = {};
  const fullDays = days.filter((d) => d.d < todayStr); // exclude partial today
  for (const p of products) {
    const units = fullDays.map((d) => d.p[p.key].u);
    const v7 = avg(units.slice(-7));
    const v30 = avg(units.slice(-30));
    const v90 = avg(units.slice(-90));
    const w = config.velocityWeights;
    const velocity = (w.d7 * v7 + w.d30 * v30 + w.d90 * v90) / (w.d7 + w.d30 + w.d90);
    const i = inv[p.key];
    const available = i.fulfillable + i.transfer + i.processing;
    const stock = available + i.inbound + i.awd + (p.extraStock || 0) + (p.onOrder || 0);
    const r = { v7, v30, v90, velocity, available, stock, unitCostSet: p.unitCost > 0 };
    if (velocity > 0) {
      r.coverDays = stock / velocity;
      r.stockoutDate = addDays(todayStr, Math.floor(r.coverDays));
      r.orderDate = addDays(r.stockoutDate, -(p.leadTimeDays + p.safetyDays));
      r.alertDate = addDays(r.orderDate, -config.alertLeadDays);
      r.suggestedQty = Math.ceil(velocity * p.reorderCoverDays);
      r.status = todayStr >= r.orderDate ? 'order' : todayStr >= r.alertDate ? 'alert' : 'ok';
    } else {
      r.status = 'nosales';
    }
    out[p.key] = r;
  }
  return out;
}

// Reminders go out once per day per channel for every product within alertLeadDays of its order-by date.
// Each channel tracks its own "sent today" state, so a failed email is retried on the next run.
async function notify(fc, todayStr, { force = false } = {}) {
  const stateFile = path.join(CACHE_DIR, 'notified.json');
  const raw = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : {};
  const state = { toast: raw.toast || {}, email: raw.email || {} };
  const due = products.filter((p) => fc[p.key].status === 'order' || fc[p.key].status === 'alert');
  const pending = (channel) => due.filter((p) => force || state[channel][p.key] !== todayStr);

  const toastItems = pending('toast');
  if (toastItems.length) {
    const lines = toastItems.map((p) => {
      const f = fc[p.key];
      return f.status === 'order'
        ? `${p.name}: order now (order-by date ${f.orderDate}, stock out ~${f.stockoutDate}). Suggested ${f.suggestedQty} units.`
        : `${p.name}: start your reorder. Order by ${f.orderDate}; ~${Math.round(f.coverDays)} days of stock left.`;
    });
    const res = spawnSync('powershell.exe', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'notify.ps1'),
      '-Title', 'Amazon reorder reminder', '-Body', lines.join('\n'), '-Open', path.join(ROOT, 'dashboard.html'),
    ], { encoding: 'utf8' });
    if (res.status !== 0) log('desktop notification failed:', res.stderr || res.error);
    else {
      toastItems.forEach((p) => { state.toast[p.key] = todayStr; });
      log(`desktop notification: ${toastItems.length} product(s)`);
    }
  }

  const emailItems = pending('email');
  if (emailItems.length && env.REORDER_WEBHOOK_URL) {
    try {
      const res = await fetch(env.REORDER_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', [env.REORDER_WEBHOOK_HEADER || 'x-webhook-secret']: env.REORDER_WEBHOOK_SECRET || '' },
        body: JSON.stringify(reorderEmail(emailItems, fc, todayStr)),
      });
      // n8n answers 200 even when a node fails, so require the explicit {"ok":true} from the success branch.
      const body = await res.text();
      if (!res.ok || !/"ok"\s*:\s*true/.test(body)) throw new Error(`webhook ${res.status} ${body.slice(0, 200) || '(empty response — check the n8n execution log)'}`);
      emailItems.forEach((p) => { state.email[p.key] = todayStr; });
      log(`reorder email sent: ${emailItems.length} product(s)`);
    } catch (e) {
      log('reorder email failed (will retry next run):', e.message);
    }
  }
  writeFileSync(stateFile, JSON.stringify(state));
}

function reorderEmail(items, fc, todayStr) {
  const daysUntil = (d) => Math.round((Date.parse(d) - Date.parse(todayStr)) / 864e5);
  const when = (d) => { const n = daysUntil(d); return n > 0 ? `in ${n} days` : n === 0 ? 'today' : `${-n} days ago`; };
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
  const urgent = items.filter((p) => fc[p.key].status === 'order');
  const subject = (urgent.length ? 'Order now: ' : 'Start reorder: ') + items.map((p) => p.name).join(', ');
  const rows = items.map((p) => {
    const f = fc[p.key];
    return {
      p, f,
      action: f.status === 'order' ? 'Order now — the order-by date has passed' : `Start the order — order by ${f.orderDate} (${when(f.orderDate)})`,
    };
  });
  const text = [
    `Reorder reminder for ${todayStr}`, '',
    ...rows.flatMap(({ p, f, action }) => [
      `${p.name} (${p.asins.join(', ')})`,
      `  ${action}`,
      `  Stock: ${f.stock} units, selling ${f.velocity.toFixed(1)}/day, lasts ~${Math.round(f.coverDays)} days (out ~${f.stockoutDate})`,
      `  Suggested order: ${f.suggestedQty} units (${p.reorderCoverDays} days of sales). Lead time ${p.leadTimeDays}d + ${p.safetyDays}d buffer.`,
      '',
    ]),
    'After ordering, set onOrder for this product in config.mjs so the reminders stop.',
  ].join('\n');
  const cell = 'padding:8px 12px;border-bottom:1px solid #E6E5E1;text-align:left';
  const html = `<div style="font:14px/1.5 -apple-system,Segoe UI,sans-serif;color:#18181B">
<p style="margin:0 0 12px">Reorder reminder for <b>${todayStr}</b></p>
<table style="border-collapse:collapse;font-size:13px">
<tr>${['Product', 'Action', 'Stock', 'Sells/day', 'Lasts', 'Stock-out', 'Order by', 'Suggested qty'].map((h) => `<th style="${cell};color:#6B6B70;font-weight:500">${h}</th>`).join('')}</tr>
${rows.map(({ p, f, action }) => `<tr>
<td style="${cell}"><b>${esc(p.name)}</b><br><span style="color:#9A9AA0">${p.asins.join(', ')}</span></td>
<td style="${cell};color:${f.status === 'order' ? '#D03B3B' : '#B97800'}">${esc(action)}</td>
<td style="${cell}">${f.stock}</td><td style="${cell}">${f.velocity.toFixed(1)}</td>
<td style="${cell}">${Math.round(f.coverDays)} days</td><td style="${cell}">${f.stockoutDate}</td>
<td style="${cell}">${f.orderDate}</td><td style="${cell}"><b>${f.suggestedQty}</b></td></tr>`).join('\n')}
</table>
<p style="color:#6B6B70;font-size:12px;margin:16px 0 0">Reminders start ${config.alertLeadDays} days before each order-by date and repeat daily.
After ordering, set <code>onOrder</code> for the product in config.mjs so they stop.</p></div>`;
  return { subject, text, html };
}

async function main() {
  const todayStr = today();
  const from = config.historyStart;
  await loadFx();
  const inventory = await fetchInventory();
  const sales = await fetchSales(from, todayStr);
  const fin = await fetchFinances(from, todayStr);

  const unhandled = {};
  const days = dayRange(from, todayStr).map((d) => {
    const f = fin[d] || emptyDay();
    for (const [k, v] of Object.entries(f.unhandled || {})) unhandled[k] = (unhandled[k] || 0) + v;
    const p = {};
    for (const prod of products) {
      const s = sales[d]?.[prod.key] || { u: 0, s: 0 };
      const x = f.p[prod.key] || ZERO_PRODUCT();
      p[prod.key] = { u: s.u, s: round(s.s), ...roundAll(x), cogs: round(-x.shipped * (prod.unitCost || 0)) };
    }
    const a = roundAll(f.a);
    if (!config.includeBilledAdCharges) a.ads = 0;
    return { d, p, a, x: round(manualExpensesFor(d)) };
  });

  const fc = forecast(inventory, days, todayStr);
  const out = {
    generatedAt: new Date().toISOString(),
    today: todayStr,
    timeZone: TZ,
    alertLeadDays: config.alertLeadDays,
    includeBilledAdCharges: config.includeBilledAdCharges,
    parents: config.parents,
    products: products.map(({ key, parent, variant, name, asins, unitCost, leadTimeDays, safetyDays, reorderCoverDays, extraStock, onOrder }) =>
      ({ key, parent, variant, name, asins, unitCost, leadTimeDays, safetyDays, reorderCoverDays, extraStock, onOrder })),
    inventory,
    forecast: fc,
    otherExpenses: config.otherExpenses,
    unhandledEventTypes: unhandled,
    days,
  };
  writeFileSync(path.join(DATA_DIR, 'dashboard-data.js'), `window.DASHBOARD_DATA = ${JSON.stringify(out)};\n`);
  log(`wrote data/dashboard-data.js (${days.length} days)`);
  for (const p of products) {
    const f = fc[p.key];
    log(`${p.name.padEnd(22)} stock ${String(f.stock).padStart(5)}  ${f.velocity.toFixed(1)}/day  ${f.coverDays ? Math.round(f.coverDays) + 'd cover' : 'no sales'}  order by ${f.orderDate || '-'}  [${f.status}]`);
  }
  if (!process.argv.includes('--no-notify')) await notify(fc, todayStr, { force: process.argv.includes('--force-notify') });
}

function round(n) {
  return Math.round(n * 100) / 100;
}
function roundAll(o) {
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? round(v) : v]));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
