"use strict";
// GET /api/auth/login[?return=/]  -> mulai "Masuk dengan Roblox" (OAuth 2.0 authorization code + PKCE)
const crypto = require("crypto");
const { first } = require("../_roblox");
const { config, sign, cookie, OAUTH_COOKIE, baseUrl, safeReturn, withParam, redirect } = require("../_session");

module.exports = function handler(req, res) {
  const c = config();
  const ret = safeReturn(first(req.query.return));
  if (!c.configured) return redirect(res, withParam(ret, "login", "unconfigured"));

  const state = crypto.randomBytes(16).toString("hex");
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const base = baseUrl(req);
  const redirectUri = process.env.ROBLOX_REDIRECT_URI || base + "/api/auth/callback";

  // state + code_verifier disimpan di cookie bertanda tangan (10 menit), dicek lagi di /callback
  res.setHeader(
    "Set-Cookie",
    cookie(OAUTH_COOKIE, sign({ state, verifier, ret, ru: redirectUri, exp: Math.floor(Date.now() / 1000) + 600 }, c.secret), {
      maxAge: 600, path: "/api/auth", secure: base.startsWith("https"),
    })
  );

  const u = new URL("https://apis.roblox.com/oauth/v1/authorize");
  u.search = new URLSearchParams({
    client_id: c.clientId,
    redirect_uri: redirectUri,
    scope: "openid profile", // hanya identitas publik: ID, username, display name, foto profil
    response_type: "code",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  redirect(res, u.toString());
};
