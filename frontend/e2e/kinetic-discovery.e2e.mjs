import AxeBuilder from '@axe-core/playwright'
import { expect, seedOnNextLoad } from './fixtures.mjs'
import { test, mediaSafeOptions } from './media-safe-fixtures.mjs'

test.use({ ...mediaSafeOptions, reducedMotion: 'reduce' })

async function open(page, state, path = 'home') {
  await seedOnNextLoad(page, state => {
    const day = new Date().getDay()
    localStorage.setItem('gym_guest', '1')
    localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 }))
    localStorage.setItem('gym_state_v1', JSON.stringify({
      lang: 'en', langAuto: false, accent: 'kinetic', theme: 'dark', gifSize: 'off', unit: 'kg',
      seasonal: { christmas: 'off', halloween: 'off' }, restSec: 90, weighIn: false,
      ...(state.routines ? { week: { [day]: ['lower'] } } : {}), ...state,
    }))
  }, state)
  await page.goto('/#/' + path)
}

async function check(page, selector) {
  await expect(page.locator(selector)).toBeVisible()
  const { violations } = await new AxeBuilder({ page }).include(selector)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect(violations.map(v => [v.id, v.nodes.map(n => n.target)])).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true)
}

test('preparation stays optional and starts the selected session from above the list', async ({ page }) => {
  await open(page, { routines: [{ id: 'lower', name: 'Lower body', ex: [{ id: '0043', sets: 3, reps: 8 }] }] })
  await page.locator('[data-prep]').click()
  await expect(page.locator('.iv-prep')).toContainText('barbell')
  await expect(page.locator('.preview-list')).toContainText('8 reps')
  await check(page, '.iv-prep')
  await page.getByRole('button', { name: 'Start Lower body' }).click()
  await expect(page.locator('[data-tour=tick]').first()).toBeVisible()
})

test('starred features lead search, equipment and exercise stars work by keyboard', async ({ page }) => {
  await open(page, {})
  await page.locator('[data-app-navigator]').click()
  const star = page.locator('[data-nav-star=library]')
  await star.focus()
  await page.keyboard.press('Space')
  await expect(star).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('.app-navigator')).toHaveCount(0)
  await page.locator('[data-app-navigator]').click()
  await expect(page.locator('.app-nav-result').first()).toHaveAttribute('data-navigation-route', '/library')
  await check(page, '.app-navigator')
  await page.locator('.app-nav-result').first().click()
  const cable = page.locator('.iv-rack button').filter({ hasText: /^cable$/i })
  await cable.press('Enter')
  await expect(page.locator('[data-equipment=cable]')).toBeVisible()
  await page.locator('.iv-lib-star').first().press('Space')
  await expect(page.locator('.iv-lib-star').first()).toHaveAttribute('aria-pressed', 'true')
  await check(page, '.iv-rack')
})

test('compact repeat load, paired adjustment, immediate log and stopwatch', async ({ page }) => {
  await open(page, { workoutView: 'list', plates: { kg: { 20: 3, 5: 1 } },
    active: { id: 'local', name: 'Lower body', d: '2026-09-14', cur: 0, start: Date.now(), workoutView: 'list',
      entries: [{ id: '0043', target: { id: '0043', sets: 3, reps: 8 },
        sets: [true, false, false].map(done => ({ w: 60, r: 8, done })) }] },
  }, 'workout')
  await page.locator('.iv-next-plates').click()
  await page.getByRole('button', { name: 'Add 5 kg', exact: true }).click()
  await expect(page.locator('.iv-loader input')).toHaveValue('70')
  await check(page, '.iv-loader')
  await page.locator('.iv-loader button[type=submit]').click()
  await page.locator('.setrow button.chk:not(.on)').first().click()
  await expect(page.locator('.setrow button.chk.on')).toHaveCount(2)
  await page.locator('#timer .tclock').click()
  await check(page, '.iv-rest-actions')
  await page.locator('.iv-rest-reset').click()
  await expect(page.locator('#timer .tclock')).toBeVisible()
})

test('large RTL text can wrap the guest strip without losing Search or dismissal', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 })
  await open(page, { lang: 'ar', theme: 'light' }, 'library')
  await page.addStyleTag({ content: 'html { font-size: 32px !important }' })
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  for (const selector of ['.conn-x', 'button.conn', '[data-app-navigator]']) {
    const target = page.locator(selector).first()
    await expect(target).toBeVisible()
    await expect.poll(() => target.evaluate(node => {
      const r = node.getBoundingClientRect()
      return r.left >= 0 && r.right <= innerWidth && node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
    })).toBe(true)
  }
})

test('Focus iron logs only on release, cancels a returned lift and allows reduced-motion scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await open(page, {
    modules: { plates: true }, workoutView: 'focus', plates: { kg: { 20: 3, 5: 1 } },
    active: { id: 'iron-lift', name: 'Lower body', d: new Date().toISOString().slice(0, 10),
      cur: 0, start: Date.now(), workoutView: 'focus',
      entries: [{ id: '0043', target: { id: '0043', sets: 2, reps: 8 },
        sets: [{ w: 60, r: 8, done: false }, { w: 60, r: 8, done: false }] }] },
  }, 'workout')
  await expect(page.locator('#boot')).toHaveCount(0)
  const iron = page.locator('.iv-heat[data-lift] .iv-lift-handle')
  await expect(iron).toBeVisible()
  await expect(iron).toHaveCSS('touch-action', 'none')
  await expect(page.locator('.iv-heat[data-lift]')).toHaveCSS('touch-action', 'auto')
  const complete = page.getByRole('button', { name: 'Complete set', exact: true })
  await complete.focus()
  await expect(complete).toBeFocused()
  await iron.evaluate(el => el.scrollIntoView({ block: 'center' }))
  // The exercise slides in over the bar for a moment.
  await expect.poll(() => iron.evaluate(el => {
    const r = el.getBoundingClientRect()
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el
  })).toBe(true)
  const box = await iron.boundingBox()
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  const logged = () => page.evaluate(() => JSON.parse(localStorage.getItem('gym_state_v1')).active.entries[0].sets.filter(s => s.done).length)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y - 145, { steps: 5 })
  expect(await logged()).toBe(0)
  await page.mouse.move(x, y, { steps: 5 })
  await page.mouse.up()
  await expect(complete).not.toBeFocused()
  expect(await logged()).toBe(0)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y - 145, { steps: 5 })
  expect(await logged()).toBe(0)
  await page.mouse.up()
  await expect.poll(logged).toBe(1)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(iron).toHaveCSS('touch-action', 'auto')
  await page.getByRole('button', { name: 'Complete set', exact: true }).click()
  await expect.poll(logged).toBe(2)
})

test('the equipment shelf keeps its objects side by side with readable labels', async ({ page }) => {
  await page.addInitScript(() => { localStorage.gym_guest = '1'; localStorage.gym_age_band = 'adult'; localStorage.gym_tour_v1 = '{"done":1}' })
  await page.goto('/#/library')
  const shelf = page.locator('.iv-rack')
  await expect(shelf).toHaveCSS('display', 'flex')
  const boxes = await shelf.locator('button').evaluateAll(els => els.map(el => { const r = el.getBoundingClientRect(); return { x: r.x, y: Math.round(r.y), w: r.width } }))
  expect(boxes.length).toBeGreaterThan(3)
  expect(new Set(boxes.map(b => b.y)).size).toBe(1)
  for (const b of boxes) expect(b.w).toBeGreaterThanOrEqual(90)
})
