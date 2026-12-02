"use strict";
// GET /api/model3d?kind=asset|avatar&id=123
// Mengambil "manifest" 3D resmi Roblox (obj + mtl + tekstur) untuk item atau avatar.
// Balasan: { state, camera, aabb, obj, mtl, textures } ; tiap file punya url langsung (rbxcdn) dan url proxy (/api/rbxfile).
const { first, rbxJson, rbxFetch, ensureOk, cached, HttpError, sendError, sendCached } = require("./_roblox");

const HASH_RE = /^[0-9a-f]{32}$/i;

// Algoritma resmi Roblox: hash -> host t0..t7.rbxcdn.com
function hashHost(hash) {
  let n = 31;
  for (let i = 0; i < hash.length; i++) n ^= hash.charCodeAt(i);
  return `https://t${n % 8}.rbxcdn.com/${hash}`;
}

const file = (hash) => (HASH_RE.test(hash || "") ? { hash, url: hashHost(hash), proxy: `/api/rbxfile?h=${hash}` } : null);

async function build(kind, id) {
  const url =
    kind === "avatar"
      ? `https://thumbnails.roblox.com/v1/users/avatar-3d?userId=${id}`
      : `https://thumbnails.roblox.com/v1/assets-thumbnail-3d?assetId=${id}`;
  const t = await rbxJson(url);
  const state = t.state || "Error";
  if (state !== "Completed" || !t.imageUrl) return { state };

  // imageUrl menunjuk ke JSON di CDN Roblox (hanya host rbxcdn.com yang boleh dibuka)
  const u = new URL(t.imageUrl);
  if (!/^t\d\.rbxcdn\.com$/.test(u.host) || u.protocol !== "https:") throw new HttpError(502, "Sumber model 3D tidak dikenali");
  const m = await (await ensureOk(await rbxFetch(u.toString()))).json();

  const obj = file(m.obj), mtl = file(m.mtl);
  if (!obj || !mtl) return { state: "Error" };
  return {
    state: "Completed",
    camera: m.camera || null,
    aabb: m.aabb || null,
    obj,
    mtl,
    textures: (m.textures || []).map(file).filter(Boolean),
  };
}

module.exports = async function handler(req, res) {
  const id = String(first(req.query.id) || "");
  const kind = first(req.query.kind) === "avatar" ? "avatar" : "asset";
  if (!/^\d{1,19}$/.test(id)) return res.status(400).json({ error: "ID tidak valid" });
  try {
    // "Pending" = Roblox masih membuat modelnya -> cache sangat singkat agar polling di front-end benar-benar menanyakan lagi
    const r = await cached(`3d:${kind}:${id}`, (v) => (v.state === "Completed" ? 10 * 60_000 : 3_000), () => build(kind, id));
    sendCached(res, r, r.value.state === "Completed" ? 300 : 2);
  } catch (e) {
    sendError(res, e);
  }
};
