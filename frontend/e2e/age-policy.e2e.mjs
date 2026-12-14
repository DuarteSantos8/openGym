// The age policy (lib/age-policy.js, components/AgeQuestion.jsx), end to end: the question on the
// sign-in screen, what each answer does, and what a 13 to 15 or a 16 or 17 year old then sees.
// Nothing here answers the question in advance: every test taps its own answer.
import AxeBuilder from '@axe-core/playwright'
import { mkdtemp, rm } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { test, expect, click, seedOnNextLoad } from './fixtures.mjs'
import { boundPort } from '../../api/test/helpers.mjs'

test.use({ ageBand: null, reducedMotion: 'reduce' })

const apiDir = fileURLToPath(new URL('../../api/', import.meta.url))
const stored = (page, key) => page.evaluate(k => localStorage.getItem(k), key)
const state = page => page.evaluate(() => JSON.parse(localStorage.getItem('gym_state_v1') || '{}'))
const answer = (page, label) => click(page.getByRole('group', { name: 'How old are you?' }).getByRole('button', { name: label, exact: true }))
const ACCOUNT_WAYS = ['Create passkey profile', 'Sign in with passkey', 'Create profile with a password', 'Sign in with password', 'Use a code from your other device']

// The first-run "How much app do you want?" card: which preset is ticked, then Skip.
async function presetOnTourCard(page) {
  const card = page.getByRole('dialog', { name: 'Want a 1-minute tour?' })
  await expect(card).toBeVisible()
  const on = card.locator('[role="radio"][aria-checked="true"]')
  const ticked = await on.count() ? await on.getAttribute('data-preset') : null
  await click(card.getByRole('button', { name: 'Skip', exact: true }))
  await expect(card).toHaveCount(0)
  return ticked
}

// An api of its own with password sign-in, behind the app's one origin, as coach-recovery does.
// `client` holds the cookies of the proxied requests, so it is signed in as the page is.
async function ownApi(page, playwright) {
  const dir = await mkdtemp(join(tmpdir(), 'gym-age-'))
  const worker = spawn(process.execPath, ['server.js'], { cwd: apiDir, env: { PATH: process.env.PATH, DATA_DIR: dir, PORT: '0', PASSWORD_LOGIN: '1' }, stdio: ['ignore', 'pipe', 'ignore'] })
  const client = await playwright.request.newContext()
  const origin = 'http://127.0.0.1:' + await boundPort(worker)
  const headers = { 'Sec-Fetch-Site': 'same-origin' }
  await page.route('**/api/**', async route => {
    const req = route.request()
    const { pathname, search } = new URL(req.url())
    const response = await client.fetch(origin + pathname + search, { method: req.method(),
      headers: { ...headers, 'content-type': req.headers()['content-type'] || 'application/json' }, data: req.postDataBuffer() || undefined })
    await route.fulfill({ response })
  })
  const get = async path => (await client.fetch(origin + path, { headers })).json()
  const close = async () => {
    await page.unroute('**/api/**').catch(() => {})
    await client.dispose()
    const ended = once(worker, 'exit')
    worker.kill('SIGKILL')
    await ended
    await rm(dir, { recursive: true, force: true })
  }
  return { client, origin, headers, get, close }
}

// The first-run tour card, where it comes: skipped.
async function skipTourIfShown(page) {
  const card = page.getByRole('dialog', { name: 'Want a 1-minute tour?' })
  if (await card.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
    await click(card.getByRole('button', { name: 'Skip', exact: true }))
    await expect(card).toHaveCount(0)
  }
}

// A planned workout from a starter plan, started without a weigh-in sheet in between.
async function startPlannedWorkoutWithoutWeighIn(page) {
  await click(page.getByRole('button', { name: 'Load starter plan', exact: true }))
  await click(page.locator('[data-plan="5x5"]'))
  await expect.poll(async () => (await state(page)).routines?.length).toBe(3)
  await click(page.getByRole('button', { name: 'Choose a different workout', exact: true }))
  await click(page.locator('.sheet').getByText('5×5 A', { exact: true }))
  await expect(page).toHaveURL(/#\/workout$/)
  await expect(page.locator('.whdr-name')).toHaveText('5×5 A')
  await expect(page.getByRole('button', { name: 'Start without weighing in' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Save & start workout' })).toHaveCount(0)
}

test('the question passes axe: no serious or critical violations', async ({ page }) => {
  await page.goto('/')
  await click(page.getByRole('button', { name: 'Continue without account' }))
  await expect(page.getByRole('heading', { name: 'How old are you?', level: 1 })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'How old are you?' })).toBeFocused()
  await page.waitForTimeout(300)
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  const bad = violations.filter(v => v.impact === 'serious' || v.impact === 'critical')
    .map(v => `${v.impact} ${v.id}: ${v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(' | ')}`)
  expect(bad).toEqual([])
})

test('under 13: a stop screen, nothing stored, and Back to the question', async ({ page }) => {
  await page.goto('/')
  await click(page.getByRole('button', { name: 'Continue without account' }))
  await answer(page, 'Under 13')
  await expect(page.getByRole('heading', { name: 'Ironvane is made for people 13 and older.' })).toBeVisible()
  await expect(page.getByRole('button')).toHaveText(['Back'])
  expect(await stored(page, 'gym_age_band')).toBeNull()
  expect(await stored(page, 'gym_guest')).toBeNull()
  await click(page.getByRole('button', { name: 'Back', exact: true }))
  await expect(page.getByRole('group', { name: 'How old are you?' }).getByRole('button')).toHaveText(['Under 13', '13 to 15', '16 or 17', '18 or older'])
  expect(await stored(page, 'gym_age_band')).toBeNull()
})

test('14 years old: the app on this device, no way to an account, teen defaults', async ({ page }) => {
  // A copy left on this device from before (the weigh-in prompt on, every module on): the teen
  // defaults turn off what was never changed, so the weigh-in sheet below has a reason to stay away.
  await seedOnNextLoad(page, () => localStorage.setItem('gym_state_v1', JSON.stringify({ weighIn: true })))
  await page.goto('/')
  await click(page.getByRole('button', { name: 'Continue without account' }))
  await answer(page, '13 to 15')
  await expect(page).toHaveURL(/#\/home$/)
  expect(await stored(page, 'gym_age_band')).toBe('young')
  expect(await stored(page, 'gym_guest')).toBeTruthy()
  expect(await presetOnTourCard(page)).toBe('training')
  await expect.poll(async () => { const s = await state(page); return [s.ageBand, s.weighIn] }).toEqual(['young', false])

  // The guest line says where the data is and offers no sign-in.
  await expect(page.locator('.conn-bar')).toContainText('Guest mode: your data lives only in this browser.')
  await expect(page.locator('.conn-bar .conn-a')).toHaveCount(0)
  await expect(page.locator('.conn-bar button.conn')).toHaveCount(0)

  // Settings → Account: the age range and why there is no account, and none of the ways to one.
  await page.evaluate(() => { location.hash = '#/settings/account' })
  await expect(page.getByText('Accounts start at 16', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /Age range/ })).toContainText('13 to 15')
  for (const name of ACCOUNT_WAYS) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)

  await page.evaluate(() => { location.hash = '#/home' })
  await startPlannedWorkoutWithoutWeighIn(page)
})

test('17 years old: creates an account, teen defaults, no paid plan', async ({ page, playwright }, info) => {
  test.setTimeout(120000)
  const api = await ownApi(page, playwright)
  const { client, origin, headers } = api
  try {
    await page.goto('/')
    await click(page.getByRole('button', { name: 'Create new profile', exact: true }))
    await answer(page, '16 or 17')
    expect(await stored(page, 'gym_age_band')).toBe('teen')

    // The profile sheet, with a password.
    const sheet = page.locator('.sheet').last()
    const passwordTab = sheet.getByRole('button', { name: 'Password', exact: true })
    if (await passwordTab.count()) await click(passwordTab)
    const name = 'teen-' + randomUUID().slice(0, 8), password = randomUUID()
    await sheet.getByPlaceholder('Your name').fill(name)
    await sheet.locator('input[autocomplete="new-password"]').nth(0).fill(password)
    await sheet.locator('input[autocomplete="new-password"]').nth(1).fill(password)
    await click(sheet.getByRole('button', { name: 'Create profile', exact: true }))
    await expect(page).toHaveURL(/#\/home$/)
    const me = await client.fetch(origin + '/api/me', { headers })
    expect(me.ok()).toBe(true)
    expect((await me.json()).user?.name).toBe(name)

    expect(await presetOnTourCard(page)).toBe('training')
    await expect.poll(async () => { const s = await state(page); return [s.ageBand, s.weighIn, s.experience] }).toEqual(['teen', false, 'beginner'])

    // No paid plan anywhere on the account page, and the age range is shown.
    await page.evaluate(() => { location.hash = '#/settings/account' })
    await expect(page.getByRole('button', { name: /Age range/ })).toContainText('16 or 17')
    await expect(page.getByText(/Upgrade|Pro plan|Subscription/)).toHaveCount(0)

    await page.evaluate(() => { location.hash = '#/home' })
    await startPlannedWorkoutWithoutWeighIn(page)
    // The band went to the server with the profile, so another device knows it too.
    await expect.poll(async () => (await (await client.fetch(origin + '/api/data', { headers })).json()).state?.ageBand, { timeout: 15000 }).toBe('teen')
  } finally {
    await api.close()
  }
})

test('a device answer is not an account\'s: an account from before, signed in on a 16 or 17 device, is asked itself', async ({ page, playwright }) => {
  test.setTimeout(120000)
  const api = await ownApi(page, playwright)
  try {
    // An account from before the rule, with no band, made straight on the server.
    const name = 'parent-' + randomUUID().slice(0, 8), password = randomUUID()
    const made = await api.client.fetch(api.origin + '/api/register/password', { method: 'POST', headers: { ...api.headers, 'content-type': 'application/json' }, data: { name, password } })
    expect(made.ok()).toBe(true)
    await api.client.fetch(api.origin + '/api/logout', { method: 'POST', headers: api.headers }).catch(() => {})
    // This device answered 16 or 17 (a teenager's device, say).
    await page.addInitScript(() => { if (!localStorage.getItem('gym_age_band')) localStorage.setItem('gym_age_band', 'teen') })
    await page.goto('/')
    await click(page.getByRole('button', { name: 'Sign in with password', exact: true }))
    const sheet = page.locator('.sheet').last()
    await sheet.getByPlaceholder('Name or e-mail').fill(name)
    await sheet.getByPlaceholder('Password', { exact: true }).fill(password)
    await click(sheet.getByRole('button', { name: 'Sign in', exact: true }))

    // Asked, not given the device's band and its teen defaults.
    await expect(page.getByRole('group', { name: 'How old are you?' })).toBeVisible()
    expect((await state(page)).ageBand).toBeUndefined()
    await answer(page, '18 or older')
    await expect.poll(async () => (await state(page)).ageBand).toBe('adult')
    expect((await state(page)).modules).toBeUndefined()
    // The device keeps its own answer; the account's went to the server.
    expect(await stored(page, 'gym_age_band')).toBe('teen')
    await expect.poll(async () => (await api.get('/api/data')).state?.ageBand, { timeout: 15000 }).toBe('adult')
    await skipTourIfShown(page)

    // The account says 13 to 15 after all: the app says accounts start at 16, and Settings keeps
    // only the way out (export, sign out, sign out everywhere, delete), nothing to link a device.
    await page.evaluate(() => { location.hash = '#/settings/account' })
    await click(page.getByRole('button', { name: /Age range/ }))
    await answer(page, '13 to 15')
    await expect(page.getByRole('heading', { name: 'Accounts start at 16' })).toBeVisible()
    await click(page.getByRole('button', { name: 'Open account settings', exact: true }))
    await expect(page).toHaveURL(/#\/settings\/account$/)
    const rows = page.locator('.lrow-t')
    const exactly = text => rows.filter({ hasText: new RegExp('^' + text + '$') })
    for (const want of ['Export backup', 'Sign out', 'Sign out everywhere', 'Delete my account']) await expect(exactly(want)).toHaveCount(1)
    for (const gone of ['Add another device', 'Passkeys', 'Account ID', 'Sync now', 'Trainer & gym']) await expect(exactly(gone)).toHaveCount(0)
    await expect.poll(async () => (await api.get('/api/data')).state?.ageBand, { timeout: 15000 }).toBe('young')
    expect(await stored(page, 'gym_age_band')).toBe('teen')
  } finally {
    await api.close()
  }
})

test('"Not you?" on a 13 to 15 device changes the device only: the guest profile keeps its limits', async ({ page }) => {
  await page.goto('/')
  await click(page.getByRole('button', { name: 'Continue without account' }))
  await answer(page, '13 to 15')
  expect(await presetOnTourCard(page)).toBe('training')
  await expect.poll(async () => (await state(page)).ageBand).toBe('young')

  // Back to the first screen, as after leaving guest mode: a parent answers for themselves.
  await page.evaluate(() => localStorage.removeItem('gym_guest'))
  await page.reload()
  await click(page.getByRole('button', { name: 'Not you, or picked the wrong age?', exact: true }))
  await answer(page, '18 or older')
  expect(await stored(page, 'gym_age_band')).toBe('adult')
  expect((await state(page)).ageBand).toBe('young')
  await expect(page.getByRole('button', { name: 'Create new profile', exact: true })).toBeVisible()

  // The guest profile here is still the 13 to 15 year old's, and goes by that.
  await click(page.getByRole('button', { name: 'Continue without account' }))
  await expect(page).toHaveURL(/#\/home$/)
  await page.evaluate(() => { location.hash = '#/settings/account' })
  await expect(page.getByRole('button', { name: /Age range/ })).toContainText('13 to 15')
  await expect(page.getByText('Accounts start at 16', { exact: true })).toBeVisible()
  for (const name of ACCOUNT_WAYS) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
})


test('18 or older: the app as it always was', async ({ page }) => {
  await page.goto('/')
  await click(page.getByRole('button', { name: 'Continue without account' }))
  await answer(page, '18 or older')
  await expect(page).toHaveURL(/#\/home$/)
  expect(await stored(page, 'gym_age_band')).toBe('adult')
  // No teen defaults: the modules are the app's own defaults, untouched.
  expect(await presetOnTourCard(page)).not.toBe('training')
  expect((await state(page)).modules).toBeUndefined()
  // The first screen's answer is this device's; the guest profile is not written to only to say so.
  expect((await state(page)).ageBand).toBeUndefined()
  await page.evaluate(() => { location.hash = '#/settings/account' })
  await expect(page.getByRole('button', { name: /Age range/ })).toContainText('18 or older')
  await expect(page.getByText('Accounts start at 16', { exact: true })).toHaveCount(0)
})
