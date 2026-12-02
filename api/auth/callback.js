"use strict";
// GET /api/auth/callback?code=...&state=...  -> tukar code jadi token, ambil profil, buat sesi
const { first, rbxFetch, ensureOk } = require("../_roblox");
const {
  config, sign, verify, safeEqual, parseCookies, cookie, clearCookie, SESSION_COOKIE, OAUTH_COOKIE, SESSION_TTL,
  baseUrl, safeReturn, withParam, redirect,
} = require("../_session");

const TOKEN_URL = "https://apis.roblox.com/oauth/v1/token";
const USERINFO_URL = "https://apis.roblox.com/oauth/v1/userinfo";
const REVOKE_URL = "https://apis.roblox.com/oauth/v1/token/revoke";

const form = (o) => ({
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(o).toString(),
});

module.exports = async function handler(req, res) {
  const c = config();
  const secure = baseUrl(req).startsWith("https");
  const done = (ret, result, extraCookies = []) => {
    res.setHeader("Set-Cookie", [clearCookie(OAUTH_COOKIE, "/api/auth", secure), ...extraCookies]);
    redirect(res, withParam(safeReturn(ret), "login", result));
  };
  if (!c.configured) return done("/", "unconfigured");

  const o = verify(parseCookies(req)[OAUTH_COOKIE], c.secret);
  const code = first(req.query.code), state = first(req.query.state);

  if (first(req.query.error)) return done(o && o.ret, "denied"); // user menekan "Batal"
  if (!o || !code || !safeEqual(state, o.state)) return done(o && o.ret, "failed"); // state tak cocok / cookie kedaluwarsa

  try {
    const token = await (await ensureOk(await rbxFetch(TOKEN_URL, form({
      grant_type: "authorization_code",
      code,
      redirect_uri: o.ru,
      client_id: c.clientId,
      client_secret: c.clientSecret,
      code_verifier: o.verifier,
    })))).json();

    const info = await (await ensureOk(await rbxFetch(USERINFO_URL, {
      headers: { Authorization: "Bearer " + token.access_token },
    }))).json();
    if (!info.sub) throw new Error("userinfo tanpa sub");

    // Kita hanya butuh identitas sekali ini -> cabut izin agar tidak ada token menggantung di sisi Roblox (best effort)
    if (token.refresh_token) {
      rbxFetch(REVOKE_URL, form({ token: token.refresh_token, client_id: c.clientId, client_secret: c.clientSecret })).catch(() => {});
    }

    const session = sign({
      id: String(info.sub),
      u: info.preferred_username || info.name || "",
      n: info.nickname || info.name || "",
      p: info.picture || null,
      exp: Math.floor(Date.now() / 1000) + SESSION_TTL,
    }, c.secret);
    done(o.ret, "ok", [cookie(SESSION_COOKIE, session, { maxAge: SESSION_TTL, path: "/", secure })]);
  } catch (e) {
    done(o.ret, "failed");
  }
};
