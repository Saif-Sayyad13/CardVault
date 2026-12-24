import { test, expect } from '@playwright/test'

test.describe('5-Tab UI, Network Trap & Offline Readiness', () => {
  test('enforces same-origin GET only, navigates 5 tabs, toggles privacy, exports .ics with VALARM', async ({ page }) => {
    const violations: string[] = []
    page.on('request', (req) => {
      const url = new URL(req.url())
      const isLocal = url.hostname === '127.0.0.1' || url.hostname === 'localhost'
      if (!isLocal && url.protocol !== 'blob:' && url.protocol !== 'data:') {
        violations.push('external:' + req.url())
      }
      if (isLocal && req.method() !== 'GET') {
        violations.push('method:' + req.method() + ':' + req.url())
      }
    })

    await page.goto('/')
    await page.waitForLoadState('networkidle')

    await page.click('button[role="tab"]:has-text("Create New")')
    await page.fill('#vault-name', 'Five Tab Vault')
    await page.fill('#passphrase', 'fivetabpass1')
    await page.fill('#confirm-passphrase', 'fivetabpass1')
    await page.click('button[type="submit"]:has-text("Create Vault")')

    await expect(page.locator('h1')).toContainText('Five Tab Vault', { timeout: 15000 })

    const nav = page.locator('nav[aria-label="Primary navigation"]')
    await expect(nav).toBeVisible()

    await nav.getByRole('button', { name: 'Radar' }).click()
    await expect(page.locator('h1')).toContainText('Radar')
    await page.getByRole('button', { name: 'Export .ics' }).click()
    await expect(page.locator('[role="status"]')).toContainText('VALARM')

    await nav.getByRole('button', { name: 'Points' }).click()
    await expect(page.locator('h1')).toContainText('Points')
    await expect(page.locator('h2').first()).toContainText('Redemption Advisor')

    await nav.getByRole('button', { name: 'Wallet' }).click()
    await expect(page.locator('h1')).toContainText('Wallet & Settings')
    await page.getByRole('button', { name: /Privacy Mode: OFF/ }).click()
    await expect(page.locator('[data-privacy="masked"]')).toBeVisible()

    await nav.getByRole('button', { name: 'Which Card' }).click()
    await expect(page.locator('h1')).toContainText('Which Card')

    expect(violations).toEqual([])
  })
})
