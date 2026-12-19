import { expect, enterAsGuest, openRoute, workout, EX } from './fixtures.mjs'
import { test, mediaSafeOptions } from './media-safe-fixtures.mjs'

test.use({ ...mediaSafeOptions, reducedMotion: 'reduce' })

test('Progress keeps weekly counts readable across the desktop breakpoint', async ({ page }) => {
  await enterAsGuest(page, [workout(1, EX.squat, 6)])
  await openRoute(page, '/stats')
  const counts = page.locator('.iv-stats-weeks strong')
  await expect(counts.first()).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  for (const width of [1280, 1240, 1440, 1920, 1024, 768, 430, 390, 375, 320]) {
    await page.setViewportSize({ width, height: 844 })
    const lines = await counts.evaluateAll(labels => labels.map(label =>
      Math.round(label.getBoundingClientRect().height / parseFloat(getComputedStyle(label).lineHeight))))
    expect(Math.max(...lines), `weekly workout counts at ${width}px`).toBeLessThanOrEqual(2)
  }
})
