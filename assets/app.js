"use strict";
const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const grid = $("#grid"), msg = $("#msg"), moreBtn = $("#more"), loadbox = $("#loadbox");
const ov = $("#ov"), sheet = $("#sheet"), aov = $("#aov"), asheet = $("#asheet"), avout = $("#avout");

/* ====== KONFIGURASI ====== */
const DEMO_FALLBACK = !/^https?:$/.test(location.protocol); // data contoh HANYA bila dibuka tanpa server (file:// / pratinjau). Lewat http(s) tidak pernah aktif.
const REFRESH_MS = 60000;        // interval auto-refresh
const NEW_WINDOW = 60 * 60 * 1000;
const LIM = ["Limited", "LimitedUnique", "Collectible"];
const BASE_TITLE = document.title;
const NICK_RE = /^[A-Za-z0-9_]{3,20}$/;
const BADGE_LIM = "assets/limited.png", BADGE_LIMU = "assets/limited-u.png";

/* ====== STATE ====== */
const store = {
  get(k, d){ try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch(e){ return d; } },
  set(k, v){ try { localStorage.setItem(k, JSON.stringify(v)); } catch(e){} }
};
let mode = "new", keyword = "", cursor = null, firstLoad = true;
let page = "catalog", catalogStarted = false;
let ticket = 0, loading = false, loadingMore = false, demoOn = false;
let nextAt = Date.now() + REFRESH_MS, unread = 0, tickN = 0;
let seen = new Set(), loaded = [], freshIds = new Set();
let favs = store.get("fav_items", {});
let notifyOn = !!store.get("notify", false);
const DEFAULT_PREFS = { sort: "default", pmin: "", pmax: "", onsale: false, fresh: false };
let prefs = Object.assign({}, DEFAULT_PREFS, store.get("prefs", {}));
let auth = { available: false, configured: false, user: null };
const av = { q: "", params: null, data: null, err: null, loading: false, ticket: 0, filter: "all", retried: false, retrying: false, timer: 0, extraOpen: false };
let recent = store.get("recent_av", []);
if (!Array.isArray(recent)) recent = [];
let accessErr = "";

function loadSeen(){ seen = new Set(store.get("seen_" + mode, [])); }
function saveSeen(){ if (mode !== "fav") store.set("seen_" + mode, [...seen].slice(-400)); }
loadSeen();

/* ====== UTIL ====== */
const ESC = {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"};
const esc = t => String(t ?? "").replace(/[&<>"']/g, c => ESC[c]);
const safeUrl = u => /^(https?:\/\/|data:image\/)/i.test(u || "") ? esc(u) : "";
const norm = i => ({ ...i, restrictions: Array.isArray(i.restrictions) ? i.restrictions : [] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ic = (n, cls = "") => `<svg class="ic ${cls}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const isNum = v => /^\d+$/.test(String(v));

function ago(iso){
  if (!iso) return "";
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return "baru saja";
  if (s < 3600) return Math.floor(s/60) + " menit lalu";
  if (s < 86400) return Math.floor(s/3600) + " jam lalu";
  return Math.floor(s/86400) + " hari lalu";
}
function fmtDate(iso){ return iso ? new Date(iso).toLocaleString("id-ID",{day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"}) : "-"; }
function fmtDay(iso){ return iso ? new Date(iso).toLocaleDateString("id-ID",{day:"numeric",month:"short",year:"numeric"}) : "-"; }
const isFresh = i => freshIds.has(i.id) || (i.created && Date.now() - Date.parse(i.created) < NEW_WINDOW);
const isLimited = i => i.restrictions.some(r => LIM.includes(r));
const isFav = id => String(id) in favs;
const isUgc = i => i.creatorId != null && i.creatorId !== 1;

/* Lencana Limited memakai gambar resmi dari pengguna: assets/limited.png (Limited) dan assets/limited-u.png (Limited U). */
function limBadge(isU, isLim, big){
  if (!isU && !isLim) return "";
  const cls = "lbadge" + (big ? " big" : "");
  return isU ? `<img class="${cls}" src="${BADGE_LIMU}" alt="Limited U" draggable="false">`
             : `<img class="${cls}" src="${BADGE_LIM}" alt="Limited" draggable="false">`;
}

function priceVal(i){
  if (isLimited(i) && i.lowestPrice) return i.lowestPrice;
  if (i.price === 0) return 0;
  return i.price || null;
}
const PSTATUS = { NoResellers: "Habis terjual", OffSale: "Tidak dijual", Free: "Gratis" };
function priceText(i){
  const v = priceVal(i);
  if (v === 0) return {t:"Gratis", off:false};
  if (v != null) return {t:"R$ " + v.toLocaleString("id-ID"), off:false};
  return {t: PSTATUS[i.priceStatus] || i.priceStatus || "Tidak dijual", off:true};
}
const priceHtml = t => t.startsWith("R$ ") ? `<span class="cur">R$</span>${esc(t.slice(3))}` : esc(t);
const itemUrl = i => `https://www.roblox.com/${i.itemType === "Bundle" ? "bundles" : "catalog"}/${i.id}`;

/* ====== TOAST ====== */
const toastEl = $("#toast"); let toastT, toastAct = null;
function toast(text, action){
  toastEl.textContent = text; toastAct = action || null;
  toastEl.classList.toggle("act", !!action);
  toastEl.classList.add("on");
  clearTimeout(toastT);
  toastT = setTimeout(() => { toastEl.classList.remove("on"); toastAct = null; }, action ? 6000 : 2600);
}
toastEl.onclick = () => { if (toastAct) toastAct(); toastEl.classList.remove("on"); };

async function copyText(t){
  try { await navigator.clipboard.writeText(t); return true; } catch(e){}
  try {
    const ta = document.createElement("textarea"); ta.value = t; ta.style.cssText = "position:fixed;opacity:0";
    document.body.appendChild(ta); ta.select(); const ok = document.execCommand("copy"); ta.remove(); return ok;
  } catch(e){ return false; }
}

/* ====== LOADER ====== */
function showLoading(on, text){ loadbox.hidden = !on; if (text) $("#loadtxt").textContent = text; }

/* ====== TEMA (gelap / terang) ====== */
function setTheme(t){
  document.documentElement.dataset.theme = t; store.set("theme", t);
  const b = $("#theme"), lbl = t === "light" ? "Ganti ke tema gelap" : "Ganti ke tema terang";
  b.innerHTML = ic(t === "light" ? "moon" : "sun"); b.title = lbl; b.setAttribute("aria-label", lbl);
  $('meta[name="theme-color"]').content = t === "light" ? "#eef1ef" : "#0d1015";
}
$("#theme").onclick = () => setTheme(document.documentElement.dataset.theme === "light" ? "dark" : "light");
setTheme(document.documentElement.dataset.theme || "dark");

/* ====== NOTIFIKASI ====== */
function syncBell(){
  const ok = notifyOn && "Notification" in window && Notification.permission === "granted";
  $("#bell").setAttribute("aria-pressed", ok);
  if (notifyOn && !ok) notifyOn = false;
}
$("#bell").onclick = async () => {
  if (!("Notification" in window)) return toast("Browser ini belum mendukung notifikasi");
  if (notifyOn){ notifyOn = false; store.set("notify", false); syncBell(); return toast("Notifikasi dimatikan"); }
  let p = Notification.permission;
  if (p === "default"){ try { p = await Notification.requestPermission(); } catch(e){} }
  if (p === "granted"){ notifyOn = true; store.set("notify", true); toast("Notifikasi aktif. Kamu akan diberi tahu saat ada item baru"); }
  else toast("Izin notifikasi ditolak. Aktifkan lewat pengaturan browser");
  syncBell();
};
syncBell();

function announce(items){
  const n = items.length; if (!n) return;
  const txt = n === 1 ? "1 item baru: " + items[0].name : n + " item baru";
  toast(txt + " (ketuk untuk melihat)", () => window.scrollTo({top:0, behavior:"smooth"}));
  if (document.hidden){
    unread += n; document.title = `(${unread}) ${BASE_TITLE}`;
    if (notifyOn && "Notification" in window && Notification.permission === "granted"){
      try { new Notification("CekUGC: " + txt, { body: items.slice(0,3).map(i => i.name).join(", ") }); } catch(e){}
    }
  }
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden){ unread = 0; document.title = BASE_TITLE; if (Date.now() >= nextAt) tick(); }
});

/* ====== FAVORIT ====== */
function favCount(){ return Object.keys(favs).length; }
function findItem(id){
  const k = String(id);
  return loaded.find(x => String(x.id) === k) || (av.data && av.data.items.find(x => String(x.id) === k)) || favs[k];
}
function toggleFav(item){
  const id = String(item.id);
  if (id in favs){ delete favs[id]; toast("Dihapus dari favorit"); }
  else { favs[id] = { ...item, favAt: Date.now() }; toast("Disimpan ke favorit"); }
  store.set("fav_items", favs);
  updateFavUI();
  if (mode === "fav" && !(id in favs)){ loaded = loaded.filter(x => String(x.id) !== id); render(); }
}
function updateFavUI(){
  $("#favn").textContent = favCount(); $("#hfav").textContent = favCount();
  $$("[data-fav]").forEach(b => {
    const on = isFav(b.dataset.fav);
    b.classList.toggle("on", on); b.setAttribute("aria-pressed", on);
    if (b.classList.contains("fbtn")) b.innerHTML = ic("heart") + (on ? "Tersimpan" : "Favorit");
  });
}
function syncFavSnapshots(){
  let ch = false;
  loaded.forEach(i => { const k = String(i.id); if (k in favs && favs[k] !== i){ favs[k] = { ...favs[k], ...i }; ch = true; } });
  if (ch) store.set("fav_items", favs);
}

/* ====== FILTER & URUTAN ====== */
function view(){
  let a = loaded.slice();
  if (mode === "fav" && keyword){
    const q = keyword.toLowerCase();
    a = a.filter(i => ((i.name || "") + " " + (i.creator || "")).toLowerCase().includes(q));
  }
  if (prefs.onsale) a = a.filter(i => priceVal(i) != null);
  if (prefs.pmin !== "") a = a.filter(i => { const p = priceVal(i); return p != null && p >= +prefs.pmin; });
  if (prefs.pmax !== "") a = a.filter(i => { const p = priceVal(i); return p != null && p <= +prefs.pmax; });
  if (prefs.fresh) a = a.filter(isFresh);
  const nullLast = (fa, dir) => (x, y) => { const p = fa(x), q = fa(y); return (p == null) - (q == null) || (p == null ? 0 : dir * (p - q)); };
  const cmp = {
    created: (x, y) => (Date.parse(y.created) || 0) - (Date.parse(x.created) || 0),
    price_asc: nullLast(priceVal, 1),
    price_desc: nullLast(priceVal, -1),
    stock: nullLast(i => (i.stock != null && i.total ? i.stock : null), 1),
    name: (x, y) => String(x.name).localeCompare(String(y.name), "id")
  }[prefs.sort];
  if (cmp) a.sort(cmp);
  return a;
}
function syncTools(){
  $("#sort").value = prefs.sort; $("#pmin").value = prefs.pmin; $("#pmax").value = prefs.pmax;
  $("#onsale").setAttribute("aria-pressed", prefs.onsale); $("#onlyfresh").setAttribute("aria-pressed", prefs.fresh);
}
function savePrefs(){ store.set("prefs", prefs); render(); }
$("#sort").onchange = e => { prefs.sort = e.target.value; savePrefs(); };
$("#pmin").oninput = e => { prefs.pmin = e.target.value; savePrefs(); };
$("#pmax").oninput = e => { prefs.pmax = e.target.value; savePrefs(); };
$("#onsale").onclick = () => { prefs.onsale = !prefs.onsale; syncTools(); savePrefs(); };
$("#onlyfresh").onclick = () => { prefs.fresh = !prefs.fresh; syncTools(); savePrefs(); };
function resetFilters(){ prefs = { ...DEFAULT_PREFS }; syncTools(); savePrefs(); }
$("#reset").onclick = resetFilters;
syncTools();

/* ====== KARTU ITEM ====== */
function card(i, o = {}){
  const isU = i.restrictions.includes("LimitedUnique"), lim = isLimited(i);
  let p = priceText(i);
  if (i.listed === false) p = { t: "Di luar katalog", off: true };      // mis. T-Shirt buatan user lama
  else if (i.listed === null) p = { t: "Info belum termuat", off: true }; // katalog Roblox sedang dibatasi (429)
  const fav = isFav(i.id);
  const pct = (i.stock != null && i.total) ? Math.max(0, Math.min(100, i.stock / i.total * 100)) : null;
  const th = safeUrl(i.thumb);
  const kind = i.typeLabel || (i.itemType === "Bundle" ? "Bundle" : i.creatorId == null ? "" : i.creatorId === 1 ? "Roblox" : "UGC");
  const age = !o.plain && i.created ? `<span class="age" data-t="${esc(i.created)}">${ago(i.created)}</span>` : "";
  const can3d = i.itemType !== "Bundle";
  const url = esc(itemUrl(i));
  return `<article class="card ${lim ? "is-lim" : ""}" data-id="${esc(i.id)}">
    <div class="media">
      <a class="clink" href="${url}" tabindex="-1" aria-hidden="true">
        ${th ? `<img loading="lazy" src="${th}" alt="">` : `<div class="ph" aria-hidden="true">${ic("ugc")}</div>`}
      </a>
      <div class="badges">
        ${!o.plain && isFresh(i) ? '<span class="b-new">BARU</span>' : ""}
        ${limBadge(isU, lim)}
      </div>
      <button class="fav ${fav ? "on" : ""}" data-fav="${esc(i.id)}" aria-pressed="${fav}" aria-label="Favoritkan ${esc(i.name)}" title="Favoritkan">${ic("heart")}</button>
      ${can3d ? `<button class="d3" data-3d="${esc(i.id)}" aria-label="Lihat ${esc(i.name)} dalam 3D" title="Lihat dalam 3D">${ic("cube")}3D</button>` : ""}
    </div>
    <a class="clink body" href="${url}">
      <div class="top"><span class="kind">${esc(kind)}</span>${age}</div>
      <div class="name">${esc(i.name)}</div>
      <div class="by">${i.creator ? `oleh ${esc(i.creator)}${i.verified ? ic("check", "vf") : ""}` : "&nbsp;"}</div>
      <div class="foot">
        <span class="price ${p.off ? "off" : ""}">${priceHtml(p.t)}</span>
        <span class="stock">${pct != null ? `Stok ${esc(i.stock)}/${esc(i.total)}` : ""}</span>
      </div>
      ${pct != null ? `<div class="sbar ${pct < 15 ? "low" : ""}"><i style="width:${pct.toFixed(1)}%"></i></div>` : ""}
    </a>
  </article>`;
}

const LIMITED_TITLE = `Item <img class="title-badge" src="${BADGE_LIMU}" alt="Limited U" draggable="false">`;
const PAGES = {
  new:     ["Item terbaru",   "Item paling baru ada di paling atas dan diperbarui otomatis setiap menit.", false],
  limited: [LIMITED_TITLE,    "Koleksi Limited dan Limited U yang baru rilis di katalog Roblox, termasuk stok dan harga reseller.", true],
  ugc:     ["Item UGC",       "Karya kreator komunitas yang baru rilis. Item buatan Roblox tidak ikut ditampilkan.", false],
  fav:     ["Favorit",        "Item yang kamu simpan. Tersimpan di perangkat ini, bukan di akun Roblox.", false]
};
function setHeader(){
  const [t, s, html] = PAGES[mode] || PAGES.new;
  if (html) $("#ptitle").innerHTML = t; else $("#ptitle").textContent = t;
  $("#psub").textContent = s;
  $("#live").hidden = mode === "fav";
}

function render(){
  const list = view();
  grid.innerHTML = list.map(i => card(i)).join("");
  $("#count").textContent = list.length === loaded.length ? String(loaded.length) : `${list.length} dari ${loaded.length}`;
  $("#hnew").textContent = loaded.filter(i => i.created && Date.now() - Date.parse(i.created) < NEW_WINDOW).length;
  updateFavUI();
  if (!list.length){
    if (loaded.length) msg.innerHTML = `Tidak ada item yang cocok dengan filter.<br><button class="btn ghost sm" data-do="reset">Reset filter</button>`;
    else if (mode === "fav") msg.innerHTML = keyword ? "Tidak ada favorit yang cocok dengan pencarianmu." : "Belum ada favorit.<br><small>Ketuk ikon hati pada item untuk menyimpannya di sini.</small>";
    else msg.innerHTML = keyword ? `Tidak ada item untuk “${esc(keyword)}”.<br><small>Coba kata kunci lain atau periksa ejaannya.</small>` : "Belum ada item di kategori ini.";
    msg.hidden = false;
  } else msg.hidden = true;
  moreBtn.hidden = !cursor;
}
function setUpdated(){
  const live = $("#live");
  live.classList.remove("idle");
  $("#status").textContent = "Live · " + new Date().toLocaleTimeString("id-ID",{hour:"2-digit",minute:"2-digit",second:"2-digit"});
}
function updateAges(){ $$(".age[data-t]").forEach(el => el.textContent = ago(el.dataset.t)); }
msg.addEventListener("click", e => {
  const b = e.target.closest("[data-do]"); if (!b) return;
  if (b.dataset.do === "reset") resetFilters();
  if (b.dataset.do === "retry") hardLoad();
});

/* ====== API ====== */
function setDemo(on){ demoOn = on; $("#demo").hidden = !on; }
async function api(path, params, opts = {}){
  try {
    const r = await fetch(path + "?" + new URLSearchParams(params));
    if (!(r.headers.get("content-type") || "").includes("json")) throw new Error("API tidak tersedia");
    const j = await r.json();
    if (!r.ok){ const err = new Error(j.error || "Gagal memuat"); err.status = r.status; throw err; }
    setDemo(false);
    return j;
  } catch (e){
    if (DEMO_FALLBACK && (e.name === "TypeError" || e.message === "API tidak tersedia")){
      setDemo(true);
      return demoApi(path, params, opts);
    }
    throw e;
  }
}

/* ====== MUAT DATA KATALOG ====== */
async function hardLoad(){
  catalogStarted = true;
  const t = ++ticket;
  cursor = null; loaded = []; msg.hidden = true; moreBtn.hidden = true;
  if (mode === "fav"){
    showLoading(false);
    loaded = Object.values(favs).sort((a, b) => (b.favAt || 0) - (a.favAt || 0)).map(norm);
    render(); return;
  }
  grid.innerHTML = ""; showLoading(true, "Memuat item…");
  loading = true;
  try {
    const j = await api("/api/items", { mode, keyword });
    if (t !== ticket) return;
    cursor = j.next || null;
    loaded = (j.items || []).map(norm);
    if (!keyword){
      if (!firstLoad) loaded.forEach(i => { if (!seen.has(i.id)) freshIds.add(i.id); });
      loaded.forEach(i => seen.add(i.id));
      saveSeen();
    }
    firstLoad = false;
    syncFavSnapshots(); render(); setUpdated();
  } catch (e){
    if (t !== ticket) return;
    grid.innerHTML = "";
    msg.innerHTML = `Item belum bisa dimuat: ${esc(e.message)}<br><button class="btn ghost sm" data-do="retry">Coba lagi</button>`;
    msg.hidden = false;
    $("#live").classList.add("idle"); $("#status").textContent = "Gagal memuat";
  } finally {
    if (t === ticket){ loading = false; showLoading(false); nextAt = Date.now() + REFRESH_MS; }
  }
}

async function loadMore(){
  if (!cursor || loadingMore) return;
  const t = ticket; loadingMore = true; moreBtn.disabled = true; moreBtn.innerHTML = '<span class="ring"></span>Memuat…';
  try {
    const j = await api("/api/items", { mode, keyword, cursor });
    if (t !== ticket) return;
    const have = new Set(loaded.map(i => String(i.id)));
    loaded = loaded.concat((j.items || []).map(norm).filter(i => !have.has(String(i.id))));
    cursor = j.next || null;
    syncFavSnapshots(); render();
  } catch (e){ toast("Gagal memuat: " + e.message); }
  finally { loadingMore = false; moreBtn.disabled = false; moreBtn.textContent = "Muat lebih banyak"; moreBtn.hidden = !cursor; }
}
moreBtn.onclick = loadMore;

/* Refresh senyap: tanpa loader, posisi scroll terjaga, item baru ditambahkan di atas */
async function refresh(manual){
  if (page !== "catalog") return;
  if (mode === "fav"){ if (manual) toast("Favorit tersimpan di perangkat ini"); return; }
  if (loading) return;
  const t = ticket; loading = true; $("#rf").classList.add("busy");
  try {
    const j = await api("/api/items", { mode, keyword }, { refresh: true });
    if (t !== ticket) return;
    const fresh = (j.items || []).map(norm);
    const have = new Map(loaded.map(i => [String(i.id), i]));
    const added = [];
    fresh.forEach(i => { const h = have.get(String(i.id)); if (h) Object.assign(h, i); else added.push(i); });
    const reallyNew = keyword ? [] : added.filter(i => !seen.has(i.id));
    reallyNew.forEach(i => freshIds.add(i.id));
    if (!keyword){ fresh.forEach(i => seen.add(i.id)); saveSeen(); }
    loaded = added.concat(loaded);
    syncFavSnapshots();
    const y = window.scrollY, h0 = document.documentElement.scrollHeight;
    render();
    if (added.length && y > 200) window.scrollBy(0, document.documentElement.scrollHeight - h0);
    setUpdated();
    if (reallyNew.length) announce(reallyNew);
    else if (manual) toast("Sudah yang terbaru");
  } catch (e){
    $("#live").classList.add("idle"); $("#status").textContent = "Gagal memperbarui";
    if (manual) toast("Gagal memperbarui: " + e.message);
  } finally {
    loading = false; $("#rf").classList.remove("busy"); nextAt = Date.now() + REFRESH_MS;
  }
}
$("#rf").onclick = () => refresh(true);

const anyOverlay = () => ov.classList.contains("on") || aov.classList.contains("on");
function tick(){
  const now = Date.now();
  const paused = page !== "catalog" || mode === "fav" || !!keyword || anyOverlay() || (document.hidden && !notifyOn);
  if (!paused && now >= nextAt && !loading) refresh(false);
  $("#next").textContent = mode === "fav" ? "" : paused ? "· dijeda" : "· refresh " + Math.max(0, Math.ceil((nextAt - now) / 1000)) + " dtk";
  if (++tickN % 30 === 0) updateAges();
}
setInterval(tick, 1000);

/* ====== NAVIGASI (sidebar + menu bawah di ponsel) ====== */
function syncNav(){
  const cur = page === "avatar" ? "avatar" : mode;
  $$("[data-nav]").forEach(b => {
    if (b.dataset.nav === cur) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
}
function showPage(p){
  page = p; document.body.dataset.page = p;
  $("#pg-catalog").hidden = p !== "catalog"; $("#pg-avatar").hidden = p !== "avatar";
  syncNav(); setHeader();
  const want = p === "avatar" ? (av.data ? "avatar=" + av.data.user.name : null) : "";
  if (want !== null && !ov.classList.contains("on")) setHash(want);
}
function goCatalog(m){
  const wasCatalog = page === "catalog", changed = m !== mode;
  mode = m; showPage("catalog");
  if (changed || wasCatalog || !catalogStarted){ loadSeen(); firstLoad = seen.size === 0; hardLoad(); }
}
function gotoAvatar(arg){
  showPage("avatar");
  if (arg){ checkAvatar(arg); return; }
  if (auth.user && !av.data && !av.loading && !av.err){ checkAvatar({ userId: auth.user.id }); return; } // sudah login: langsung tampilkan avatarnya
  renderAvatar();
  if (window.matchMedia && matchMedia("(hover:hover)").matches) $("#avq").focus({ preventScroll: true });
}
$$("[data-nav]").forEach(b => b.onclick = () => {
  const n = b.dataset.nav;
  if (n === "avatar") gotoAvatar(); else goCatalog(n);
  window.scrollTo({ top: 0 });
});

let deb;
$("#q").addEventListener("input", e => { clearTimeout(deb); deb = setTimeout(() => { keyword = e.target.value.trim(); hardLoad(); }, 450); });
document.addEventListener("keydown", e => {
  if (e.key === "/" && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName) && !anyOverlay()){
    e.preventDefault(); (page === "avatar" ? $("#avq") : $("#q")).focus();
  }
});

/* ====== KLIK KARTU (katalog & hasil avatar) ====== */
function onCardClick(e){
  const f = e.target.closest("[data-fav]");
  if (f){ const it = findItem(f.dataset.fav); if (it) toggleFav(it); return true; }
  const d = e.target.closest("[data-3d]");
  if (d){ openDetail(d.dataset["3d"], d, { view3d: true }); return true; }
  const a = e.target.closest(".clink");
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return false; // Ctrl+klik = buka Roblox langsung
  e.preventDefault();
  openDetail(a.closest(".card").dataset.id, a);
  return true;
}
grid.addEventListener("click", onCardClick);
document.addEventListener("error", e => {
  const t = e.target; if (t.tagName !== "IMG") return;
  if (t.closest(".card, .s2d")) t.style.visibility = "hidden";
  else if (t.closest(".pfp")) t.replaceWith(document.createTextNode(t.dataset.i || "?")); // foto profil gagal -> inisial
}, true);

/* ====== PANGGUNG FOTO / 3D ====== */
// Satu komponen dipakai di detail item dan di profil avatar. Foto 2D langsung tampil, model 3D baru dimuat saat diminta.
const NO3D = {
  asset: "Item ini belum punya model 3D di Roblox. Biasanya T-Shirt, Kemeja, dan Celana hanya berupa gambar datar.",
  avatar: "Roblox belum bisa menyiapkan model 3D untuk avatar ini."
};
async function fetchManifest(kind, id, alive, onWait){
  for (let k = 0; k < 8; k++){
    const m = await api("/api/model3d", { kind, id });
    if (m.state !== "Pending") return m;
    if (k === 0) onWait();
    await sleep(2500);
    if (!alive()) throw Object.assign(new Error("dibatalkan"), { cancelled: true });
  }
  return { state: "Pending" };
}
function createStage(host, o){
  host.classList.add("stage");
  const th = safeUrl(o.thumb);
  host.innerHTML = `
    <div class="s2d">${th ? `<img src="${th}" alt="${esc(o.label || "")}">` : ""}</div>
    <div class="plate"></div>
    <canvas class="s3d" aria-label="Model 3D ${esc(o.label || "")}. Seret untuk memutar, gulir untuk zoom."></canvas>
    <div class="smode" role="group" aria-label="Mode tampilan">
      <button type="button" data-m="2d" aria-pressed="true">${ic("image")}Foto</button>
      <button type="button" data-m="3d" aria-pressed="false" ${o.can3d ? "" : 'disabled title="Bundle belum punya tampilan 3D"'}>${ic("cube")}3D</button>
    </div>
    <div class="stool" hidden>
      <button type="button" data-t="spin" aria-pressed="true" title="Putar otomatis" aria-label="Putar otomatis">${ic("spin")}</button>
      <button type="button" data-t="reset" title="Kembalikan sudut awal" aria-label="Kembalikan sudut awal">${ic("focus")}</button>
    </div>
    <div class="shint" hidden>Seret untuk memutar, gulir atau cubit untuk zoom.</div>
    <div class="sstate" hidden></div>`;
  const q = s => host.querySelector(s);
  const cv = q(".s3d"), state = q(".sstate"), tools = q(".stool"), hint = q(".shint");
  const spinBtn = q('[data-t="spin"]');
  let viewer = null, want3d = false, dead = false, tk = 0, busy = false;

  const setPressed = m => host.querySelectorAll("[data-m]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.m === m)));
  function showState(kind, html, retry){
    state.className = "sstate " + kind; state.hidden = false;
    state.innerHTML = kind === "loading"
      ? `<div class="dots" aria-hidden="true"><i></i><i></i><i></i></div><span>${html}</span>`
      : `${ic("cube", "big")}<div>${html}</div>${retry ? `<button class="btn ghost sm" type="button" data-retry>Coba lagi</button>` : ""}`;
  }
  const hideState = () => { state.hidden = true; };

  async function enter3d(){
    if (!o.can3d || dead) return;
    want3d = true; setPressed("3d");
    const my = ++tk;
    if (viewer){
      host.classList.add("m3d"); cv.classList.add("ready"); tools.hidden = false; hint.hidden = false; hideState(); viewer.resume(); return;
    }
    if (busy) return;
    busy = true;
    showState("loading", "Memuat model 3D…");
    try {
      const m = await fetchManifest(o.kind, o.id, () => !dead && want3d, () => showState("loading", "Roblox sedang menyiapkan model 3D…"));
      if (dead) return;
      if (m.state !== "Completed"){
        showState("empty", m.state === "Pending" ? "<b>Model masih disiapkan.</b><br>Coba lagi beberapa saat lagi." : `<b>Belum ada tampilan 3D.</b><br>${NO3D[o.kind]}`, m.state === "Pending");
        return;
      }
      host.classList.add("m3d");              // kanvas harus tampil dulu supaya ukurannya terbaca
      const v = new Viewer3D(cv, {
        onInteract: () => spinBtn.setAttribute("aria-pressed", String(v.autoRotate)),
        onLost: () => { viewer = null; showState("error", "<b>Tampilan 3D terhenti.</b><br>Muat ulang model untuk melanjutkan.", true); },
      });
      await v.load(m);
      if (dead){ v.destroy(); return; }
      viewer = v;
      cv.classList.add("ready"); tools.hidden = false; hint.hidden = false; hideState();
      if (want3d) host.classList.add("m3d");
      else { viewer.pause(); host.classList.remove("m3d"); tools.hidden = true; hint.hidden = true; }
    } catch (e){
      if (dead || e.cancelled) return;
      host.classList.remove("m3d");
      showState("error", `<b>Model 3D belum bisa dibuka.</b><br>${esc(e.message || "Terjadi kesalahan")}`, true);
    } finally { busy = false; }
  }
  function enter2d(){
    want3d = false; ++tk; setPressed("2d");
    host.classList.remove("m3d"); tools.hidden = true; hint.hidden = true;
    if (viewer) viewer.pause();
    if (!viewer) hideState();
  }
  host.addEventListener("click", e => {
    const m = e.target.closest("[data-m]");
    if (m){ if (m.disabled) return; if (m.dataset.m === "3d") enter3d(); else enter2d(); return; }
    if (e.target.closest("[data-retry]")){ hideState(); enter3d(); return; }
    const t = e.target.closest("[data-t]");
    if (t && viewer){
      if (t.dataset.t === "spin"){ viewer.setAutoRotate(!viewer.autoRotate); t.setAttribute("aria-pressed", String(viewer.autoRotate)); }
      else viewer.reset();
    }
  });
  if (o.start3d && o.can3d) enter3d();
  return {
    setThumb(url){ const u = safeUrl(url); const s = q(".s2d"); if (u && s && !s.querySelector("img")) s.innerHTML = `<img src="${u}" alt="${esc(o.label || "")}">`; },
    destroy(){ dead = true; if (viewer) viewer.destroy(); viewer = null; host.innerHTML = ""; host.classList.remove("m3d"); },
  };
}

/* ====== OVERLAY (detail & akses) ====== */
const lockScroll = () => { document.body.style.overflow = "hidden"; };
const unlockScroll = () => { document.body.style.overflow = anyOverlay() ? "hidden" : ""; };
function trapTab(e, root){
  if (e.key !== "Tab") return;
  const f = $$(".ov.on a[href],.ov.on button:not([disabled]),.ov.on input,.ov.on select").filter(x => root.contains(x) && x.offsetParent !== null);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first){ e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
}
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && umenuEl){ closeUserMenu(true); return; }
  const open = aov.classList.contains("on") ? aov : ov.classList.contains("on") ? ov : null;
  if (!open) return;
  if (e.key === "Escape"){ if (open === aov) closeAccess(true); else closeDetail(); return; }
  trapTab(e, open);
});

/* ====== DETAIL ITEM ====== */
let curItem = null, detailTicket = 0, lastTrigger = null, hashBefore = "", detailStage = null;
function setHash(h){ try { history.replaceState(null, "", h ? "#" + h : location.href.split("#")[0]); } catch(e){} }
function closeDetail(){
  detailTicket++; ov.classList.remove("on"); unlockScroll(); setHash(hashBefore);
  if (detailStage){ detailStage.destroy(); detailStage = null; }
  if (lastTrigger && document.contains(lastTrigger)) lastTrigger.focus();
}
ov.addEventListener("click", e => { if (e.target === ov) closeDetail(); });

function fromDetail(d){
  const o = {
    id: d.id, itemType: d.itemType, name: d.name, creator: d.creator, verified: d.verified, thumb: d.thumb,
    restrictions: d.limitedUnique ? ["LimitedUnique"] : d.limited ? ["Limited"] : [],
    price: d.forSale && d.price != null ? d.price : null, lowestPrice: d.lowestPrice,
    created: d.created, stock: d.remaining, total: d.total
  };
  Object.keys(o).forEach(k => o[k] == null && k !== "price" && delete o[k]);
  return o;
}

async function openDetail(id, trigger, opts = {}){
  const my = ++detailTicket; lastTrigger = trigger || null;
  const base = findItem(id); curItem = base || null;
  hashBefore = /^#item=/.test(location.hash) ? "" : location.hash.slice(1);
  if (detailStage){ detailStage.destroy(); detailStage = null; }
  ov.classList.add("on"); lockScroll(); setHash("item=" + id);
  const isBundle = !!base && base.itemType === "Bundle";
  sheet.innerHTML = `<button class="x" data-close aria-label="Tutup">${ic("x")}</button>
    <div class="dgrid">
      <div class="dstage"><div class="stage" id="dstage"></div></div>
      <div class="dbody"><h2>${esc((base && base.name) || "Memuat…")}</h2><div class="dby"><div class="dots" aria-hidden="true"><i></i><i></i><i></i></div><span>Memuat detail…</span></div></div>
    </div>`;
  detailStage = createStage(sheet.querySelector("#dstage"), {
    kind: "asset", id, thumb: base && base.thumb, label: base && base.name, can3d: !isBundle, start3d: !!opts.view3d,
  });
  sheet.querySelector(".x").focus();
  const body = () => sheet.querySelector(".dbody");
  try {
    let d;
    try { d = await api("/api/item", isBundle ? { id, type: "Bundle" } : { id }, {}); }
    catch (err) {
      // tautan langsung (#item=ID) tidak tahu tipenya: coba sebagai bundle
      if (!base && /tidak ditemukan/i.test(err.message)) d = await api("/api/item", { id, type: "Bundle" }, {});
      else throw err;
    }
    if (my !== detailTicket) return;
    const lim = d.limited || d.limitedUnique;
    const forSale = d.forSale && d.price != null;
    const priceTxt = forSale ? (d.price === 0 ? "Gratis" : "R$ " + d.price.toLocaleString("id-ID")) : (d.lowestPrice ? "Reseller mulai R$ " + d.lowestPrice.toLocaleString("id-ID") : d.priceStatus === "NoResellers" ? "Habis · belum ada reseller" : lim ? "Hanya lewat reseller" : "Tidak dijual");
    const creatorLink = d.creatorId && isNum(d.creatorId) ? `https://www.roblox.com/${d.creatorType === "Group" ? "communities" : "users"}/${d.creatorId}/profile` : null;
    curItem = { ...(base || {}), ...fromDetail(d), thumb: d.thumb || (base && base.thumb) };
    if (detailStage){
      detailStage.setThumb(curItem.thumb);
      if (d.itemType === "Bundle") sheet.querySelector('[data-m="3d"]').disabled = true;
    }
    body().innerHTML = `
      <h2>${esc(d.name)}</h2>
      <div class="dby"><span>oleh ${creatorLink ? `<a target="_blank" rel="noopener noreferrer" href="${esc(creatorLink)}">${esc(d.creator)}</a>` : esc(d.creator)}${d.verified ? ic("check", "vf") : ""}</span></div>
      ${lim ? `<div class="dbadge">${limBadge(d.limitedUnique, !d.limitedUnique, true)}</div>` : ""}
      <div class="dprice ${forSale ? "" : "off"}">${forSale ? priceHtml(priceTxt) : esc(priceTxt)}</div>
      <div class="info">
        <div><small>Tipe</small><b>${esc(d.type)}</b></div>
        <div><small>Terjual</small><b>${d.sales != null ? d.sales.toLocaleString("id-ID") : "-"}</b></div>
        <div><small>Dibuat</small><b>${fmtDate(d.created)}</b></div>
        <div><small>Diperbarui</small><b>${fmtDate(d.updated)}</b></div>
        ${d.remaining != null ? `<div><small>Sisa stok</small><b>${d.remaining.toLocaleString("id-ID")}${d.total ? " / " + d.total.toLocaleString("id-ID") : ""}</b></div>` : ""}
        <div><small>ID item</small><b>${esc(d.id)}</b></div>
      </div>
      ${d.description ? `<div class="desc">${esc(d.description)}</div>` : ""}
      <div class="acts">
        <button class="abtn fbtn" data-fav="${esc(d.id)}">${ic("heart")}Favorit</button>
        <button class="abtn" data-act="copy">Salin ID</button>
        <button class="abtn" data-act="share">Bagikan</button>
      </div>
      <a class="btn block" target="_blank" rel="noopener noreferrer" href="${esc(itemUrl(d))}">Buka di Roblox ${ic("ext")}</a>`;
    updateFavUI();
  } catch (e){
    if (my !== detailTicket) return;
    const b = body(); if (b) b.querySelector(".dby").textContent = "Detail belum bisa dimuat: " + e.message;
  }
}
sheet.addEventListener("click", async e => {
  if (e.target.closest("[data-close]")) return closeDetail();
  if (e.target.closest("[data-fav]")){ if (curItem) toggleFav(curItem); return; }
  const a = e.target.closest("[data-act]"); if (!a || !curItem) return;
  if (a.dataset.act === "copy") toast(await copyText(String(curItem.id)) ? "ID item disalin" : "Gagal menyalin");
  if (a.dataset.act === "share"){
    const url = location.href.split("#")[0] + "#item=" + curItem.id;
    if (navigator.share){ try { await navigator.share({ title: curItem.name, url }); return; } catch(err){ if (err.name === "AbortError") return; } }
    toast(await copyText(url) ? "Tautan disalin" : "Gagal menyalin");
  }
});

/* ====== AKUN: TAMU atau LOGIN ROBLOX (OAuth resmi, tanpa kata sandi) ====== */
async function loadAuth(){
  try {
    const r = await fetch("/api/auth/me", { credentials: "same-origin" });
    if (!(r.headers.get("content-type") || "").includes("json")) throw new Error("tidak ada API");
    const j = await r.json();
    auth = { available: true, configured: !!j.configured, user: j.user || null };
  } catch (e){ auth = { available: false, configured: false, user: null }; }
}
const initial = s => (String(s || "?").trim()[0] || "?").toUpperCase();
function pfp(u, size){
  const p = safeUrl(u.picture);
  const ini = initial(u.displayName || u.username);
  return `<span class="pfp ${size || ""}">${p ? `<img src="${p}" data-i="${esc(ini)}" alt="" referrerpolicy="no-referrer">` : esc(ini)}</span>`;
}
function renderAccount(){
  const u = auth.user, side = $("#acct"), mob = $("#acct2");
  if (u){
    side.innerHTML = `${pfp(u)}<span class="at"><b>${esc(u.displayName)}</b><small>@${esc(u.username)}</small></span>${ic("chev", "chev")}`;
    side.setAttribute("aria-haspopup", "menu"); mob.setAttribute("aria-haspopup", "menu");
    mob.innerHTML = pfp(u, "sm"); mob.setAttribute("aria-label", "Menu akun " + u.displayName);
  } else {
    side.innerHTML = `<span class="pfp">${ic("user")}</span><span class="at"><b>Tamu</b><small>Belum masuk</small></span><span class="go">Masuk</span>`;
    side.setAttribute("aria-haspopup", "dialog"); mob.setAttribute("aria-haspopup", "dialog");
    mob.innerHTML = ic("user"); mob.setAttribute("aria-label", "Masuk dengan Roblox");
  }
  $("#avme").hidden = !u;
}

/* -- jendela masuk (tamu) -- */
function renderAccess(){
  const close = `<button class="x" data-close aria-label="Tutup">${ic("x")}</button>`;
  const can = auth.available && auth.configured;
  asheet.innerHTML = `${close}<div class="adlg">
    <div class="ahead">
      <svg class="logo" aria-hidden="true"><use href="#i-logo"/></svg>
      <h2>Masuk ke CekUGC</h2>
    </div>
    <p class="lead">Semua fitur tetap bisa dipakai tanpa akun. Masuk dengan Roblox kalau kamu mau avatarmu terbuka lebih cepat.</p>
    ${accessErr ? `<div class="note err" role="alert">${esc(accessErr)}</div>` : ""}
    <ul class="perks">
      <li><span class="pi">${ic("bolt")}</span><div><b>Avatarmu terbuka satu ketukan</b><span>Item yang kamu pakai langsung muncul di Cek Avatar, lengkap dengan model 3D.</span></div></li>
      <li><span class="pi">${ic("shield")}</span><div><b>Kata sandi tidak lewat di sini</b><span>Kamu masuk lewat halaman resmi Roblox, bukan formulir di situs ini.</span></div></li>
      <li><span class="pi">${ic("eye")}</span><div><b>Hanya data publik yang dibaca</b><span>ID, username, nama tampilan, dan foto profil. Tidak ada izin lain.</span></div></li>
    </ul>
    <div class="abtns">
      ${can ? `<a class="btn" id="loginbtn" href="/api/auth/login?return=/">${ic("user")}Masuk dengan Roblox</a>`
            : `<button class="btn" id="loginbtn" disabled>${ic("user")}Masuk dengan Roblox</button>`}
      <button class="btn ghost" data-act="guest">Lanjut sebagai tamu</button>
    </div>
    ${can ? "" : `<div class="afine">${auth.available ? "Login Roblox belum diaktifkan di server ini." : "Login butuh server, jadi belum tersedia di mode contoh."} Kamu tetap bisa lanjut sebagai tamu.</div>`}
  </div>`;
}
let accessTrigger = null;
function openAccess(){
  closeUserMenu();
  accessTrigger = document.activeElement;
  renderAccess(); aov.classList.add("on"); lockScroll();
  const f = asheet.querySelector("#loginbtn:not([disabled])") || asheet.querySelector("[data-act]");
  if (f) f.focus();
}
function closeAccess(persistGuest){
  aov.classList.remove("on"); unlockScroll(); accessErr = "";
  if (persistGuest && !auth.user) store.set("entry", "guest");
  if (accessTrigger && accessTrigger !== document.body && document.contains(accessTrigger)) accessTrigger.focus();
  accessTrigger = null;
}
async function logout(){
  let ok = false;
  try { ok = (await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" })).ok; } catch(e){}
  if (!ok) return toast("Belum bisa keluar. Coba lagi.");
  auth.user = null; store.set("entry", "guest");
  renderAccount(); toast("Kamu sudah keluar");
}
aov.addEventListener("click", e => {
  if (e.target === aov || e.target.closest("[data-close]")) return closeAccess(true);
  if (e.target.closest('[data-act="guest"]')) closeAccess(true);
});

/* -- menu akun (sudah masuk): jendela kecil di dekat tombol -- */
let umenuEl = null, umenuTrigger = null;
function closeUserMenu(refocus){
  if (!umenuEl) return;
  umenuEl.remove(); umenuEl = null;
  if (refocus && umenuTrigger) umenuTrigger.focus();
  umenuTrigger = null;
}
function openUserMenu(trigger){
  if (umenuEl){ closeUserMenu(); return; }
  const u = auth.user; if (!u) return;
  umenuTrigger = trigger;
  const el = document.createElement("div");
  el.className = "umenu"; el.setAttribute("role", "menu"); el.id = "umenu";
  el.innerHTML = `<div class="who">${pfp(u, "lg")}<div><b>${esc(u.displayName)}</b><small>@${esc(u.username)}</small></div></div>
    <hr>
    <button role="menuitem" data-act="myavatar">${ic("cube")}Cek avatar saya</button>
    ${isNum(u.id) ? `<a role="menuitem" target="_blank" rel="noopener noreferrer" href="https://www.roblox.com/users/${esc(u.id)}/profile">${ic("user")}Profil Roblox${ic("ext", "ext")}</a>` : ""}
    <button role="menuitem" data-act="logout">${ic("logout")}Keluar</button>`;
  document.body.appendChild(el); umenuEl = el;
  const r = trigger.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight, m = 10;
  let left = Math.min(Math.max(m, r.left), innerWidth - w - m);
  if (r.right - w >= m && r.left + w > innerWidth - m) left = r.right - w;
  const below = r.top < innerHeight / 2;
  el.style.left = left + "px";
  el.style.top = Math.max(m, below ? r.bottom + 8 : r.top - h - 8) + "px";
  const first = el.querySelector("button,a"); if (first) first.focus();
}
document.addEventListener("pointerdown", e => {
  if (umenuEl && !umenuEl.contains(e.target) && !(umenuTrigger && umenuTrigger.contains(e.target))) closeUserMenu();
});
addEventListener("resize", () => closeUserMenu());
document.addEventListener("click", async e => {
  const a = e.target.closest("#umenu [data-act]"); if (!a) return;
  const k = a.dataset.act; closeUserMenu();
  if (k === "logout") await logout();
  if (k === "myavatar" && auth.user) gotoAvatar({ userId: auth.user.id });
});
function onAcct(e){
  const b = e.currentTarget;
  if (auth.user) openUserMenu(b); else openAccess();
}
$("#acct").onclick = onAcct;
$("#acct2").onclick = onAcct;

/* ====== CEK AVATAR ====== */
function remember(name){
  recent = [name, ...recent.filter(n => String(n).toLowerCase() !== name.toLowerCase())].slice(0, 6);
  store.set("recent_av", recent); renderRecent();
}
function renderRecent(){
  const el = $("#avrecent"), list = recent.filter(n => NICK_RE.test(String(n)));
  el.hidden = !list.length;
  el.innerHTML = list.length
    ? `<span>Terakhir dicek:</span>${list.map(n => `<button class="chip" type="button" data-av="${esc(n)}">${esc(n)}</button>`).join("")}<button class="chip plain" type="button" data-avclear>Hapus riwayat</button>`
    : "";
}
$("#avrecent").addEventListener("click", e => {
  const b = e.target.closest("[data-av]");
  if (b) return checkAvatar(b.dataset.av);
  if (e.target.closest("[data-avclear]")){ recent = []; store.set("recent_av", recent); renderRecent(); }
});

const prepAvatar = j => ({ ...j, items: (j.items || []).map(norm), counts: j.counts || { total: 0, limited: 0, ugc: 0, roblox: 0, extra: 0 } });
let avStage = null;
const killAvStage = () => { if (avStage){ avStage.destroy(); avStage = null; } };

async function checkAvatar(arg){
  const my = ++av.ticket;
  clearTimeout(av.timer); av.retrying = false; av.retried = false;
  let params, shown;
  if (arg && typeof arg === "object"){ params = { userId: String(arg.userId) }; shown = auth.user ? auth.user.username : ""; }
  else {
    shown = String(arg == null ? "" : arg).trim().replace(/^@/, "");
    if (!NICK_RE.test(shown)){
      $("#avq").value = shown; av.q = shown; av.data = null; av.loading = false; av.params = null;
      av.err = Object.assign(new Error("Nickname harus 3–20 karakter: huruf, angka, atau garis bawah (_)."), { status: 400 });
      renderAvatar(); return;
    }
    params = { username: shown };
  }
  $("#avq").value = shown; av.q = shown; av.params = params;
  av.loading = true; av.err = null; av.data = null; av.filter = "all";
  renderAvatar();
  let j = null, err = null;
  try { j = await api("/api/avatar", params); } catch (e){ err = e; }
  if (my !== av.ticket) return;
  av.loading = false;
  if (err){ av.err = err; renderAvatar(); return; }
  av.data = prepAvatar(j); av.q = j.user.name; $("#avq").value = j.user.name;
  remember(j.user.name);
  if (page === "avatar") setHash("avatar=" + j.user.name);
  // Roblox kadang membatasi permintaan: info harga/Limited belum lengkap -> coba lagi sekali otomatis
  if (av.data.partial){ av.retried = true; av.retrying = true; av.timer = setTimeout(() => reloadAvatar(my), 5200); }
  renderAvatar();
}
async function reloadAvatar(my){
  if (my !== av.ticket || !av.data || !av.params) return;
  av.retrying = true; renderAvList();
  try {
    const j = await api("/api/avatar", av.params);
    if (my !== av.ticket) return;
    av.data = prepAvatar(j);
  } catch (e){ if (my !== av.ticket) return; }
  av.retrying = false; renderAvList(); updateProfMeta(); updateFavUI();
}

function profileHTML(d){
  const u = d.user, c = d.counts;
  return `<aside class="prof">
    <div id="avstage"></div>
    <div class="pinfo">
      <div>
        <div class="pname">${esc(u.displayName)}${u.verified ? ic("check", "vf") : ""}</div>
        <div class="puser">@${esc(u.name)} · ID ${esc(u.id)}</div>
      </div>
      <div class="pmeta">
        <div><small>Bergabung</small><b>${esc(fmtDay(u.created))}</b></div>
        <div><small>Tipe avatar</small><b>${esc(u.avatarType || "-")}</b></div>
        <div><small>Item dipakai</small><b id="pm-total">${c.total}</b></div>
        <div><small>Limited / UGC</small><b id="pm-lu">${c.limited} / ${c.ugc}</b></div>
      </div>
      <div class="pbtns">
        ${isNum(u.id) ? `<a class="btn ghost" target="_blank" rel="noopener noreferrer" href="https://www.roblox.com/users/${esc(u.id)}/profile">Profil Roblox ${ic("ext")}</a>` : ""}
        <button class="btn ghost" data-avdo="share">Salin tautan hasil</button>
      </div>
    </div>
  </aside>`;
}
function updateProfMeta(){
  const d = av.data, a = $("#pm-total"), b = $("#pm-lu"); if (!d || !a || !b) return;
  a.textContent = d.counts.total; b.textContent = `${d.counts.limited} / ${d.counts.ugc}`;
}
function listHTML(d){
  const c = d.counts, f = av.filter;
  const items = d.items.filter(i => i.group === "item"), extra = d.items.filter(i => i.group !== "item");
  const shown = items.filter(i => f === "all" ? true : f === "limited" ? isLimited(i) : f === "ugc" ? isUgc(i) : i.creatorId === 1);
  const seg = [["all", "Semua", c.total], ["limited", "Limited", c.limited], ["ugc", "UGC", c.ugc], ["roblox", "Roblox", c.roblox]];
  const partial = d.partial
    ? `<div class="note">${av.retrying
        ? `<span class="ring"></span><span>Melengkapi info harga dan status Limited…</span>`
        : `<span>Sebagian info (harga, Limited/UGC, gambar) belum termuat karena Roblox sedang membatasi permintaan.</span><button class="btn ghost sm" data-avdo="reload">Muat ulang</button>`}</div>`
    : "";
  return `${partial}
    <div class="listhead">
      <div class="gh">Sedang dipakai <span>· ${c.total} item</span></div>
      <div class="seg" role="group" aria-label="Filter item">${seg.map(([k, l, n]) =>
        `<button type="button" data-seg="${k}" aria-pressed="${f === k}" ${n === 0 && k !== "all" ? "disabled" : ""}>${l}<em>${n}</em></button>`).join("")}</div>
    </div>
    ${shown.length ? `<div class="grid sm">${shown.map(i => card(i, { plain: true })).join("")}</div>`
      : `<div class="msg">${items.length ? "Tidak ada item di kategori ini." : "Avatar ini tidak memakai item apa pun."}</div>`}
    ${extra.length ? `<details class="extra" ${av.extraOpen ? "open" : ""}><summary>Animasi dan bagian tubuh · ${extra.length}</summary><div class="grid sm">${extra.map(i => card(i, { plain: true })).join("")}</div></details>` : ""}`;
}
function renderAvList(){
  const el = $("#avlist"); if (!el || !av.data) return;
  el.innerHTML = listHTML(av.data); updateFavUI();
}
function renderAvatar(){
  killAvStage();
  if (av.loading){
    avout.innerHTML = `<div class="loadbox" role="status"><div class="dots" aria-hidden="true"><i></i><i></i><i></i></div><span>Mengambil data avatar…</span></div>`;
    return;
  }
  if (av.err){
    const st = av.err.status, nf = st === 404 && /tidak ditemukan/i.test(av.err.message);
    avout.innerHTML = `<div class="msg" role="alert">${esc(av.err.message)}${nf ? `<br><small>Pakai username (bukan nama tampilan) dan periksa ejaannya.</small>` : ""}${st === 404 || st === 400 ? "" : `<br><button class="btn ghost sm" data-avdo="retry">Coba lagi</button>`}</div>`;
    return;
  }
  const d = av.data;
  if (!d){ avout.innerHTML = `<div class="msg">Masukkan nickname Roblox di atas untuk melihat item yang sedang dipakai avatarnya.</div>`; return; }
  avout.innerHTML = `<div class="avres">${profileHTML(d)}<div id="avlist"></div></div>`;
  renderAvList();
  avStage = createStage($("#avstage"), { kind: "avatar", id: d.user.id, thumb: d.user.avatarUrl, label: "Avatar " + d.user.displayName, can3d: true });
}
avout.addEventListener("toggle", e => { if (e.target.matches && e.target.matches("details.extra")) av.extraOpen = e.target.open; }, true);
avout.addEventListener("click", async e => {
  const s = e.target.closest("[data-seg]");
  if (s){ av.filter = s.dataset.seg; renderAvList(); return; }
  const a = e.target.closest("[data-avdo]");
  if (a){
    const k = a.dataset.avdo;
    if (k === "retry" && av.params) checkAvatar(av.params.userId ? { userId: av.params.userId } : av.params.username);
    if (k === "reload") reloadAvatar(av.ticket);
    if (k === "share" && av.data){
      const url = location.href.split("#")[0] + "#avatar=" + av.data.user.name;
      toast(await copyText(url) ? "Tautan disalin" : "Gagal menyalin");
    }
    return;
  }
  if (e.target.closest(".stage")) return;
  onCardClick(e);
});
$("#avform").addEventListener("submit", e => { e.preventDefault(); checkAvatar($("#avq").value); });
$("#avme").onclick = () => { if (auth.user) checkAvatar({ userId: auth.user.id }); };

/* ====== SCROLL KE ATAS ====== */
const topBtn = $("#top");
addEventListener("scroll", () => topBtn.classList.toggle("on", scrollY > 700), { passive: true });
topBtn.onclick = () => scrollTo({ top: 0, behavior: "smooth" });

/* ====== DATA CONTOH (hanya saat API tidak tersedia & DEMO_FALLBACK = true) ====== */
const DEMO = { items: null, seq: 0 };
const ADJ = ["Neon","Void","Golden","Cyber","Pixel","Lava","Sakura","Galaxy","Frost","Retro","Toxic","Batik"];
const NOUN = ["Crown","Shades","Wings","Halo","Horns","Visor"];
const MAKERS = ["StudioKopi","NusaLabs","Aksara","BatikBlox","Pixelwarung","JakartaDev","GarudaUGC"];
function demoThumb(k){
  const n = Math.floor(k / 12) % 6, l = 24 + (k * 7) % 14, hue = [152, 48, 200, 22, 280, 175][n];
  const fill = `hsl(${hue} 70% ${62 + (k * 5) % 18}%)`;
  const mirror = p => `<g transform="translate(200 0) scale(-1 1)">${p}</g>`;
  const wing = `<path d="M100 105 C75 45 25 50 20 55 C28 90 40 120 70 138 C55 140 45 150 42 152 C80 172 102 150 100 120 Z"/>`;
  const horn = `<path d="M62 150 C40 105 48 62 78 38 C74 82 92 104 92 150 Z"/>`;
  const shapes = [
    `<path d="M40 140 L40 70 L80 105 L100 55 L120 105 L160 70 L160 140 Z"/><rect x="40" y="146" width="120" height="14" rx="4"/>`,
    `<rect x="26" y="80" width="64" height="44" rx="15"/><rect x="110" y="80" width="64" height="44" rx="15"/><rect x="88" y="94" width="24" height="8"/>`,
    wing + mirror(wing),
    `<ellipse cx="100" cy="100" rx="62" ry="24" fill="none" stroke="${fill}" stroke-width="14"/>`,
    horn + mirror(horn),
    `<path d="M22 86 Q100 52 178 86 L166 132 Q100 152 34 132 Z"/>`
  ];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><g fill="${fill}" stroke="rgba(255,255,255,.35)" stroke-width="3" stroke-linejoin="round">${shapes[n]}</g></svg>`;
  return "data:image/svg+xml;utf8," + encodeURIComponent(svg);
}
const DEMO_AVATAR_IMG = "data:image/svg+xml;utf8," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><g fill="#6c7788"><circle cx="100" cy="72" r="27"/><path d="M52 170c0-31 20-52 48-52s48 21 48 52z"/></g></svg>`);
function demoMake(k, ms){
  const kind = ["limited","ugc-limited","ugc-limited","ugc"][k % 4];
  const r = ((k * 9301 + 49297) % 233280) / 233280;
  const it = { id: 14200000 + k * 137, kind, name: `${ADJ[k % 12]} ${NOUN[Math.floor(k / 12) % 6]}`,
    creator: kind === "limited" ? "Roblox" : MAKERS[k % MAKERS.length], creatorId: kind === "limited" ? 1 : 100 + (k % 7), verified: kind === "limited" || k % 5 === 0,
    thumb: demoThumb(k), restrictions: [], price: null, created: new Date(ms).toISOString() };
  if (kind === "limited"){
    it.restrictions = [k % 8 === 0 ? "LimitedUnique" : "Limited"];
    it.lowestPrice = Math.round(300 + r * 9000); it.priceStatus = "Hanya reseller";
  } else if (kind === "ugc-limited"){
    it.restrictions = ["LimitedUnique"]; it.price = Math.round((50 + r * 1950) / 10) * 10;
    it.total = [500, 1000, 2500, 5000][k % 4]; it.stock = Math.max(1, Math.round(it.total * (0.03 + r * 0.9)));
  } else {
    it.price = k % 6 === 3 ? 0 : Math.round(20 + r * 480);
    if (k % 9 === 4){ it.price = null; it.priceStatus = "Offsale"; }
  }
  return it;
}
function demoInit(){
  if (DEMO.items) return;
  const now = Date.now();
  DEMO.items = Array.from({ length: 72 }, (_, k) => demoMake(k, now - (k * 9 + 2) * 60000));
}
function demoAvatar(p){
  const name = String(p.username || "demo_user");
  if (/^(tidakada|notfound)/i.test(name)){ const e = new Error("Nickname tidak ditemukan"); e.status = 404; throw e; }
  demoInit();
  let h = 0; for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const base = h % 40, labels = ["Aksesori Rambut","Aksesori Wajah","Aksesori Punggung","Aksesori Leher","Topi","Kemeja","Celana","Aksesori Bahu"];
  const items = labels.map((typeLabel, n) => {
    const it = demoMake(base + n, Date.now() - (n + 1) * 20 * 86400000);
    return { ...it, itemType: "Asset", typeLabel, group: "item", listed: true, creatorId: it.kind === "limited" ? 1 : 100 + ((base + n) % 7) };
  });
  const anim = ["Run","Walk","Idle"].map((a, n) => ({ id: 2510230574 + n, itemType: "Asset", name: "Rthro " + a, creator: "Roblox", creatorId: 1, verified: true,
    restrictions: [], price: null, priceStatus: "OffSale", thumb: demoThumb(60 + n), typeLabel: a + " Animation", group: "anim", listed: true }));
  const n = items.map(norm);
  return { user: { id: 1000 + base, name, displayName: name, verified: base % 3 === 0, created: "2019-05-14T08:00:00Z", avatarType: "R15", avatarUrl: DEMO_AVATAR_IMG, profileUrl: "https://www.roblox.com/" },
    items: [...items, ...anim], partial: false,
    counts: { total: items.length, limited: n.filter(isLimited).length, ugc: n.filter(isUgc).length, roblox: n.filter(i => i.creatorId === 1).length, extra: anim.length } };
}

/* Model 3D contoh (permata + cincin) dibuat langsung di browser, supaya penampil 3D bisa dicoba tanpa server. */
function demoModel(seed){
  const hue = [152, 48, 200, 22, 280, 175][seed % 6];
  const cv = document.createElement("canvas"); cv.width = cv.height = 256;
  const g = cv.getContext("2d");
  const grad = g.createLinearGradient(0, 0, 256, 256);
  grad.addColorStop(0, `hsl(${hue} 80% 70%)`); grad.addColorStop(.5, `hsl(${hue} 75% 48%)`); grad.addColorStop(1, `hsl(${(hue + 40) % 360} 80% 36%)`);
  g.fillStyle = grad; g.fillRect(0, 0, 256, 256);
  g.fillStyle = "rgba(255,255,255,.22)";
  for (let i = 0; i < 8; i++) g.fillRect(i * 32, 0, 14, 256);
  const hash = "d3a0" + "0123456789abcdef0123456789ab";
  const V = [], F = [], N = 8, R = 1;
  V.push("v 0 1.4 0", "v 0 -1.4 0");
  for (let i = 0; i < N; i++){ const a = i / N * Math.PI * 2; V.push(`v ${(Math.cos(a) * R).toFixed(4)} 0 ${(Math.sin(a) * R).toFixed(4)}`); }
  const UV = ["vt 0.5 1", "vt 0.5 0"];
  for (let i = 0; i <= N; i++) UV.push(`vt ${(i / N).toFixed(4)} 0.5`);
  for (let i = 0; i < N; i++){
    const a = 3 + i, b = 3 + (i + 1) % N, ua = 3 + i, ub = 4 + i;
    F.push(`f 1/1 ${b}/${ub} ${a}/${ua}`);
    F.push(`f 2/2 ${a}/${ua} ${b}/${ub}`);
  }
  let off = V.length; const uvOff = UV.length;
  const TS = 28, TT = 10, RR = 1.55, rr = 0.2;
  for (let i = 0; i < TS; i++) for (let j = 0; j < TT; j++){
    const u = i / TS * Math.PI * 2, v = j / TT * Math.PI * 2;
    V.push(`v ${((RR + rr * Math.cos(v)) * Math.cos(u)).toFixed(4)} ${(rr * Math.sin(v)).toFixed(4)} ${((RR + rr * Math.cos(v)) * Math.sin(u)).toFixed(4)}`);
  }
  const ring = [];
  for (let i = 0; i < TS; i++) for (let j = 0; j < TT; j++){
    const a = off + 1 + i * TT + j, b = off + 1 + ((i + 1) % TS) * TT + j, c = off + 1 + ((i + 1) % TS) * TT + (j + 1) % TT, d = off + 1 + i * TT + (j + 1) % TT;
    ring.push(`f ${a} ${b} ${c} ${d}`);
  }
  void uvOff;
  const obj = [...V, ...UV, "usemtl gem", ...F, "usemtl ring", ...ring].join("\n");
  const mtl = `newmtl gem\nKd 1 1 1\nmap_Kd ${hash}\nnewmtl ring\nKd 1 0.88 0.1\n`;
  return { state: "Completed", camera: { position: { x: 3.2, y: 2.2, z: 5.6 } },
    obj: { text: obj }, mtl: { text: mtl }, textures: [{ hash, dataUrl: cv.toDataURL("image/png") }] };
}

async function demoApi(path, p, opts){
  await sleep(260); demoInit();
  if (path === "/api/avatar") return demoAvatar(p);
  if (path === "/api/model3d"){
    if (String(p.id) === "1") return { state: "Error" };
    return demoModel(Number(p.id) || 0);
  }
  if (path === "/api/item"){
    const it = DEMO.items.find(x => String(x.id) === String(p.id));
    if (!it) throw new Error("Item tidak ditemukan");
    const r = ((it.id * 7) % 1000) / 1000;
    return { id: it.id, name: it.name, creator: it.creator, creatorId: 1, creatorType: "User", verified: it.verified,
      type: "Aksesori", sales: Math.round(r * 8000), created: it.created, updated: it.created,
      description: "Item contoh untuk mode demo CekUGC.\nData asli muncul setelah situs dijalankan dengan server.",
      limited: it.restrictions.includes("Limited"), limitedUnique: it.restrictions.includes("LimitedUnique"),
      forSale: it.price != null, price: it.price, remaining: it.stock ?? null, total: it.total ?? null, thumb: it.thumb };
  }
  if (opts.refresh && Math.random() < 0.5){ // simulasi item baru rilis
    DEMO.items.unshift(demoMake(100 + DEMO.seq++, Date.now()));
  }
  let a = DEMO.items;
  if (p.mode === "limited") a = a.filter(i => i.restrictions.some(r => LIM.includes(r)));
  if (p.mode === "ugc") a = a.filter(i => i.kind !== "limited");
  if (p.keyword){ const q = p.keyword.toLowerCase(); a = a.filter(i => (i.name + " " + i.creator).toLowerCase().includes(q)); }
  const off = +(p.cursor || 0), size = 24;
  return { items: a.slice(off, off + size).map(i => ({ ...i })), next: off + size < a.length ? String(off + size) : null };
}

/* ====== MULAI ====== */
const splash = $("#splash"), bootT0 = Date.now();
let booted = false;
function finishBoot(){
  if (booted) return; booted = true;
  renderAccount();
  setTimeout(() => {                       // loading screen tampil minimal ±0,8 dtk supaya tidak berkedip
    splash.classList.add("off");
    setTimeout(() => splash.remove(), 450);
    afterBoot();
  }, Math.max(0, 800 - (Date.now() - bootT0)));
}
function afterBoot(){
  const q = new URLSearchParams(location.search), res = q.get("login");
  if (res){ try { history.replaceState(null, "", location.pathname + location.hash); } catch(e){} }
  const item = location.hash.match(/^#item=(\d+)/);
  if (res === "ok"){
    if (auth.user){
      store.set("entry", "roblox");
      toast(`Masuk sebagai ${auth.user.displayName}. Ketuk untuk cek avatarmu`, () => gotoAvatar({ userId: auth.user.id }));
    } else { accessErr = "Login berhasil, tetapi sesi tidak terbaca. Pastikan browser mengizinkan cookie."; openAccess(); }
    return;
  }
  const errs = { denied: "Login dibatalkan. Kamu bisa mencobanya lagi kapan saja.", failed: "Login gagal. Coba lagi beberapa saat lagi.", unconfigured: "Login Roblox belum diaktifkan di server ini." };
  if (errs[res]){ accessErr = errs[res]; openAccess(); return; }
  if (item){ openDetail(item[1]); return; }
  if (page === "catalog" && !auth.user && !store.get("entry", null)) openAccess(); // kunjungan pertama: pilih tamu / login
}
(function boot(){
  const av0 = location.hash.match(/^#avatar=([A-Za-z0-9_]{3,20})$/);
  firstLoad = seen.size === 0;
  updateFavUI(); renderRecent(); renderAccount(); setHeader(); syncNav();
  const tasks = [loadAuth()];
  if (av0){ showPage("avatar"); tasks.push(checkAvatar(av0[1])); }
  else tasks.push(hardLoad());
  Promise.allSettled(tasks).then(finishBoot);
  setTimeout(finishBoot, 8000);            // pengaman: loading screen tidak boleh menggantung
})();
