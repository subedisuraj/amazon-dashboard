// Changes to live Amazon ads, in three steps: propose() reads the live values and stores a card, apply() runs only when the
// user taps confirm, undo() puts the old values back. Claude can reach propose() and nothing else.
import { ads } from "./ads.js";
import { db } from "./adsdb.js";

export const LIMITS = {
  maxBudget: Number(process.env.CHAT_MAX_BUDGET || 50),  // dollars a day, per campaign
  maxBid: Number(process.env.CHAT_MAX_BID || 3),         // dollars a click
  maxItems: Number(process.env.CHAT_MAX_ITEMS || 100),   // campaigns, bids or keywords in one change
};
const OPEN_HOURS = 24; // an unconfirmed card stops working after this

db.exec(`
CREATE TABLE IF NOT EXISTS ad_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, title TEXT, button TEXT, items TEXT,
  status TEXT NOT NULL DEFAULT 'open',   -- open | applying | done | partial | failed | canceled | undoing | undone | unknown
  message TEXT, created_at TEXT, applied_at TEXT, undone_at TEXT
);
`);
// A restart in the middle of a change leaves its result unknown. Say so instead of guessing.
db.prepare("UPDATE ad_actions SET status = 'unknown', message = 'The app restarted during this change. Check it in Amazon.' WHERE status IN ('applying', 'undoing')").run();

const nowIso = () => new Date().toISOString();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), "[ads change]", ...a);
const MT = {
  spCampaign: "application/vnd.spCampaign.v3+json", sbCampaign: "application/vnd.sbcampaignresource.v4+json", keyword: "application/vnd.spKeyword.v3+json",
  target: "application/vnd.spTargetingClause.v3+json", adGroup: "application/vnd.spAdGroup.v3+json", negative: "application/vnd.spCampaignNegativeKeyword.v3+json",
};
const usd = (v) => "$" + (Number.isInteger(v) ? v : Number(v).toFixed(2));
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;
export const cleanName = (n) => String(n || "").replace(/^SO \| /, "").replace(/ \| /g, " · ");

export function usProfile() {
  const p = db.prepare("SELECT profile_id FROM profiles WHERE country = 'US'").get();
  if (!p) throw new Error("No US ads account is connected.");
  return p.profile_id;
}
async function list(path, key, mt, body, max = 500) {
  const out = []; let nextToken;
  do {
    const r = await ads("POST", path, { profileId: usProfile(), contentType: mt, body: { ...body, maxResults: max, ...(nextToken ? { nextToken } : {}) } });
    out.push(...(r.body?.[key] || [])); nextToken = r.body?.nextToken;
  } while (nextToken);
  return out;
}
const include = (ids) => ({ include: ids.map(String) });
const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

// ---------- live reads ----------

async function liveCampaigns(ids) {
  const known = Object.fromEntries(db.prepare("SELECT campaign_id, ad_product FROM ad_campaign_daily WHERE profile_id = ? GROUP BY campaign_id").all(usProfile()).map((r) => [r.campaign_id, r.ad_product]));
  const out = new Map(), of = (t) => ids.filter((id) => known[id] === t);
  for (const c of chunks(of("SP"), 100)) for (const x of await list("/sp/campaigns/list", "campaigns", MT.spCampaign, { campaignIdFilter: include(c) })) out.set(String(x.campaignId), { type: "SP", name: x.name, state: x.state, budget: x.budget?.budget });
  for (const c of chunks(of("SB"), 100)) for (const x of await list("/sb/v4/campaigns/list", "campaigns", MT.sbCampaign, { campaignIdFilter: include(c) }, 100)) out.set(String(x.campaignId), { type: "SB", name: x.name, state: x.state, budget: x.budget });
  return out;
}
// Keywords and product targets of Sponsored Products campaigns, with the bid that is really in use.
export async function liveBids(campaignIds) {
  const body = { campaignIdFilter: include(campaignIds) }, live = { ...body, stateFilter: { include: ["ENABLED", "PAUSED"] } };
  const groups = Object.fromEntries((await list("/sp/adGroups/list", "adGroups", MT.adGroup, body)).map((g) => [g.adGroupId, g.defaultBid]));
  const kws = await list("/sp/keywords/list", "keywords", MT.keyword, live), tgs = await list("/sp/targets/list", "targetingClauses", MT.target, live);
  return [
    ...kws.map((k) => ({ id: String(k.keywordId), type: "keyword", campaignId: String(k.campaignId), text: k.keywordText, match: k.matchType, state: k.state, bid: k.bid ?? groups[k.adGroupId] ?? null })),
    ...tgs.map((t) => ({ id: String(t.targetId), type: "target", campaignId: String(t.campaignId), text: (t.expression || []).map((e) => e.value || String(e.type).replace(/_/g, " ").toLowerCase()).join(", "), match: "TARGET", state: t.state, bid: t.bid ?? groups[t.adGroupId] ?? null })),
  ];
}
const liveNegatives = async (campaignIds) => (await list("/sp/campaignNegativeKeywords/list", "campaignNegativeKeywords", MT.negative, { campaignIdFilter: include(campaignIds), stateFilter: { include: ["ENABLED"] } }))
  .map((n) => ({ id: String(n.keywordId ?? n.campaignNegativeKeywordId), campaignId: String(n.campaignId), text: n.keywordText, match: n.matchType }));

// ---------- 1. propose ----------

const perf = (ids) => { // last 30 days, for the line under each campaign
  const from = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  return Object.fromEntries(db.prepare("SELECT campaign_id, SUM(cost) cost, SUM(sales) sales, SUM(orders) orders FROM ad_campaign_daily WHERE date >= ? AND campaign_id IN (SELECT value FROM json_each(?)) GROUP BY campaign_id").all(from, JSON.stringify(ids)).map((r) => [r.campaign_id, r]));
};
const perfText = (p) => (p ? `$${p.cost.toFixed(2)} spent, ${p.orders ? `${p.orders} order${p.orders === 1 ? "" : "s"}` : "no orders"} in 30 days` : "No spend in 30 days");

// Each item: { id, campaignId, type, name, detail, before, after }. Throws a plain sentence when the request can't be done.
export async function propose(req) {
  const { kind } = req, skipped = [];
  let items = [], title, button;
  const many = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const count = (list, what) => {
    if (!Array.isArray(list) || !list.length) throw new Error(`No ${what} given.`);
    if (list.length > LIMITS.maxItems) throw new Error(`That is ${list.length} ${what}. The limit is ${LIMITS.maxItems} in one change.`);
  };
  if (kind === "pause" || kind === "enable" || kind === "budget") {
    const ids = [...new Set((req.campaign_ids || []).map(String))];
    count(ids, "campaigns");
    const budget = kind === "budget" ? Math.round(Number(req.budget) * 100) / 100 : null;
    if (kind === "budget" && !(budget >= 1 && budget <= LIMITS.maxBudget)) throw new Error(`The daily budget must be from $1 to $${LIMITS.maxBudget}.`);
    const live = await liveCampaigns(ids), stats = perf(ids);
    for (const id of ids) {
      const c = live.get(id);
      if (!c) { skipped.push(`${id}: not found, or an ad type Chat can't change`); continue; }
      const field = kind === "budget" ? "budget" : "state", after = kind === "budget" ? budget : kind === "pause" ? "PAUSED" : "ENABLED";
      if (c.state === "ARCHIVED") { skipped.push(`${cleanName(c.name)}: archived`); continue; }
      if (field === "budget" ? near(c.budget, after) : c.state === after) { skipped.push(`${cleanName(c.name)}: already set that way`); continue; }
      items.push({ id, campaignId: id, type: c.type, field, name: cleanName(c.name), detail: perfText(stats[id]), before: c[field], after });
    }
    const n = many(items.length, "campaign");
    title = kind === "budget" ? `Change ${items.length === 1 ? "1 daily budget" : `${items.length} daily budgets`}` : `${kind === "pause" ? "Pause" : "Turn on"} ${n}`;
    button = kind === "budget" ? `Set to ${usd(budget)}` : `${kind === "pause" ? "Pause" : "Turn on"} ${items.length === 1 ? "it" : `all ${items.length}`}`;
  } else if (kind === "bid") {
    count(req.bids, "bids");
    const want = new Map(req.bids.map((b) => [String(b.id), Math.round(Number(b.bid) * 100) / 100]));
    for (const v of want.values()) if (!(v >= 0.02 && v <= LIMITS.maxBid)) throw new Error(`Each bid must be from $0.02 to $${LIMITS.maxBid}.`);
    const camps = [...new Set(req.bids.map((b) => String(b.campaign_id)))], live = await liveBids(camps), names = await liveCampaigns(camps);
    for (const [id, after] of want) {
      const k = live.find((x) => x.id === id);
      if (!k || k.bid == null) { skipped.push(`${id}: no such keyword or target`); continue; }
      if (near(k.bid, after)) { skipped.push(`${k.text}: already ${usd(after)}`); continue; }
      items.push({ id, campaignId: k.campaignId, type: k.type, field: "bid", name: `${k.text}${k.type === "keyword" ? ` (${k.match.toLowerCase()})` : ""}`, detail: cleanName(names.get(k.campaignId)?.name), before: k.bid, after });
    }
    title = items.length === 1 ? "Change 1 bid" : `Change ${items.length} bids`;
    button = items.length === 1 ? `Set to ${usd(items[0].after)}` : `Change all ${items.length}`;
  } else if (kind === "negative") {
    count(req.negatives, "keywords");
    const camps = [...new Set(req.negatives.map((n) => String(n.campaign_id)))], names = await liveCampaigns(camps), have = await liveNegatives(camps);
    for (const n of req.negatives) {
      const text = String(n.text || "").trim().toLowerCase(), match = n.match === "phrase" ? "NEGATIVE_PHRASE" : "NEGATIVE_EXACT", campaignId = String(n.campaign_id), c = names.get(campaignId);
      if (!text || text.length > 80 || text.split(/\s+/).length > (match === "NEGATIVE_PHRASE" ? 4 : 10)) { skipped.push(`"${text.slice(0, 40)}": too long for Amazon`); continue; }
      if (c?.type !== "SP") { skipped.push(`"${text}": search terms can only be blocked in Sponsored Products campaigns`); continue; }
      if (have.some((h) => h.campaignId === campaignId && h.text.toLowerCase() === text && h.match === match) || items.some((i) => i.campaignId === campaignId && i.after === text && i.match === match)) { skipped.push(`"${text}": already blocked there`); continue; }
      items.push({ id: null, campaignId, type: "negative", field: "negative", match, name: `"${text}"${match === "NEGATIVE_PHRASE" ? " (phrase)" : ""}`, detail: `In ${cleanName(c.name)}`, before: null, after: text });
    }
    title = `Block ${many(items.length, "search term")}`;
    button = items.length === 1 ? "Block it" : `Block all ${items.length}`;
  } else throw new Error("Unknown kind of change.");

  if (!items.length) throw new Error(`Nothing to change. ${skipped.slice(0, 5).join("; ")}`);
  const id = Number(db.prepare("INSERT INTO ad_actions (kind, title, button, items, created_at) VALUES (?, ?, ?, ?, ?)").run(kind, title, button, JSON.stringify(items), nowIso()).lastInsertRowid);
  return { id, title, items, skipped };
}

// ---------- 2 + 3. apply and undo ----------

export function getAction(id) {
  const r = db.prepare("SELECT * FROM ad_actions WHERE id = ?").get(id);
  if (!r) return null;
  const a = { ...r, items: JSON.parse(r.items) };
  if (a.status === "open" && Date.now() - Date.parse(a.created_at) > OPEN_HOURS * 3600e3) a.status = "expired";
  return a;
}
const save = (id, f) => db.prepare("UPDATE ad_actions SET items = COALESCE(?, items), status = ?, message = ?, applied_at = COALESCE(?, applied_at), undone_at = COALESCE(?, undone_at) WHERE id = ?")
  .run(f.items ? JSON.stringify(f.items) : null, f.status, f.message ?? null, f.applied_at ?? null, f.undone_at ?? null, id);
// Only one request can move an action on, so a double tap can't run it twice.
const claim = (id, from, to) => db.prepare(`UPDATE ad_actions SET status = ? WHERE id = ? AND status IN (${from.map(() => "?").join(",")})`).run(to, id, ...from).changes === 1;

export function cancel(id) { claim(id, ["open"], "canceled"); return getAction(id); }

// Amazon answers these calls with one success or error per item, at its position in the request.
function errorsOf(body, key) {
  const r = body?.[key] || {}, out = new Map();
  for (const e of r.error || []) out.set(e.index, JSON.stringify(e.errors ?? e).match(/"message":"([^"]+)"/)?.[1] || "Amazon refused it");
  return { errors: out, success: r.success || [] };
}
async function send(method, path, key, mt, rows, onOk) {
  for (const part of chunks(rows, 100)) {
    try {
      const { errors, success } = errorsOf((await ads(method, path, { profileId: usProfile(), contentType: mt, body: { [key]: part.map((r) => r.body) } })).body, key);
      part.forEach((r, i) => { if (errors.has(i)) r.item.error = errors.get(i); });
      if (onOk) for (const s of success) if (part[s.index]) onOk(part[s.index].item, s);
    } catch (e) { for (const r of part) r.item.error = String(e.message || e).slice(0, 200); }
  }
}
// Writes value(item) to every item and records Amazon's per-item errors on it.
async function write(items, value) {
  const camp = (t) => items.filter((i) => i.type === t);
  await send("PUT", "/sp/campaigns", "campaigns", MT.spCampaign, camp("SP").map((item) => ({ item, body: { campaignId: item.id, ...(item.field === "budget" ? { budget: { budget: value(item), budgetType: "DAILY" } } : { state: value(item) }) } })));
  await send("PUT", "/sb/v4/campaigns", "campaigns", MT.sbCampaign, camp("SB").map((item) => ({ item, body: { campaignId: item.id, [item.field]: value(item) } })));
  await send("PUT", "/sp/keywords", "keywords", MT.keyword, camp("keyword").map((item) => ({ item, body: { keywordId: item.id, bid: value(item) } })));
  await send("PUT", "/sp/targets", "targetingClauses", MT.target, camp("target").map((item) => ({ item, body: { targetId: item.id, bid: value(item) } })));
}
// Current live value of every item, in the same terms as before/after.
async function current(items) {
  const camps = [...new Set(items.map((i) => i.campaignId))], out = new Map();
  if (items[0].field === "bid") { const live = await liveBids(camps); for (const i of items) out.set(i, live.find((x) => x.id === i.id)?.bid); }
  else if (items[0].field === "negative") { const live = await liveNegatives(camps); for (const i of items) out.set(i, live.find((x) => x.campaignId === i.campaignId && x.match === i.match && x.text.toLowerCase() === i.after)?.text.toLowerCase() ?? null); }
  else { const live = await liveCampaigns(camps); for (const i of items) out.set(i, live.get(i.id)?.[i.field]); }
  return out;
}
const same = (a, b) => (typeof a === "number" && typeof b === "number" ? near(a, b) : a === b);

// The stored reports lag a few hours, so note new campaign settings locally and the lists show them right away.
function noteLocally(items, key) {
  for (const i of items) if (i.ok && (i.field === "state" || i.field === "budget")) {
    db.prepare(`UPDATE ad_campaign_daily SET ${i.field === "state" ? "status" : "budget"} = ? WHERE campaign_id = ? AND date = (SELECT MAX(date) FROM ad_campaign_daily WHERE campaign_id = ?)`).run(i[key], i.id, i.id);
  }
}
const failText = (bad) => { const r = [...new Set(bad.map((i) => i.error))]; return r.length === 1 ? r[0] : r.slice(0, 3).join("; "); };

export async function apply(id) {
  const a = getAction(id);
  if (!a) throw new Error("That change no longer exists.");
  if (a.status !== "open" || !claim(id, ["open"], "applying")) return getAction(id);
  const items = a.items;
  try {
    // Leave alone anything that changed in Amazon after the card was shown.
    const now = await current(items);
    for (const i of items) if (!same(now.get(i), i.before)) i.error = "It changed in Amazon after this card was made, so it was left alone";
    const go = items.filter((i) => !i.error);
    if (go.length) {
      if (a.kind === "negative") await send("POST", "/sp/campaignNegativeKeywords", "campaignNegativeKeywords", MT.negative, go.map((item) => ({ item, body: { campaignId: item.campaignId, keywordText: item.after, matchType: item.match, state: "ENABLED" } })), (item, s) => { item.id = String(s.campaignNegativeKeywordId ?? s.keywordId ?? ""); });
      else await write(go, (i) => i.after);
      const check = await current(go);
      for (const i of go) { i.ok = same(check.get(i), i.after); if (i.ok) delete i.error; else i.error ||= "Amazon did not show the new value"; }
    }
    const bad = items.filter((i) => !i.ok), ok = items.length - bad.length;
    noteLocally(items, "after");
    save(id, { items, status: !bad.length ? "done" : ok ? "partial" : "failed", message: bad.length ? `${bad.length} not changed: ${failText(bad)}` : null, applied_at: nowIso() });
    log(`#${id} ${a.title}: ${ok} changed, ${bad.length} not`);
  } catch (e) {
    save(id, { items, status: "unknown", message: `Could not confirm the result: ${String(e.message || e).slice(0, 200)}. Check it in Amazon.`, applied_at: nowIso() });
    log(`#${id} ${a.title}: failed,`, e.message);
  }
  return getAction(id);
}

export async function undo(id) {
  const a = getAction(id);
  if (!a) throw new Error("That change no longer exists.");
  if (!claim(id, ["done", "partial"], "undoing")) return getAction(id);
  const items = a.items, mine = items.filter((i) => i.ok);
  try {
    const now = await current(mine);
    for (const i of mine) { delete i.error; if (!same(now.get(i), i.after)) i.error = "It was changed again since, so it was left alone"; }
    const go = mine.filter((i) => !i.error);
    if (go.length) {
      if (a.kind === "negative") {
        const live = await liveNegatives([...new Set(go.map((i) => i.campaignId))]);
        const ids = go.map((i) => live.find((x) => x.campaignId === i.campaignId && x.match === i.match && x.text.toLowerCase() === i.after)?.id).filter(Boolean);
        await ads("POST", "/sp/campaignNegativeKeywords/delete", { profileId: usProfile(), contentType: MT.negative, body: { campaignNegativeKeywordIdFilter: include(ids) } });
      } else await write(go, (i) => i.before);
      const check = await current(go);
      for (const i of go) { if (same(check.get(i), i.before)) { delete i.error; i.back = true; } else i.error ||= "Amazon did not show the old value"; }
    }
    const bad = mine.filter((i) => !i.back);
    for (const i of mine) i.ok = !!i.back;
    noteLocally(mine, "before");
    for (const i of mine) i.ok = !i.back; // still changed, so a second try can pick it up
    save(id, { items, status: bad.length ? "partial" : "undone", message: bad.length ? `${bad.length} not put back: ${failText(bad)}` : null, undone_at: nowIso() });
    log(`#${id} undo: ${mine.length - bad.length} put back, ${bad.length} not`);
  } catch (e) {
    save(id, { items, status: "unknown", message: `Could not confirm the undo: ${String(e.message || e).slice(0, 200)}. Check it in Amazon.` });
    log(`#${id} undo failed:`, e.message);
  }
  return getAction(id);
}
