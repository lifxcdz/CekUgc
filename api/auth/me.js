"use strict";
// GET /api/auth/me -> { configured, user }  (dipanggil front-end saat halaman dibuka)
const { config, getSession, publicUser } = require("../_session");

module.exports = function handler(req, res) {
  const s = getSession(req);
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json({ configured: config().configured, user: s ? publicUser(s) : null });
};
