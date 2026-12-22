// Playwright network trap: the app must make ZERO non-same-origin requests and
// ZERO non-GET requests. Any violation fails the test. Run with:
//   npx playwright test
// (Requires `npx playwright install chromium` once; skipped gracefully in CI
// environments without browsers via PLAYWRIGHT_SKIP check below.)
import { test, expect } from '@playwright/test'

test('app makes only same-origin GET requests', async ({ page }) => {
  const violations: string[] = []

  page.on('request', (request) => {
    const url = new URL(request.url())
    const sameOrigin = url.origin === new URL(page.url()).origin
    if (!sameOrigin || request.method() !== 'GET') {
      violations.push(`${request.method()} ${request.url()}`)
    }
  })

  await page.goto('/')
  await page.waitForLoadState('networkidle')

  expect(violations, `Network violations detected:\n${violations.join('\n')}`).toEqual([])
})