"use strict";
// GET /api/rbxfile?h=<hash 32 hex>
// Proxy file model 3D (obj/mtl/tekstur) dari CDN Roblox. Dipakai hanya bila browser tidak boleh mengambil langsung (CORS).
// Aman dari SSRF: hanya hash 32 hex yang diterima dan host dihitung di sini, bukan dari input.
const { first, rbxFetch, HttpError, sendError } = require("./_roblox");

const HASH_RE = /^[0-9a-f]{32}$/i;
const MAX_BYTES = 12 * 1024 * 1024;

module.exports = async function handler(req, res) {
  const h = String(first(req.query.h) || "");
  if (!HASH_RE.test(h)) return res.status(400).json({ error: "Hash tidak valid" });
  let n = 31;
  for (let i = 0; i < h.length; i++) n ^= h.charCodeAt(i);
  try {
    const r = await rbxFetch(`https://t${n % 8}.rbxcdn.com/${h}`, { headers: { Accept: "*/*" } });
    if (!r.ok) throw new HttpError(r.status === 404 ? 404 : 502, "File model tidak tersedia");
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > MAX_BYTES) throw new HttpError(502, "File model terlalu besar");
    res.setHeader("Content-Type", r.headers.get("content-type") || "application/octet-stream");
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable"); // isi file ditentukan oleh hash-nya
    res.statusCode = 200;
    res.end(buf);
  } catch (e) {
    sendError(res, e);
  }
};
