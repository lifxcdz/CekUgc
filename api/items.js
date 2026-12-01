// Detail satu item (deskripsi, tanggal, terjual, sisa stok) lewat API economy Roblox
const TYPES = {
  2: "T-Shirt", 8: "Topi", 11: "Kaos", 12: "Celana", 17: "Kepala", 18: "Wajah",
  19: "Gear", 41: "Aksesori Rambut", 42: "Aksesori Wajah", 43: "Aksesori Leher",
  44: "Aksesori Bahu", 45: "Aksesori Depan", 46: "Aksesori Punggung",
  47: "Aksesori Pinggang", 61: "Emote", 64: "T-Shirt Aksesori", 65: "Kaos Aksesori",
  66: "Celana Aksesori", 67: "Jaket", 68: "Sweater", 69: "Celana Pendek",
  70: "Sepatu Kiri", 71: "Sepatu Kanan", 72: "Rok/Dress",
};

module.exports = async function handler(req, res) {
  const id = String(req.query.id || "").replace(/\D/g, "").slice(0, 15);
  if (!id) return res.status(400).json({ error: "ID tidak valid" });

  try {
    const r = await fetch(`https://economy.roblox.com/v2/assets/${id}/details`, {
      headers: { Accept: "application/json" },
    });
    if (!r.ok) throw new Error("Roblox API status " + r.status);
    const d = await r.json();

    let thumb = null;
    try {
      const t = await fetch(
        `https://thumbnails.roblox.com/v1/assets?assetIds=${id}&size=420x420&format=Png&isCircular=false`
      );
      if (t.ok) thumb = ((await t.json()).data || [])[0]?.imageUrl || null;
    } catch (e) {}

    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=120");
    res.status(200).json({
      id: d.AssetId || Number(id),
      name: d.Name,
      description: d.Description || "",
      type: TYPES[d.AssetTypeId] || "Item",
      creator: d.Creator?.Name || "-",
      creatorId: d.Creator?.CreatorTargetId ?? d.Creator?.Id ?? null,
      creatorType: d.Creator?.CreatorType || null,
      verified: !!d.Creator?.HasVerifiedBadge,
      price: d.PriceInRobux ?? null,
      forSale: !!d.IsForSale,
      limited: !!d.IsLimited,
      limitedUnique: !!d.IsLimitedUnique,
      remaining: d.Remaining ?? null,
      sales: d.Sales ?? null,
      created: d.Created || null,
      updated: d.Updated || null,
      thumb,
    });
  } catch (e) {
    res.status(502).json({ error: String(e.message || e) });
  }
};
