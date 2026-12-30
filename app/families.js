// Which product a campaign or ASIN belongs to. Both cable organizer colours share one family because many campaigns advertise both.
import { db } from "./adsdb.js";

export const FAMILIES = [
  { id: "desk-lamp", label: "Desk lamp", name: /desk lamp/i, asins: ["B000000000", "B000000000", "B000000000", "B000000000"] },
  { id: "cable-organizer", label: "Cable organizer", name: /cable organizer/i, asins: ["B000000000", "B000000000", "B000000000"] },
  { id: "monitor-arm", label: "Monitor arm", name: /monitor-arm/i, asins: ["B000000000"] },
];
export const OTHER = "other";
export const familyLabel = (id) => FAMILIES.find((f) => f.id === id)?.label || (id === OTHER ? "Other" : "All products");
export const familyOfAsin = (asin) => FAMILIES.find((f) => f.asins.includes(asin))?.id || OTHER;

const byText = (s) => FAMILIES.find((f) => f.name.test(s || "") || f.asins.some((a) => (s || "").includes(a)))?.id;

// Campaign id -> family, from the name first and the advertised ASINs second. Anything unknown is "other", never dropped.
let cache = { at: 0, map: new Map() };
export function campaignFamilies() {
  if (Date.now() - cache.at < 60_000) return cache.map;
  const asins = new Map(db.prepare("SELECT campaign_id, asin, SUM(cost) c FROM ad_product_daily GROUP BY campaign_id, asin ORDER BY c").all().map((r) => [r.campaign_id, r.asin]));
  const map = new Map();
  for (const r of db.prepare("SELECT campaign_id, campaign_name, MAX(date) d FROM ad_campaign_daily GROUP BY campaign_id").all()) {
    map.set(r.campaign_id, byText(r.campaign_name) || familyOfAsin(asins.get(r.campaign_id)));
  }
  cache = { at: Date.now(), map };
  return map;
}
export const campaignIdsOf = (family) => [...campaignFamilies()].filter(([, f]) => f === family).map(([id]) => id);
