// Continuous fresh-user journey (Phase C1) with AI off:
// guest onboarding -> Tour (dismiss once, complete once) -> starter plan -> active workout
// (log sets with reps & weight, rest timer, pause/resume, substitute exercise, finish) ->
// History & Progress verification -> reload persistence -> edit workout -> delete workout.
import { expect, click, seedOnNextLoad } from './fixtures.mjs'
import { test, mediaSafeOptions } from './media-safe-fixtures.mjs'

test.use({ ...mediaSafeOptions, reducedMotion: 'reduce' })

test('a fast starter choice leaves the optional weigh-in unobscured', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  // Opt into check-in and keep the fresh guest's thumbnail setting. A partial saved
  // profile without gifSize would select the legacy full-size player on WebKit.
  await seedOnNextLoad(page, () => localStorage.setItem('gym_state_v1', JSON.stringify({ weighIn: true, gifSize: 'mini' })))
  await page.goto('/')
  const button = name => page.getByRole('button', { name, exact: true })
  await button('Continue without account').click()
  await button('Skip').click()
  await button('Load starter plan').click()
  await page.locator('[data-plan="5x5"]').click()
  const toast = page.locator('#toast')
  await expect(toast).toContainText('loaded')
  await button('Choose a different workout').click()
  await page.locator('.sheet').getByText('5×5 A', { exact: true }).click()
  const skip = button('Start without weighing in')
  await expect(skip).toBeVisible()
  // Sample immediately. Waiting for the toast to expire would mask the obstruction.
  expect(await skip.evaluate(el => {
    const toast = document.querySelector('#toast')
    const a = el.getBoundingClientRect(), b = toast.getBoundingClientRect()
    return getComputedStyle(toast).opacity === '0' || b.bottom <= a.top || b.top >= a.bottom
  })).toBe(true)
  await skip.click()
  await expect(page.locator('.whdr-name')).toHaveText('5×5 A')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('gym_state_v1')).active.bw)).toBeNull()
  // WebKit can abort decode while the starter view hands off to the workout.
  // Resolve the current image on each attempt and require a completed, decodable thumbnail.
  const thumbnail = page.locator('.wthumb img').first()
  await expect(thumbnail).toBeVisible()
  await expect(async () => {
    await thumbnail.evaluate(img => img.decode())
    expect(await thumbnail.evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true)
  }).toPass({ timeout: 5000 })
})

test('fresh guest completes full first-workout lifecycle with AI off', async ({ page }) => {
  // 1. First visit -> Continue without account
  await page.goto('/')
  const guestBtn = page.getByRole('button', { name: 'Continue without account' })

  await guestBtn.click()
  await expect(page).toHaveURL(/#\/home$/)
  await expect.poll(() => page.evaluate(() => localStorage.getItem('gym_guest'))).toBeTruthy()

  // 2. Onboarding / Tour: dismiss once on first visit and confirm dismissal survives reload
  const tourOffer = page.getByRole('dialog', { name: 'Want a 1-minute tour?' })

  await tourOffer.getByRole('button', { name: 'Skip', exact: true }).click()
  await expect(tourOffer).toHaveCount(0)
  const readTour = () => page.evaluate(() => JSON.parse(localStorage.getItem('gym_tour_v1') || '{}'))
  const { offered } = await readTour()
  expect(offered).toBeGreaterThan(0)

  await page.reload()
  await expect(page.getByRole('heading', { name: 'Today', exact: true })).toBeVisible()
  expect((await readTour()).offered).toBe(offered)
  await expect(tourOffer).toHaveCount(0)

  // Turn AI Coach off explicitly in Settings -> Modules (and confirm no AI coach prompt is active)
  await page.evaluate(() => { location.hash = '#/settings/modules' })
  const coachSwitch = page.getByRole('switch', { name: 'AI Coach' })
  await expect(coachSwitch).toBeChecked()
  await coachSwitch.click()
  await expect(coachSwitch).not.toBeChecked()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('gym_state_v1') || '{}').modules?.coach)).toBe(false)

  // Replay the tour from Settings -> About & updates and complete every stop
  await page.evaluate(() => { location.hash = '#/settings/about' })
  const replayRow = page.getByRole('button', { name: /Show the tour again/ })
  await expect(replayRow).toBeVisible()
  await replayRow.click()
  await expect(page.locator('.tour')).toBeVisible()

  let completed = false
  for (let guard = 0; guard < 30; guard++) {
    const tour = page.locator('.tour')
    const step = await tour.getAttribute('data-step')
    if (step === 'done') {
      await tour.getByRole('button', { name: 'Let’s go' }).click()
      completed = true
      break
    }
    if (step === 'tick') {
      await click(page.locator('[data-tour="tick"]').first())
      // The throwaway practice set must leave the next tour card unobstructed.
      await expect(page.locator('#toast.show.has-action')).toHaveCount(0)
    } else {
      // Each stop renders exactly one forward action: navigate or advance in place.
      await tour.getByRole('button', { name: /^(Show me|Next)$/ }).click()
    }
    await expect(tour).not.toHaveAttribute('data-step', String(step))
  }

  expect(completed, 'the Tour reached its final card').toBe(true)
  await expect(page.locator('.tour')).toHaveCount(0)
  await expect(page).toHaveURL(/#\/home$/)
  expect((await readTour()).done).toBeGreaterThan(0)
  expect(await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('gym_state_v1') || '{}')
    return { active: s.active, workouts: (s.workouts || []).length }
  })).toEqual({ active: null, workouts: 0 })

  // 3. Pick a starter plan (5x5)
  await page.getByRole('button', { name: 'Load starter plan', exact: true }).click()
  const starterCard = page.locator('[data-plan="5x5"]')
  await expect(starterCard).toBeVisible()
  await starterCard.click()
  await expect.poll(() => page.evaluate(() => (JSON.parse(localStorage.getItem('gym_state_v1') || '{}').routines || []).map(r => r.name)))
    .toEqual(['5×5 A', '5×5 B', '5×5 C'])

  // 4. Start a workout from the starter plan (day-of-week independent via Start picker)
  await page.getByRole('button', { name: 'Choose a different workout', exact: true }).click()
  await page.locator('.sheet').getByText('5×5 A', { exact: true }).click()
  await expect(page).toHaveURL(/#\/workout$/)
  await expect(page.locator('.whdr-name')).toHaveText('5×5 A')
  await expect(page.locator('.whdr-mid .sub')).toContainText('0/15 sets')

  // 5. Log sets with real weight and reps on Exercise 1 (Barbell Full Squat)
  const set1Weight = page.getByRole('textbox', { name: 'Set 1: Weight (kg)' })
  const set1Reps = page.getByRole('textbox', { name: 'Set 1: Reps' })
  await set1Weight.fill('80')
  await set1Reps.fill('5')
  await page.getByRole('checkbox', { name: 'Set 1 done' }).click()
  await expect(page.getByRole('checkbox', { name: 'Set 1 done' })).toBeChecked()
  await expect(page.locator('.whdr-mid .sub')).toContainText('1/15 sets')
  await expect(page.locator('[data-session-volume]')).toContainText('400')

  const set2Weight = page.getByRole('textbox', { name: 'Set 2: Weight (kg)' })
  const set2Reps = page.getByRole('textbox', { name: 'Set 2: Reps' })
  await set2Weight.fill('85')
  await set2Reps.fill('6')
  await page.getByRole('checkbox', { name: 'Set 2 done' }).click()
  await expect(page.getByRole('checkbox', { name: 'Set 2 done' })).toBeChecked()
  await expect(page.locator('.whdr-mid .sub')).toContainText('2/15 sets')
  await expect(page.locator('[data-session-volume]')).toContainText('910')

  // 6. Use the rest timer (+15s, -15s, pause, resume, skip)
  const timer = page.locator('#timer')
  await expect(timer).toBeVisible()
  const readClockSeconds = async () => {
    const text = (await timer.locator('.tclock .t').innerText()).trim()
    const [m, s] = text.split(':').map(Number)
    return m * 60 + s
  }
  const beforeAdd = await readClockSeconds()
  await timer.getByRole('button', { name: /More time.*15 seconds/i }).click()
  await expect.poll(readClockSeconds).toBeGreaterThan(beforeAdd)
  const afterAdd = await readClockSeconds()
  await timer.getByRole('button', { name: /Less time.*15 seconds/i }).click()
  await expect.poll(readClockSeconds).toBeLessThanOrEqual(afterAdd - 13)

  await timer.locator('.pause').click()
  await expect(timer.locator('.pause')).toHaveAttribute('aria-pressed', 'true')
  await expect(timer).toContainText('Paused')
  await timer.locator('.pause').click()
  await expect(timer.locator('.pause')).toHaveAttribute('aria-pressed', 'false')
  await expect(timer).toContainText('Rest')
  await timer.locator('.skip').click()
  await expect(timer).toHaveCount(0)

  // 7. Pause and resume the workout
  await page.locator('[data-tour="workout-more"]').click()
  await page.locator('.sheet').getByText('Pause workout', { exact: true }).click()
  await expect(page.locator('.wpause')).toBeVisible()
  await expect(page.locator('.wpause')).toContainText('Workout paused')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('gym_state_v1') || '{}').active?.pausedAt)).toBeGreaterThan(0)
  await page.locator('.wpause').getByRole('button', { name: 'Resume', exact: true }).click()
  await expect(page.locator('.wpause')).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('gym_state_v1') || '{}').active?.pausedAt ?? null)).toBeNull()

  // 8. Substitute Exercise 2 (Barbell Bench Press -> Dumbbell Bench Press) and log a set
  await page.locator('.wchips .wchip').nth(1).click()
  await expect(page.locator('.exhd')).toContainText(/Barbell Bench Press/i)
  await page.locator('[data-tour="exercise-options"]').click()
  await page.locator('.sheet').getByText('Swap exercise', { exact: true }).click()
  const picker = page.locator('.sheet')
  await expect(picker.getByRole('heading', { name: 'Swap exercise' })).toBeVisible()
  await picker.locator('input').fill('Dumbbell Bench Press')
  const swappedName = 'Dumbbell Bench Press'
  await picker.getByRole('button', { name: `Swap exercise: ${swappedName}`, exact: true }).click()

  // The catalogue text is lowercase; the UI capitalizes it with CSS.
  await expect(page.locator('.exhd')).toHaveText(/^Dumbbell Bench Press$/i)
  await page.getByRole('textbox', { name: 'Set 1: Weight (kg)' }).fill('60')
  await page.getByRole('textbox', { name: 'Set 1: Reps' }).fill('8')
  await page.getByRole('checkbox', { name: 'Set 1 done' }).click()
  await expect(page.locator('.whdr-mid .sub')).toContainText('3/13 sets')
  // 80*5 + 85*6 + 60*8 = 400 + 510 + 480 = 1,390 kg
  await expect(page.locator('[data-session-volume]')).toContainText('1,390')
  await expect(timer).toBeVisible()
  await timer.locator('.skip').click()
  await expect(timer).toHaveCount(0)

  // Routine template was not altered by the in-session swap
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('gym_state_v1') || '{}').routines[0].ex.map(e => e.id)))
    .toEqual(['0043', '0025', '0027'])

  // 9. Finish workout
  await page.locator('[data-tour="finish"]').click()
  await page.locator('.sheet').getByRole('button', { name: /Finish and save/ }).click()
  const summary = page.locator('.sheet, .center')
  await expect(summary.getByRole('heading', { name: 'Workout complete!' })).toBeVisible()
  await expect(summary).toContainText('1,390 kg')
  await expect(summary).toContainText('3 sets · 3 work')
  await summary.getByRole('button', { name: 'Nice!', exact: true }).click()
  await expect(page).toHaveURL(/#\/home$/)

  // 10. History shows the workout with the right sets
  await page.evaluate(() => { location.hash = '#/history' })
  await expect(page.getByRole('heading', { name: 'History', exact: true })).toBeVisible()
  await expect(page.getByText('1 workout', { exact: true })).toBeVisible()
  const historyRow = page.locator('[data-tour="history-row"]')
  await expect(historyRow).toContainText('5×5 A')
  await expect(historyRow).toContainText('3 sets')
  await expect(historyRow).toContainText('1,390 kg')

  await historyRow.click()
  const detail = page.locator('.sheet')
  await expect(detail.getByRole('heading', { name: '5×5 A' })).toBeVisible()
  await expect(detail).toContainText(/Barbell Full Squat/i)
  await expect(detail).toContainText('80×5')
  await expect(detail).toContainText('85×6')
  await expect(detail).toContainText(/Dumbbell Bench Press/i)
  await expect(detail).toContainText('60×8')
  await page.keyboard.press('Escape')
  await expect(detail).toHaveCount(0)

  // Escape closes the DOM before the browser finishes leaving the sheet's history entry.
  await expect.poll(() => page.evaluate(() => history.state?.openGymSheet === true)).toBe(false)

  // 11. Progress updates
  await page.evaluate(() => { location.hash = '#/stats' })
  await expect(page.getByRole('heading', { name: 'Progress', exact: true })).toBeVisible()
  await expect(page.getByText('Finish your first workout and your progress curves will show up here.')).toHaveCount(0)
  await expect(page.locator('[data-tour="stats-records"]')).toContainText(/Barbell Full Squat/i)
  await expect(page.locator('[data-tour="stats-records"]')).toContainText('85')
  await expect(page.locator('[data-ex-days]')).toContainText('85')

  // 12. Reload keeps everything
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Progress', exact: true })).toBeVisible()
  await expect(page.locator('[data-tour="stats-records"]')).toContainText(/Barbell Full Squat/i)
  await expect(page.locator('[data-tour="stats-records"]')).toContainText('85')

  await page.evaluate(() => { location.hash = '#/history' })
  await expect(page.getByText('1 workout', { exact: true })).toBeVisible()
  await expect(page.locator('[data-tour="history-row"]')).toContainText('1,390 kg')

  // 13. Edit the workout (change Set 1 weight 80 -> 90, total volume 1,390 -> 1,440 kg)
  await page.locator('[data-tour="history-row"]').click()
  await page.locator('[data-tour="wd-edit"]').click()
  await expect(page).toHaveURL(/#\/workout$/)
  await expect(page.getByText('Editing a saved workout. Date and duration stay unchanged.')).toBeVisible()
  await page.getByRole('textbox', { name: 'Set 1: Weight (kg)' }).fill('90')
  await expect(page.locator('[data-session-volume]')).toContainText('1,440')
  await page.locator('[data-tour="finish"]').click()

  await expect(page).toHaveURL(/#\/history$/)
  await expect(page.locator('[data-tour="history-row"]')).toContainText('1,440 kg')
  await page.reload()
  await expect(page.locator('[data-tour="history-row"]')).toContainText('1,440 kg')
  await page.locator('[data-tour="history-row"]').click()
  await expect(page.locator('.sheet')).toContainText('90×5')

  // 14. Delete the workout and verify empty state across reload and Progress
  await page.locator('[data-tour="wd-options"]').click()
  await page.locator('.sheet').getByText('Delete workout', { exact: true }).click()
  await page.getByRole('dialog', { name: 'Delete workout?' }).getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByText('No workouts yet. Your first one will land here.')).toBeVisible()

  await page.reload()
  await expect(page.getByText('0 workouts', { exact: true })).toBeVisible()
  await expect(page.getByText('No workouts yet. Your first one will land here.')).toBeVisible()

  await page.evaluate(() => { location.hash = '#/stats' })
  await expect(page.getByText('Finish your first workout and your progress curves will show up here.')).toBeVisible()
})
