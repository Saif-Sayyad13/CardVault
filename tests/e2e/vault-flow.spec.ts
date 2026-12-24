import { test, expect } from '@playwright/test'
import { generateTestPan } from '../../src/storage/guardrail'

test.describe('Vault Flow', () => {
  test('create vault, reject full PAN, add card with last4, get recommendation', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (err) => errors.push(err.message))
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text())
    })

    await page.goto('/')
    await page.waitForLoadState('networkidle')

    await expect(page.locator('h1')).toContainText('CardVault')

    await page.click('button[role="tab"]:has-text("Create New")')
    await page.fill('#vault-name', 'Test Vault')

    const passphrase = 'testpass123'
    await page.fill('#passphrase', passphrase)
    await page.fill('#confirm-passphrase', passphrase)

    const submitBtn = page.locator('button[type="submit"]:has-text("Create Vault")')
    await expect(submitBtn).toBeEnabled()
    await submitBtn.click()

    await expect(page.locator('h1')).toContainText('Test Vault', { timeout: 15000 })

    await page.click('button:has-text("Manage Cards")')
    await page.click('button:has-text("Add Card")')

    await page.fill('#card-nickname', 'Test Card')

    const fakeFullPan = generateTestPan('4')
    await page.fill('#card-last4', fakeFullPan)
    await page.click('button[type="submit"]:has-text("Add Card")')
    await expect(page.locator('[role="alert"]')).toContainText('Full card numbers are never accepted')

    await page.fill('#card-last4', '4242')
    await page.fill('#card-annual-fee', '0')
    await page.fill('#card-statement-day', '1')
    await page.selectOption('#card-due-mode', 'days_after_statement')
    await page.fill('#card-due-value', '15')
    await page.fill('#card-limit-group', 'default')

    await page.click('button[type="submit"]:has-text("Add Card")')

    await expect(page.locator('.card-name')).toContainText('Test Card')

    await page.click('button[aria-label="Back"]')
    await page.click('button:has-text("Get Recommendation")')

    await page.fill('#amount', '1000')
    await page.selectOption('#category', 'groceries')
    await page.fill('#merchant', 'Test Store')

    await page.click('button[type="submit"]:has-text("Get Best Card")')

    await page.waitForSelector('.recommended-card', { timeout: 10000 })
    await expect(page.locator('.recommend-badge')).toContainText('Recommended')

    const timeoutErrors = errors.filter(
      (e) => e.includes('timeout') || e.includes('Worker request timeout')
    )
    expect(timeoutErrors, 'Worker timeout errors: ' + timeoutErrors.join(', ')).toHaveLength(0)
  })

  test('unlock existing vault via saved vault dropdown and persist cards across lock', async ({ page }) => {
    await page.goto('/')
    await page.waitForLoadState('networkidle')

    await page.click('button[role="tab"]:has-text("Create New")')
    await page.fill('#vault-name', 'Persist Vault')
    const passphrase = 'persistpass123'
    await page.fill('#passphrase', passphrase)
    await page.fill('#confirm-passphrase', passphrase)
    await page.click('button[type="submit"]:has-text("Create Vault")')

    await expect(page.locator('h1')).toContainText('Persist Vault', { timeout: 15000 })

    await page.click('button:has-text("Manage Cards")')
    await page.click('button:has-text("Add Card")')
    await page.fill('#card-nickname', 'Saved Cashback Card')
    await page.fill('#card-last4', '9876')
    await page.click('button[type="submit"]:has-text("Add Card")')
    await expect(page.locator('.card-name')).toContainText('Saved Cashback Card')
    await page.click('button[aria-label="Back"]')

    await page.click('button:has-text("Lock")')
    await expect(page.locator('h1')).toContainText('CardVault')

    const select = page.locator('select#vault-id')
    await expect(select).toBeVisible()
    await expect(select).toContainText('Persist Vault')

    await page.fill('#passphrase', passphrase)
    await page.click('button[type="submit"]:has-text("Unlock Vault")')

    await expect(page.locator('h1')).toContainText('Persist Vault', { timeout: 15000 })
    await expect(page.locator('.card-name')).toContainText('Saved Cashback Card')
  })
})
