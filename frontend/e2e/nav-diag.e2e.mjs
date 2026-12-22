// Proof that the navigation diagnostic (e2e/nav-diag.mjs) observes the guest
// journey without touching it: after a normal sign-in and openRoute, the
// recorder holds the startup stage, the app's navigation-event subscription,
// the hash change itself, and the committed data-path. The assertions are on
// the recorder only — the journey behaves exactly as it did without it.
// The failure-only attachment is proven locally with a temporary failing spec
// (kept out of the tree: a deliberately failing test would turn CI red).
import { test, expect, enterAsGuest, openRoute } from './fixtures.mjs'

test('the navigation diagnostic records startup, subscription, navigation and commit', async ({ page }) => {
  await enterAsGuest(page)
  await openRoute(page, '/history')

  const dump = await page.evaluate(() => window.__ogNavDiag())
  expect(typeof dump).toBe('string')

  // Startup stage with the state the app booted from.
  expect(dump).toContain('init rs=')
  // The router subscribed to a navigation event type (which one is the
  // library's own choice; the timestamp against the event lines is the point).
  expect(dump).toMatch(/subscribe-(hashchange|popstate)/)
  // openRoute's hash change was observed as a native event.
  expect(dump).toMatch(/(hashchange|popstate) .*to=/)
  // The route committed to the DOM element the CI snapshots disagree with.
  expect(dump).toMatch(/page-(add|attr) .*path=\/history/)

  // Bounded ring: the whole journey stays inside the cap.
  expect(dump.split('\n').length).toBeLessThanOrEqual(400)

  // Reload: the buffer carries over within the context (the CI failures all
  // happen right after a seeded reload), each document numbered.
  await page.reload()
  await openRoute(page, '/plan')
  const after = await page.evaluate(() => window.__ogNavDiag())
  expect(after).toMatch(/doc2 .*init rs=/)
  expect(after).toMatch(/page-(add|attr) .*path=\/plan/)
})
