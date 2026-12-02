"use strict";
// GET /api/avatar?username=NICKNAME  (atau ?userId=123)
// Mengembalikan item yang sedang DIPAKAI avatar tsb, lengkap dengan info Limited/UGC, harga, dan thumbnail.
const {
  LIMITED, first, rbxJson, retry429, rbxPost, catalogDetails, cached, getThumbs, shapeItem, assetTypeLabel,
  HttpError, sendError, sendCached,
} = require("./_roblox");

const NAME_RE = /^[A-Za-z0-9_]{3,20}$/;

async function resolveUser({ username, userId }) {
  let id = userId;
  if (!id) {
    const j = await rbxPost("https://users.roblox.com/v1/usernames/users", { usernames: [username], excludeBannedUsers: true });
    const u = j.data && j.data[0];
    if (!u) throw new HttpError(404, "Nickname tidak ditemukan");
    id = u.id;
  }
  let d;
  try { d = await rbxJson(`https://users.roblox.com/v1/users/${id}`); }
  catch (e) { throw e.upstream === 404 || e.upstream === 400 ? new HttpError(404, "Nickname tidak ditemukan") : e; }
  if (d.isBanned) throw new HttpError(404, "Akun ini diblokir oleh Roblox");
  return { id: d.id, name: d.name, displayName: d.displayName || d.name, verified: !!d.hasVerifiedBadge, created: d.created || null };
}

async function userThumb(id) {
  try {
    const j = await rbxJson(`https://thumbnails.roblox.com/v1/users/avatar?userIds=${id}&size=420x420&format=Png&isCircular=false`);
    return (j.data && j.data[0] && j.data[0].imageUrl) || null;
  } catch (e) { return null; }
}

const isLim = (i) => i.restrictions.some((r) => LIMITED.includes(r));
const rank = (i) => (isLim(i) ? 0 : i.creatorId != null && i.creatorId !== 1 ? 1 : 2); // Limited, UGC, lainnya

// Animasi & bagian tubuh ikut "dipakai", tapi bukan item yang dicari orang -> dipisah ke grup sendiri.
const ANIM = new Set([48, 49, 50, 51, 52, 53, 54, 55, 56, 61, 78]);
const BODY = new Set([17, 25, 26, 27, 28, 29, 30, 31]);
const groupOf = (typeId) => (ANIM.has(typeId) ? "anim" : BODY.has(typeId) ? "body" : "item");

async function build(user) {
  const [av, avatarUrl] = await Promise.all([rbxJson(`https://avatar.roblox.com/v1/users/${user.id}/avatar`), userThumb(user.id)]);
  const assets = (av.assets || []).slice(0, 100);
  const ids = [...new Set(assets.map((a) => a.id))];

  // Info katalog (Limited? harga? kreator?) & thumbnail: best effort, tidak boleh menggagalkan hasil.
  // PENTING: kegagalan (mis. 429) TIDAK boleh disamakan dengan "tidak ada di katalog" -> ditandai partial.
  let catalogOk = true;
  const [details, thumbs] = await Promise.all([
    ids.length
      ? retry429(() => catalogDetails(ids.map((id) => ({ itemType: "Asset", id })))).catch(() => { catalogOk = false; return []; })
      : [],
    getThumbs(ids.map((id) => ({ id, itemType: "Asset" }))),
  ]);
  const byId = new Map(details.map((d) => [d.id, d]));

  const items = ids.map((id) => {
    const a = assets.find((x) => x.id === id);
    const typeId = a.assetType && a.assetType.id;
    const typeLabel = assetTypeLabel(typeId, a.assetType && a.assetType.name);
    const group = groupOf(typeId);
    const d = byId.get(id);
    if (d) return { ...shapeItem(d, thumbs), typeLabel, group, listed: true };
    // listed:false = katalog menjawab tapi item tidak ada (mis. T-Shirt buatan user lama); listed:null = info gagal dimuat
    return {
      id, itemType: "Asset", name: a.name, creator: null, creatorId: null, verified: false,
      price: null, lowestPrice: null, priceStatus: null, restrictions: [], stock: null, total: null, created: null,
      thumb: thumbs.get(`Asset:${id}`) || null, typeLabel, group, listed: catalogOk ? false : null,
    };
  });
  items.sort(
    (a, b) =>
      (a.group !== "item") - (b.group !== "item") || rank(a) - rank(b) ||
      a.typeLabel.localeCompare(b.typeLabel, "id") || String(a.name).localeCompare(String(b.name), "id")
  );

  const wear = items.filter((i) => i.group === "item"); // hitungan hanya untuk item yang bisa dipakai/dibeli
  return {
    user: { ...user, avatarType: av.playerAvatarType || null, avatarUrl, profileUrl: `https://www.roblox.com/users/${user.id}/profile` },
    items,
    partial: !catalogOk || thumbs.failed, // info harga/Limited/gambar belum lengkap (rate limit) -> UI menawarkan muat ulang
    counts: {
      total: wear.length,
      limited: wear.filter(isLim).length,
      ugc: wear.filter((i) => i.creatorId != null && i.creatorId !== 1).length,
      roblox: wear.filter((i) => i.creatorId === 1).length,
      extra: items.length - wear.length, // animasi + bagian tubuh
    },
  };
}

module.exports = async function handler(req, res) {
  const username = String(first(req.query.username) || "").trim().replace(/^@/, "");
  const userId = String(first(req.query.userId) || "");
  if (userId ? !/^\d{1,19}$/.test(userId) : !NAME_RE.test(username))
    return res.status(400).json({ error: "Nickname harus 3–20 karakter: huruf, angka, atau underscore (_)." });

  try {
    const key = userId ? "id:" + userId : "name:" + username.toLowerCase();
    const u = await cached("user:" + key, 10 * 60_000, () => resolveUser({ username, userId }));
    // hasil sebagian hanya di-cache beberapa detik supaya "muat ulang" benar-benar mencoba lagi
    const result = await cached("avatar:" + u.value.id, (v) => (v.partial ? 4_000 : 60_000), () => build(u.value));
    sendCached(res, { value: result.value, stale: result.stale || u.stale }, result.value.partial ? 2 : 60);
  } catch (e) {
    sendError(res, e);
  }
};
