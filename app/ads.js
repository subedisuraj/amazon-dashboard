// Minimal Amazon Ads API client (North America): LWA token exchange + JSON requests with retry.
// Uses its own LwA app (ADS_* vars), separate from the SP-API credentials.
const LWA = "https://api.amazon.com/auth/o2/token";
const HOST = process.env.ADS_API_HOST || "https://advertising-api.amazon.com";

let token = null;
let tokenExp = 0;
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

async function accessToken() {
  if (token && Date.now() < tokenExp - 60_000) return token;
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: process.env.ADS_REFRESH_TOKEN,
    client_id: process.env.ADS_CLIENT_ID,
    client_secret: process.env.ADS_CLIENT_SECRET,
  });
  const r = await fetch(LWA, { method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded" } });
  if (!r.ok) throw new Error(`Ads LWA ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  token = j.access_token;
  tokenExp = Date.now() + j.expires_in * 1000;
  return token;
}

// Returns { status, body }. 425 (duplicate report) is passed back to the caller, not thrown.
export async function ads(method, path, { profileId, body, contentType } = {}) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const headers = {
      Authorization: `Bearer ${await accessToken()}`,
      "Amazon-Advertising-API-ClientId": process.env.ADS_CLIENT_ID,
    };
    if (profileId) headers["Amazon-Advertising-API-Scope"] = String(profileId);
    if (body !== undefined) headers["Content-Type"] = contentType || "application/json";
    if (contentType) headers.Accept = contentType;
    let r;
    try {
      r = await fetch(HOST + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) {
      // Network blips (connect timeout, reset) are retried like a 5xx.
      if (attempt === 5) throw e;
      await sleep(2000 * (attempt + 1));
      continue;
    }
    if (r.status === 429 || r.status >= 500) {
      const wait = Number(r.headers.get("retry-after")) * 1000 || 2000 * (attempt + 1);
      await sleep(Math.min(wait, 60_000));
      continue;
    }
    const text = await r.text();
    let j;
    try { j = text ? JSON.parse(text) : null; } catch { j = text; }
    if (!r.ok && r.status !== 425) throw new Error(`Ads ${method} ${path} ${r.status}: ${text.slice(0, 300)}`);
    return { status: r.status, body: j };
  }
  throw new Error(`Ads ${method} ${path}: gave up after retries`);
}

export const adsConfigured = () => !!(process.env.ADS_CLIENT_ID && process.env.ADS_CLIENT_SECRET && process.env.ADS_REFRESH_TOKEN);
export { sleep };
