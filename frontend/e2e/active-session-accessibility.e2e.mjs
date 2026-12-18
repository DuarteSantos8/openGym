// Regression coverage for the active guest's Home actions and live set controls.
import AxeBuilder from '@axe-core/playwright'
import { expect, seedOnNextLoad, openRoute, workout, EX } from './fixtures.mjs'
import { test, mediaSafeOptions } from './media-safe-fixtures.mjs'

test.use({ ...mediaSafeOptions, reducedMotion: 'reduce' })

async function openSession(page, extra = false) {
  await seedOnNextLoad(page, ({ logged, ex, extra }) => {
    localStorage.setItem('gym_guest', '1')
    localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 }))
    const target = { id: ex, sets: 3, reps: 8 }
    const sets = Array.from({ length: 3 }, () => ({ w: 227.5, r: 100, done: false }))
    if (extra) {
      sets[0].rir = 2
      sets[1].type = 'dropset'
      sets[1].drops = [{ w: 125.5, r: 100 }]
      localStorage.setItem('gym_display', JSON.stringify({ text: 'largest' }))
    }
    localStorage.setItem('gym_state_v1', JSON.stringify({
      lang: 'en', langAuto: false, theme: 'light', accent: 'lime', gifSize: 'off',
      effort: extra ? 'rir' : 'none',
      seasonal: { halloween: 'off', christmas: 'off' },
      workouts: [logged], routines: [{ id: 'r', name: 'Legs', ex: [target] }],
      active: { id: 'live', d: logged.d, name: 'Legs', start: Date.now() - 120_000,
        cur: 0, routineId: 'r', routineIds: ['r'], workoutView: 'cards',
        entries: [{ id: ex, rid: 'r', target, sets }] },
    }))
  }, { logged: workout(1, EX.squat, 3), ex: EX.squat, extra })
  await page.goto('/#/home')
  await expect(page.locator('#tabbar button.start.rec')).toBeVisible()
}

test('light Home keeps the active session and photo actions legible', async ({ page }) => {
  await openSession(page)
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
  await openSession(page)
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
  await openSession(page)
  await page.setViewportSize({ width: 320, height: 640 })
  await openRoute(page, '/workout')
  const row = page.locator('.setrow').first()
  const reps = row.locator('.stp.r input')
  await expect(reps).toHaveValue('100')
  await page.evaluate(() => document.fonts.ready)
  const controls = row.locator('.stp.w > button, .stp.r > button')
  await expect(controls).toHaveCount(4)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 640 })
    await row.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
    const geometry = await controls.evaluateAll(buttons => buttons.map(b => {
      const r = b.getBoundingClientRect()
      return r.width >= 24 && r.height >= 44 && [1.5, r.width / 2, r.width - 1.5].every(x =>
        b.contains(document.elementFromPoint(r.x + x, r.y + r.height / 2)))
    }))
    expect(geometry, width + ' px').toEqual([true, true, true, true])
  }
  expect(await row.locator('input').evaluateAll(inputs => inputs.every(el => el.scrollWidth <= el.clientWidth + 1))).toBe(true)
  const scan = await new AxeBuilder({ page }).include('.setrow').withRules(['target-size']).analyze()
  expect(scan.violations).toEqual([])
  await controls.last().click()
  await expect(reps).toHaveValue('101')
  await expect(row.locator('.stp.w input')).toHaveValue('227.5')
  const weight = row.locator('.stp.w input')
  await weight.fill('227.')
  const editing = await weight.elementHandle()
  await page.setViewportSize({ width: 768, height: 1024 })
  expect(await editing.evaluate(el => el.isConnected && el === document.activeElement)).toBe(true)
  await expect(weight).toHaveValue('227.')
  await expect(reps).toHaveValue('101')
  await expect(row.getByRole('checkbox')).not.toBeChecked()
})

test('populated effort and drop sets leave both buttons fully reachable', async ({ page }) => {
  await openSession(page, true)
  await openRoute(page, '/workout')
  const extras = page.locator('.effcell-stp > button:not(.val), .subrow .mini > button')
  await expect(extras).toHaveCount(6)
  for (const width of [452, 390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    const clipped = await extras.evaluateAll(buttons => buttons.filter(el => {
      const r = el.getBoundingClientRect(), box = el.parentElement.getBoundingClientRect()
      const visible = Math.min(r.right, box.right) - Math.max(r.left, box.left)
      return visible < 24 || r.height < 44 || box.right > innerWidth || box.left < 0
    }).map(el => el.getAttribute('aria-label')))
    expect.soft(clipped, width + ' px').toEqual([])
    const drop = page.locator('.subrow .mini input')
    await expect(drop).toHaveCount(2)
    expect.soft(await drop.evaluateAll(inputs => inputs.every(el => el.scrollWidth <= el.clientWidth + 1)), width + ' px').toBe(true)
  }
})
