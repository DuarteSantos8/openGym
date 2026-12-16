// Regression coverage for the active guest's Home actions and live set controls.
import AxeBuilder from '@axe-core/playwright'
import { expect, seedOnNextLoad, openRoute, workout, EX } from './fixtures.mjs'
import { test, mediaSafeOptions } from './media-safe-fixtures.mjs'

test.use({ ...mediaSafeOptions, reducedMotion: 'reduce' })

test.beforeEach(async ({ page }) => {
  await seedOnNextLoad(page, ({ logged, ex }) => {
    localStorage.setItem('gym_guest', '1')
    localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 }))
    const target = { id: ex, sets: 3, reps: 8 }
    const sets = Array.from({ length: 3 }, () => ({ w: 227.5, r: 100, done: false }))
    localStorage.setItem('gym_state_v1', JSON.stringify({
      lang: 'en', langAuto: false, theme: 'light', accent: 'lime', gifSize: 'off',
      seasonal: { halloween: 'off', christmas: 'off' },
      workouts: [logged], routines: [{ id: 'r', name: 'Legs', ex: [target] }],
      active: { id: 'live', d: logged.d, name: 'Legs', start: Date.now() - 120_000,
        cur: 0, routineId: 'r', routineIds: ['r'], workoutView: 'cards',
        entries: [{ id: ex, rid: 'r', target, sets }] },
    }))
  }, { logged: workout(1, EX.squat, 3), ex: EX.squat })
  await page.goto('/#/home')
  await expect(page.locator('#tabbar button.start.rec')).toBeVisible()
})

test('light Home keeps the active session and photo actions legible', async ({ page }) => {
  const tag = '.today-row > .tag'
  const photo = '.bf-tools .btn.tinted'
  await expect(page.locator(tag)).toHaveText('Resume')
  await expect(page.locator(photo)).toHaveAccessibleName('Add your photo')
  await page.evaluate(() => document.fonts.ready)
  const scan = await new AxeBuilder({ page }).include(tag).include(photo).withRules(['color-contrast']).analyze()
  expect(scan.violations.flatMap(v => v.nodes.map(n => n.failureSummary))).toEqual([])
  expect(scan.passes.flatMap(v => v.nodes)).toHaveLength(2)
})

test('Resume remains still with either reduced-motion preference and never loops', async ({ page }) => {
  const ring = page.locator('#tabbar button.start.rec .cir')
  const animation = () => ring.evaluate(el => {
    const style = getComputedStyle(el, '::after')
    return [style.animationName, style.animationIterationCount, style.transform]
  })
  expect(await animation()).toEqual(['none', '1', 'none'])
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  expect((await animation())[1]).toBe('1')
  await page.evaluate(() => document.documentElement.classList.add('reduce-motion'))
  expect(await animation()).toEqual(['none', '1', 'none'])
  await ring.click()
  await expect(page).toHaveURL(/#\/workout$/)
  await expect(page.locator('.whdr-name')).toHaveText('Legs')
})

test('narrow set steppers are hittable and preserve the full value and Done across resize', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await openRoute(page, '/workout')
  const row = page.locator('.setrow').first()
  const reps = row.locator('.stp.r input')
  await expect(reps).toHaveValue('100')
  await row.scrollIntoViewIfNeeded()
  await page.evaluate(() => document.fonts.ready)
  const controls = row.locator('.stp.w > button, .stp.r > button')
  await expect(controls).toHaveCount(4)
  const geometry = await controls.evaluateAll(buttons => buttons.map(b => {
    const r = b.getBoundingClientRect()
    return r.width >= 24 && r.height >= 44 && b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
  }))
  expect(geometry).toEqual([true, true, true, true])
  expect(await row.locator('input').evaluateAll(inputs => inputs.every(el => el.scrollWidth <= el.clientWidth + 1))).toBe(true)
  const scan = await new AxeBuilder({ page }).include('.setrow').withRules(['target-size']).analyze()
  expect(scan.violations).toEqual([])
  await controls.last().click()
  await expect(reps).toHaveValue('101')
  await expect(row.locator('.stp.w input')).toHaveValue('227.5')
  await page.setViewportSize({ width: 768, height: 1024 })
  await expect(reps).toHaveValue('101')
  await expect(row.getByRole('checkbox')).not.toBeChecked()
})
