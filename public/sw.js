// CardVault offline precaching Service Worker.
// Updates remain waiting until the user inspects version + SHA-256 and posts APPROVE_UPDATE.
const CACHE_VERSION = 'cardvault-shell-v1'
const APP_SHELL = ['/', '/index.html', '/manifest.webmanifest']

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(APP_SHELL))
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_VERSION)
          .map((key) => caches.delete(key))
      )
    )
  )
})

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'APPROVE_UPDATE') {
    self.skipWaiting()
  }
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  event.respondWith(
    caches.match(req).then((cached) => cached || fetch(req))
  )
})
