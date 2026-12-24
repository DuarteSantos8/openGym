import { test, expect, click, workout } from './fixtures.mjs'

test.use({ storageState: { cookies: [], origins: [] } })

const seed = (page, extra = {}) => page.addInitScript(({ logged, extra }) => {
  if (localStorage.gym_state_v1) return
  localStorage.gym_guest = '1'
  localStorage.gym_age_band = 'adult'
  localStorage.gym_tour_v1 = '{"done":1}'
  localStorage.gym_state_v1 = JSON.stringify({ lang: 'en', langAuto: false, unit: 'kg', weighIn: false, gifSize: 'off', modules: { plates: true },
    routines: [{ id: 'l', name: 'Push day', ex: [{ id: '0025', sets: 1, reps: 8 }] }], week: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(d => [d, ['l']])), workouts: [logged], ...extra })
}, { logged: workout(3, '0025', 2), extra })
const saved = page => page.evaluate(() => JSON.parse(localStorage.gym_state_v1).workouts.length)
const ritual = page => page.locator('.iv-ritual')
const start = async page => {
  await page.goto('/#/home')
  await click(page.locator('#app').getByText('Start', { exact: true }))
}
async function drag(page, dy) {
  const { width, height } = page.viewportSize()
  await page.mouse.move(width / 2, height / 2)
  await page.mouse.down()
  await page.mouse.move(width / 2, height / 2 + dy, { steps: 12 })
  await page.mouse.up()
}

test('lift to start, one tap to finish, and the plate hangs on the rack', async ({ page }) => {
  // Each step of a drag waits for a frame of the 3D weight. Drawn without a GPU on a slow CI runner
  // a frame took about 2 s, so the two drags used 45 s of the 60 before Finish was ever tapped.
  test.slow()
  await seed(page)
  await start(page)
  // The workout is already running behind it.
  await expect(ritual(page)).toBeVisible()
  await expect.poll(() => page.evaluate(() => !!JSON.parse(localStorage.gym_state_v1).active)).toBe(true)
  await expect(page.locator('.iv-ritual[data-ready]')).toBeVisible({ timeout: 20_000 })
  await drag(page, -70)
  await page.waitForTimeout(500)
  await expect(ritual(page)).toBeVisible()
  await drag(page, -200)
  await expect(ritual(page)).toHaveCount(0)
  await expect(page).toHaveURL(/workout/)

  await click(page.locator('[data-training-next] .iv-set-action').first())
  await click(page.getByRole('button', { name: 'Finish workout' }).last())
  await expect(ritual(page)).toBeVisible()
  expect(await saved(page)).toBe(2) // saved before anything is lowered
  await ritual(page).getByRole('button', { name: 'Finish' }).click()
  // The ritual's own clock ends it 3.4 s after the tap; at 2 s a frame that is past the default 5.
  await expect(ritual(page)).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.iv-plate-won')).toBeVisible()
  await click(page.getByRole('button', { name: 'Nice!' }))
  await page.goto('/#/stats')
  await expect(page.locator('.iv-plates li')).toHaveCount(2)
  await click(page.locator('.iv-plates li button').first())
  await expect(page.locator('.sheet, .modal').getByText('Push day').first()).toBeVisible()
})

test('Escape goes straight to the workout', async ({ page }) => {
  await seed(page)
  await start(page)
  await expect(ritual(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(ritual(page)).toHaveCount(0)
  await expect(page.locator('[data-training-next]').first()).toBeVisible()
})

test('a tap while it plays ends it at once', async ({ page }) => {
  await seed(page)
  await start(page)
  await expect(page.locator('.iv-ritual[data-ready]')).toBeVisible({ timeout: 20_000 })
  const gone = await page.evaluate(async () => {
    const el = document.querySelector('.iv-ritual')
    el.querySelector('.btn').click()
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }))
    await new Promise(done => setTimeout(done, 50))
    return !document.querySelector('.iv-ritual')
  })
  expect(gone).toBe(true)
})

test('less motion goes straight to the workout', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await seed(page)
  await start(page)
  await expect(page.locator('[data-training-next]').first()).toBeVisible()
  await expect(ritual(page)).toHaveCount(0)
})
