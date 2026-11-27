// Minimal Selling Partner API client: LWA token exchange + GET with retry.
const LWA = "https://api.amazon.com/auth/o2/token";
const HOST = process.env.SP_API_HOST || "https://sellingpartnerapi-na.amazon.com";

let token = null;
let tokenExp = 0;

async function accessToken() {
  if (token && Date.now() < tokenExp - 60_000) return token;
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: process.env.SP_API_REFRESH_TOKEN,
    client_id: process.env.SP_API_CLIENT_ID,
    client_secret: process.env.SP_API_CLIENT_SECRET,
  });
  const r = await fetch(LWA, { method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded" } });
  if (!r.ok) throw new Error(`LWA ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  token = j.access_token;
  tokenExp = Date.now() + j.expires_in * 1000;
  return token;
}

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

export async function get(path, query = {}) {
  const qs = new URLSearchParams(query).toString();
  const url = `${HOST}${path}${qs ? "?" + qs : ""}`;
  for (let attempt = 0; attempt < 6; attempt++) {
    const r = await fetch(url, { headers: { "x-amz-access-token": await accessToken() } });
    if (r.status === 429 || r.status >= 500) {
      await sleep(1500 * (attempt + 1));
      continue;
    }
    if (!r.ok) throw new Error(`${path} ${r.status}: ${(await r.text()).slice(0, 300)}`);
    return r.json();
  }
  throw new Error(`${path}: gave up after retries`);
}

export { sleep };

// POST with the same retry rules. Returns { status, body }; non-2xx throws with the status in the message.
export async function post(path, query = {}, body = undefined) {
  const qs = new URLSearchParams(query).toString();
  const url = `${HOST}${path}${qs ? "?" + qs : ""}`;
  for (let attempt = 0; attempt < 5; attempt++) {
    const headers = { "x-amz-access-token": await accessToken() };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const r = await fetch(url, { method: "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (r.status === 429 || r.status >= 500) { await sleep(2000 * (attempt + 1)); continue; }
    const text = await r.text();
    if (!r.ok) throw new Error(`${path} ${r.status}: ${text.slice(0, 300)}`);
    return { status: r.status, body: text ? JSON.parse(text) : null };
  }
  throw new Error(`${path}: gave up after retries`);
}
