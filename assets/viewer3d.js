"use strict";
/* Penampil 3D mandiri (WebGL, tanpa library).
   Membaca model OBJ + MTL + tekstur dari Roblox, lalu menampilkannya dengan kontrol putar / zoom.

   const v = new Viewer3D(canvas, { onInteract });
   await v.load(manifest);   // manifest dari /api/model3d (atau data contoh: file bisa berisi {text} / {dataUrl})
   v.setAutoRotate(true); v.reset(); v.pause(); v.resume(); v.destroy();
*/
(function () {
  const HASH_RE = /[0-9a-f]{32}/i;
  const MAX_TEX = 2048;

  const hashUrl = (h) => { let n = 31; for (let i = 0; i < h.length; i++) n ^= h.charCodeAt(i); return `https://t${n % 8}.rbxcdn.com/${h}`; };

  /* ---------- matematika kecil (matriks kolom-utama) ---------- */
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  function perspective(fovy, asp, n, f) {
    const t = 1 / Math.tan(fovy / 2), nf = 1 / (n - f);
    return [t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) * nf, -1, 0, 0, 2 * f * n * nf, 0];
  }
  function lookAt(e, c, up) {
    const z = norm(sub(e, c)), x = norm(cross(up, z)), y = cross(z, x);
    return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1];
  }

  /* ---------- pengambilan file: langsung ke CDN Roblox, bila diblokir (CORS) lewat proxy /api/rbxfile ---------- */
  async function getFile(file, kind, ctx) {
    if (file.text != null && kind === "text") return file.text;
    if (file.dataUrl) { const r = await fetch(file.dataUrl); return kind === "text" ? r.text() : r.blob(); }
    const direct = file.url, proxy = file.proxy;
    const order = ctx.proxyFirst ? [proxy, direct] : [direct, proxy];
    let last;
    for (const u of order) {
      if (!u) continue;
      try {
        const r = await fetch(u, { mode: "cors" });
        if (!r.ok) throw new Error("HTTP " + r.status);
        const out = kind === "text" ? await r.text() : await r.blob();
        if (u === proxy && direct) ctx.proxyFirst = true; // langsung gagal, proxy berhasil -> file berikutnya langsung lewat proxy
        return out;
      } catch (e) { last = e; }
    }
    throw last || new Error("Gagal mengunduh file model");
  }

  /* ---------- parser OBJ / MTL ---------- */
  function parseOBJ(text) {
    const P = [], T = [], N = [], groups = new Map();
    let cur = null;
    const group = (name) => {
      if (!groups.has(name)) groups.set(name, { name, pos: [], nor: [], uv: [] });
      return groups.get(name);
    };
    cur = group("");
    const idx = (s, len) => { const n = parseInt(s, 10); return n < 0 ? len + n : n - 1; };
    const lines = text.split("\n");
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      const c = line.charCodeAt(0);
      if (c === 118 /* v */) {
        const t = line.trim().split(/\s+/);
        if (t[0] === "v") P.push([+t[1], +t[2], +t[3]]);
        else if (t[0] === "vt") T.push([+t[1], +t[2]]);
        else if (t[0] === "vn") N.push([+t[1], +t[2], +t[3]]);
      } else if (c === 102 /* f */) {
        const t = line.trim().split(/\s+/).slice(1);
        if (t.length < 3) continue;
        const vs = t.map((s) => {
          const a = s.split("/");
          return { p: P[idx(a[0], P.length)], t: a[1] ? T[idx(a[1], T.length)] : null, n: a[2] ? N[idx(a[2], N.length)] : null };
        });
        for (let i = 1; i < vs.length - 1; i++) {
          const tri = [vs[0], vs[i], vs[i + 1]];
          if (!tri[0].p || !tri[1].p || !tri[2].p) continue;
          const fn = norm(cross(sub(tri[1].p, tri[0].p), sub(tri[2].p, tri[0].p)));
          for (const v of tri) {
            cur.pos.push(v.p[0], v.p[1], v.p[2]);
            const n = v.n || fn;
            cur.nor.push(n[0], n[1], n[2]);
            cur.uv.push(v.t ? v.t[0] : 0, v.t ? v.t[1] : 0);
          }
        }
      } else if (line.startsWith("usemtl")) {
        cur = group(line.slice(6).trim());
      }
    }
    return [...groups.values()].filter((g) => g.pos.length);
  }

  function parseMTL(text) {
    const mats = {};
    let m = null;
    for (const raw of text.split("\n")) {
      const line = raw.trim();
      if (!line || line[0] === "#") continue;
      const sp = line.search(/\s/);
      const key = sp < 0 ? line : line.slice(0, sp), val = sp < 0 ? "" : line.slice(sp + 1).trim();
      if (key === "newmtl") { m = mats[val] = { kd: [0.8, 0.8, 0.8], opacity: 1, map: null, alphaMap: null }; continue; }
      if (!m) continue;
      if (key === "Kd") { const a = val.split(/\s+/).map(Number); m.kd = [a[0], a[1], a[2]]; }
      else if (key === "d") m.opacity = Number(val);
      else if (key === "Tr") m.opacity = 1 - Number(val);
      else if (key === "map_Kd") m.map = (val.split(/\s+/).pop() || "").split("/").pop();
      else if (key === "map_d") m.alphaMap = (val.split(/\s+/).pop() || "").split("/").pop();
    }
    return mats;
  }

  /* ---------- gambar -> tekstur (diubah ke ukuran pangkat dua supaya aman di WebGL1) ---------- */
  async function blobToCanvas(blob) {
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const pot = (n) => Math.min(MAX_TEX, 1 << Math.round(Math.log2(Math.max(1, n))));
      const w = pot(img.naturalWidth), h = pot(img.naturalHeight);
      const cv = document.createElement("canvas");
      cv.width = w; cv.height = h;
      cv.getContext("2d").drawImage(img, 0, 0, w, h);
      return cv;
    } finally { URL.revokeObjectURL(url); }
  }

  const VS = `
attribute vec3 aPos; attribute vec3 aNor; attribute vec2 aUv;
uniform mat4 uProj, uView; uniform mat3 uNrm;
varying vec3 vN; varying vec3 vV; varying vec2 vUv;
void main(){
  vec4 vp = uView * vec4(aPos, 1.0);
  vV = -vp.xyz; vN = uNrm * aNor; vUv = aUv;
  gl_Position = uProj * vp;
}`;
  const FS = `
precision mediump float;
varying vec3 vN; varying vec3 vV; varying vec2 vUv;
uniform sampler2D uTex; uniform float uHasTex; uniform vec4 uColor; uniform float uCut;
void main(){
  vec4 c = uColor;
  if (uHasTex > 0.5) c *= texture2D(uTex, vUv);
  if (c.a < uCut) discard;
  vec3 n = normalize(vN);
  if (dot(n, normalize(vV)) < 0.0) n = -n;               // dua sisi
  vec3 l1 = normalize(vec3(-0.45, 0.70, 0.60));
  vec3 l2 = normalize(vec3(0.65, -0.15, 0.45));
  float hemi = 0.5 + 0.5 * n.y;
  float lit = 0.50 + 0.18 * hemi + 0.46 * max(dot(n, l1), 0.0) + 0.16 * max(dot(n, l2), 0.0);
  gl_FragColor = vec4(c.rgb * lit, c.a);
}`;

  class Viewer3D {
    constructor(canvas, opts = {}) {
      this.cv = canvas;
      this.onInteract = opts.onInteract || (() => {});
      this.onLost = opts.onLost || (() => {});
      const gl = canvas.getContext("webgl", { alpha: true, antialias: true, premultipliedAlpha: false, preserveDrawingBuffer: !!opts.preserve }) ||
                 canvas.getContext("experimental-webgl", { alpha: true, antialias: true, premultipliedAlpha: false });
      if (!gl) throw new Error("Browser ini tidak mendukung WebGL, jadi tampilan 3D tidak bisa dibuka.");
      this.gl = gl;
      this.autoRotate = true;
      this.running = false;
      this.parts = [];
      this.tex = [];
      this.az = 0.6; this.el = 0.22; this.dist = 5; this.target = [0, 0, 0]; this.radius = 1;
      this.fov = 36 * Math.PI / 180;
      this.pointers = new Map();
      this._initGL();
      this._bind();
    }

    _initGL() {
      const gl = this.gl;
      const sh = (type, src) => {
        const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error("Shader gagal: " + gl.getShaderInfoLog(s));
        return s;
      };
      const pr = gl.createProgram();
      gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS));
      gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error("Program 3D gagal dibuat");
      this.pr = pr;
      this.loc = {
        aPos: gl.getAttribLocation(pr, "aPos"), aNor: gl.getAttribLocation(pr, "aNor"), aUv: gl.getAttribLocation(pr, "aUv"),
        uProj: gl.getUniformLocation(pr, "uProj"), uView: gl.getUniformLocation(pr, "uView"), uNrm: gl.getUniformLocation(pr, "uNrm"),
        uTex: gl.getUniformLocation(pr, "uTex"), uHasTex: gl.getUniformLocation(pr, "uHasTex"),
        uColor: gl.getUniformLocation(pr, "uColor"), uCut: gl.getUniformLocation(pr, "uCut"),
      };
      gl.enable(gl.DEPTH_TEST);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }

    /* ---- kontrol: seret = putar, gulir / cubit = zoom ---- */
    _bind() {
      const cv = this.cv;
      this._h = {
        down: (e) => {
          cv.setPointerCapture && cv.setPointerCapture(e.pointerId);
          this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
          this._pinch = null;
          this._touched();
        },
        move: (e) => {
          const p = this.pointers.get(e.pointerId); if (!p) return;
          if (this.pointers.size === 1) {
            this.az -= (e.clientX - p.x) * 0.0095;
            this.el = Math.max(-1.35, Math.min(1.35, this.el + (e.clientY - p.y) * 0.0095));
          }
          p.x = e.clientX; p.y = e.clientY;
          if (this.pointers.size === 2) {
            const [a, b] = [...this.pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
            if (this._pinch) this._zoom(this._pinch / d);
            this._pinch = d;
          }
        },
        up: (e) => { this.pointers.delete(e.pointerId); this._pinch = null; },
        wheel: (e) => { e.preventDefault(); this._touched(); this._zoom(Math.exp(e.deltaY * 0.0014)); },
        lost: (e) => { e.preventDefault(); this.running = false; this.onLost(); },
        key: (e) => {
          const k = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] }[e.key];
          if (k) { e.preventDefault(); this._touched(); this.az += k[0]; this.el = Math.max(-1.35, Math.min(1.35, this.el + k[1])); }
          else if (e.key === "+" || e.key === "=") this._zoom(0.88);
          else if (e.key === "-") this._zoom(1.14);
        },
      };
      const h = this._h;
      cv.addEventListener("pointerdown", h.down);
      cv.addEventListener("pointermove", h.move);
      cv.addEventListener("pointerup", h.up);
      cv.addEventListener("pointercancel", h.up);
      cv.addEventListener("wheel", h.wheel, { passive: false });
      cv.addEventListener("webglcontextlost", h.lost);
      cv.addEventListener("keydown", h.key);
      cv.tabIndex = 0;
      this._ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => this._resize()) : null;
      if (this._ro) this._ro.observe(cv);
    }
    _touched() { if (this.autoRotate) { this.autoRotate = false; this.onInteract(); } }
    _zoom(f) { this.dist = Math.max(this.radius * 1.15, Math.min(this.radius * 9, this.dist * f)); }
    _resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2), w = Math.max(1, Math.round(this.cv.clientWidth * dpr)), h = Math.max(1, Math.round(this.cv.clientHeight * dpr));
      if (this.cv.width !== w || this.cv.height !== h) { this.cv.width = w; this.cv.height = h; }
    }

    /* ---- muat model ---- */
    async load(manifest) {
      const ctx = { proxyFirst: false };
      const [objText, mtlText] = await Promise.all([getFile(manifest.obj, "text", ctx), getFile(manifest.mtl, "text", ctx)]);
      const groups = parseOBJ(objText);
      if (!groups.length) throw new Error("Model kosong");
      const mats = parseMTL(mtlText);

      // tekstur yang dipakai (unik)
      const known = new Map((manifest.textures || []).map((t) => [t.hash, t]));
      const need = new Set();
      Object.values(mats).forEach((m) => {
        for (const k of ["map", "alphaMap"]) {
          const mm = m[k] && m[k].match(HASH_RE);
          m[k] = mm ? mm[0] : null;
          if (m[k]) need.add(m[k]);
        }
      });
      const gl = this.gl;
      const texOf = new Map();
      await Promise.all([...need].map(async (h) => {
        const f = known.get(h) || { hash: h, url: hashUrl(h), proxy: "/api/rbxfile?h=" + h };
        try {
          const cv = await blobToCanvas(await getFile(f, "blob", ctx));
          const t = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, t);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
          texOf.set(h, t); this.tex.push(t);
        } catch (e) { /* tekstur gagal: model tetap tampil dengan warna dasar */ }
      }));

      // buffer + batas model
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      const buf = (arr) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.STATIC_DRAW); return b; };
      this.parts = groups.map((g) => {
        for (let i = 0; i < g.pos.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], g.pos[i + k]); mx[k] = Math.max(mx[k], g.pos[i + k]); }
        const m = mats[g.name] || { kd: [0.78, 0.78, 0.78], opacity: 1, map: null, alphaMap: null };
        const tex = m.map ? texOf.get(m.map) : null;
        const blend = m.opacity < 0.99 || !!m.alphaMap;
        return {
          n: g.pos.length / 3, pos: buf(g.pos), nor: buf(g.nor), uv: buf(g.uv),
          tex: tex || null, color: [m.kd[0], m.kd[1], m.kd[2], Math.min(1, Math.max(0, m.opacity))], blend,
        };
      });
      this.parts.sort((a, b) => a.blend - b.blend); // yang tembus pandang digambar terakhir

      const c = [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2];
      this.target = c;
      this.radius = Math.max(0.001, Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) / 2);
      this.bounds = { min: mn, max: mx };

      // sudut awal = sudut kamera pada gambar 2D Roblox (bila ada)
      const cam = manifest.camera && manifest.camera.position;
      if (cam && isFinite(cam.x)) {
        const d = norm(sub([cam.x, cam.y, cam.z], c));
        this.home = { az: Math.atan2(d[0], d[2]), el: Math.max(-0.6, Math.min(0.9, Math.asin(d[1]))) };
      } else this.home = { az: 0.6, el: 0.22 };
      this.reset(true);
      this._resize();
      this.start();
    }

    _fitDist() {
      const asp = this.cv.clientWidth / Math.max(1, this.cv.clientHeight);
      return (this.radius / Math.sin(this.fov / 2)) * 1.08 / Math.min(1, asp * 1.05);
    }
    reset(keepSpin) {
      this.az = this.home ? this.home.az : 0.6; this.el = this.home ? this.home.el : 0.22;
      this.dist = this._fitDist();
      if (!keepSpin && !this.autoRotate) { this.autoRotate = true; this.onInteract(); }
    }
    setAutoRotate(b) { this.autoRotate = !!b; }

    start() {
      if (this.running || !this.parts.length) return;
      this.running = true; this._t = performance.now();
      const loop = (now) => {
        if (!this.running) return;
        const dt = Math.min(0.1, (now - this._t) / 1000); this._t = now;
        if (this.autoRotate && this.pointers.size === 0) this.az += dt * 0.55;
        this._draw();
        this._raf = requestAnimationFrame(loop);
      };
      this._raf = requestAnimationFrame(loop);
    }
    pause() { this.running = false; cancelAnimationFrame(this._raf); }
    resume() { this._resize(); this.start(); }

    _draw() {
      const gl = this.gl, L = this.loc;
      this._resize();
      gl.viewport(0, 0, this.cv.width, this.cv.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const t = this.target, ce = Math.cos(this.el);
      const eye = [t[0] + this.dist * ce * Math.sin(this.az), t[1] + this.dist * Math.sin(this.el), t[2] + this.dist * ce * Math.cos(this.az)];
      const view = lookAt(eye, t, [0, 1, 0]);
      const asp = this.cv.width / Math.max(1, this.cv.height);
      const proj = perspective(this.fov, asp, this.radius * 0.05, this.radius * 60);
      gl.useProgram(this.pr);
      gl.uniformMatrix4fv(L.uProj, false, proj);
      gl.uniformMatrix4fv(L.uView, false, view);
      gl.uniformMatrix3fv(L.uNrm, false, [view[0], view[1], view[2], view[4], view[5], view[6], view[8], view[9], view[10]]);
      gl.uniform1i(L.uTex, 0);
      for (const p of this.parts) {
        gl.bindBuffer(gl.ARRAY_BUFFER, p.pos); gl.enableVertexAttribArray(L.aPos); gl.vertexAttribPointer(L.aPos, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, p.nor); gl.enableVertexAttribArray(L.aNor); gl.vertexAttribPointer(L.aNor, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, p.uv); gl.enableVertexAttribArray(L.aUv); gl.vertexAttribPointer(L.aUv, 2, gl.FLOAT, false, 0, 0);
        if (p.tex) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, p.tex); }
        gl.uniform1f(L.uHasTex, p.tex ? 1 : 0);
        gl.uniform4fv(L.uColor, p.color);
        gl.uniform1f(L.uCut, p.blend ? 0.02 : 0.5);
        if (p.blend) { gl.enable(gl.BLEND); gl.depthMask(false); } else { gl.disable(gl.BLEND); gl.depthMask(true); }
        gl.drawArrays(gl.TRIANGLES, 0, p.n);
      }
      gl.depthMask(true);
    }

    destroy() {
      this.pause();
      const cv = this.cv, h = this._h;
      if (h) {
        cv.removeEventListener("pointerdown", h.down); cv.removeEventListener("pointermove", h.move);
        cv.removeEventListener("pointerup", h.up); cv.removeEventListener("pointercancel", h.up);
        cv.removeEventListener("wheel", h.wheel); cv.removeEventListener("webglcontextlost", h.lost); cv.removeEventListener("keydown", h.key);
      }
      if (this._ro) this._ro.disconnect();
      try {
        const ext = this.gl.getExtension("WEBGL_lose_context");
        if (ext) ext.loseContext();
      } catch (e) {}
      this.parts = []; this.tex = [];
    }
  }

  Viewer3D.parseOBJ = parseOBJ;
  window.Viewer3D = Viewer3D;
})();
