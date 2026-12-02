"use strict";
// POST /api/auth/logout -> hapus cookie sesi.
// Metode lain (GET dari <img>/tautan situs lain) TIDAK menghapus apa pun, supaya pengguna tidak bisa dipaksa keluar.
const { clearCookie, SESSION_COOKIE, baseUrl } = require("../_session");

module.exports = function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Gunakan metode POST" });
  }
  res.setHeader("Set-Cookie", clearCookie(SESSION_COOKIE, "/", baseUrl(req).startsWith("https")));
  res.status(200).json({ ok: true });
};
