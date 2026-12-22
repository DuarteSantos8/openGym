// Proof that the navigation diagnostic (e2e/nav-diag.mjs) observes the guest
// journey without touching it, and regression tests for the capture contract:
// the disable switch, the timeline of a context the test closes itself, and
// the ring buffer's bound. The assertions are on the recorder only — the
// journey behaves exactly as it did without it. The failure-only attachment
// (a closed second device's timeline landing beside error-context.md) is
// proven locally with a temporary failing spec, kept out of the tree: a
// deliberately failing test would turn CI red.
import { test, expect, enterAsGuest, openRoute } from './fixtures.mjs'

// The proof also turns the documented escape hatch into a tested contract:
// with the diagnostic disabled, no recorder is installed anywhere.
const disabled = process.env.E2E_NAV_DIAG === '0'

test('the navigation diagnostic records startup, subscription, navigation and commit', async ({ page, browser, baseURL, navDiag: diag }) => {
  if (disabled) {
    expect(await page.evaluate(() => typeof window.__ogNavDiag)).toBe('undefined')
    return
  }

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

  // A context the test creates and closes itself (the cloud journeys' second
  // device, closed in `finally` before fixture teardown) keeps its timeline:
  // the close wraps a snapshot, and collect() reads it back after the fact.
  const second = await browser.newContext({ baseURL })
  const other = await second.newPage()
  await other.goto('/')
  await openRoute(other, '/settings')
  await second.close()
  const sections = (await diag.collect(page)).join('\n\n')
  expect(sections).toContain('page (context closing)')
  expect(sections).toMatch(/=== page \(context closing\).*path=\/settings/s)

  // Nothing that could be a credential or typed text is written down: not a query, wherever it
  // sits, not a fragment that is no route (a provider's tokens), not the values in history.state.
  await page.evaluate(() => {
    const back = location.href
    history.replaceState({ idx: 7, usr: { note: 'SECRET-state' } }, '', '?code=SECRET-query#/history?q=SECRET-route')
    history.replaceState(null, '', '#access_token=SECRET-fragment')
    history.replaceState(history.state, '', back)
  })
  const redacted = await page.evaluate(() => window.__ogNavDiag())
  expect(redacted).toContain('url=?…#/history?…')
  expect(redacted).toContain('state={idx:7,usr}')
  expect(redacted).toContain('url=#…')
  expect(redacted).not.toContain('SECRET')

  // Reload: the buffer carries over within the context (the CI failures all
  // happen right after a seeded reload), each document numbered.
  await page.reload()
  await openRoute(page, '/plan')
  const after = await page.evaluate(() => window.__ogNavDiag())
  expect(after).toMatch(/doc2 .*init rs=/)
  expect(after).toMatch(/page-(add|attr) .*path=\/plan/)

  // The ring buffer is bounded and evicts oldest-first: drive it past its
  // capacity with logged listener subscriptions (add/removeEventListener is
  // wrapped for the two navigation types; the same listener is a no-op for
  // the page and fires no events, and WebKit rate-limits pushState instead).
  await page.evaluate(() => {
    const f = () => {}
    for (let i = 0; i < 450; i++) {
      window.addEventListener('hashchange', f)
      window.removeEventListener('hashchange', f)
    }
  })
  const flooded = await page.evaluate(() => window.__ogNavDiag())
  const lines = flooded.split('\n')
  expect(lines.length).toBeLessThanOrEqual(400)
  expect(flooded).not.toContain('init rs=') // the oldest entries were evicted
  expect(lines[0]).toMatch(/(un)?subscribe-hashchange/)
})
