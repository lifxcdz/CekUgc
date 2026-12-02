"use strict";
// GET /api/item?id=123[&type=Asset|Bundle]  -> detail satu item (dipakai panel detail di front-end)
const { first, rbxJson, catalogDetails, cached, getThumbs, priceStatusCode, assetTypeLabel, HttpError, sendError, sendCached } = require("./_roblox");


async function assetDetail(id) {
  const [e, thumbs] = await Promise.all([
    rbxJson(`https://economy.roblox.com/v2/assets/${id}/details`),
    getThumbs([{ id, itemType: "Asset" }]),
  ]);
  const c = e.Creator || {};
  const cd = e.CollectiblesItemDetails || null;
  const limitedUnique = !!e.IsLimitedUnique;
  const limited = !!e.IsLimited || (!!cd?.IsLimited && !limitedUnique);
  const remaining = typeof e.Remaining === "number" ? e.Remaining : null;
  // Economy API tetap melapor IsForSale=true & harga 0 untuk limited yang stoknya habis -> itu BUKAN gratis.
  const soldOut = (limited || limitedUnique || !!cd) && remaining === 0;
  const forSale = !!e.IsForSale && !soldOut;
  const lowestPrice = cd?.CollectibleLowestResalePrice > 0 ? cd.CollectibleLowestResalePrice : null;
  return {
    id: e.AssetId || Number(id),
    itemType: "Asset",
    name: e.Name,
    description: e.Description || "",
    creator: c.Name,
    creatorId: c.CreatorTargetId || c.Id,
    creatorType: c.CreatorType,
    verified: !!c.HasVerifiedBadge,
    type: assetTypeLabel(e.AssetTypeId),
    sales: typeof e.Sales === "number" ? e.Sales : null,
    created: e.Created || null,
    updated: e.Updated || null,
    limited,
    limitedUnique,
    forSale,
    price: forSale && typeof e.PriceInRobux === "number" ? e.PriceInRobux : null,
    lowestPrice,
    priceStatus: forSale || lowestPrice ? null : soldOut ? "NoResellers" : "OffSale",
    remaining,
    total: cd?.TotalQuantity > 0 ? cd.TotalQuantity : null,
    thumb: thumbs.get(`Asset:${id}`) || null,
  };
}

async function bundleDetail(id) {
  const [list, thumbs] = await Promise.all([
    catalogDetails([{ itemType: "Bundle", id: Number(id) }]),
    getThumbs([{ id, itemType: "Bundle" }]),
  ]);
  const b = list[0];
  if (!b) throw new HttpError(404, "Item tidak ditemukan");
  const r = b.itemRestrictions || [];
  const status = priceStatusCode(b.priceStatus);
  const forSale = typeof b.price === "number" && !b.isOffSale && status !== "NoResellers" && status !== "OffSale";
  return {
    id: b.id,
    itemType: "Bundle",
    name: b.name,
    description: b.description || "",
    creator: b.creatorName,
    creatorId: b.creatorTargetId,
    creatorType: b.creatorType,
    verified: !!b.creatorHasVerifiedBadge,
    type: "Bundle",
    sales: null,
    created: b.itemCreatedUtc || null,
    updated: null,
    limited: r.includes("Limited"),
    limitedUnique: r.includes("LimitedUnique") || r.includes("Collectible"),
    forSale,
    price: forSale ? b.price : null,
    lowestPrice: b.lowestPrice > 0 ? b.lowestPrice : null,
    priceStatus: forSale ? null : status || "OffSale",
    remaining: b.totalQuantity > 0 ? b.unitsAvailableForConsumption ?? null : null,
    total: b.totalQuantity > 0 ? b.totalQuantity : null,
    thumb: thumbs.get(`Bundle:${id}`) || null,
  };
}

module.exports = async function handler(req, res) {
  const id = String(first(req.query.id) || "");
  if (!/^\d{1,19}$/.test(id)) return res.status(400).json({ error: "ID item tidak valid" });
  const type = first(req.query.type) === "Bundle" ? "Bundle" : "Asset";
  try {
    const result = await cached(`item:${type}:${id}`, 30_000, () => (type === "Bundle" ? bundleDetail(id) : assetDetail(id)));
    sendCached(res, result, 30);
  } catch (e) {
    if (e.upstream === 400 || e.upstream === 404) e = new HttpError(404, "Item tidak ditemukan");
    sendError(res, e);
  }
};
