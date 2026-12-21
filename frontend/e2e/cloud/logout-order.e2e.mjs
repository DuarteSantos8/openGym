import { test as base, expect, click } from '../fixtures.mjs'
import { isolatedBaseURL } from './linked-fixture.mjs'
import { pretendProject } from './pretend-project.mjs'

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

// The held session must be isolated even when a separate preview was supplied.
const test = base.extend({ baseURL: isolatedBaseURL })

test('a delayed boot logout preserves a second tab’s new provider sign-in', async ({ page, context }, testInfo) => {
  const { state } = await pretendProject(context)
  const second = await context.newPage()
  const me = tab => tab.evaluate(async () => (await fetch('/api/me')).status)
  const enter = async tab => {
    await tab.emulateMedia({ reducedMotion: 'reduce' })
    const response = await tab.goto('/#/account')
    if (response) expect(response.status(), 'Cloud account document').toBe(200)
    await expect(tab.locator('.iv-acct')).toHaveAttribute('data-mode', 'signin')
    await tab.locator('input[name=email]').fill(state.users[0].email)
    await tab.locator('input[name=password]').fill(state.users[0].password)
    await tab.locator('[data-submit]').click()
    await tab.locator('[data-continue]').click()
    await inApp(tab)
    expect(await me(tab)).toBe(200)
  }
  const signOut = async tab => {
    await tab.evaluate(() => { location.hash = '#/account' })
    await click(tab.locator('[data-signout]'))
    await expect(tab.locator('.iv-acct')).toHaveAttribute('data-mode', 'signin')
  }

  let deliver, received
  const release = new Promise(resolve => { deliver = resolve })
  const held = new Promise(resolve => { received = resolve })
  try {
    await enter(page)
    // The user's first sign-out fails on the network, so the next real app boot owes a logout.
    await page.route('**/api/logout', route => route.abort(), { times: 1 })
    await signOut(page)
    expect(await me(page)).toBe(200)
    await page.route('**/api/logout', async route => {
      const response = await route.fetch()
      received()
      await release
      await route.fulfill({ response })
    }, { times: 1 })
    // This tab is only waiting for the held reply. Keep its boot deadline (5 s) past the
    // test budget while leaving React's short Suspense timers intact so the lazy App mounts.
    await page.addInitScript(testBudget => {
      const schedule = window.setTimeout.bind(window)
      window.setTimeout = (fn, ms, ...args) => schedule(fn, ms >= 1000 ? Math.max(ms, testBudget) : ms, ...args)
    }, testInfo.timeout)
    await page.reload()
    await held
    // The server ended the old session. Its reply has not reached the original tab.
    expect(await me(page)).toBe(401)
    await enter(second)
    const oldReply = page.waitForResponse(r => new URL(r.url()).pathname === '/api/logout')
    deliver()
    expect((await oldReply).status()).toBe(200)
    await expect.poll(() => me(second)).toBe(200)
    await second.reload()
    await expect(second.getByRole('heading', { name: 'Hi Sam' })).toBeVisible()
    await signOut(second)
    expect(await me(second)).toBe(401)
  } finally {
    deliver()
    await second.close()
  }
})
