// The app's own sign-in. A cookie keeps a phone signed in for a year; the browser's password popup is forgotten by
// iPhone home screen apps. The username and password hash come from DASH_BASIC_AUTH (htpasswd bcrypt format).
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { db } from "./adsdb.js";
import { CSS, esc, BRAND } from "./ui.js";

db.exec("CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, login_hash TEXT, created_at INTEGER, expires_at INTEGER)");

const COOKIE = "ryvlan_session", DAY = 864e5, LIFE = 365 * DAY;
const [USER, HASH] = (() => { const v = (process.env.DASH_BASIC_AUTH || "").replace(/\$\$/g, "$"), i = v.indexOf(":"); return i > 0 ? [v.slice(0, i), v.slice(i + 1)] : ["", ""]; })();
const ready = !!USER && /^\$2[aby]\$/.test(HASH);
if (!ready) console.error("sign-in is not set up: DASH_BASIC_AUTH must be user:bcrypt-hash. Every page stays locked.");

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const loginHash = sha(USER + ":" + HASH); // a new password signs every device out
const same = (a, b) => crypto.timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));

// Wrong passwords: 8 per address and 60 in total every 15 minutes.
const WINDOW = 15 * 60e3, fails = new Map();
const count = (k) => { const l = (fails.get(k) || []).filter((t) => Date.now() - t < WINDOW); l.length ? fails.set(k, l) : fails.delete(k); return l.length; };
// Traefik adds the caller's address as the last entry, so earlier entries (which a caller can invent) are ignored.
const address = (req) => String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",").pop().trim();
const blocked = (ip) => count("ip " + ip) >= 8 || count("all") >= 60;
const failed = (ip) => { for (const k of ["ip " + ip, "all"]) { count(k); fails.set(k, [...(fails.get(k) || []), Date.now()]); } };

async function check(ip, user, pass) {
  if (!ready || blocked(ip)) return false;
  // Counted before the slow comparison, so many guesses sent at once cannot slip past the limit.
  failed(ip);
  const ok = (await bcrypt.compare(String(pass).slice(0, 200), HASH)) && same(user, USER);
  if (ok) for (const k of ["ip " + ip, "all"]) fails.set(k, (fails.get(k) || []).slice(0, -1));
  return ok;
}

const cookieOf = (req) => (req.headers.cookie || "").split(/;\s*/).find((c) => c.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1) || "";
const cookie = (value, age) => `${COOKIE}=${value}; Path=/; Max-Age=${Math.round(age / 1000)}; HttpOnly; Secure; SameSite=Lax`;

export async function signedIn(req, res) {
  if (!ready) return false;
  const token = cookieOf(req);
  if (token) {
    const h = sha(token), s = db.prepare("SELECT * FROM sessions WHERE token_hash=? AND login_hash=? AND expires_at>?").get(h, loginHash, Date.now());
    if (s) {
      if (s.expires_at - Date.now() < LIFE - 30 * DAY) { // used after a month: start the year again
        db.prepare("UPDATE sessions SET expires_at=? WHERE token_hash=?").run(Date.now() + LIFE, h);
        res.setHeader("Set-Cookie", cookie(token, LIFE));
      }
      return true;
    }
  }
  const m = /^Basic (.+)$/i.exec(req.headers.authorization || ""); // scripts can still send the login with each request
  if (!m) return false;
  const v = Buffer.from(m[1], "base64").toString(), i = v.indexOf(":");
  return i > 0 && check(address(req), v.slice(0, i), v.slice(i + 1));
}

// Only a path on this site, so a link cannot send you elsewhere after signing in.
export const safeNext = (n) => (/^\/(?![/\\])[\w\-./?=&%+,]*$/.test(n || "") && !/^\/(login|logout)\b/.test(n) ? n : "/");

export async function signIn(req, res, form) {
  const ip = address(req), next = safeNext(form.get("next"));
  if (blocked(ip)) return loginPage(res, next, "Too many wrong tries. Wait 15 minutes, then try again.", 429);
  if (!(await check(ip, form.get("username") || "", form.get("password") || ""))) {
    console.log("[login] wrong username or password");
    return loginPage(res, next, "That username or password is not right.", 401);
  }
  const token = crypto.randomBytes(32).toString("base64url"), now = Date.now();
  db.prepare("DELETE FROM sessions WHERE expires_at<? OR login_hash<>?").run(now, loginHash);
  db.prepare("INSERT INTO sessions VALUES(?,?,?,?)").run(sha(token), loginHash, now, now + LIFE);
  console.log("[login] signed in");
  res.writeHead(303, { Location: next, "Set-Cookie": cookie(token, LIFE), "Cache-Control": "no-store" });
  res.end();
}

export function signOut(req, res) {
  db.prepare("DELETE FROM sessions WHERE token_hash=?").run(sha(cookieOf(req)));
  res.writeHead(303, { Location: "/login", "Set-Cookie": cookie("", 0), "Cache-Control": "no-store" });
  res.end();
}

export function loginPage(res, next = "/", error = "", status = 200) {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY" });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#141413"><meta name="color-scheme" content="dark"><meta name="robots" content="noindex"><title>Sign in to ${esc(BRAND)}</title><style>${CSS}
body{padding:0}.login{max-width:360px;margin:0 auto;padding:18vh 20px 40px}.login h1{font-size:28px;margin:0 0 24px}.login label{display:block;margin:0 0 16px;font-size:14px;color:var(--fg-2)}.login input{display:block;width:100%;height:48px;margin-top:6px;padding:0 12px;font-size:16px;color:var(--fg);background:var(--surface);border:1px solid var(--border-strong);border-radius:6px}.login .btn{margin-top:8px}.login .err{margin:0 0 16px;color:var(--danger)}</style></head><body><main class="login"><h1>${esc(BRAND)}</h1>
${error ? `<p class="err" role="alert">${esc(error)}</p>` : ""}<form method="post" action="/login"><input type="hidden" name="next" value="${esc(next)}" style="display:none">
<label>Username<input name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required></label>
<label>Password<input name="password" type="password" autocomplete="current-password" required></label>
<button class="btn primary full">Sign in</button></form></main></body></html>`);
}
