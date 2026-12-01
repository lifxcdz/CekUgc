// Proxy ke API katalog Roblox (menghindari CORS) + filter Limited/UGC + thumbnail
const LIMITED = ["Limited", "LimitedUnique", "Collectible"];

module.exports = async function handler(req, res) {
  const { mode = "new", keyword = "", cursor = "" } = req.query;

  try {
    const params = new URLSearchParams({
      SortType: "3", // 3 = baru diperbarui/dirilis
      Limit: mode === "new" ? "30" : "120",
      IncludeNotForSale: "true",
    });
    if (keyword) params.set("Keyword", String(keyword).slice(0, 60));
    if (cursor) params.set("Cursor", String(cursor));

    const r = await fetch(
      "https://catalog.roblox.com/v1/search/items/details?" + params,
      { headers: { Accept: "application/json" } }
    );
    if (!r.ok) throw new Error("Roblox API status " + r.status);
    const json = await r.json();
    let items = json.data || [];

    if (mode === "limited") {
      items = items.filter((i) =>
        (i.itemRestrictions || []).some((x) => LIMITED.includes(x))
      );
    } else if (mode === "ugc") {
      items = items.filter((i) => i.creatorTargetId !== 1);
    }

    // paling baru di atas (kalau ada tanggal dibuat), jika tidak urutan API dipertahankan
    items.sort((a, b) => {
      const ta = Date.parse(a.itemCreatedUtc || 0) || 0;
      const tb = Date.parse(b.itemCreatedUtc || 0) || 0;
      return tb - ta;
    });
    items = items.slice(0, 48);

    // thumbnail
    const thumbs = {};
    if (items.length) {
      const ids = items.map((i) => i.id).join(",");
      const t = await fetch(
        `https://thumbnails.roblox.com/v1/assets?assetIds=${ids}&size=250x250&format=Png&isCircular=false`
      );
      if (t.ok) {
        const tj = await t.json();
        (tj.data || []).forEach((d) => (thumbs[d.targetId] = d.imageUrl));
      }
    }

    const out = items.map((i) => ({
      id: i.id,
      name: i.name,
      creator: i.creatorName,
      creatorId: i.creatorTargetId,
      verified: !!i.creatorHasVerifiedBadge,
      price: i.price ?? null,
      lowestPrice: i.lowestPrice ?? null,
      priceStatus: i.priceStatus || null,
      restrictions: i.itemRestrictions || [],
      stock: i.unitsAvailableForConsumption ?? null,
      total: i.totalQuantity ?? null,
      created: i.itemCreatedUtc || null,
      thumb: thumbs[i.id] || null,
    }));

    res.setHeader(
      "Cache-Control",
      "s-maxage=30, stale-while-revalidate=60"
    );
    res.status(200).json({ items: out, next: json.nextPageCursor || null });
  } catch (e) {
    res.status(502).json({ error: String(e.message || e) });
  }
};
