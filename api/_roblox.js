"use strict";
/* Helper bersama untuk api/items.js dan api/item.js.
   File berawalan "_" tidak dijadikan endpoint oleh Vercel. */

const LIMITED = ["Limited", "LimitedUnique", "Collectible"];
const TIMEOUT_MS = 8000;
const BUNDLE_THUMB_SIZE = "420x420";

class HttpError extends Error {
  constructor(status, message, opts = {}) {
    super(message);
    this.status = status;
    this.retryAfter = opts.retryAfter;
    this.upstream = opts.upstream;
  }
}

const first = (v) => (Array.isArray(v) ? v[0] : v);

/* ---------- fetch + error handling ---------- */
async function rbxFetch(url, opts = {}) {
  try {
    return await fetch(url, {
      ...opts,
      headers: { Accept: "application/json", ...(opts.headers || {}) },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    if (e.name === "TimeoutError" || e.name === "AbortError")
      throw new HttpError(504, "Roblox tidak merespons (timeout)");
    throw new HttpError(502, "Gagal terhubung ke Roblox: " + (e.cause?.code || e.message));
  }
}

async function ensureOk(r) {
  if (r.ok) return r;
  if (r.status === 429)
    throw new HttpError(429, "Roblox sedang membatasi permintaan (rate limit). Coba lagi beberapa detik lagi.", {
      retryAfter: r.headers.get("retry-after") || "15",
      upstream: 429,
    });
  let detail = "";
  try { detail = (await r.json()).errors?.[0]?.message || ""; } catch (e) {}
  throw new HttpError(r.status === 404 ? 404 : 502, `Roblox API status ${r.status}${detail ? ` (${detail})` : ""}`, { upstream: r.status });
}

const rbxJson = async (url, opts) => (await ensureOk(await rbxFetch(url, opts))).json();

// Coba ulang SEKALI bila Roblox membalas 429 (batas permintaan sering hanya beberapa detik).
async function retry429(fn, { tries = 2, delay = 1500 } = {}) {
  for (let i = 1; ; i++) {
    try { return await fn(); }
    catch (e) { if (e.upstream !== 429 || i >= tries) throw e; await new Promise((r) => setTimeout(r, delay)); }
  }
}

/* POST ke API Roblox butuh x-csrf-token: request pertama dibalas 403 + token, lalu diulang. Token disimpan per host. */
const csrfTokens = new Map();
async function rbxPost(url, body) {
  const host = new URL(url).host;
  const post = (token) =>
    rbxFetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { "x-csrf-token": token } : {}) },
      body: JSON.stringify(body),
    });
  let r = await post(csrfTokens.get(host));
  if (r.status === 403 && r.headers.get("x-csrf-token")) {
    csrfTokens.set(host, r.headers.get("x-csrf-token"));
    r = await post(csrfTokens.get(host));
  }
  return (await ensureOk(r)).json();
}
const catalogDetails = async (items) => ((await rbxPost("https://catalog.roblox.com/v1/catalog/items/details", { items })).data) || [];

/* ---------- label tipe aset (id Roblox -> Indonesia) ---------- */
const ASSET_TYPES = {
  2: "T-Shirt", 8: "Topi", 11: "Kemeja", 12: "Celana", 17: "Kepala", 18: "Wajah", 19: "Gear",
  41: "Aksesori Rambut", 42: "Aksesori Wajah", 43: "Aksesori Leher", 44: "Aksesori Bahu",
  45: "Aksesori Depan", 46: "Aksesori Punggung", 47: "Aksesori Pinggang", 61: "Emote",
  64: "Aksesori T-Shirt", 65: "Aksesori Kemeja", 66: "Aksesori Celana", 67: "Aksesori Jaket",
  68: "Aksesori Sweater", 69: "Aksesori Celana Pendek", 70: "Sepatu Kiri", 71: "Sepatu Kanan",
  72: "Aksesori Rok/Gaun", 79: "Kepala Dinamis", 92: "Latar Belakang",
};
// id dikenal -> label Indonesia; selain itu pakai nama dari Roblox ("EyebrowAccessory" -> "Eyebrow Accessory")
function assetTypeLabel(id, name) {
  return ASSET_TYPES[id] || (name ? String(name).replace(/([a-z])([A-Z])/g, "$1 $2") : id != null ? `Aset #${id}` : "Aset");
}

/* ---------- cache memori (instance hangat) + stale-on-error + dedupe permintaan paralel ---------- */
const store = new Map();
const inflight = new Map();
const MAX_ENTRIES = 200;
const STALE_MS = 10 * 60 * 1000;

async function cached(key, ttl, fn) {
  const hit = store.get(key);
  if (hit && Date.now() - hit.t < hit.ttl) return { value: hit.v, stale: false };
  if (inflight.has(key)) return inflight.get(key);
  const p = (async () => {
    try {
      const v = await fn();
      store.set(key, { t: Date.now(), v, ttl: typeof ttl === "function" ? ttl(v) : ttl }); // ttl boleh fungsi(hasil)
      if (store.size > MAX_ENTRIES) {
        [...store.entries()].sort((a, b) => a[1].t - b[1].t).slice(0, store.size - MAX_ENTRIES).forEach(([k]) => store.delete(k));
      }
      return { value: v, stale: false };
    } catch (e) {
      // Roblox error/429? sajikan data lama (maks 10 menit) daripada menampilkan error
      if (hit && Date.now() - hit.t < STALE_MS) return { value: hit.v, stale: true };
      throw e;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, p);
  return p;
}

/* ---------- thumbnail (best effort, tidak boleh menggagalkan list) ---------- */
async function getThumbs(items) {
  const out = new Map();
  const assets = items.filter((i) => i.itemType !== "Bundle").map((i) => i.id);
  const bundles = items.filter((i) => i.itemType === "Bundle").map((i) => i.id);
  out.failed = false; // true bila ada permintaan thumbnail yang gagal (hasil tidak lengkap)
  const grab = (type, url) =>
    retry429(() => rbxJson(url))
      .then((j) => (j.data || []).forEach((d) => d.imageUrl && out.set(`${type}:${d.targetId}`, d.imageUrl)))
      .catch(() => { out.failed = true; });
  const jobs = [];
  if (assets.length)
    jobs.push(grab("Asset", `https://thumbnails.roblox.com/v1/assets?assetIds=${assets.join(",")}&size=250x250&format=Png&isCircular=false`));
  if (bundles.length)
    jobs.push(grab("Bundle", `https://thumbnails.roblox.com/v1/bundles/thumbnails?bundleIds=${bundles.join(",")}&size=${BUNDLE_THUMB_SIZE}&format=Png&isCircular=false`));
  await Promise.all(jobs);
  return out;
}

/* ---------- normalisasi harga/stok ---------- */
// "No Resellers" / "NoResellers" / "Off Sale" / "Free"  ->  NoResellers | OffSale | Free | null
function priceStatusCode(s) {
  const k = String(s || "").replace(/\s+/g, "").toLowerCase();
  return { free: "Free", offsale: "OffSale", noresellers: "NoResellers" }[k] || null;
}

function shapeItem(i, thumbs) {
  const status = priceStatusCode(i.priceStatus);
  const unavailable = status === "NoResellers" || status === "OffSale" || i.isOffSale === true;
  const total = i.totalQuantity > 0 ? i.totalQuantity : null; // 0 = kuantitas tak terbatas
  return {
    id: i.id,
    itemType: i.itemType || "Asset",
    name: i.name,
    creator: i.creatorName,
    creatorId: i.creatorTargetId,
    verified: !!i.creatorHasVerifiedBadge,
    // price 0 + "No Resellers" artinya habis, BUKAN gratis
    price: unavailable || typeof i.price !== "number" ? null : i.price,
    lowestPrice: i.lowestPrice > 0 ? i.lowestPrice : null,
    priceStatus: status || (i.isOffSale ? "OffSale" : null),
    restrictions: i.itemRestrictions || [],
    stock: total ? i.unitsAvailableForConsumption ?? null : null,
    total,
    created: i.itemCreatedUtc || null,
    thumb: thumbs.get(`${i.itemType || "Asset"}:${i.id}`) || null,
  };
}

function sendError(res, e) {
  const status = e instanceof HttpError ? e.status : 502;
  res.setHeader("Cache-Control", "no-store");
  if (e.retryAfter) res.setHeader("Retry-After", String(e.retryAfter));
  res.status(status).json({ error: String(e.message || e) });
}

function sendCached(res, { value, stale }, sMaxAge) {
  res.setHeader("Cache-Control", stale ? "public, s-maxage=5" : `public, s-maxage=${sMaxAge}, stale-while-revalidate=${sMaxAge * 2}`);
  if (stale) res.setHeader("X-Stale", "1");
  res.status(200).json(value);
}

module.exports = {
  LIMITED, HttpError, first, rbxFetch, ensureOk, rbxJson, retry429, rbxPost, catalogDetails,
  ASSET_TYPES, assetTypeLabel, cached, getThumbs, priceStatusCode, shapeItem, sendError, sendCached,
};
