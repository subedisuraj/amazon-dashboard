// Minimal SP-API client: LWA auth from the repo `env` file, retries on throttling.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOST = 'https://sellingpartnerapi-na.amazon.com';

function loadEnv() {
  const env = {};
  for (const line of readFileSync(path.join(ROOT, 'env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
  return env;
}

const env = loadEnv();
let token = null;
let tokenExpiry = 0;

async function accessToken() {
  if (token && Date.now() < tokenExpiry) return token;
  const res = await fetch('https://api.amazon.com/auth/o2/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: env.SP_API_REFRESH_TOKEN,
      client_id: env.SP_API_CLIENT_ID,
      client_secret: env.SP_API_CLIENT_SECRET,
    }),
  });
  const body = await res.json();
  if (!body.access_token) throw new Error(`LWA auth failed: ${res.status} ${body.error || ''}`);
  token = body.access_token;
  tokenExpiry = Date.now() + (body.expires_in - 120) * 1000;
  return token;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function sp(method, pathname, { query, body } = {}) {
  const url = new URL(HOST + pathname);
  for (const [k, v] of Object.entries(query || {})) {
    if (v !== undefined && v !== null) url.searchParams.set(k, Array.isArray(v) ? v.join(',') : v);
  }
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method,
      headers: {
        'x-amz-access-token': await accessToken(),
        'content-type': 'application/json',
        'user-agent': 'amazon-dashboard/1.0 (Language=JavaScript)',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if ((res.status === 429 || res.status >= 500) && attempt < 8) {
      await sleep(Math.min(60000, 2000 * 2 ** attempt));
      continue;
    }
    const text = await res.text();
    const json = text ? JSON.parse(text) : {};
    if (!res.ok) throw new Error(`${method} ${pathname} -> ${res.status}: ${JSON.stringify(json.errors || json).slice(0, 500)}`);
    return json;
  }
}

export { ROOT, sleep, env };
