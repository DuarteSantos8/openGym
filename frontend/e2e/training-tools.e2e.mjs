import AxeBuilder from '@axe-core/playwright'
import { test, expect, click, enterAsGuest, openRoute, workout } from './fixtures.mjs'

test('preview plates and draft a rep goal from the same bench press', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await enterAsGuest(page, [workout(1, '0025', 2)])
  await openRoute(page, '/library')
  await page.getByPlaceholder(/Search/).fill('barbell bench press')
  await click(page.getByRole('button', { name: /^barbell bench press /i }))
  await click(page.locator('.ex-num[aria-expanded]'))
  const preview = page.locator('[data-percent-load]')
  await click(preview.getByRole('button', { name: '80%' }))
  await expect(preview).toContainText('Per side')
  await expect(preview).toContainText('60.8 kg')
  expect(await preview.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  const scan = await new AxeBuilder({ page }).include('[data-percent-load]').analyze()
  expect(scan.violations.filter(v => ['critical', 'serious'].includes(v.impact))).toEqual([])

  await click(page.locator('button.ex-num:not([aria-expanded])'))
  await click(page.locator('.ex-goal-set'))
  await click(page.locator('summary').filter({ hasText: 'Rep records' }))
  const goal = page.locator('[data-goal-reps="6"]')
  await expect(goal).toBeVisible()
  await click(goal)
  await expect(goal).toHaveAttribute('aria-pressed', 'true')
  await click(page.getByRole('button', { name: 'Save goal' }))
  await expect(page.locator('.ex-goal-line')).toContainText('62.5 kg × 6')
})
