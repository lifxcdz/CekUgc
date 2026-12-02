"use strict";
// Server lokal sederhana untuk mencoba semuanya tanpa Vercel:  node dev-server.js
// Menyajikan index.html di "/" dan menjalankan handler di folder api/ (gaya Vercel).
const http = require("http");
const fs = require("fs");
const path = require("path");

// Muat .env sederhana (KEY=VALUE per baris) bila ada; env yang sudah di-set tidak ditimpa. Di Vercel tidak dipakai.
try {
  for (const line of fs.readFileSync(path.join(__dirname, ".env"), "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith("#") && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
} catch (e) { /* tidak ada .env: tidak apa-apa */ }

const PORT = process.env.PORT || 3000;

http
  .createServer(async (req, res) => {
    const u = new URL(req.url, "http://localhost");
    res.status = (c) => ((res.statusCode = c), res);
    res.json = (b) => {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify(b));
    };

    if (u.pathname.startsWith("/api/")) {
      const name = u.pathname.slice(5);
      // mendukung sub-folder (auth/login) ; segmen berawalan "_" (helper) tidak boleh diakses
      if (!/^[a-z][\w-]*(\/[a-z][\w-]*)*$/i.test(name)) return res.status(404).json({ error: "Not found" });
      let handler;
      try { handler = require(path.join(__dirname, "api", name + ".js")); }
      catch (e) { return res.status(404).json({ error: "Endpoint tidak ada" }); }
      req.query = {};
      for (const [k, v] of u.searchParams) req.query[k] = k in req.query ? [].concat(req.query[k], v) : v;
      try { await handler(req, res); }
      catch (e) { res.status(500).json({ error: String(e.message || e) }); }
      return;
    }

    if (u.pathname === "/" || u.pathname === "/index.html") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.end(fs.readFileSync(path.join(__dirname, "index.html")));
    }
    res.status(404).end("Not found");
  })
  .listen(PORT, "0.0.0.0", () => console.log("CekUGC jalan di http://localhost:" + PORT));
