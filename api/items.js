"use strict";
// GET /api/items?mode=new|limited|ugc&keyword=...&cursor=...
// Proxy ke katalog Roblox (menghindari CORS) + filter Limited/UGC + thumbnail.
const { LIMITED, first, rbxJson, cached, getThumbs, shapeItem, sendError, sendCached } = require("./_roblox");

const MODES = ["new", "limited", "ugc"];

module.exports = async function handler(req, res) {
  const m = first(req.query.mode);
  const mode = MODES.includes(m) ? m : "new";
  const keyword = String(first(req.query.keyword) || "").trim().slice(0, 60);
  const cursor = String(first(req.query.cursor) || "");
  if (cursor && !/^[\w.\-=+/]{1,200}$/.test(cursor)) return res.status(400).json({ error: "Cursor tidak valid" });

  // Roblox hanya menerima Limit 10 / 28 / 30 (nilai lain -> HTTP 400).
  const params = new URLSearchParams({ SortType: "3", Limit: "30", IncludeNotForSale: "true" });
  // Tab Limited: minta langsung ke server Roblox (koleksi/limited saja), bukan menyaring dari item terbaru.
  if (mode === "limited") params.set("salesTypeFilter", "2");
  if (keyword) params.set("Keyword", keyword);
  if (cursor) params.set("Cursor", cursor);

  try {
    // Cache data MENTAH dari Roblox per parameter (mode "new" & "ugc" memakai parameter yang sama -> 1 request saja).
    // Filter per mode diterapkan sesudahnya, jadi tidak ada hasil yang tertukar antar-mode.
    const raw = await cached(`search:${params}`, 20_000, async () => {
      const json = await rbxJson("https://catalog.roblox.com/v1/search/items/details?" + params);
      const data = json.data || [];
      return { data, thumbs: await getThumbs(data), next: json.nextPageCursor || null };
    });

    let items = raw.value.data;
    if (mode === "limited") items = items.filter((i) => (i.itemRestrictions || []).some((x) => LIMITED.includes(x)));
    else if (mode === "ugc") items = items.filter((i) => i.creatorTargetId !== 1);

    // Terbaru di atas (urutan dari Roblox tidak selalu menurut tanggal dibuat). slice() agar array cache tidak berubah.
    // Tidak ada pemotongan jumlah item: harus sama dengan halaman Roblox supaya kursor "next" tidak melewatkan item.
    items = items.slice().sort((a, b) => (Date.parse(b.itemCreatedUtc) || 0) - (Date.parse(a.itemCreatedUtc) || 0));

    sendCached(res, { value: { items: items.map((i) => shapeItem(i, raw.value.thumbs)), next: raw.value.next }, stale: raw.stale }, 30);
  } catch (e) {
    sendError(res, e);
  }
};
