// IronVane session reconciliation, end to end in a real browser (Chromium and WebKit).
//
// Every scenario here drives the real UI — History → Log a past workout → Log from text →
// Log all workouts — and asserts the *persisted* state (localStorage['gym_state_v1'].workouts),
// never a success message on its own. The invariant under test throughout: nothing is written
// while a decision, a date correction or a confirmation is still open, and a cancellation
// before the commit leaves the stored history byte-for-byte as it was.
//
// The text format is the one the app's own unit tests use: a date heading, a blank line, one
// exercise per line. Catalogue ids: squat 0043, bench 0025 (frontend/src/lib/exercises.js).
import { test, expect, click, enterAsGuest, openRoute } from './fixtures.mjs'

const SQUAT = '0043'
const BENCH = '0025'

const TWO_SESSIONS = '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nBench 80x8'
const TWO_ON_ONE_DAY = '2020-01-02\n\nSquat 100x5\n\n2020-01-02\n\nBench 80x8'
const SAME_EXERCISE_TWICE = '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nSquat 110x5'
// Two sessions that are identical in every field: the reconcile core reports both as ambiguous,
// which is what opens the explicit review on a first submission.
const TWINS = '2020-01-02\n\nSquat 100x5\n\n2020-01-02\n\nSquat 100x5'
const TRIPLETS = TWINS + '\n\n2020-01-02\n\nSquat 100x5'

const oldWorkout = (id, d, name, exId) => ({
  id, d, name, t: 1, start: 1, end: 2, prs: [],
  entries: [{ id: exId, sets: [{ w: 60, r: 8, done: true }] }],
})

const dialogs = page => page.locator('#modal-root [role="dialog"]')
const topDialog = page => dialogs(page).last()

/** The workouts as they are stored, not as the screen shows them. */
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('gym_state_v1') || '{}').workouts || [])
const storedDays = async page => (await stored(page)).map(w => w.d).sort()

async function guestOnHistory(page, workouts) {
  // These journeys are about reconciliation, not the first-run tour or seasonal decoration.
  await page.addInitScript(() => localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 })))
  await enterAsGuest(page, workouts)
  await openRoute(page, '/history')
}

// A cancelled submission leaves the text sheet open over the same past-workout sheet, so
// opening it again is a no-op rather than a second sheet.
async function openTextSheet(page) {
  if (await page.locator('textarea.ltx-text').count()) return
  await click(page.getByRole('button', { name: 'Log a past workout' }))
  await expect(topDialog(page).getByRole('heading', { name: 'Log a past workout' })).toBeVisible()
  await click(topDialog(page).getByRole('button', { name: 'Log from text' }))
  await expect(page.locator('textarea.ltx-text')).toBeVisible()
}

async function paste(page, text, sessions = 2) {
  await page.locator('textarea.ltx-text').fill(text)
  await expect(page.locator('[data-log-text-sessions] [role="tab"]')).toHaveCount(sessions)
}

const logAll = async page => {
  const button = topDialog(page).getByRole('button', { name: 'Log all workouts' })
  await expect(button).toBeEnabled()
  await click(button)
}

const review = page => page.locator('[data-log-decisions]')
const rows = page => page.locator('[data-log-decisions] fieldset[data-log-decision]')
const decide = (row, action) => row.locator(`input[type="radio"][value="${action}"]`).evaluate(el => el.click())
const importButton = page => review(page).getByRole('button', { name: 'Import' })
const summary = page => page.locator('[data-log-all-summary]')
const doneButton = page => summary(page).getByRole('button', { name: 'Done' })

const sameDayDialog = async page => {
  await expect(topDialog(page)).toContainText('There is already a workout on that day.')
  return topDialog(page)
}

/** The day a day correction moves a session to, through the app's own date picker. */
async function correctDay(page, iso) {
  await click(page.locator('[data-log-text-date] [data-datefield]'))
  const picker = page.locator('[data-datepicker]')
  await expect(picker).toBeVisible()
  await click(picker.locator('[data-datep-title]'))
  const wanted = Number(iso.slice(0, 4))
  const year = async () => Number(await picker.locator('[data-year]').getAttribute('data-year'))
  for (let i = 0; i < 40 && (await year()) !== wanted; i++) {
    await click(picker.getByRole('button', { name: (await year()) > wanted ? 'Previous year' : 'Next year' }))
  }
  await expect(picker.locator('[data-year]')).toHaveAttribute('data-year', String(wanted))
  await click(picker.locator('[data-month="' + (Number(iso.slice(5, 7)) - 1) + '"]'))
  await click(picker.locator('[data-iso="' + iso + '"]'))
  await expect(picker).toHaveCount(0)
}

test('unnamed history targets remain distinguishable in a narrow replacement review', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const keep = oldWorkout('keep', '2020-01-10', ' ', SQUAT)
  const drop = oldWorkout('drop', '2020-01-10', undefined, BENCH)
  await guestOnHistory(page, [keep, drop])
  await openTextSheet(page)
  await paste(page, TWINS)
  await logAll(page)
  const first = rows(page).first()
  await decide(first, 'replace')
  const pick = first.getByRole('combobox')
  await expect(pick).toHaveValue('')
  await pick.focus()
  await pick.selectOption('drop')
  const label = await pick.locator('option:checked').textContent()
  expect(label).toContain('Freestyle')
  expect(label).toMatch(/bench/i)
  const comparison = first.locator('[data-log-replace-compare]')
  await expect(comparison).toContainText(label)
  expect(await topDialog(page).evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await decide(rows(page).nth(1), 'skip')
  await click(importButton(page))
  await expect(summary(page)).toContainText(label)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Log a past workout' })).toBeVisible()
  const result = await stored(page)
  expect(result.map(w => w.id)).toContain('keep')
  expect(result.map(w => w.id)).not.toContain('drop')
  expect(result).toHaveLength(2)
})

test('1. an initial multi-session import writes one workout per session, and asks nothing', async ({ page }) => {
  await guestOnHistory(page)
  await openTextSheet(page)
  await paste(page, TWO_SESSIONS)
  await logAll(page)

  await expect(review(page)).toHaveCount(0)
  await expect(summary(page)).toContainText('Saved 2 of 2')
  await expect.poll(() => storedDays(page)).toEqual(['2020-01-02', '2020-01-03'])

  const saved = await stored(page)
  expect(new Set(saved.map(w => w.id)).size, 'one workout per session').toBe(2)
  expect(saved.find(w => w.d === '2020-01-02').entries.map(e => e.id)).toEqual([SQUAT])
  expect(saved.find(w => w.d === '2020-01-03').entries.map(e => e.id)).toEqual([BENCH])
  expect(saved.find(w => w.d === '2020-01-02').entries[0].sets.some(s => s.w === 100 && s.r === 5)).toBe(true)
})

test('2. submitting the same text again never writes a second copy', async ({ page }) => {
  await guestOnHistory(page)
  await openTextSheet(page)
  await paste(page, TWO_SESSIONS)
  await logAll(page)
  await expect(summary(page)).toContainText('Saved 2 of 2')
  await click(doneButton(page))
  const before = await stored(page)
  expect(before).toHaveLength(2)

  // The same text again: the days already hold a workout, so the app asks instead of writing.
  await openTextSheet(page)
  await paste(page, TWO_SESSIONS)
  await logAll(page)
  await sameDayDialog(page)
  expect(await stored(page), 'nothing written while the question is open').toEqual(before)
  await click(topDialog(page).getByRole('button', { name: 'Cancel' }))
  expect(await stored(page), 'a cancelled question writes nothing').toEqual(before)

  // And answering it never grows the history: each session replaces the day it was written on.
  await openTextSheet(page)
  await paste(page, TWO_SESSIONS)
  await logAll(page)
  await sameDayDialog(page)
  await click(topDialog(page).getByRole('button', { name: 'Replace', exact: true }))
  await sameDayDialog(page)
  await click(topDialog(page).getByRole('button', { name: 'Replace', exact: true }))
  await expect(summary(page)).toContainText('Saved 2 of 2')
  await expect.poll(() => storedDays(page)).toEqual(['2020-01-02', '2020-01-03'])
  const after = await stored(page)
  expect(after).toHaveLength(2)
  expect(new Set(after.map(w => w.id)).size).toBe(2)
})

test('3. cancelling the review writes nothing and establishes no identity', async ({ page }) => {
  await guestOnHistory(page)
  await openTextSheet(page)
  await paste(page, TWINS)
  await logAll(page)

  await expect(review(page)).toBeVisible()
  await expect(importButton(page)).toBeDisabled()
  await click(review(page).getByRole('button', { name: 'Cancel' }))
  await expect(review(page)).toHaveCount(0)
  expect(await stored(page), 'a cancelled review writes nothing').toEqual([])

  // The cancelled attempt established no identity: the same text is asked about again.
  await logAll(page)
  await expect(review(page)).toBeVisible()
  expect(await stored(page)).toEqual([])
})

test('4. skipping every session writes nothing', async ({ page }) => {
  await guestOnHistory(page)
  await openTextSheet(page)
  await paste(page, TWINS)
  await logAll(page)

  const list = rows(page)
  await expect(list).toHaveCount(2)
  await decide(list.nth(0), 'skip')
  await expect(importButton(page)).toBeDisabled()
  await decide(list.nth(1), 'skip')
  await expect(importButton(page)).toBeEnabled()
  await click(importButton(page))

  await expect(summary(page)).toContainText('Skipped')
  expect(await stored(page), 'a skipped session writes nothing').toEqual([])
})

test('5. New through the review imports each decided session as its own workout', async ({ page }) => {
  await guestOnHistory(page)
  await openTextSheet(page)
  await paste(page, TWINS)
  await logAll(page)

  const list = rows(page)
  await expect(list).toHaveCount(2)
  await decide(list.nth(0), 'new')
  await decide(list.nth(1), 'new')
  await click(importButton(page))

  await expect(summary(page)).toContainText('Saved 2 of 2')
  await expect(summary(page)).toContainText('New workout')
  await expect.poll(async () => (await stored(page)).length).toBe(2)
  const saved = await stored(page)
  expect(saved.every(w => w.d === '2020-01-02')).toBe(true)
  expect(new Set(saved.map(w => w.id)).size, 'two identical sessions stay two workouts').toBe(2)
  expect(saved.every(w => w.entries.map(e => e.id).join() === SQUAT)).toBe(true)
})

test('6. an explicit Replace target is chosen, compared and written over that workout alone', async ({ page }) => {
  const keep = oldWorkout('keep', '2020-01-09', 'Old legs', SQUAT)
  const drop = oldWorkout('drop', '2020-01-10', 'Old push', BENCH)
  await guestOnHistory(page, [keep, drop])
  await openTextSheet(page)
  await paste(page, TWINS)
  await logAll(page)

  const list = rows(page)
  await expect(list).toHaveCount(2)
  await decide(list.nth(0), 'replace')
  // A replace without a target is not a decision yet.
  await expect(importButton(page)).toBeDisabled()
  await list.nth(0).locator('select[data-log-replace-pick]').selectOption('drop')
  await expect(list.nth(0).locator('[data-log-replace-compare]')).toBeVisible()
  await expect(importButton(page)).toBeDisabled()
  await decide(list.nth(1), 'skip')
  await expect(importButton(page)).toBeEnabled()
  await click(importButton(page))

  await expect(summary(page)).toContainText('Replaced')
  await expect.poll(async () => (await stored(page)).some(w => w.id === 'drop')).toBe(false)
  const saved = await stored(page)
  expect(saved.find(w => w.id === 'keep'), 'the other workout is untouched').toMatchObject({ id: 'keep', d: '2020-01-09', name: 'Old legs' })
  const written = saved.find(w => w.d === '2020-01-02')
  expect(written, 'the replacement is filed on the session’s own day').toBeTruthy()
  expect(written.entries.map(e => e.id)).toEqual([SQUAT])
  expect(saved).toHaveLength(2)
})

test('7. mixed New, Replace and Skip decisions each do their own thing', async ({ page }) => {
  const keep = oldWorkout('keep', '2020-01-09', 'Old legs', SQUAT)
  const drop = oldWorkout('drop', '2020-01-10', 'Old push', BENCH)
  await guestOnHistory(page, [keep, drop])
  await openTextSheet(page)
  await paste(page, TRIPLETS, 3)
  await logAll(page)

  const list = rows(page)
  await expect(list).toHaveCount(3)
  await decide(list.nth(0), 'new')
  await decide(list.nth(1), 'replace')
  await list.nth(1).locator('select[data-log-replace-pick]').selectOption('drop')
  await decide(list.nth(2), 'skip')
  await click(importButton(page))

  await expect(summary(page)).toContainText('Saved 2 of 3')
  await expect(summary(page)).toContainText('New workout')
  await expect(summary(page)).toContainText('Replaced')
  await expect(summary(page)).toContainText('Skipped')

  // One new record, one replacement record, and the skipped session wrote nothing: the two
  // seeded workouts become three (the replaced one is gone, its replacement took its place).
  await expect.poll(async () => (await stored(page)).length).toBe(3)
  const saved = await stored(page)
  expect(saved.some(w => w.id === 'drop'), 'the replaced workout is gone').toBe(false)
  expect(saved.find(w => w.id === 'keep')).toBeTruthy()
  expect(saved.filter(w => w.d === '2020-01-02')).toHaveLength(2)
  expect(saved.filter(w => w.d === '2020-01-02').every(w => w.entries.map(e => e.id).join() === SQUAT)).toBe(true)
})

test('8. two sessions sharing a date are written as two workouts on that day', async ({ page }) => {
  await guestOnHistory(page)
  await openTextSheet(page)
  await paste(page, TWO_ON_ONE_DAY)
  await logAll(page)

  await expect(summary(page)).toContainText('Saved 2 of 2')
  await expect.poll(async () => (await stored(page)).length).toBe(2)
  const saved = await stored(page)
  expect(saved.every(w => w.d === '2020-01-02'), 'both land on the day they share').toBe(true)
  expect(new Set(saved.map(w => w.id)).size).toBe(2)
  expect(saved.map(w => w.entries.map(e => e.id).join()).sort()).toEqual([SQUAT, BENCH].sort())
})

test('9. two sessions sharing an exercise stay two sessions, each with its own numbers', async ({ page }) => {
  await guestOnHistory(page)
  await openTextSheet(page)
  await paste(page, SAME_EXERCISE_TWICE)
  await logAll(page)

  await expect(summary(page)).toContainText('Saved 2 of 2')
  await expect.poll(() => storedDays(page)).toEqual(['2020-01-02', '2020-01-03'])
  const saved = await stored(page)
  expect(saved.every(w => w.entries.map(e => e.id).join() === SQUAT), 'the exercise is the same in both').toBe(true)
  const first = saved.find(w => w.d === '2020-01-02').entries[0].sets
  const second = saved.find(w => w.d === '2020-01-03').entries[0].sets
  expect(first.some(s => s.w === 100 && s.r === 5)).toBe(true)
  expect(second.some(s => s.w === 110 && s.r === 5)).toBe(true)
})

test('10. a corrected day moves its own session and no other', async ({ page }) => {
  await guestOnHistory(page)
  await openTextSheet(page)
  await paste(page, TWO_SESSIONS)
  // Session 1's day is corrected; session 2 is left alone.
  await correctDay(page, '2020-01-06')
  await logAll(page)

  await expect(summary(page)).toContainText('Saved 2 of 2')
  await expect.poll(() => storedDays(page)).toEqual(['2020-01-03', '2020-01-06'])
  const saved = await stored(page)
  expect(saved.find(w => w.d === '2020-01-06').entries.map(e => e.id), 'the correction rode with its own session').toEqual([SQUAT])
  expect(saved.find(w => w.d === '2020-01-03').entries.map(e => e.id), 'the other session kept its own day').toEqual([BENCH])

  // The correction is not baked into the session's identity: the same text with the same
  // correction asks again instead of writing beside the record it came from.
  await click(doneButton(page))
  const before = await stored(page)
  await openTextSheet(page)
  await paste(page, TWO_SESSIONS)
  await correctDay(page, '2020-01-06')
  await logAll(page)
  await sameDayDialog(page)
  expect(await stored(page), 'nothing written while the question is open').toEqual(before)
  await click(topDialog(page).getByRole('button', { name: 'Cancel' }))
  expect(await stored(page)).toEqual(before)
})

test('10b. a sheet opened while the date picker is still closing does not cost a page', async ({ page }) => {
  await guestOnHistory(page)
  await openTextSheet(page)
  await paste(page, TWO_SESSIONS)
  await click(page.locator('[data-log-text-date] [data-datefield]'))
  // A day last month: a workout today can start later than now, which the app rightly refuses.
  await click(page.locator('[data-datepicker]').getByRole('button', { name: 'Previous month' }))
  const day = page.locator('[data-datepicker] [data-iso$="-15"]')
  await expect(day).toBeEnabled()
  const iso = await day.getAttribute('data-iso')
  // The second tap comes the moment the picker is gone, before its step back in history has
  // landed: from inside the page, as a round trip per tap from here is usually slow enough to hide it.
  await page.evaluate(iso => new Promise(done => {
    const root = document.getElementById('modal-root')
    const watch = new MutationObserver(() => {
      if (root.querySelector('[data-datepicker]')) return
      watch.disconnect()
      setTimeout(() => {
        [...root.querySelectorAll('button')].find(b => b.textContent.trim() === 'Log all workouts').click()
        done()
      }, 0)
    })
    watch.observe(root, { childList: true, subtree: true })
    root.querySelector(`[data-datepicker] [data-iso="${iso}"]`).click()
  }), iso)
  await expect(summary(page)).toContainText('Saved 2 of 2')
  await click(doneButton(page))
  await expect(summary(page)).toHaveCount(0)
  await page.waitForTimeout(500) // the step back lands after the sheets are gone
  await expect(page).toHaveURL(/#\/history$/)
  await expect(page.getByRole('button', { name: 'Log a past workout' })).toBeVisible()
})

test('11. a replacement target deleted before submission writes nothing', async ({ page }) => {
  const keep = oldWorkout('keep', '2020-01-09', 'Old legs', SQUAT)
  const drop = oldWorkout('drop', '2020-01-10', 'Old push', BENCH)
  await guestOnHistory(page, [keep, drop])
  await openTextSheet(page)
  await paste(page, TWINS)
  await logAll(page)

  const list = rows(page)
  await expect(list).toHaveCount(2)
  await decide(list.nth(0), 'replace')
  await list.nth(0).locator('select[data-log-replace-pick]').selectOption('drop')
  await decide(list.nth(1), 'skip')
  await expect(importButton(page)).toBeEnabled()

  // The chosen workout is deleted while the review is still open, through the app's own delete.
  await click(page.locator('.list .item', { hasText: 'Old push' }))
  await expect(topDialog(page).getByRole('heading', { name: 'Old push' })).toBeVisible()
  await click(topDialog(page).locator('[data-tour="wd-options"]'))
  await click(topDialog(page).getByText('Delete workout', { exact: true }))
  await click(topDialog(page).getByRole('button', { name: 'Delete', exact: true }))
  await expect.poll(async () => (await stored(page)).some(w => w.id === 'drop')).toBe(false)

  const before = await stored(page)
  await expect(review(page)).toBeVisible()
  await click(importButton(page))
  await expect(page.locator('#toast .toast-msg')).toContainText('A workout to replace no longer exists')
  expect(await stored(page), 'a vanished replacement target writes nothing').toEqual(before)
  await expect(summary(page)).toHaveCount(0)
})

test('12. validation and a cancelled same-day question leave no partial write', async ({ page }) => {
  const keep = oldWorkout('keep', '2020-01-02', 'Old legs', SQUAT)
  const drop = oldWorkout('drop', '2020-01-03', 'Old push', BENCH)
  await guestOnHistory(page, [keep, drop])
  const before = await stored(page)
  expect(before).toHaveLength(2)

  // Both days already hold a workout: the first answer must not commit on its own.
  await openTextSheet(page)
  await paste(page, TWO_SESSIONS)
  await logAll(page)
  await sameDayDialog(page)
  await click(topDialog(page).getByRole('button', { name: 'Replace', exact: true }))
  await sameDayDialog(page)
  await click(topDialog(page).getByRole('button', { name: 'Cancel' }))
  expect(await stored(page), 'the answered Replace is not a partial write').toEqual(before)
  await expect(summary(page)).toHaveCount(0)

  // The cancelled answer belongs to the submission that asked it: the next submission asks
  // again rather than replacing the workout in silence.
  await logAll(page)
  await sameDayDialog(page)
  await expect(topDialog(page)).toContainText('Workout 1 of 2')
  await click(topDialog(page).getByRole('button', { name: 'Cancel' }))
  expect(await stored(page), 'a cancelled question leaves nothing behind').toEqual(before)

  // Two rows replacing one workout is refused before anything is written.
  await openTextSheet(page)
  await paste(page, TWINS)
  await logAll(page)
  const list = rows(page)
  await expect(list).toHaveCount(2)
  await decide(list.nth(0), 'replace')
  await list.nth(0).locator('select[data-log-replace-pick]').selectOption('drop')
  await decide(list.nth(1), 'replace')
  await list.nth(1).locator('select[data-log-replace-pick]').selectOption('drop')
  await expect(review(page)).toContainText('Two sessions would write to the same workout')
  await expect(importButton(page)).toBeDisabled()
  expect(await stored(page), 'a refused submission writes nothing').toEqual(before)

  // Picking a different target unblocks it, and the submission still writes nothing until Import.
  await decide(list.nth(1), 'new')
  await expect(importButton(page)).toBeEnabled()
  expect(await stored(page)).toEqual(before)
  await click(importButton(page))
  // The New row's own day already holds a workout, so it is asked about too — and still nothing
  // is written while that last question is open.
  await sameDayDialog(page)
  expect(await stored(page), 'nothing written until the last question is answered').toEqual(before)
  await click(topDialog(page).getByRole('button', { name: 'Add as second workout' }))
  await expect(summary(page)).toContainText('Saved 2 of 2')
  await expect.poll(async () => (await stored(page)).length).toBe(3)
  const saved = await stored(page)
  expect(saved.some(w => w.id === 'drop'), 'the replaced workout is gone').toBe(false)
  expect(saved.find(w => w.id === 'keep'), 'the untouched workout is still there').toBeTruthy()
})
