#!/usr/bin/env node
import { readdirSync, statSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { createHash } from 'node:crypto'

const distDir = join(process.cwd(), 'dist')

function walk(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) {
      out.push(...walk(full))
    } else {
      out.push(full)
    }
  }
  return out
}

const files = walk(distDir)
  .map((f) => '/' + relative(distDir, f).replace(/\\/g, '/'))
  .filter((u) => u !== '/sw.js' && u !== '/_headers')
  .sort()

const hash = createHash('sha256')
for (const u of files) {
  hash.update(u)
  hash.update(readFileSync(join(distDir, u.slice(1))))
}
const digest = hash.digest('hex').slice(0, 16)
const cacheName = 'cardvault-precache-' + digest
const precacheUrls = Array.from(new Set(['/', ...files]))

const swSource = [
  'const CACHE_NAME = ' + JSON.stringify(cacheName) + ';',
  'const BUILD_HASH = ' + JSON.stringify(digest) + ';',
  'const PRECACHE_URLS = ' + JSON.stringify(precacheUrls, null, 2) + ';',
  '',
  "self.addEventListener('install', (event) => {",
  '  event.waitUntil((async () => {',
  '    const cache = await caches.open(CACHE_NAME);',
  '    for (const rel of PRECACHE_URLS) {',
  '      const fullUrl = new URL(rel, self.location.origin).href;',
  '      const res = await fetch(fullUrl, { cache: "reload" });',
  '      if (res.ok) {',
  '        const body = await res.arrayBuffer();',
  '        const headers = new Headers(res.headers);',
  '        await cache.put(fullUrl, new Response(body, { status: res.status, statusText: res.statusText, headers }));',
  '      }',
  '    }',
  '    await self.skipWaiting();',
  '  })());',
  '});',
  '',
  "self.addEventListener('activate', (event) => {",
  '  event.waitUntil((async () => {',
  '    const keys = await caches.keys();',
  '    for (const k of keys) {',
  '      if (k !== CACHE_NAME) await caches.delete(k);',
  '    }',
  '    await self.clients.claim();',
  '  })());',
  '});',
  '',
  "self.addEventListener('message', (event) => {",
  '  if (event.data && event.data.type === "APPROVE_UPDATE") {',
  '    self.skipWaiting();',
  '  }',
  '});',
  '',
  "self.addEventListener('fetch', (event) => {",
  '  const req = event.request;',
  '  if (req.method !== "GET") return;',
  '  const url = new URL(req.url);',
  '  if (url.origin !== self.location.origin) return;',
  '  event.respondWith((async () => {',
  '    const cache = await caches.open(CACHE_NAME);',
  '    const exactUrl = new URL(url.pathname, self.location.origin).href;',
  '    const cached = (await cache.match(exactUrl)) || (await cache.match(req, { ignoreSearch: true }));',
  '    if (cached) return cached;',
  '    if (req.mode === "navigate") {',
  '      const shell = (await cache.match(new URL("/index.html", self.location.origin).href)) || (await cache.match(new URL("/", self.location.origin).href));',
  '      if (shell) return shell;',
  '    }',
  '    const net = await fetch(req);',
  '    if (net.ok) {',
  '      await cache.put(exactUrl, net.clone());',
  '    }',
  '    return net;',
  '  })());',
  '});',
  '',
].join('\n')

writeFileSync(join(distDir, 'sw.js'), swSource, 'utf8')
console.log('Generated dist/sw.js with ' + files.length + ' precached assets, hash: ' + digest)
