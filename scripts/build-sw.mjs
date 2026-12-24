#!/usr/bin/env node
import { readdirSync, statSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import { createHash } from 'node:crypto'

const distDir = join(process.cwd(), 'dist')
if (!existsSync(distDir)) {
  throw new Error('dist/ does not exist; run npm run build first')
}

function walk(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry)
    return statSync(full).isDirectory() ? walk(full) : [full]
  })
}

const assets = walk(distDir)
  .map((f) => '/' + relative(distDir, f).replace(/\\/g, '/'))
  .filter((p) => p !== '/sw.js' && p !== '/_headers')
  .sort()

const hash = createHash('sha256')
for (const rel of assets) {
  const bytes = readFileSync(join(distDir, rel.slice(1)))
  hash.update(rel)
  hash.update(bytes)
}
const digest = hash.digest('hex').slice(0, 16)
const cacheName = 'cardvault-shell-' + digest

const swSource = [
  '// Generated precaching Service Worker for CardVault.',
  '// Hash: ' + digest,
  "const CACHE_VERSION = '" + cacheName + "'",
  'const APP_SHELL = ' + JSON.stringify(['/', ...assets], null, 2),
  '',
  "self.addEventListener('install', (event) => {",
  '  event.waitUntil(',
  '    caches.open(CACHE_VERSION).then((cache) => cache.addAll(APP_SHELL))',
  '  )',
  '})',
  '',
  "self.addEventListener('activate', (event) => {",
  '  event.waitUntil(',
  '    caches.keys().then((keys) =>',
  '      Promise.all(',
  '        keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))',
  '      )',
  '    )',
  '  )',
  '})',
  '',
  "self.addEventListener('message', (event) => {",
  "  if (event.data && event.data.type === 'APPROVE_UPDATE') {",
  '    self.skipWaiting()',
  '  }',
  '})',
  '',
  "self.addEventListener('fetch', (event) => {",
  '  const req = event.request',
  "  if (req.method !== 'GET') return",
  '  const url = new URL(req.url)',
  '  if (url.origin !== self.location.origin) return',
  '  event.respondWith(',
  '    caches.match(req).then((cached) => cached || fetch(req))',
  '  )',
  '})',
  '',
].join('\n')

writeFileSync(join(distDir, 'sw.js'), swSource, 'utf8')
console.log('Generated dist/sw.js with', assets.length, 'precached assets, hash:', digest)
