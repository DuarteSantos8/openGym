// The import parsers and workout image editor load on demand. Exercise the actual chunks,
// sheet history and recovery UI with local synthetic data; nothing contacts Hevy or shares.
import { test, mediaSafeOptions } from './media-safe-fixtures.mjs'
import { expect, click, enterAsGuest, openRoute, seedOnNextLoad, workout, EX } from './fixtures.mjs'

test.use({ ...mediaSafeOptions, reducedMotion: 'reduce' })

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 })))
  await seedOnNextLoad(page, () => {
    const state = JSON.parse(localStorage.getItem('gym_state_v1') || '{}')
    Object.assign(state, { lang: 'en', langAuto: false, gifSize: 'off',
      seasonal: { halloween: 'off', christmas: 'off' },
      modules: { ...state.modules, motivation: true } })
    localStorage.setItem('gym_state_v1', JSON.stringify(state))
  })
})

const importChunk = /\/assets\/ImportSheets-[^/]+\.js$/
const shareChunk = /\/assets\/ShareWorkout-[^/]+\.js$/
const savedWorkouts = page => page.evaluate(() => JSON.parse(localStorage.getItem('gym_state_v1') || '{}').workouts || [])

async function holdChunk(page, pattern) {
  let received, release
  const request = new Promise(resolve => { received = resolve })
  const released = new Promise(resolve => { release = resolve })
  await page.route(pattern, async route => {
    received(route.request())
    await released
    await route.continue()
  })
  return { request, release }
}

async function openWorkoutShare(page) {
  await openRoute(page, '/history')
  await click(page.locator('[data-tour="history-row"]'))
  await click(page.locator('[data-tour="wd-options"]'))
  await click(page.locator('.menu-item', { hasText: 'Share as image' }))
}

test('a cold Hevy import opens after its integration details sheet unwinds history', async ({ page }) => {
  const held = await holdChunk(page, importChunk)
  try {
    await enterAsGuest(page)
    await openRoute(page, '/settings/integrations')
    await page.locator('[data-card="hevy"] .intg-open').click()
    const details = page.getByRole('dialog', { name: 'Hevy', exact: true })
    await expect(details).toBeVisible()
    await details.getByRole('button', { name: 'Import', exact: true }).click()
    await held.request
    await expect(details).toHaveCount(0)
    // Closing the details sheet spends its history entry. That same-page popstate must
    // not cancel the import request that its action just launched.
    await expect.poll(() => page.evaluate(() => !!history.state?.openGymSheet)).toBe(false)
    held.release()
    const importer = page.getByRole('dialog', { name: 'Import from Hevy', exact: true })
    await expect(importer).toBeVisible()
    await expect(importer.getByRole('button', { name: 'Fetch from Hevy', exact: true })).toBeVisible()
    expect(await savedWorkouts(page)).toEqual([])
  } finally { held.release() }
})

test('a cold CSV import previews without writing, then saves only after Import', async ({ page }) => {
  await enterAsGuest(page)
  await openRoute(page, '/settings/data')
  const file = { name: 'qa-history.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Date,Exercise,Weight,Reps\n2026-01-02,Bench Press,60,5\n') }
  await page.locator('input[type="file"][accept*=".csv"]').setInputFiles(file)
  const dialog = page.getByRole('dialog', { name: 'Import history', exact: true })
  await expect(dialog).toBeVisible()
  expect(await savedWorkouts(page)).toEqual([])
  await dialog.getByRole('button', { name: 'Import', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect.poll(async () => (await savedWorkouts(page)).length).toBe(1)
  expect((await savedWorkouts(page))[0]).toMatchObject({ d: '2026-01-02',
    entries: [{ sets: [{ w: 60, r: 5 }] }] })
  await page.reload()
  expect((await savedWorkouts(page))[0]).toMatchObject({ d: '2026-01-02',
    entries: [{ sets: [{ w: 60, r: 5 }] }] })
})

test('a delayed workout image editor keeps a named dialog while loading and preserves history', async ({ page }) => {
  const held = await holdChunk(page, shareChunk)
  try {
    await enterAsGuest(page, [workout(1, EX.bench, 3)])
    const before = await savedWorkouts(page)
    await openWorkoutShare(page)
    await held.request
    const dialog = page.getByRole('dialog', { name: 'Share workout', exact: true })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('status')).toBeVisible()
    held.release()
    await expect(dialog.locator('.sharew-tpl button')).toHaveText(['Classic', 'Photo', 'Lifts', 'Sticker'])
    await expect(dialog.getByRole('img', { name: 'Preview of the image to share', exact: true })).toBeVisible()
    expect(await savedWorkouts(page)).toEqual(before)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('[data-tour="wd-options"]')).toBeVisible()
  } finally { held.release() }
})

test('a failed workout image chunk keeps the app open and offers a working retry', async ({ page }) => {
  let attempts = 0, failing = true
  // Vite may first request a modulepreload and then the import itself. Both must fail
  // until the error UI is observed; otherwise the import recovers before anyone retries.
  await page.route(shareChunk, route => {
    attempts++
    return failing
      ? route.fulfill({ status: 503, contentType: 'text/javascript', body: 'Unavailable' })
      : route.continue()
  })
  await enterAsGuest(page, [workout(1, EX.bench, 3)])
  const before = await savedWorkouts(page)
  await openWorkoutShare(page)
  const dialog = page.getByRole('dialog', { name: 'Share workout', exact: true })
  await expect(dialog.getByRole('alert')).toHaveText('Something went wrong. Try again.')
  expect(await savedWorkouts(page)).toEqual(before)
  const failedAttempts = attempts
  expect(failedAttempts).toBeGreaterThan(0)
  failing = false
  await dialog.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect(dialog.locator('.sharew-tpl button')).toHaveText(['Classic', 'Photo', 'Lifts', 'Sticker'])
  expect(attempts).toBeGreaterThan(failedAttempts)
  expect(await savedWorkouts(page)).toEqual(before)
})

for (const entry of ['week recap', 'year story']) {
  test(`a cold ${entry} share keeps both actions usable without loading the workout editor`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 })
    await page.clock.setFixedTime(new Date('2026-10-26T12:00:00Z'))
    const workoutEditorRequests = []
    page.on('request', request => {
      if (/\/assets\/ShareWorkout-[^/]+\.(?:js|css)$/.test(new URL(request.url()).pathname))
        workoutEditorRequests.push(request.url())
    })
    await enterAsGuest(page, [{ ...workout(1, EX.bench, 3), d: '2026-10-20',
      start: Date.parse('2026-10-20T10:00:00Z'), end: Date.parse('2026-10-20T11:00:00Z') }])
    if (entry === 'week recap') {
      await openRoute(page, '/home')
      await click(page.locator('[data-recap="week"] .tap-main'))
      await page.getByRole('dialog', { name: 'Your week', exact: true })
        .getByRole('button', { name: 'Share as image', exact: true }).click()
    } else {
      await openRoute(page, '/stats?wrapped=2026')
      await page.getByRole('dialog', { name: 'Your 2026 in Ironvane', exact: true })
        .getByRole('button', { name: 'Share this card', exact: true }).click()
    }
    const actions = page.locator('.sheet .sharew-actions')
    await expect(actions.getByRole('button')).toHaveText(['Save image', 'Share'])
    await expect(actions.getByRole('button', { name: 'Save image', exact: true })).toBeEnabled()
    await expect(actions.getByRole('button', { name: 'Share', exact: true })).toBeEnabled()
    await expect(actions).toHaveCSS('display', 'flex')
    const bounds = await actions.getByRole('button').evaluateAll(buttons => buttons.map(button => {
      const { x, y, width, height, right } = button.getBoundingClientRect()
      return { x, y, width, height, right }
    }))
    expect(Math.abs(bounds[0].y - bounds[1].y)).toBeLessThan(1)
    expect(bounds[1].x - bounds[0].right).toBeGreaterThanOrEqual(9)
    expect(Math.abs(bounds[0].width - bounds[1].width)).toBeLessThan(1)
    for (const button of bounds) {
      expect(button.x).toBeGreaterThanOrEqual(0)
      expect(button.right).toBeLessThanOrEqual(320)
      expect(button.width).toBeGreaterThanOrEqual(44)
      expect(button.height).toBeGreaterThanOrEqual(44)
    }
    expect(workoutEditorRequests).toEqual([])
  })
}
