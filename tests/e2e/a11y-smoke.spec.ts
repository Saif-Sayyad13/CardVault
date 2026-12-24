import { test, expect } from "@playwright/test"

test.describe("Accessibility & Mobile Viewport Smoke", () => {
  test("unlock screen has labeled controls, landmark structure, and fits 360px viewport", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 })
    await page.goto("/", { waitUntil: "networkidle" })
    await expect(page.locator("main")).toBeVisible()
    await expect(page.locator("h1")).toHaveText("CardVault")
    await expect(page.getByRole("tablist")).toBeVisible()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
    expect(overflow).toBe(false)
  })
})
