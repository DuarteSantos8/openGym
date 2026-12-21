// IV-W8: secondary feature acceptance in the browser build, as a guest with no AI configured.
// One compact spec for the features whose core behaviour had no browser-level assertion:
// exercise discovery (search, filters, detail sheet), the food diary, hydration, the activity
// file import into history (with duplicate refusal), FIT export, measurements, the recovery
// view, the journal, and the Settings basics (weight unit, the Arabic RTL language, theme,
// and the backup export/import round trip). Every activity fixture is a tiny inline GPX/TCX
// string with today's date; nothing leaves this device (the fixtures guard fails the test
// if anything tries). The first-workout journey and responsive layout are IV-W4's, not here.
import { readFileSync } from 'node:fs'
import { test, mediaSafeOptions } from './media-safe-fixtures.mjs'
import { expect, click, enterAsGuest, openRoute, seedOnNextLoad, workout, EX } from './fixtures.mjs'

test.use(mediaSafeOptions)
test.beforeEach(async ({ page }) => {
  // These journeys are not about the tour or calendar-dependent decoration.
  await page.addInitScript(() => localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 })))
  await seedOnNextLoad(page, () => {
    const state = JSON.parse(localStorage.getItem('gym_state_v1') || '{}')
    state.seasonal = { halloween: 'off', christmas: 'off' }
    localStorage.setItem('gym_state_v1', JSON.stringify(state))
  })
})

// The Nutrition module is opt-in (lib/modules.js), so the diary tests switch it on in the stored
// state, the way Settings → Modules would.
async function guestWithNutrition(page) {
  await enterAsGuest(page)
  await seedOnNextLoad(page, () => {
    const S = JSON.parse(localStorage.getItem('gym_state_v1') || '{}')
    S.modules = { ...(S.modules || {}), nutrition: true }
    localStorage.setItem('gym_state_v1', JSON.stringify(S))
  })
  await page.reload()
}

const waterCard = page => page.locator('section.card:has(h2:text("Water"))')

test('the library search narrows, a filter narrows further, and the detail sheet opens', async ({ page, context }) => {
  // WebKit's native video loader can emit a second request outside the context route.
  // Block playback at the document boundary; the shared fixture still stubs the stills.
  await context.route(url => url.pathname === '/', async route => {
    if (route.request().resourceType() !== 'document') return route.fallback()
    const response = await route.fetch()
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': "media-src 'none'" } })
  })
  await enterAsGuest(page)
  await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname.startsWith('/exercise-media/still/') && r.headers()['x-og-e2e-catalogue-placeholder'] === '1'),
    openRoute(page, '/library'),
  ])
  const countFrom = async locator => Number((await locator.innerText()).match(/^[\d,]+/)?.[0].replaceAll(',', ''))
  const all = page.locator('.lib-count')
  await expect(all).toBeVisible()
  const total = await countFrom(all)
  const count = page.locator('.search-count')
  const bench = page.getByRole('button', { name: /^barbell bench press pectorals/i })
  await page.getByPlaceholder(/Search/).fill('bench press')
  await expect(bench).toBeVisible()
  await expect.poll(() => countFrom(count)).toBeLessThan(total)
  const searched = await countFrom(count)
  // The body-part chip narrows what the search found without losing its find.
  const chip = page.getByRole('button', { name: 'chest', exact: true })
  await click(chip)
  await expect(chip).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => countFrom(count)).toBeLessThan(searched)
  await expect(bench).toBeVisible()
  // And the exercise's own sheet opens with its details.
  await click(bench)
  const sheet = page.getByRole('dialog', { name: /^barbell bench press$/i })
  await expect(sheet).toBeVisible()
  await expect(sheet.getByText('How to', { exact: true })).toBeVisible()
  await expect(sheet.getByText(/Lift the barbell off the rack/)).toBeVisible()
})

test('the food diary adds, edits and deletes an entry, with undo, and keeps it across a reload', async ({ page }) => {
  await guestWithNutrition(page)
  await openRoute(page, '/nutrition')
  await click(page.getByRole('button', { name: 'Add food', exact: true }))
  const form = page.locator('.sheet')
  await form.locator('input[name="label"]').fill('QA oats')
  await form.locator('input[name="amount"]').fill('100')
  await form.locator('input[name="proteinG"]').fill('10')
  await click(form.getByRole('button', { name: 'Save', exact: true }))
  await expect(page.locator('.nutrition-entry strong')).toHaveText('QA oats')
  await expect(page.locator('.nutrition-entry .ss')).toContainText('100 g')
  // Edit: the amount changes, the entry keeps its name.
  await click(page.getByRole('button', { name: 'Edit', exact: true }))
  await page.locator('.sheet input[name="amount"]').fill('200')
  await click(page.locator('.sheet').getByRole('button', { name: 'Save', exact: true }))
  await expect(page.locator('.nutrition-entry .ss')).toContainText('200 g')
  // Delete and undo.
  await click(page.getByRole('button', { name: 'Delete: QA oats', exact: true }))
  await expect(page.locator('.nutrition-header[role="status"]')).toContainText('Food deleted')
  await click(page.getByRole('button', { name: 'Undo', exact: true }))
  await expect(page.locator('.nutrition-entry strong')).toHaveText('QA oats')
  // And the entry is still there after a reload.
  await page.reload()
  await expect(page.locator('.nutrition-entry strong')).toHaveText('QA oats')
  await expect(page.locator('.nutrition-entry .ss')).toContainText('200 g')
})

test('hydration quick-adds, takes a custom amount and a goal, deletes, undoes and persists', async ({ page }) => {
  await guestWithNutrition(page)
  await openRoute(page, '/nutrition')
  const water = waterCard(page)
  await click(water.getByRole('button', { name: '250 mL', exact: true }))
  await expect(water).toContainText('250 mL')
  await water.locator('input[name="waterAmount"]').fill('100')
  await click(water.getByRole('button', { name: 'Add water', exact: true }))
  await expect(water).toContainText('350 mL')
  await water.locator('input[name="waterGoal"]').fill('1000')
  await click(water.getByRole('button', { name: 'Save', exact: true }))
  await expect(water).toContainText('/ 1,000 mL')
  await click(water.getByRole('button', { name: 'Delete', exact: true }))
  await expect(water).toContainText('Water deleted')
  await click(water.getByRole('button', { name: 'Undo', exact: true }))
  await expect(water).toContainText('350 mL')
  // Both the events and the goal survive a reload.
  await page.reload()
  const again = waterCard(page)
  await expect(again).toContainText('350 mL')
  await expect(again).toContainText('/ 1,000 mL')
})

// The same proven-good shape as lib/addon-activity.test.js's fixture, dated today so the
// activity lands in the visible part of the history, with the sport named in the file.
const day = new Date().toISOString().slice(0, 10)
const gpx = () => `<?xml version="1.0"?><gpx version="1.1" creator="e2e" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>e2e run</name><type>running</type><trkseg><trkpt lat="40.0" lon="-74.0"><time>${day}T10:00:00Z</time></trkpt><trkpt lat="40.005" lon="-74.0"><time>${day}T10:10:00Z</time></trkpt></trkseg></trk></gpx>`
const tcx = () => `<?xml version="1.0" encoding="UTF-8"?><TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"><Activities><Activity Sport="Biking"><Id>${day}T09:00:00Z</Id><Lap StartTime="${day}T09:00:00Z"><TotalTimeSeconds>1200</TotalTimeSeconds><DistanceMeters>8000</DistanceMeters><Intensity>Active</Intensity><TriggerMethod>Manual</TriggerMethod><Track><Trackpoint><Time>${day}T09:00:00Z</Time><Position><LatitudeDegrees>47.0</LatitudeDegrees><LongitudeDegrees>8.0</LongitudeDegrees></Position></Trackpoint><Trackpoint><Time>${day}T09:20:00Z</Time><Position><LatitudeDegrees>47.072</LatitudeDegrees><LongitudeDegrees>8.072</LongitudeDegrees></Position></Trackpoint></Track></Lap></Activity></Activities></TrainingCenterDatabase>`

test('GPX and TCX activity files import into history, and the same file is refused twice', async ({ page }) => {
  await enterAsGuest(page)
  await openRoute(page, '/addons')
  const input = page.getByLabel('Choose an activity file')
  const summary = page.locator('.addon-file-summary')
  const add = () => click(summary.getByRole('button', { name: 'Add to history', exact: true }))
  const file = { name: 'e2e-run.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(gpx()) }
  await input.setInputFiles(file)
  await expect(summary).toContainText('e2e-run.gpx')
  const duration = summary.locator('.addon-metric').filter({ has: page.getByText('Duration', { exact: true }) })
  await expect(duration.locator('strong')).toHaveText('10 min') // read from the file
  await add()
  await expect(summary).toContainText('Added to history.')
  // The same file again: recognised, refused, history unchanged.
  await input.setInputFiles(file)
  await expect(summary).toContainText('e2e-run.gpx')
  await add()
  await expect(summary).toContainText('Already in your history.')
  // A different activity (TCX, another sport) is its own entry.
  await input.setInputFiles({ name: 'e2e-ride.tcx', mimeType: 'application/vnd.garmin.tcx+xml', buffer: Buffer.from(tcx()) })
  await expect(summary).toContainText('e2e-ride.tcx')
  await add()
  await expect(summary).toContainText('Added to history.')
  // Both are in the history, and still there after a reload.
  await openRoute(page, '/history')
  await expect(page.locator('[data-activity]')).toHaveCount(2)
  await expect(page.locator('[data-activity]').first()).toContainText('min')
  await page.reload()
  await expect(page.locator('[data-activity]')).toHaveCount(2)
})

test('a finished workout exports as a .fit file', async ({ page }) => {
  await enterAsGuest(page, [workout(1, EX.bench, 3)])
  await openRoute(page, '/history')
  await click(page.locator('[data-tour="history-row"]'))
  const sheet = page.locator('.sheet')
  await expect(sheet).toBeVisible()
  await click(page.locator('[data-tour="wd-options"]'))
  const waiting = page.waitForEvent('download')
  await click(page.locator('.menu-item', { hasText: 'Export as .fit file' }))
  const download = await waiting
  expect(download.suggestedFilename()).toMatch(/^opengym-.*\.fit$/)
  const bytes = readFileSync(await download.path())
  expect(bytes.length).toBeGreaterThan(100)
  expect(bytes.subarray(8, 12).toString('latin1')).toBe('.FIT')   // the FIT header magic
})

test('a check-in logs the waist in cm, reads it in inches after the switch, and feeds the journal', async ({ page }) => {
  await enterAsGuest(page)
  await openRoute(page, '/stats')
  await page.getByRole('navigation', { name: 'Records & history' }).getByRole('button', { name: 'Body measurements' }).click()
  // The previous route can still show its own Log button while this lazy view loads.
  const waist = page.locator('.card').filter({ has: page.getByRole('button', { name: 'Measurement Waist', exact: true }) })
  await waist.getByRole('button', { name: 'Log', exact: true }).click()
  const form = page.getByRole('dialog', { name: 'Log measurements', exact: true })
  await form.getByLabel(/^Waist/).fill('90')
  await form.getByRole('textbox', { name: 'Note', exact: true }).fill('QA waist check-in')
  await click(form.getByRole('button', { name: 'Save', exact: true }))
  await expect(page.locator('.big')).toContainText('90')
  // cm → in: stored once in cm, read in whatever the page is set to.
  await click(page.getByRole('button', { name: 'Choose measurements' }))
  await click(page.locator('.sheet').locator('.lrow', { hasText: 'Lengths in' }))
  await click(page.getByRole('button', { name: 'in', exact: true }))
  await expect(page.locator('.big')).toContainText('35')
  // Reload the reading first so closing the unit picker cannot rewind the Journal route.
  await page.reload()
  await expect(page.locator('.big')).toContainText('35')
  await page.goto('/#/journal')
  await expect(page.getByRole('heading', { name: 'Journal', exact: true })).toBeVisible()
  const row = page.locator('.jn-row.jn-body')
  await expect(row.locator('.tt')).toHaveText('Check-in')
  await expect(row.locator('.jn-text')).toHaveText('QA waist check-in')
})

test('the recovery view names the tired muscles and when each is ready again', async ({ page }) => {
  await enterAsGuest(page, [workout(1, EX.squat, 6), workout(2, EX.bench, 6)])
  await openRoute(page, '/stats')
  // The muscle map sits folded under "More"; its Fatigue view carries the recovery times
  // (the view's buttons say "Muscles: …").
  await click(page.locator('details.iv-stats-more > summary'))
  await click(page.getByRole('button', { name: /Fatigue/ }))
  const etas = page.locator('[data-recovery-etas]')
  await expect(etas).toBeVisible()
  await expect(etas).toContainText('Ready again')
  await expect(etas.locator('.rec-eta').first()).toContainText(/\d/)
})

test('Progress shortcuts are focusable and open the existing Records and recap destinations', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await enterAsGuest(page, [workout(1, EX.squat, 6)])
  await openRoute(page, '/stats')
  const shortcuts = page.getByRole('navigation', { name: 'Records & history' })
  const records = page.locator('.iv-stats-primary').getByRole('button', { name: 'Records', exact: true })
  await expect(shortcuts).toBeInViewport()
  await expect(page.locator('details.iv-stats-more')).not.toHaveAttribute('open', '')
  async function checkChipTargets(row) {
    const actions = row.getByRole('button').or(page.locator('.iv-stats-primary [data-station="trophy"]'))
    await expect(actions).toHaveCount(8)
    const bounds = await actions.evaluateAll(chips => chips.map(chip => {
      const { x, right, height, width } = chip.getBoundingClientRect()
      return { x, right, height, width }
    }))
    const viewport = await page.evaluate(() => document.documentElement.clientWidth)
    for (const { x, right, height, width } of bounds) {
      expect(x).toBeGreaterThanOrEqual(0)
      expect(right).toBeLessThanOrEqual(viewport)
      expect(height).toBeGreaterThanOrEqual(44)
      expect(width).toBeGreaterThanOrEqual(44)
    }
  }
  await checkChipTargets(shortcuts)
  await page.keyboard.press('Tab')
  await records.focus()
  await expect(records).toHaveCSS('outline-style', 'solid')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#\/stats\?section=lifts$/)
  await expect(page.getByRole('heading', { name: 'Exercise progress', exact: true })).toBeInViewport()
  for (const [label, dialogName] of [
    ['Your month', /^Your \w+ \d{4} in Ironvane$/i],
    ['Your year', /^Your \d{4} in Ironvane$/i],
  ]) {
    await shortcuts.getByRole('button', { name: new RegExp(`^${label}`) }).click()
    const story = page.getByRole('dialog', { name: dialogName })
    await expect(story).toBeVisible()
    await story.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(story).toBeHidden()
  }
  await page.setViewportSize({ width: 320, height: 640 })
  for (const [lang, theme] of [['ar', 'light'], ['fa', 'dark']]) {
    await seedOnNextLoad(page, settings => {
      const S = JSON.parse(localStorage.getItem('gym_state_v1') || '{}')
      localStorage.setItem('gym_state_v1', JSON.stringify({ ...S, ...settings }))
    }, { lang, langAuto: false, theme })
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('lang', lang)
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    const rtlRow = page.locator('.stats-shortcuts')
    await expect(rtlRow).toHaveCSS('direction', 'rtl')
    await checkChipTargets(rtlRow)
  }
})

test('switching the weight unit to pounds converts the stored numbers', async ({ page }) => {
  const logged = workout(1, EX.bench, 1)
  logged.entries[0].sets[0] = { w: 100, r: 1, done: true }
  await enterAsGuest(page, [logged])
  await openRoute(page, '/settings/units')
  const pounds = page.locator('.lrow', { hasText: 'Weight unit' }).getByRole('button', { name: 'lb', exact: true })
  await click(pounds)
  await click(page.locator('.menu-item', { hasText: 'Convert the numbers' }))
  await expect(pounds).toHaveAttribute('aria-pressed', 'true')
  // The closed menu takes back its history entry with history.go(-1) (Modals.jsx). Navigating
  // before that lands lets the late back undo the navigation (WebKit), so wait for it first.
  await expect.poll(() => page.evaluate(() => history.state?.openGymSheet === true)).toBe(false)
  // The one-rep workout's volume is 100 kg, rounded to the nearest half pound.
  await page.goto('/#/history')
  await expect(page).toHaveURL(/#\/history$/)
  await click(page.locator('[data-tour="history-row"]'))
  await expect(page.locator('.sheet').getByText(/\b220\.5\s*lb\u2069?$/)).toBeVisible()
  await expect(page.locator('.wd-set')).toHaveText(/\b220\.5\s*×\s*1\b/)
})

test('the Arabic language flips the whole app to right-to-left', async ({ page }) => {
  await enterAsGuest(page)
  await openRoute(page, '/settings/units')
  await click(page.getByRole('button', { name: /Language/ }))
  await click(page.getByRole('button', { name: 'العربية', exact: true }))
  await expect.poll(() => page.evaluate(() => document.documentElement.dir)).toBe('rtl')
  // And it stays that way on the next load, with the app still working in Arabic.
  await page.reload()
  await expect.poll(() => page.evaluate(() => document.documentElement.dir)).toBe('rtl')
  await expect(page.locator('h1')).toContainText(/[\u0600-\u06FF]/)
})

test('the theme switch changes the running theme and keeps it', async ({ page }) => {
  await enterAsGuest(page)
  await openRoute(page, '/settings/look')
  await click(page.locator('.lrow', { hasText: 'Theme' }).getByRole('button', { name: 'Light', exact: true }))
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('light')
  await page.reload()
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('light')
})

test('a backup exports, and importing it restores the moment it was taken', async ({ page }) => {
  await guestWithNutrition(page)
  await openRoute(page, '/nutrition')
  await click(waterCard(page).getByRole('button', { name: '250 mL', exact: true }))
  await expect(waterCard(page)).toContainText('250 mL')
  // Export the backup and check it carries the water event.
  await openRoute(page, '/settings/data')
  const waiting = page.waitForEvent('download')
  await click(page.getByRole('button', { name: 'Export backup (JSON)', exact: true }))
  const download = await waiting
  expect(download.suggestedFilename()).toMatch(/^opengym-backup-.*\.json$/)
  const backup = readFileSync(await download.path(), 'utf8')
  expect(JSON.parse(backup).hydrationEntries.length).toBeGreaterThan(0)
  // More water after the export, then the backup undoes it.
  await openRoute(page, '/nutrition')
  await click(waterCard(page).getByRole('button', { name: '500 mL', exact: true }))
  await expect(waterCard(page)).toContainText('750 mL')
  await openRoute(page, '/settings/data')
  await page.locator('input[accept=".json,.zip,application/json,application/zip"]')
    .setInputFiles({ name: download.suggestedFilename(), mimeType: 'application/json', buffer: Buffer.from(backup) })
  await click(page.getByRole('button', { name: 'Import', exact: true }))
  await expect(page.getByText('Backup imported', { exact: true })).toBeVisible()
  // The confirm sheet is history-backed: its close steps history back. Changing the hash before
  // it is gone lets that step land after the new route and return to Settings (seen on WebKit).
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // The sheet takes back its history entry with history.go(-1) (Modals.jsx). Navigating before
  // that lands lets the late back undo the navigation (WebKit), so wait for it first.
  await expect.poll(() => page.evaluate(() => history.state?.openGymSheet === true)).toBe(false)
  await openRoute(page, '/nutrition')
  await expect(waterCard(page)).toContainText('250 mL')
  await expect(waterCard(page)).not.toContainText('750 mL')
})
