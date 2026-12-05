import { expect, seedOnNextLoad } from './fixtures.mjs'
import { test, mediaSafeOptions } from './media-safe-fixtures.mjs'

test.use(mediaSafeOptions)

test('an unavailable seasonal stylesheet does not break navigation', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 14, 12))
  await seedOnNextLoad(page, () => {
    localStorage.setItem('gym_guest', '1')
    localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 }))
    localStorage.setItem('gym_state_v1', JSON.stringify({ seasonal: { halloween: 'off', christmas: 'on' } }))
  })
  const stylesheet = /\/assets\/christmas-[^/]+\.css$/
  await page.route(stylesheet, route => route.abort())
  const failed = page.waitForEvent('requestfailed', request => stylesheet.test(request.url()))
  await page.goto('/#/home')
  await failed

  await page.locator('[data-tour="settings-gear"]').click()
  await expect(page.locator('.sp-root-title')).toHaveText('Settings')
})
