import { test, expect } from '@playwright/test'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
}

function startDistServer(distDir: string): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const rawUrl = (req.url ?? '/').split('?')[0] ?? '/'
      const rel = rawUrl === '/' ? 'index.html' : rawUrl.replace(/^\/+/, '')
      let filePath = path.join(distDir, rel)
      if (!filePath.startsWith(distDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distDir, 'index.html')
      }
      const ext = path.extname(filePath).toLowerCase()
      res.writeHead(200, {
        'Content-Type': MIME[ext] ?? 'application/octet-stream',
        'Service-Worker-Allowed': '/',
      })
      fs.createReadStream(filePath).pipe(res)
    })
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind ephemeral port'))
        return
      }
      resolve({ server, baseUrl: 'http://127.0.0.1:' + String(addr.port) })
    })
  })
}

test.describe('Cold Offline Reload (dist + Service Worker)', () => {
  test('precaches built shell and reloads cleanly with context.setOffline(true)', async ({ context, page }) => {
    const distDir = path.join(process.cwd(), 'dist')
    const { server, baseUrl } = await startDistServer(distDir)

    try {
      const badRequests: string[] = []
      page.on('request', (req) => {
        const url = req.url()
        if (!url.startsWith(baseUrl) && !url.startsWith('data:') && !url.startsWith('blob:')) {
          badRequests.push(req.method() + ' ' + url)
        }
        if (req.method() !== 'GET' && req.method() !== 'HEAD') {
          badRequests.push(req.method() + ' ' + url)
        }
      })

      await page.goto(baseUrl + '/', { waitUntil: 'networkidle' })
      await expect(page.locator('h1')).toContainText('CardVault')

      await page.evaluate(async () => {
        await navigator.serviceWorker.register('/sw.js', { scope: '/' })
        await navigator.serviceWorker.ready
      })
      await page.reload({ waitUntil: 'networkidle' })

      await expect.poll(
        () => page.evaluate(() => Boolean(navigator.serviceWorker.controller)),
        { timeout: 5000 }
      ).toBe(true)

      const cachedCount = await page.evaluate(async () => {
        const names = await caches.keys()
        let count = 0
        for (const n of names) {
          const c = await caches.open(n)
          const reqs = await c.keys()
          count += reqs.length
        }
        return count
      })
      expect(cachedCount).toBeGreaterThanOrEqual(3)

      await context.setOffline(true)
      await page.goto(baseUrl + '/', { waitUntil: 'domcontentloaded' })
      await expect(page.locator('h1')).toContainText('CardVault', { timeout: 10000 })
      expect(badRequests).toEqual([])
    } finally {
      await context.setOffline(false).catch(() => {})
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})
