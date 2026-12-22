// The server down behind a proxy that holds the connection open (the web app's /api forwarded to
// a server that stopped answering): the app still starts, on this browser, without the boot
// screen's "taking too long to start" error. The boot screen gives up at 10 s (index.html).
import { test, expect, click } from './fixtures.mjs'

// This is a boot-budget test for the sign-in screen, not the optional First Rep
// entrance (covered separately). Use the supported reduced-motion bypass so the
// entrance cannot wait for an interaction while the server is held open.
test.use({ serviceWorkers: 'block', reducedMotion: 'reduce' })

test('the app starts as usual when the server never answers', async ({ page }) => {
  await page.route('**/api/**', () => {})   // held open, never answered
  // From the app's first request, not from page load: a cold browser on CI can take seconds to get
  // there, and the wait measured here (6.5 s, BOOT_WAIT_MS and BOOT_WAIT_MIN_MS in
  // store/useStore.js) leaves only 2.5 s of the limit.
  const asked = page.waitForRequest('**/api/config').then(() => Date.now())
  await page.goto('/')
  const started = await asked
  const guest = page.getByRole('button', { name: 'Continue without account' })
  await expect(guest).toBeVisible({ timeout: 9000 })
  expect(Date.now() - started, 'ms from the first request to the sign-in screen').toBeLessThan(9000)
  await expect(page.locator('#boot.fail')).toHaveCount(0)

  await click(guest)
  await expect(page).toHaveURL(/#\/home$/)
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})
