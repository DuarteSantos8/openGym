// Cloud-project variant of the first-workout journey (Phase C1):
// sign in with synthetic user -> log & save workout -> open NEW browser context ->
// sign in again & assert synced workout values -> sign out & confirm no data is visible.
import { expect, answerAge } from '../fixtures.mjs'
import { test as base, mediaSafeOptions, stubCatalogueMedia } from '../media-safe-fixtures.mjs'
import { linkedApi } from './linked-fixture.mjs'
import { pretendProject } from './pretend-project.mjs'

const test = base.extend(linkedApi)
test.use(mediaSafeOptions)

// "Sign in or create account" asks the age range every time (views/Login.jsx createGo), whatever
// this device answered before: answered here as 18 or older, the way to the hosted sign-in.
const answerFirstScreen = async page => {
  await expect(page.getByRole('heading', { name: 'How old are you?' })).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: '18 or older' }).click()
}
// Into the app as Sam. A profile made just now on the app's server has no age range of its own yet:
// the first screen's answer stays on this device (src/lib/age-policy.js), so the app asks once
// more, for the account. It may ask a moment after Home shows (once boot has pulled), hence the wait.
const inApp = async (page, timeout = 20_000) => {
  const hi = page.getByRole('heading', { name: 'Hi Sam' })
  const asked = page.getByRole('heading', { name: 'How old are you?' })
  await expect(hi.or(asked)).toBeVisible({ timeout })
  await asked.waitFor({ timeout: 3000 }).catch(() => {})
  if (await asked.isVisible()) await page.getByRole('button', { name: '18 or older' }).click()
  await expect(hi).toBeVisible({ timeout })
}
const signIn = async (page, returning = false) => {
  await page.fill('input[name="email"]', 'sam@example.com')
  await page.fill('input[name="password"]', 'right-password')
  await page.click('[data-submit]')
  await expect(page.locator('.iv-acct')).toHaveAttribute('data-mode', 'account')
  await page.click('[data-continue]')
  // On the second device a temporary age prompt disappears as the saved profile arrives.
  if (returning) await expect(page.getByRole('heading', { name: 'Hi Sam' })).toBeVisible({ timeout: 20_000 })
  else await inApp(page)
}

// Tour is not under test here. Mark it seen before either context boots so its delayed
// first-run offer cannot intercept workout controls while the test navigates.
const enterCloud = async page => {
  await page.addInitScript(() => localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 })))
  await pretendProject(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
}

test('cloud signed-in user saves during a network interruption, syncs on reconnect, and sign-out hides all data', async ({ page, browser, baseURL, context }) => {
  await enterCloud(page)

  // 1. Sign in as synthetic cloud user Sam
  await page.getByRole('button', { name: 'Sign in or create account' }).click()
  await answerFirstScreen(page)
  await signIn(page)
  const initial = await page.request.get('/api/data')
  expect(initial.ok()).toBe(true)
  // A supplied deployment (E2E_BASE_URL) keeps its profiles between runs; only a per-test API starts empty.
  if (!process.env.E2E_BASE_URL) {
    expect((await initial.json()).state?.workouts ?? [], 'a newly linked profile starts with no workouts').toEqual([])
  }

  // Settings -> Modules has no AI Coach switch: the app has no AI Coach
  await page.evaluate(() => { location.hash = '#/settings/modules' })
  await expect(page.getByRole('switch', { name: 'Integrations' })).toBeVisible()
  await expect(page.getByRole('switch', { name: 'AI Coach' })).toHaveCount(0)

  // 2. Pick starter plan, start workout, log real sets and save
  await page.evaluate(() => { location.hash = '#/home' })
  await page.getByRole('button', { name: 'Load starter plan', exact: true }).click()
  await page.locator('[data-plan="5x5"]').click()
  await page.getByRole('button', { name: 'Choose a different workout', exact: true }).click()
  await page.locator('.sheet').getByText('5×5 A', { exact: true }).click()
  await expect(page).toHaveURL(/#\/workout$/)

  await page.getByRole('textbox', { name: 'Set 1: Weight (kg)' }).fill('82.5')
  await page.getByRole('textbox', { name: 'Set 1: Reps' }).fill('5')
  await page.getByRole('checkbox', { name: 'Set 1 done' }).click()
  await page.getByRole('textbox', { name: 'Set 2: Weight (kg)' }).fill('87.5')
  await page.getByRole('textbox', { name: 'Set 2: Reps' }).fill('5')
  await page.getByRole('checkbox', { name: 'Set 2 done' }).click()
  // 82.5*5 + 87.5*5 = 412.5 + 437.5 = 850 kg
  await expect(page.locator('[data-session-volume]')).toContainText('850')

  const timer = page.locator('#timer')
  await expect(timer).toBeVisible()
  await timer.locator('.skip').click()
  await expect(timer).toHaveCount(0)

  await context.setOffline(true)
  const failedPush = page.waitForEvent('requestfailed', request =>
    request.method() === 'PUT' && new URL(request.url()).pathname === '/api/data')
  await page.locator('[data-tour="finish"]').click()
  await page.locator('.sheet').getByRole('button', { name: /Finish and save/ }).click()
  const summary = page.locator('.sheet, .center')
  await expect(summary).toContainText('850 kg')
  await summary.getByRole('button', { name: 'Nice!', exact: true }).click()

  await page.evaluate(() => { location.hash = '#/history' })
  await expect(page.locator('[data-tour="history-row"]')).toContainText('850 kg')
  await failedPush
  await context.setOffline(false)

  // Wait until the workout has synced to /api/data
  await expect.poll(async () => {
    const res = await page.request.get('/api/data')
    if (!res.ok()) return null
    const workouts = (await res.json()).state?.workouts || []
    return workouts.length ? { count: workouts.length, name: workouts[0].name, sets: workouts[0].entries?.[0]?.sets?.filter(s => s.done).map(s => [s.w, s.r]) } : null
  }).toEqual({ count: 1, name: '5×5 A', sets: [[82.5, 5], [87.5, 5]] })

  // 3. Open a NEW browser context, sign in again, assert synced workout values, then sign out
  const secondContext = await browser.newContext({ baseURL, serviceWorkers: 'block' })
  const external = []
  const pageErrors = []
  let assertMediaSafe
  try {
    await secondContext.route(/^https?:/, route => {
      const host = new URL(route.request().url()).hostname
      if (host === 'localhost' || host === '127.0.0.1') return route.continue()
      return route.abort()
    })
    secondContext.on('request', request => {
      const url = new URL(request.url())
      if (/^https?:$/.test(url.protocol) && !['localhost', '127.0.0.1'].includes(url.hostname)) external.push(url.origin)
    })
    // The last matching context route runs first, ahead of the localhost allowlist.
    assertMediaSafe = await stubCatalogueMedia(secondContext)
    await answerAge(secondContext)   // the other device answered the age question as well
    const secondPage = await secondContext.newPage()
    secondPage.on('pageerror', e => pageErrors.push(e.message))
    await enterCloud(secondPage)

    expect((await secondPage.request.get('/api/me')).status()).toBe(401)
    await secondPage.getByRole('button', { name: 'Sign in or create account' }).click()
    await answerFirstScreen(secondPage)
    await signIn(secondPage, true)

    // Verify synced workout in History with real values
    await secondPage.evaluate(() => { location.hash = '#/history' })
    await expect(secondPage.getByText('1 workout', { exact: true })).toBeVisible()
    await expect(secondPage.locator('[data-tour="history-row"]')).toContainText('5×5 A')
    await expect(secondPage.locator('[data-tour="history-row"]')).toContainText('850 kg')
    await secondPage.locator('[data-tour="history-row"]').click()
    const detail = secondPage.locator('.sheet')
    await expect(detail).toContainText('82.5×5')
    await expect(detail).toContainText('87.5×5')
    // The detail sheet owns a browser-history entry. Spend that entry before leaving History.
    await expect.poll(() => secondPage.evaluate(() => history.state?.openGymSheet)).toBe(true)
    await secondPage.evaluate(() => history.back())
    await expect(detail).toHaveCount(0)

    // Verify Progress updated from synced workout
    await secondPage.locator('[data-tour="history-back"]').click()
    await expect(secondPage.locator('[data-tour="stats-records"]')).toContainText('87.5')

    // 4. Sign out and confirm no workout data is visible
    await secondPage.evaluate(() => { location.hash = '#/account' })
    await expect(secondPage.locator('.iv-acct')).toHaveAttribute('data-mode', 'account')
    await secondPage.click('[data-signout]')
    await expect(secondPage.locator('.iv-acct')).toHaveAttribute('data-mode', 'signin')
    await expect.poll(async () => (await secondPage.request.get('/api/me')).status()).toBe(401)
    expect((await secondPage.request.get('/api/data')).status()).toBe(401)

    await secondPage.goto('/')
    await secondPage.getByRole('button', { name: 'Continue without account' }).click()
    await expect(secondPage).toHaveURL(/#\/home$/)
    await secondPage.evaluate(() => { location.hash = '#/history' })
    await expect(secondPage.getByText('0 workouts', { exact: true })).toBeVisible()
    await expect(secondPage.getByText('No workouts yet. Your first one will land here.')).toBeVisible()
    await expect(secondPage.getByText('5×5 A')).toHaveCount(0)
    await secondPage.evaluate(() => { location.hash = '#/stats' })
    await expect(secondPage.getByText('Finish your first workout and your progress curves will show up here.')).toBeVisible()

    expect(external).toEqual([])
    expect(pageErrors).toEqual([])
  } finally {
    // Checked even when the journey failed early: a real catalogue response must never go unnoticed.
    try { assertMediaSafe?.() } finally { await secondContext.close() }
  }
})
