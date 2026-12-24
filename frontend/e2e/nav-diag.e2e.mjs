// Proof that the navigation diagnostic (e2e/nav-diag.mjs) observes the guest
// journey without touching it, and regression tests for the capture contract:
// the disable switch, the timeline of a context the test closes itself, and
// the ring buffer's bound. The assertions are on the recorder only — the
// journey behaves exactly as it did without it. The failure-only attachment
// (a closed second device's timeline landing beside error-context.md) is
// proven locally with a temporary failing spec, kept out of the tree: a
// deliberately failing test would turn CI red.
import { test, expect, answerAge, enterAsGuest, openRoute } from './fixtures.mjs'

// The proof also turns the documented escape hatch into a tested contract:
// with the diagnostic disabled, no recorder is installed anywhere.
const disabled = process.env.E2E_NAV_DIAG === '0'

test('the diagnostic records route shapes but not URL or history payloads', async ({ page, navDiag: diag }) => {
  test.skip(disabled, 'no recorder is installed in disabled mode')
  await page.route('**/nav-diag-fixture*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main>' }))
  await page.goto('/nav-diag-fixture?query=synthetic-query-secret#/history?token=synthetic-fragment-secret')
  const dump = await page.evaluate(() => {
    history.replaceState({ idx: 7, usr: 'synthetic-state-secret' }, '', '#/plan/r/synthetic-path-secret')
    const el = document.createElement('div')
    el.className = 'page'
    el.dataset.path = '/plan/r/synthetic-dom-secret'
    document.body.append(el)
    return new Promise(resolve => requestAnimationFrame(() => resolve(window.__ogNavDiag())))
  })
  expect(dump).toContain('hash=/history')
  expect(dump).toContain('url=/plan/r/:id')
  expect(dump).toContain('idx=7')
  expect(dump).toContain('path=/plan/r/:id')
  expect(dump).not.toContain('-secret')
  const artifact = (await diag.collect(page)).join('\n')
  expect(artifact).toContain('=== page 1 (/plan/r/:id) ===')
  expect(artifact).not.toContain('-secret')
})

test('a page open before the recorder started keeps its timeline when closed', async ({ playwright, browserName, baseURL, navDiag: diag }) => {
  test.skip(disabled, 'no recorder is installed in disabled mode')
  // As for a worker's first test, whose page exists before the browser is patched. A browser of
  // its own makes that so wherever this test runs in the order.
  const browser = await playwright[browserName].launch()
  try {
    const context = await browser.newContext({ baseURL })
    const pages = [await context.newPage(), await context.newPage()]
    await diag.attachDirectly(context)
    // A blank document, not the app: the recorder writes its own first entry, and the sign-in
    // screen's 3D start-up can hold a slow runner's page past the read limit (nav-diag.mjs READ_MS).
    await context.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main>' }))
    for (const p of pages) await p.goto('/')
    // The second page stops answering: the snapshot gives up and the close goes through.
    // Not awaited: the loop is queued ahead of the snapshot's read, so the read always waits on it.
    pages[1].evaluate(() => { const end = Date.now() + 6000; while (Date.now() < end); }).catch(() => {})
    await pages[0].close()
    await pages[1].close()
  } finally { await browser.close() }
  const [first, second] = diag.snapshots
  expect(first).toMatch(/=== page \(closed\).*init rs=/s)
  expect(second).toContain('the page did not answer')
})

test('the navigation diagnostic records startup, subscription, navigation and commit', async ({ page, browser, baseURL, navDiag: diag }) => {
  if (disabled) {
    await page.goto('/')
    expect(await page.evaluate(() => typeof window.__ogNavDiag)).toBe('undefined')
    return
  }

  await enterAsGuest(page)
  await openRoute(page, '/history')
  // openRoute returns once the address has changed; the page follows when its code has loaded.
  await expect(page.locator('.page[data-path="/history"]')).toBeVisible()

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
  const second = await browser.newContext({ baseURL, reducedMotion: 'reduce' })
  try {
    await answerAge(second)
    const other = await second.newPage()
    await enterAsGuest(other)
    await openRoute(other, '/settings')
    await expect(other.locator('.page[data-path="/settings"]')).toBeVisible()
  } finally { await second.close() }
  const sections = (await diag.collect(page)).join('\n\n')
  expect(sections).toContain('page (context closing)')
  expect(sections).toMatch(/=== page \(context closing\).*path=\/settings/s)

  // Reload: the buffer carries over within the context (the CI failures all
  // happen right after a seeded reload), each document numbered.
  await page.reload()
  await openRoute(page, '/plan')
  await expect(page.locator('.page[data-path="/plan"]')).toBeVisible()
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
