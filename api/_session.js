"use strict";
/* Sesi login tanpa database: cookie bertanda tangan HMAC-SHA256.
   Env yang dipakai:
     ROBLOX_CLIENT_ID, ROBLOX_CLIENT_SECRET  -> dari https://create.roblox.com/dashboard/credentials (OAuth 2.0 Apps)
     SESSION_SECRET                          -> string acak min. 16 karakter (WAJIB di produksi)
     BASE_URL / ROBLOX_REDIRECT_URI          -> opsional; default dibaca dari host request */
const crypto = require("crypto");

const SESSION_COOKIE = "cekugc_session";
const OAUTH_COOKIE = "cekugc_oauth";
const SESSION_TTL = 7 * 24 * 3600; // detik

const isProd = !!(process.env.VERCEL || process.env.NODE_ENV === "production");
let devSecret;

function config() {
  const s = process.env.SESSION_SECRET;
  let secret = s && s.length >= 16 ? s : null;
  if (!secret && !isProd) secret = devSecret || (devSecret = crypto.randomBytes(32).toString("hex")); // dev: acak per proses
  const clientId = process.env.ROBLOX_CLIENT_ID || "";
  const clientSecret = process.env.ROBLOX_CLIENT_SECRET || "";
  return { clientId, clientSecret, secret, configured: !!(clientId && clientSecret && secret) };
}

/* ---------- tanda tangan ---------- */
function sign(obj, key) {
  const body = Buffer.from(JSON.stringify(obj)).toString("base64url");
  return body + "." + crypto.createHmac("sha256", key).update(body).digest("base64url");
}
function verify(token, key) {
  if (typeof token !== "string" || !key) return null;
  const i = token.indexOf(".");
  if (i < 1) return null;
  const body = token.slice(0, i);
  const a = Buffer.from(token.slice(i + 1));
  const b = Buffer.from(crypto.createHmac("sha256", key).update(body).digest("base64url"));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const o = JSON.parse(Buffer.from(body, "base64url").toString());
    if (o.exp && Date.now() / 1000 > o.exp) return null;
    return o;
  } catch (e) { return null; }
}
const safeEqual = (x, y) => {
  const a = Buffer.from(String(x || "")), b = Buffer.from(String(y || ""));
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
};

/* ---------- cookie ---------- */
function parseCookies(req) {
  const out = {};
  String((req.headers && req.headers.cookie) || "").split(";").forEach((p) => {
    const i = p.indexOf("=");
    if (i > 0) { try { out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); } catch (e) {} }
  });
  return out;
}
function cookie(name, value, { maxAge, path = "/", secure = false } = {}) {
  return `${name}=${encodeURIComponent(value)}; Path=${path}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}
const clearCookie = (name, path, secure) => cookie(name, "", { maxAge: 0, path, secure });

/* ---------- URL ---------- */
function baseUrl(req) {
  if (process.env.BASE_URL) return process.env.BASE_URL.replace(/\/+$/, "");
  const h = req.headers || {};
  const proto = String(h["x-forwarded-proto"] || "").split(",")[0].trim() || (req.socket && req.socket.encrypted ? "https" : "http");
  const host = String(h["x-forwarded-host"] || h.host || "localhost").split(",")[0].trim();
  return `${proto}://${host}`;
}
// hanya path lokal ("/..." bukan "//...") -> tidak ada open redirect
const safeReturn = (p) => (typeof p === "string" && p.length < 200 && /^\/(?!\/)[\w\-./?=&%]*$/.test(p) ? p : "/");
const withParam = (url, k, v) => url + (url.includes("?") ? "&" : "?") + `${k}=${encodeURIComponent(v)}`;
function redirect(res, url) {
  res.statusCode = 302;
  res.setHeader("Location", url);
  res.setHeader("Cache-Control", "no-store");
  res.end();
}

/* ---------- sesi ---------- */
function getSession(req) {
  const c = config();
  const o = c.secret ? verify(parseCookies(req)[SESSION_COOKIE], c.secret) : null;
  return o && o.id ? o : null;
}
const publicUser = (s) => ({
  id: s.id,
  username: s.u,
  displayName: s.n || s.u,
  picture: s.p || null,
  profile: `https://www.roblox.com/users/${s.id}/profile`,
});

module.exports = {
  SESSION_COOKIE, OAUTH_COOKIE, SESSION_TTL, config, sign, verify, safeEqual, parseCookies, cookie, clearCookie,
  baseUrl, safeReturn, withParam, redirect, getSession, publicUser,
};
