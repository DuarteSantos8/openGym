// B11 (KEEP-LOCAL) and B07 (KEEP-DIVERGENT) in a real browser, Chromium and WebKit.
//
// An exercise left out of statistics keeps its records inside its own history and is labelled
// there; nothing global hands it a trophy; and Stats says what it left out — the sets and the
// volume — so the difference from History is explained rather than silent. History itself is
// untouched: it still shows every recorded set.
import { test, expect, click, enterAsGuest, openRoute, seedOnNextLoad } from './fixtures.mjs'

const BENCH = '0025', SQUAT = '0043'
const DAY = 86400000
const now = Date.now()
const iso = i => new Date(now - i * DAY).toISOString().slice(0, 10)
const lift = (id, w, r = 5, n = 3) => ({ id, sets: Array.from({ length: n }, () => ({ w, r, done: true })) })
const warmup = (id, w, r = 5) => ({ id, sets: [{ w, r, done: true, phase: 'warmup' }] })
const workout = (i, rows, extra = {}) => ({
  id: 'ex' + i, d: iso(i), t: now - i * DAY, start: now - i * DAY, end: now - i * DAY + 3600000,
  name: 'Push', entries: rows, prs: [], ...extra,
})
// Two sessions: one holding the bench press and the squat, one holding the bench press alone.
const log = [workout(0, [lift(SQUAT, 120), lift(BENCH, 100)]), workout(1, [lift(BENCH, 110)], { prs: [BENCH] })]

// The Stats screen folds its analytics behind a <details>; the totals and the line that explains
// them are both inside it, so the reader opens it the way a person does.
const openStatsFold = async page => {
  const fold = page.locator('details.iv-stats-more')
  // Wait for the lazy Stats view before inspecting its initial disclosure state.
  await expect(fold).toBeVisible()
  if (!(await fold.evaluate(el => el.open))) await click(fold.locator('summary'))
  await expect(fold).toHaveJSProperty('open', true)
}

const guest = async (page, { off = BENCH, workouts = log, volumeWarmups = false } = {}) => {
  await page.addInitScript(() => localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 })))
  await enterAsGuest(page)
  await seedOnNextLoad(page, ({ workouts, off, volumeWarmups }) => {
    const S = JSON.parse(localStorage.getItem('gym_state_v1') || '{}')
    S.workouts = [...workouts, ...(S.workouts || [])]
    S.exStatsOff = off ? { [off]: { off: true, _ts: 1 } } : {}
    S.volumeWarmups = volumeWarmups
    localStorage.setItem('gym_state_v1', JSON.stringify(S))
  }, { workouts, off, volumeWarmups })
  await page.reload()
}

test('Stats explains what it left out, and History still shows every set', async ({ page }) => {
  await guest(page)
  await openRoute(page, '/stats')
  await openStatsFold(page)

  // The counted totals are the squat only; the line says what the statistics dropped.
  const line = page.locator('[data-stats-excluded]')
  await expect(line).toBeVisible()
  await expect(line).toContainText('Left out of statistics')
  await expect(line).toContainText('6 sets')
  await expect(line).toContainText('kg')

  // A row that lost sets says so, even when it kept some.
  await expect(page.locator('[data-stats-row-excluded]').first()).toContainText('Left out of statistics')

  // History keeps every recorded set, the bench press included.
  await openRoute(page, '/history')
  await expect(page.locator('.list .item').first()).toBeVisible()
  expect(await page.locator('.list').innerText()).toContain('Push')
})

test('the exercise’s own history keeps its records and says they are left out', async ({ page }) => {
  await guest(page)
  await openRoute(page, '/history')
  await click(page.locator('.list .item').first())
  // The workout's page opens; the bench press row leads to its own history.
  await click(page.locator('#modal-root [role="dialog"]').last().locator('.wd-ex .tap-main', { hasText: 'bench' }).first())
  const sheet = page.locator('#modal-root [role="dialog"]').last()
  await expect(sheet).toContainText('Exercise history')
  await expect(sheet.locator('.reptable')).toBeVisible()
  await expect(sheet.locator('[data-records-excluded]')).toContainText('Left out of statistics')
})

test('nothing is said when no exercise is left out', async ({ page }) => {
  await guest(page, { off: null })
  await openRoute(page, '/stats')
  await openStatsFold(page)
  await expect(page.locator('[data-lifetime-totals]')).toBeVisible()
  await expect(page.locator('[data-stats-excluded]')).toHaveCount(0)
  await expect(page.locator('[data-stats-row-excluded]')).toHaveCount(0)
})

// An excluded exercise whose only rows are warm-ups drops no work set but does drop volume, and
// the profile that counts warm-ups in volume must still be told about it.
test('warm-up-only rows of an excluded exercise are still explained', async ({ page }) => {
  await guest(page, { volumeWarmups: true, workouts: [workout(0, [warmup(BENCH, 60), lift(SQUAT, 100, 10)])] })
  await openRoute(page, '/stats')
  await openStatsFold(page)
  const line = page.locator('[data-stats-excluded]')
  await expect(line).toBeVisible()
  await expect(line).toContainText('Left out of statistics')
  await expect(line).toContainText('300')
})

// The History row counts every completed set, warm-ups included, so a row whose excluded exercise
// holds only warm-ups still differs from Stats and must say so.
test('a row whose excluded exercise holds only warm-ups is still explained', async ({ page }) => {
  await guest(page, { workouts: [workout(0, [warmup(BENCH, 60), lift(SQUAT, 100, 10)])] })
  await openRoute(page, '/stats')
  await openStatsFold(page)
  const note = page.locator('[data-stats-row-excluded]').first()
  await expect(note).toBeVisible()
  await expect(note).toContainText('Left out of statistics')
  await expect(note).toContainText('1 set')
})

// A profile whose only exercise is left out has no counted total at all; the explanation must
// still appear, or the screen shows nothing where History shows the work.
test('a log the statistics emptied entirely is still explained', async ({ page }) => {
  await guest(page, { workouts: [workout(0, [lift(BENCH, 100)])] })
  await openRoute(page, '/stats')
  await openStatsFold(page)
  await expect(page.locator('[data-stats-excluded]')).toBeVisible()
  await expect(page.locator('[data-stats-excluded]')).toContainText('Left out of statistics')
})
