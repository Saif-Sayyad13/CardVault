const CACHE_NAME = "cardvault-precache-231e1bb4aee80fc7";
const BUILD_HASH = "231e1bb4aee80fc7";
const PRECACHE_URLS = [
  "/",
  "/assets/argon2-9AMIPUeP.js",
  "/assets/main-CfHBsrtH.css",
  "/assets/main-ZLYYC5GH.js",
  "/assets/worker-Boc9HMGo.js",
  "/favicon.svg",
  "/icons.svg",
  "/index.html",
  "/manifest.webmanifest",
  "/sql-wasm/sql-wasm-browser.wasm",
  "/sql-wasm/sql-wasm.wasm"
];
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    for (const rel of PRECACHE_URLS) {
      const fullUrl = new URL(rel, self.location.origin).href;
      const res = await fetch(fullUrl);
      if (res.ok) {
        const buf = await res.arrayBuffer();
        const headers = new Headers(res.headers);
        await cache.put(fullUrl, new Response(buf, { status: res.status, statusText: res.statusText, headers }));
      }
    }
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) {
      if (k !== CACHE_NAME) await caches.delete(k);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'APPROVE_UPDATE') self.skipWaiting();
});
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const exactUrl = new URL(url.pathname, self.location.origin).href;
    const hit = (await cache.match(exactUrl)) || (await cache.match(req, { ignoreSearch: true }));
    if (hit) return hit;
    if (req.mode === 'navigate') {
      const shell = (await cache.match(new URL('/index.html', self.location.origin).href)) || (await cache.match(new URL('/', self.location.origin).href));
      if (shell) return shell;
    }
    return fetch(req);
  })());
});
