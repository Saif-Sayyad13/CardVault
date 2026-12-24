#!/usr/bin/env node
import { readdirSync, statSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { createHash } from "node:crypto";
const distDir = join(process.cwd(), "dist");
function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}
const files = walk(distDir)
  .map((f) => "/" + relative(distDir, f).replace(/\\/g, "/"))
  .filter((u) => u !== "/sw.js" && u !== "/_headers" && !u.endsWith(".map"))
  .sort();
const h = createHash("sha256");
for (const u of files) {
  h.update(u);
  h.update(readFileSync(join(distDir, u.slice(1))));
}
const digest = h.digest("hex").slice(0, 16);
const precacheUrls = Array.from(new Set(["/", ...files]));
const sw = [
  "const CACHE_NAME = " + JSON.stringify("cardvault-precache-" + digest) + ";",
  "const BUILD_HASH = " + JSON.stringify(digest) + ";",
  "const PRECACHE_URLS = " + JSON.stringify(precacheUrls, null, 2) + ";",
  "self.addEventListener('install', (event) => {",
  "  event.waitUntil((async () => {",
  "    const cache = await caches.open(CACHE_NAME);",
  "    for (const rel of PRECACHE_URLS) {",
  "      const fullUrl = new URL(rel, self.location.origin).href;",
  "      const res = await fetch(fullUrl);",
  "      if (res.ok) {",
  "        const buf = await res.arrayBuffer();",
  "        const headers = new Headers(res.headers);",
  "        await cache.put(fullUrl, new Response(buf, { status: res.status, statusText: res.statusText, headers }));",
  "      }",
  "    }",
  "    await self.skipWaiting();",
  "  })());",
  "});",
  "self.addEventListener('activate', (event) => {",
  "  event.waitUntil((async () => {",
  "    for (const k of await caches.keys()) {",
  "      if (k !== CACHE_NAME) await caches.delete(k);",
  "    }",
  "    await self.clients.claim();",
  "  })());",
  "});",
  "self.addEventListener('message', (event) => {",
  "  if (event.data && event.data.type === 'APPROVE_UPDATE') self.skipWaiting();",
  "});",
  "self.addEventListener('fetch', (event) => {",
  "  const req = event.request;",
  "  if (req.method !== 'GET') return;",
  "  const url = new URL(req.url);",
  "  if (url.origin !== self.location.origin) return;",
  "  event.respondWith((async () => {",
  "    const cache = await caches.open(CACHE_NAME);",
  "    const exactUrl = new URL(url.pathname, self.location.origin).href;",
  "    const hit = (await cache.match(exactUrl)) || (await cache.match(req, { ignoreSearch: true }));",
  "    if (hit) return hit;",
  "    if (req.mode === 'navigate') {",
  "      const shell = (await cache.match(new URL('/index.html', self.location.origin).href)) || (await cache.match(new URL('/', self.location.origin).href));",
  "      if (shell) return shell;",
  "    }",
  "    return fetch(req);",
  "  })());",
  "});",
  ""
].join("\n");
writeFileSync(join(distDir, "sw.js"), sw, "utf8");
writeFileSync(join(process.cwd(), "public", "sw.js"), sw, "utf8");
console.log("Synced dist/sw.js and public/sw.js (" + precacheUrls.length + " URLs, hash=" + digest + ")");
