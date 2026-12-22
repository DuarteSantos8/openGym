// The Cloud edition's account screen, end to end, in the cloud build (ADR 0008, 0013), against
// a pretend project (./pretend-project.mjs). Every step is scanned with axe, and the shared
// fixture fails the test if any request leaves this machine.
import { createHash } from 'node:crypto'
import AxeBuilder from '@axe-core/playwright'
import { test as base, expect, workout, enterAsGuest, seedOnNextLoad, answerAge } from '../fixtures.mjs'
import { linkedApi } from './linked-fixture.mjs'
import { pretendProject, PROJECT } from './pretend-project.mjs'

const test = base.extend(linkedApi)

async function serious(page) {
  await page.waitForTimeout(350)
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  return violations.filter(v => v.impact === 'serious' || v.impact === 'critical').map(v => `${v.impact} ${v.id}: ${v.nodes.slice(0, 2).map(n => n.target.join(' ')).join(' | ')}`)
}
const open = async (page, hash = '#/account') => { await page.emulateMedia({ reducedMotion: 'reduce' }); await page.goto('/' + hash); await expect(page.locator('.iv-acct')).toBeVisible({ timeout: 15_000 }) }
const mode = page => page.locator('.iv-acct')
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
const signIn = async (page, password = 'right-password') => {
  await page.fill('input[name="email"]', 'sam@example.com')
  await page.fill('input[name="password"]', password)
  await page.click('[data-submit]')
}

test('sign in, change the name, stay signed in over a reload, sign out', async ({ page }) => {
  const { seen } = await pretendProject(page)
  await open(page)
  await expect(mode(page)).toHaveAttribute('data-mode', 'signin')
  await expect(page.locator('[data-submit]')).toBeDisabled()
  expect(await serious(page)).toEqual([])

  await signIn(page, 'not-the-password')
  await expect(page.getByRole('alert')).toHaveText('That email or password is not right.')
  expect(await serious(page)).toEqual([])

  await signIn(page)
  await expect(mode(page)).toHaveAttribute('data-mode', 'account')
  await expect(page.locator('.iv-acct-title')).toHaveText('Sam')
  await expect(page.locator('.iv-acct-who')).toContainText('sam@example.com')
  expect(await serious(page)).toEqual([])

  await page.fill('input[name="name"]', 'Samira')
  await page.click('[data-save]')
  // Save says so (the owner pressed it eight times on the real project and saw nothing), and
  // has nothing more to do until the name changes again.
  await expect(page.locator('[data-saved]')).toHaveText('Saved')
  await expect(page.locator('[data-save]')).toBeDisabled()
  await expect(page.locator('.iv-acct-title')).toHaveText('Samira')
  await page.reload()
  await expect(page.locator('.iv-acct-title')).toHaveText('Samira', { timeout: 15_000 })

  await page.click('[data-signout]')
  await expect(mode(page)).toHaveAttribute('data-mode', 'signin')
  // the password never travelled anywhere but the sign-in call, and every call carried the public key
  expect(seen.filter(c => JSON.stringify(c.body).includes('right-password')).map(c => c.path)).toEqual(['/auth/v1/token'])
  expect(seen.every(c => c.apikey === 'sb_publishable_e2e')).toBe(true)
})

test('create an account and ask for a reset: both end at "check your email", with the link coming back here', async ({ page, baseURL }) => {
  const { state } = await pretendProject(page)
  await open(page)
  await page.click('[data-go="signup"]')
  await expect(page.locator('.iv-acct-title')).toHaveText('Create account')
  await page.fill('input[name="email"]', 'new@example.com')
  await page.fill('input[name="password"]', 'short')
  await expect(page.locator('[data-submit]')).toBeDisabled()
  await page.fill('input[name="password"]', 'long-enough-password')
  await expect(page.locator('[data-submit]')).toBeDisabled()
  await page.getByRole('checkbox', { name: 'I live in the United States' }).click()
  expect(await serious(page)).toEqual([])
  await page.click('[data-submit]')
  await expect(mode(page)).toHaveAttribute('data-mode', 'sent')
  await expect(page.locator('.iv-acct-hint')).toContainText('may already have an account')
  await expect(page.locator('.iv-acct-lead')).toContainText('new@example.com')
  expect(await serious(page)).toEqual([])

  await page.click('[data-go="signin"]')
  await page.click('[data-go="forgot"]')
  await page.fill('input[name="email"]', 'sam@example.com')
  await page.getByRole('button', { name: 'Send reset link' }).click()
  await expect(mode(page)).toHaveAttribute('data-mode', 'sent')
  expect(state.emails.map(e => e.kind)).toEqual(['signup', 'recovery'])
  for (const e of state.emails) expect(e.redirect).toBe(new URL('/#/account', baseURL).href)
})

test('a reset link lands on a new password; a dead link says so', async ({ page }) => {
  const { state } = await pretendProject(page)
  await open(page, '#/account?token_hash=good-hash&type=recovery')
  await expect(mode(page)).toHaveAttribute('data-mode', 'newpass')
  await expect(page).not.toHaveURL(/token_hash/)
  // Loading the page again must not skip the step: the link's session is kept, so the account
  // would open with the old password still in force.
  await page.reload()
  await expect(mode(page)).toHaveAttribute('data-mode', 'newpass')
  await page.fill('input[name="password"]', 'a-brand-new-password')
  expect(await serious(page)).toEqual([])
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(mode(page)).toHaveAttribute('data-mode', 'account')
  expect(state.users[0].password).toBe('a-brand-new-password')
  await page.reload()
  await expect(mode(page)).toHaveAttribute('data-mode', 'account')

  await page.click('[data-signout]')
  // Only the hash changes, so this is the same document: the app follows the link by itself. (A
  // reload here would race it: once the link is spent and gone from the address, loading the page
  // again is a fresh start with nothing to say.)
  await page.goto('/#/account?token_hash=stale&type=signup')
  await expect(page.getByRole('alert')).toHaveText('This link has expired. Ask for a new one.')
  await expect(mode(page)).toHaveAttribute('data-mode', 'signin')
})

test('deleting needs the word, then the account is gone and its password no longer signs in', async ({ page }) => {
  const { state } = await pretendProject(page)
  await open(page)
  await signIn(page)
  await expect(mode(page)).toHaveAttribute('data-mode', 'account')
  // Folded away until it is asked for.
  await expect(page.locator('input[name="confirm"]')).toBeHidden()
  await page.locator('.iv-acct-danger > summary').click()
  await expect(page.locator('[data-delete]')).toBeDisabled()
  await page.fill('input[name="confirm"]', 'delet')
  await expect(page.locator('[data-delete]')).toBeDisabled()
  await page.fill('input[name="confirm"]', 'delete')
  expect(await serious(page)).toEqual([])
  // The click starts a full-page trip through the identity provider. Start the screen
  // assertion after the proof sends the browser back, not as it leaves the old document.
  const returned = page.waitForURL(url => url.hash === '#/account?server-delete=ready')
  await page.click('[data-delete]')
  await returned
  await expect(mode(page)).toHaveAttribute('data-mode', 'signin')
  expect(state.deleted).toEqual(['u-1'])
  await signIn(page)
  await expect(page.getByRole('alert')).toHaveText('That email or password is not right.')
})

test('approving a sign-in to the app\'s own server: sign in first, see who asks, and be sent on', async ({ page }) => {
  const { state } = await pretendProject(page)
  await open(page, '#/account?authorization_id=az-1')
  await expect(mode(page)).toHaveAttribute('data-mode', 'signin')
  await signIn(page)
  await expect(mode(page)).toHaveAttribute('data-mode', 'consent')
  await expect(page.locator('.iv-acct-title')).toHaveText('Allow Ironvane server to sign you in?')
  expect(await serious(page)).toEqual([])
  await page.click('[data-allow]')
  await expect(page.locator('#landed')).toBeVisible({ timeout: 15_000 })
  expect(page.url()).toBe(`${PROJECT}/api/oidc/callback?code=c-1`)
  expect(state.consents).toEqual([{ id: 'az-1', action: 'approve' }])
})

// Found by the owner on the real project (2026-11-24): the first sign-in to the server worked and
// every one after it stopped at Allow with "That email address is not accepted". The hosted
// server asks once; after that it has already approved and only says where to go.
test('someone who allowed it before is sent straight on, with nothing to press', async ({ page }) => {
  const { state } = await pretendProject(page)
  state.allowedBefore = true
  await open(page, '#/account?authorization_id=az-2')
  await signIn(page)
  await expect(page.locator('#landed')).toBeVisible({ timeout: 15_000 })
  expect(page.url()).toBe(`${PROJECT}/api/oidc/callback?code=c-2`)
  expect(state.consents).toEqual([])
})

// Found by the owner on the real project: after signing in, Continue left them on the app's own
// sign-in screen, whose "Create new profile" asks a server of the app's own that did not answer.
test('the first screen offers the account and this device; signed in, Continue goes into the app', async ({ page }) => {
  await pretendProject(page)
  // As on the real deployment that day: what stands where the app's own server would be refuses
  // everything. (The E2E run has such a server; the hosted edition does not have to.)
  await page.route('**/api/**', route => route.fulfill({ status: 401, contentType: 'text/plain', body: '401 Unauthorized' }))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const account = page.getByRole('button', { name: 'Sign in or create account' })
  await expect(account).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('button', { name: 'Continue without account' })).toBeVisible()
  for (const name of ['Create new profile', 'Sign in with passkey']) await expect(page.getByRole('button', { name })).toHaveCount(0)
  expect(await serious(page)).toEqual([])

  await account.click()
  await answerFirstScreen(page)
  await expect(mode(page)).toHaveAttribute('data-mode', 'signin')
  // Not signing in after all: back to the first screen, where this device is offered. (An app
  // installed to the home screen has no browser back to do this with.)
  await page.click('[data-back]')
  await expect(page.getByRole('button', { name: 'Continue without account' })).toBeVisible()
  // Back went back: the account is not left behind in the history to be reopened by the next back.
  expect(await page.evaluate(() => [location.hash.replace(/^#\/?/, ''), history.state?.idx ?? 0])).toEqual(['', 0])
  await account.click()
  await answerFirstScreen(page)
  await expect(mode(page)).toHaveAttribute('data-mode', 'signin')
  expect(await serious(page)).toEqual([])
  await signIn(page)
  await expect(mode(page)).toHaveAttribute('data-mode', 'account')
  await page.click('[data-continue]')
  // In the app on this device: not the account screen, and not asked to sign in a second time.
  await expect(page.locator('.iv-acct')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Sign in or create account' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Create new profile' })).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('gym_guest'))).toBe('1')
  // And the app knows who they are: not "Guest mode", and the button goes to their account.
  const line = page.locator('.conn-t')
  await expect(line).toHaveText('Signed in as Sam. Your training is stored on this device.')
  await expect(page.getByText('Guest mode')).toHaveCount(0)
  // Settings says the same at the top: their name, not "Guest" and "Sign in to sync".
  await page.evaluate(() => { location.hash = '#/settings' })
  const card = page.locator('.sp-acct')
  await expect(card.locator('.lrow-t')).toHaveText('Sam')
  await expect(card.locator('.lrow-s')).toHaveText('Signed in as sam@example.com. Your training is stored on this device.')
})

// The app's own server, once it exists (docs/next/CLOUD-SERVER.md): a real API here, whose one
// way in is an identity provider (./linked-server.mjs). The provider is a stand-in that signs the
// person straight in; the hosted one shows our consent page first, which the test above covers.
test('ten guest workouts survive linked sign-in and reach a clean browser', async ({ page, browser, baseURL }) => {
  const workouts = Array.from({ length: 9 }, (_, i) => ({
    ...workout(i, '0662', 2), id: 'guest-workout-' + i, name: 'Guest workout ' + (i + 1),
  }))
  const ids = workouts.map(w => w.id).sort()
  const savedIds = p => p.evaluate(() => JSON.parse(localStorage.getItem('gym_state_v1') || '{}').workouts?.map(w => w.id).sort() || [])
  const seeHistory = async (p, count = 10) => {
    await p.goto('/#/history')
    await expect(p.getByRole('heading', { name: 'History' })).toBeVisible()
    await expect(p.getByText(count + ' workouts', { exact: true })).toBeVisible()
  }
  const seeLadder = async (p, reached) => {
    // The guest boot landing (Home) can replace a hash change made before it lands — the same race
    // noted for `writer` below — and on WebKit a same-document navigation can race the app's own
    // history work (the rewind wait at the end). Land on Learn first, retrying the navigation if the
    // landing won the race, before opening the ladders.
    const ladders = p.getByRole('button', { name: 'Skill ladders', exact: true })
    await expect(async () => {
      await p.goto('/#/learn')
      await expect(ladders).toBeVisible({ timeout: 4_000 })
    }).toPass({ timeout: 20_000 })
    await ladders.click()
    const dialog = p.getByRole('dialog', { name: 'Skill ladders' })
    const rows = dialog.getByRole('list', { name: 'Push-up ladder' }).getByRole('listitem')
    await expect(rows.getByText('Reached', { exact: true })).toHaveCount(reached)
    await expect(rows.getByText('Not reached', { exact: true })).toHaveCount(7 - reached)
    await expect(rows.nth(3)).toContainText(reached ? 'Reached' : 'Not reached')
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    // Closing the sheet starts an asynchronous history rewind on Learn. Wait for its entry
    // to be spent before the next same-document navigation can race that rewind on WebKit.
    await expect.poll(() => p.evaluate(() => history.state?.openGymSheet === true)).toBe(false)
  }
  const link = async p => {
    await signIn(p)
    await expect(mode(p)).toHaveAttribute('data-mode', 'account')
    await p.click('[data-continue]')
    await inApp(p)
  }

  test.setTimeout(90_000)
  const journeyPreferences = () => {
    localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 }))
  }
  await page.context().addInitScript(journeyPreferences)
  await pretendProject(page)
  await enterAsGuest(page, workouts)
  await expect.poll(() => savedIds(page)).toEqual(ids)
  await seeLadder(page, 4)
  await open(page)
  const writer = await page.context().newPage()
  const unexpected = []
  writer.on('pageerror', error => unexpected.push(error.message))
  await writer.route(/^https?:/, route => {
    if (['localhost', '127.0.0.1'].includes(new URL(route.request().url()).hostname)) return route.continue()
    unexpected.push('External request from the guest tab')
    return route.abort()
  })
  await writer.goto('/')
  // The app sends a guest from / to #/home a few hundred ms after load. A hash change made before
  // that lands is replaced by it, and the reload below then opened Today instead of the workout.
  await expect(writer).toHaveURL(/#\/home$/)
  const finishSession = async (p, index, name) => {
    await seedOnNextLoad(p, active => {
      const s = JSON.parse(localStorage.getItem('gym_state_v1'))
      s.active = { ...active, start: Date.now(), cur: 0, workoutView: 'list' }
      localStorage.setItem('gym_state_v1', JSON.stringify(s))
    }, { ...workout(index, '0662', 2), name })
    await p.goto('/#/workout')
    await p.reload()
    await p.locator('[data-tour="finish"]').click()
    await p.getByRole('button', { name: /Finish and save/ }).click()
  }
  await finishSession(writer, 10, 'Guest photo workout')
  const photo = await writer.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 32
    canvas.height = 24
    canvas.getContext('2d').fillRect(0, 0, 32, 24)
    return canvas.toDataURL().split(',')[1]
  })
  await writer.locator('.wmedia input[type=file]').setInputFiles({
    name: 'guest.png', mimeType: 'image/png', buffer: Buffer.from(photo, 'base64'),
  })
  await expect(writer.getByRole('button', { name: 'Photo or video 1 of 1' })).toBeVisible()
  const tenth = await writer.evaluate(() => JSON.parse(localStorage.getItem('gym_state_v1'))
    .workouts.find(w => w.name === 'Guest photo workout'))
  expect(tenth.media).toHaveLength(1)
  ids.push(tenth.id)
  ids.sort()
  await writer.close()
  expect(unexpected).toEqual([])
  await link(page)
  // The workout can reach the server before its photo. Reloading then can interrupt
  // WebKit's media check. Verify both the reference and the uploaded bytes first.
  const hash = tenth.media[0].hash
  await expect.poll(async () => {
    const response = await page.request.get('/api/data')
    expect(response.ok()).toBe(true)
    const saved = (await response.json()).state?.workouts || []
    const file = await page.request.get('/api/media/' + hash)
    const uploaded = file.ok() ? createHash('sha256').update(await file.body()).digest('hex') : file.status()
    return { ids: saved.map(w => w.id).sort(), photo: saved.find(w => w.id === tenth.id)?.media?.[0]?.hash, uploaded }
  }, { timeout: 15_000 }).toEqual({ ids, photo: hash, uploaded: hash })
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Hi Sam' })).toBeVisible()
  await expect.poll(() => savedIds(page)).toEqual(ids)

  await seeHistory(page)
  await seeLadder(page, 4)

  const second = await browser.newContext({ baseURL })
  try {
    await answerAge(second)   // the other device answered the age question as well
    const other = await second.newPage()
    const external = []
    await second.route(/^https?:/, route => {
      const host = new URL(route.request().url()).hostname
      if (host === 'localhost' || host === '127.0.0.1') return route.continue()
      external.push(host)
      return route.abort()
    })
    await other.addInitScript(journeyPreferences)
    await pretendProject(other)
    await other.goto('/')
    expect(await savedIds(other)).toEqual([])
    expect((await other.request.get('/api/me')).status()).toBe(401)
    await open(other)
    await link(other)
    await expect.poll(() => savedIds(other)).toEqual(ids)
    await seeHistory(other)
    await seeLadder(other, 4)
    await open(other)
    await other.locator('[data-signout]').click()
    await expect(mode(other)).toHaveAttribute('data-mode', 'signin')
    await expect.poll(async () => (await other.request.get('/api/me')).status()).toBe(401)
    await other.goto('/')
    await other.getByRole('button', { name: 'Continue without account' }).click()
    await seeLadder(other, 0)
    expect(external).toEqual([])
  } finally {
    await second.close()
  }
  await finishSession(page, 11, 'Freestyle')
  await page.getByRole('button', { name: 'Nice!', exact: true }).click()
  await seeHistory(page, 11)
  await expect(page.getByText('Freestyle', { exact: true })).toBeVisible()
  await expect.poll(async () => {
    const response = await page.request.get('/api/data')
    expect(response.ok()).toBe(true)
    const saved = (await response.json()).state.workouts
    return { total: saved.length, privateCount: saved.filter(w => w.name === 'Freestyle' && !ids.includes(w.id)).length }
  }, { timeout: 15_000 }).toEqual({ total: 11, privateCount: 1 })
  await open(page)
  await page.locator('[data-signout]').click()
  await expect(mode(page)).toHaveAttribute('data-mode', 'signin')
  await page.goto('/')
  await page.getByRole('button', { name: 'Continue without account' }).click()
  await seeHistory(page)
  await expect(page.getByText('Freestyle', { exact: true })).toHaveCount(0)
  await page.evaluate(() => navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready))
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  await page.context().setOffline(true)
  expect(await page.evaluate(() => navigator.onLine)).toBe(false)
  // Firefox's request interception rejects an offline navigation before the worker sees it,
  // even for this unrelated identity-provider route. The signed-out guest no longer needs
  // that stub, and the context is already offline before it is removed.
  await page.unroute(PROJECT + '/**')
  const restored = await page.reload()
  expect(restored.fromServiceWorker()).toBe(true)
  await expect(page.getByText('10 workouts', { exact: true })).toBeVisible()
  expect(await savedIds(page)).toEqual(ids)
  await expect(page.getByText('Freestyle', { exact: true })).toHaveCount(0)
  const restoredHash = await page.evaluate(id => JSON.parse(localStorage.getItem('gym_state_v1'))
    .workouts.find(w => w.id === id)?.media?.[0]?.hash, tenth.id)
  expect(restoredHash).toBe(tenth.media[0].hash)
  await page.getByText('Guest photo workout', { exact: true }).first().click()
  await page.getByRole('button', { name: 'Photo or video 1 of 1' }).click()
  const image = page.getByRole('dialog', { name: 'Photos & videos' }).locator('img')
  await expect.poll(() => image.evaluate(el => [el.naturalWidth, el.naturalHeight])).toEqual([32, 24])
})

test('Continue links a member profile and keeps the Admin dashboard unavailable after reload', async ({ page }) => {
  // A freshly isolated profile may offer its first-run tour over the Settings controls.
  // This test checks member access, not onboarding.
  await page.addInitScript(() => localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 })))
  await pretendProject(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  // The first screen is still the account and this device, not the server's own sign-in page.
  const account = page.getByRole('button', { name: 'Sign in or create account' })
  await expect(account).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('button', { name: 'Sign in with Ironvane' })).toHaveCount(0)
  expect(await serious(page)).toEqual([])
  await account.click()
  await answerFirstScreen(page)
  await signIn(page)
  await expect(mode(page)).toHaveAttribute('data-mode', 'account')
  await page.click('[data-continue]')
  // Off to the server's sign-in and back again: in the app, as a profile on the server.
  await expect(page.locator('.iv-acct')).toHaveCount(0, { timeout: 20_000 })
  await expect.poll(() => page.evaluate(() => fetch('api/me').then(r => (r.ok ? r.json() : null)).then(j => j?.user?.name || null)), { timeout: 20_000 }).toBe('Sam')
  // Home greets them by the name the server has, and Settings says the same.
  await inApp(page, 15_000)
  await page.getByRole('button', { name: 'Settings' }).click()
  const card = page.locator('.sp-acct')
  await expect(card.locator('.lrow-t')).toHaveText('Sam')
  await expect(card).not.toContainText('Guest')
  await expect(page.getByText('Guest mode')).toHaveCount(0)
  await card.click()
  const expectMemberAccount = async () => {
    await expect(page.getByRole('button', { name: /Add another device/ })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Admin dashboard' })).toHaveCount(0)
    const response = await page.request.get('/api/admin/oidc')
    expect(response.status()).toBe(403)
    expect(await response.json()).toEqual({ error: 'forbidden' })
  }
  await expectMemberAccount()
  await page.reload()
  await expectMemberAccount()
})

test('reloading with an unacknowledged PUT retries the persisted edit', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 })))
  await pretendProject(page)
  await open(page)
  await signIn(page)
  await expect(mode(page)).toHaveAttribute('data-mode', 'account')
  await page.locator('[data-continue]').click()
  await inApp(page)
  // Drain any sign-in push before the test holds a PUT of its own.
  await page.goto('/#/settings/account')
  const syncNow = page.getByRole('button', { name: 'Sync now', exact: true })
  await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === '/api/data' && r.request().method() === 'GET' && r.ok()),
    syncNow.click(),
  ])
  await expect(syncNow).toBeVisible()
  await page.goto('/#/settings/workout')

  const serverCopy = async () => {
    const response = await page.request.get('/api/data')
    expect(response.status()).toBe(200)
    return response.json()
  }
  const dirty = () => page.evaluate(() => localStorage.getItem('gym_dirty'))
  await expect.poll(dirty).toBeNull()
  const before = await serverCopy()
  const expected = before.state?.liveRecords === false
  let release
  const hold = new Promise(resolve => { release = resolve })
  let firstAttempt
  await page.route('**/api/data', async route => {
    const request = route.request()
    if (request.method() === 'PUT' && !firstAttempt && request.postDataJSON().state.liveRecords === expected) {
      firstAttempt = request.postDataJSON()
      await hold
      await route.abort().catch(() => {}) // the old document has already gone away
    } else await route.continue()
  })
  try {
    const trophies = page.getByRole('switch', { name: 'Record trophies' })
    await expect(trophies).toHaveAttribute('aria-checked', String(!expected))
    await trophies.click()
    await expect.poll(() => firstAttempt?.state.liveRecords).toBe(expected)
    expect(await serverCopy()).toEqual(before)

    await page.reload()
    await expect(trophies).toHaveAttribute('aria-checked', String(expected))
    await expect.poll(async () => (await serverCopy()).state?.liveRecords).toBe(expected)
    await expect.poll(dirty).toBeNull()
    const after = await serverCopy()
    expect(after.rev).toBe(before.rev + 1)
  } finally { release() }
})

// The two sessions end together (lib/cloud/server-link.js, found in review of #78): a profile
// left open on the server would show this person's training to whoever uses the browser next.
test('the server profile ends with the account: signed out here, or signed out elsewhere', async ({ page }) => {
  const onServer = () => page.evaluate(() => fetch('api/me').then(r => (r.ok ? r.json() : null)).then(j => j?.user?.name || null))
  const linkUp = async () => {
    await page.getByRole('button', { name: 'Sign in or create account' }).click()
    await answerFirstScreen(page)
    await signIn(page)
    await expect(mode(page)).toHaveAttribute('data-mode', 'account')
    await page.click('[data-continue]')
    await inApp(page)
    await expect.poll(onServer, { timeout: 15_000 }).toBe('Sam')
  }
  // The tour is not under test: its offer, made once the app's own age question is answered and
  // the screen settles, would sit over the account screen's Sign out.
  await page.addInitScript(() => localStorage.setItem('gym_tour_v1', JSON.stringify({ done: 1 })))
  await pretendProject(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Sign in or create account' })).toBeVisible({ timeout: 15_000 })
  await linkUp()

  // Signed out of the account somewhere else (another tab), then this page is loaded again:
  // the server profile is signed out too, and the app is back at its first screen.
  await page.evaluate(() => localStorage.removeItem('gym_cloud_session_v1'))
  await page.reload()
  await expect.poll(onServer, { timeout: 15_000 }).toBeNull()
  await expect(page.getByRole('button', { name: 'Sign in or create account' })).toBeVisible({ timeout: 15_000 })

  // Signed out on the account screen itself: the same, before the account is signed out.
  await linkUp()
  await page.evaluate(() => { location.hash = '#/account' })
  await expect(mode(page)).toHaveAttribute('data-mode', 'account')
  await page.click('[data-signout]')
  await expect(mode(page)).toHaveAttribute('data-mode', 'signin')
  await expect.poll(onServer, { timeout: 15_000 }).toBeNull()
})

// Found in review of #79: a tab left open, signed out, went on believing nobody was signed in to
// the account. When another tab signed in and opened the server profile, the old tab took that
// for "signed out" and ended the profile for both.
test('a tab left open does not undo a sign-in made in another tab, and lets go when that tab signs out', async ({ page }) => {
  const context = page.context()
  await pretendProject(context)                       // one pretend project for both tabs
  const onServer = p => p.evaluate(() => fetch('api/me').then(r => (r.ok ? r.json() : null)).then(j => j?.user?.name || null))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')                                // tab A: open, nobody signed in
  await expect(page.getByRole('button', { name: 'Sign in or create account' })).toBeVisible({ timeout: 15_000 })

  const other = await context.newPage()               // tab B: signs in and goes on into the app
  await other.emulateMedia({ reducedMotion: 'reduce' })
  await other.goto('/')
  await other.getByRole('button', { name: 'Sign in or create account' }).click()
  await answerFirstScreen(other)
  await signIn(other)
  await expect(mode(other)).toHaveAttribute('data-mode', 'account')
  await other.click('[data-continue]')
  await inApp(other)

  // Tab A takes the server profile over by itself. It must not then sign it out.
  await expect(page.getByRole('heading', { name: 'Hi Sam' })).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(2000)
  expect(await onServer(other)).toBe('Sam')
  expect(await onServer(page)).toBe('Sam')

  // Tab B signs out of the account: the server profile ends, and tab A is not left inside it.
  await other.evaluate(() => { location.hash = '#/account' })
  await expect(mode(other)).toHaveAttribute('data-mode', 'account')
  // The first-run tour may be lying over the page: a real click would land on it (fixtures.mjs).
  await other.locator('[data-signout]').evaluate(el => el.click())
  await expect(mode(other)).toHaveAttribute('data-mode', 'signin')
  await expect.poll(() => onServer(other), { timeout: 15_000 }).toBeNull()
  await expect(page.getByRole('heading', { name: 'Hi Sam' })).toHaveCount(0, { timeout: 20_000 })
  await other.close()
})


test('a signed-out server profile goes first, and a server refusal leaves the hosted account', async ({ page }) => {
  const { state, seen } = await pretendProject(page)
  const { email, password } = state.users[0]
  const user = async () => (await (await page.request.get('/api/me')).json()).user
  const confirmDelete = async () => {
    await page.locator('.iv-acct-danger > summary').click()
    await page.fill('input[name="confirm"]', 'delete')
    await page.click('[data-delete]')
  }

  await open(page)
  await signIn(page)
  await page.click('[data-continue]')
  await inApp(page)
  const first = await user()
  await page.evaluate(() => { location.hash = '#/account' })
  await expect(mode(page)).toHaveAttribute('data-mode', 'account')
  expect(await page.evaluate(() => localStorage.getItem('gym_owner')), 'the signed-in tab owns the copy').toBeTruthy()
  await page.locator('[data-signout]').evaluate(el => el.click())
  await expect.poll(async () => (await page.request.get('/api/me')).status()).toBe(401)
  // The server ends the session before this tab clears its own copy (clearLocalSession runs once
  // the logout answer arrives), so seed the device workout only after the tab is signed out too.
  await expect.poll(() => page.evaluate(() => localStorage.getItem('gym_owner'))).toBeNull()
  const deviceWorkout = workout(17, 'bench-press', 1)
  await page.goto('about:blank')
  // Seed before the new tab state is read. A live store still holds the signed-out
  // snapshot and can persist it over an out-of-band localStorage edit.
  await seedOnNextLoad(page, w => {
    localStorage.setItem('gym_guest', '1')
    const current = JSON.parse(localStorage.getItem('gym_state_v1') || '{}')
    localStorage.setItem('gym_state_v1', JSON.stringify({ ...current, workouts: [w] }))
  }, deviceWorkout)
  await open(page)
  await signIn(page)

  let refusals = 0
  const failDelete = route => {
    refusals++
    return route.fulfill({ status: 503, json: { error: 'not available' } })
  }
  await page.route('**/api/oidc/delete-profile', failDelete)
  await confirmDelete()
  await expect(page.getByRole('alert')).toBeVisible()
  expect(refusals).toBe(1)
  expect(state.deleted).toEqual([])
  expect((await page.request.get('/api/me')).status()).toBe(401)

  await page.unroute('**/api/oidc/delete-profile', failDelete)
  expect(seen.some(r => r.body.confirm === 'abort')).toBe(false)

  const refuseLastAdmin = route => route.fulfill({ status: 409, json: { code: 'last-admin', error: 'last admin' } })
  await page.route('**/api/oidc/delete-profile', refuseLastAdmin)
  await open(page)
  await confirmDelete()
  await expect(page.getByRole('alert')).toBeVisible()
  expect(seen.filter(r => r.body.confirm === 'abort').map(r => r.body.intent)).toEqual(['a2af3230-f0eb-40f0-be65-c9ad6c739927'])
  expect(state.deleted).toEqual([])
  await page.unroute('**/api/oidc/delete-profile', refuseLastAdmin)

  await open(page)
  await confirmDelete()
  await expect(mode(page)).toHaveAttribute('data-mode', 'signin', { timeout: 20_000 })
  expect(state.deleted).toEqual(['u-1'])
  await page.reload()
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('gym_state_v1')).workouts.map(w => w.id))).toContain(deviceWorkout.id)
  await expect.poll(async () => (await page.request.get('/api/me')).status()).toBe(401)

  await page.getByRole('button', { name: 'Create account', exact: true }).click()
  await page.fill('input[name="email"]', email)
  await page.fill('input[name="password"]', password)
  await page.click('[data-us]')
  await page.click('[data-submit]')
  await expect.poll(() => state.emails.filter(e => e.kind === 'signup').length).toBe(1)
  await page.click('[data-go="signin"]')
  await signIn(page)
  await page.click('[data-continue]')
  await inApp(page)
  expect((await user()).id).not.toBe(first.id)
})

test('active subscription refuses before deleting a linked training profile', async ({ page }) => {
  const { state, seen } = await pretendProject(page)
  await open(page)
  await signIn(page)
  await page.click('[data-continue]')
  await inApp(page)
  const originalProfile = (await (await page.request.get('/api/me')).json()).user.id
  await page.evaluate(() => { location.hash = '#/account' })
  await expect(mode(page)).toHaveAttribute('data-mode', 'account')
  await page.locator('[data-signout]').evaluate(el => el.click())
  await expect(mode(page)).toHaveAttribute('data-mode', 'signin')
  await signIn(page)
  state.subscriptionActive = true
  let profileDeletes = 0
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/oidc/delete-profile') profileDeletes++ })
  await page.locator('.iv-acct-danger > summary').click()
  await page.fill('input[name="confirm"]', 'delete')
  await page.locator('[data-delete]').evaluate(el => el.click())
  await expect(page.getByRole('alert')).toHaveText('Cancel your subscription first, then delete the account.')
  expect(seen.filter(r => r.path === '/functions/v1/delete-account').map(r => r.body.confirm)).toEqual(['check'])
  expect(profileDeletes).toBe(0)
  expect(state.deleted).toEqual([])

  state.subscriptionActive = false
  await page.route(url => url.pathname === '/api/oidc/start' && url.searchParams.get('mode') === 'delete', route => {
    state.subscriptionActive = true
    return route.continue()
  })
  const recheck = page.waitForResponse(response => response.url().endsWith('/functions/v1/delete-account') && response.status() === 409)
  await page.locator('[data-delete]').evaluate(el => el.click())
  await recheck
  await expect(page.getByRole('alert')).toBeVisible()
  expect(seen.filter(r => r.path === '/functions/v1/delete-account').map(r => r.body.confirm)).toEqual(['check', 'check', 'prepare'])
  expect(profileDeletes).toBe(0)
  expect(state.deleted).toEqual([])
  await page.click('[data-continue]')
  await expect.poll(async () => (await (await page.request.get('/api/me')).json()).user?.id).toBe(originalProfile)
})

test('the legal pages: linked from sign-up, readable before the age question, marked as a draft', async ({ page }) => {
  await pretendProject(page)
  // From the first screen, as Washington's law asks of the health data policy.
  await page.goto('/')
  await page.getByRole('link', { name: 'Health data policy' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Consumer Health Data Privacy Policy')
  for (const [id, title] of [['privacy', 'Privacy policy'], ['terms', 'Terms of service']]) {
    await page.goto('/#/legal/' + id)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title)
    await expect(page.locator('.iv-legal-date')).toHaveText('Draft for review. Not in force.')
    expect(await serious(page)).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  await open(page)
  await page.click('[data-go="signup"]')
  await expect(page.locator('[data-legal]')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', '#/legal/privacy')
})
