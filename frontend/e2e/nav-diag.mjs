// Test-only navigation diagnostic for the recurring iPhone-WebKit CI failures
// (Hermes 2026-12-22: URL/DOM mismatch — the hash reaches the target route but the
// committed data-path stays /home; never reproduced locally; always green on rerun).
//
// What it records, in one bounded text-only ring buffer per browser context:
//   - startup stages with per-document monotonic timestamps (performance.now),
//   - the initial route shape, history length and numeric history index,
//   - native hashchange/popstate events (capture phase, so they are seen even if
//     the app stops them),
//   - navigation listener subscriptions and unsubscriptions (window.addEventListener
//     wrapped for those two event types only) — this separates "the URL changed
//     before the app subscribed" from "the app received the event but never
//     committed",
//   - history.pushState/replaceState calls (url + length),
//   - committed routes: .page[data-path] additions/removals and data-path,
//     class and data-promoted attribute changes (the swipe-back shell's
//     under/promoted transitions), only on elements that carry data-path,
//   - lazy chunk loads (script resource timings, without URLs).
//
// Guarantees:
//   - Never alters pass/fail: no waits, no retries, no force clicks, no event
//     consumption; every wrapped call passes straight through with identical
//     arguments and return value, and the whole recorder is inside try/catch.
//   - Failure-only capture: the buffer is written as nav-events.txt next to
//     Playwright's error-context.md (same CI artifact) only when the test fails
//     or times out. Passing tests pay for a few string pushes.
//   - Closed contexts keep their timelines: a test's own contexts (and their
//     pages) are snapshotted when they close — a cloud journey's `finally`
//     closes its second device before fixture teardown runs, and that page is
//     the one the failure usually sits on.
//   - Text only, bounded (400 lines per buffer, snapshot count capped), synthetic
//     fixtures only: allowlisted route shapes, event names and counters. No raw
//     URLs, state dumps, user content or secrets.
//   - Survives reloads within a context (sessionStorage carry-over), not
//     contexts: each context starts clean, like the app's own storage.
//
// Disable everywhere with E2E_NAV_DIAG=0 (kept minimal: default on, so the next
// natural CI failure carries the evidence). The proof test turns the switch into
// a tested contract: disabled leaves no recorder in the page.
import { writeFileSync } from 'node:fs'

// Only literal app routes and fixed placeholders may enter the recorder. Used in
// both realms so artifact headings and in-page events enforce the same policy.
function routeShape(value) {
  if (value === '' || value == null) return '(none)'
  if (value === '(same)') return '(same)'
  try {
    const parsed = new URL(value, 'http://localhost/')
    const path = parsed.hash ? parsed.hash.slice(1).split('?')[0] : parsed.pathname
    if (path === '/' || /^\/(?:home|checkin|forge(?:\/enable)?|plan(?:\/programmes)?|workout|stats|history|replacements|library|muscles|community|structural-balance|tools|start|learn|journal|progress-photos|measurements|nutrition|addons|assistants|settings|app-help|admin|trainer|account|login)$/.test(path)) return path
    if (/^\/plan\/r\/[^/]+$/.test(path)) return '/plan/r/:id'
    if (/^\/plan\/prog\/[^/]+$/.test(path)) return '/plan/prog/:id'
    if (/^\/connect\/[^/]+$/.test(path)) return '/connect/:id'
    if (/^\/settings\/[^/]+$/.test(path)) return '/settings/:page'
    if (/^\/trainer\/m\/[^/]+$/.test(path)) return '/trainer/m/:id'
  } catch { /* Ignore non-URLs. */ }
  return '(other)'
}

export const NAV_DIAG_SCRIPT = `
;(() => {
  try {
    if (window.__ogNavDiag) return
    var clean = ${routeShape.toString()}
    var KEY = 'og-e2e-nav-diag-routes'
    var DOC_KEY = 'og-e2e-nav-diag-routes-doc'
    var CAP = 400
    var CHUNK_CAP = 60
    var mem = []
    var doc = 1
    var chunks = 0
    var t0 = performance.now()
    try {
      var prevDoc = Number(sessionStorage.getItem(DOC_KEY) || '0')
      doc = prevDoc + 1
      sessionStorage.setItem(DOC_KEY, String(doc))
      var prev = sessionStorage.getItem(KEY)
      if (prev) mem = prev.split('\\n').slice(-CAP)
    } catch (e) {}
    function fmt(n) { var s = String(Math.round(n)); while (s.length < 6) s = ' ' + s; return s }
    function persist() { try { sessionStorage.setItem(KEY, mem.join('\\n')) } catch (e) {} }
    function push(ev, data) {
      try {
        if (mem.length >= CAP) mem.splice(0, 40)
        mem.push('doc' + doc + ' +' + fmt(performance.now() - t0) + 'ms ' + ev + (data ? ' ' + data : ''))
        if ((mem.length & 15) === 0) persist()
      } catch (e) {}
    }
    function h() { try { return clean(location.hash) } catch (e) { return '?' } }
    function idx(state) {
      try { return state && Number.isSafeInteger(state.idx) ? state.idx : '?' }
      catch (e) { return '?' }
    }

    push('init', 'rs=' + document.readyState + ' hash=' + h() + ' len=' + history.length + ' idx=' + idx(history.state))
    document.addEventListener('readystatechange', function () { push('readystatechange', 'rs=' + document.readyState) })
    document.addEventListener('DOMContentLoaded', function () { push('DOMContentLoaded', 'rs=' + document.readyState + ' hash=' + h()) })
    window.addEventListener('load', function () { push('load', 'hash=' + h() + ' len=' + history.length) })
    window.addEventListener('pagehide', persist)

    function navEvent(ev) {
      return function (e) {
        push(ev, 'from=' + (e && e.oldURL ? clean(e.oldURL) : h()) + ' to=' + (e && e.newURL ? clean(e.newURL) : h())
          + ' len=' + history.length + ' idx=' + idx(e && e.state))
      }
    }
    window.addEventListener('hashchange', navEvent('hashchange'), true)
    window.addEventListener('popstate', navEvent('popstate'), true)

    // When the app (HashRouter / its history library) subscribes or unsubscribes
    // to the two navigation event types. Straight through, same arguments.
    var addOrig = window.addEventListener
    var removeOrig = window.removeEventListener
    window.addEventListener = function (type, listener, options) {
      try { if (type === 'hashchange' || type === 'popstate') push('subscribe-' + type, 'rs=' + document.readyState + ' hash=' + h() + ' len=' + history.length) } catch (e) {}
      return addOrig.call(window, type, listener, options)
    }
    window.removeEventListener = function (type, listener, options) {
      try { if (type === 'hashchange' || type === 'popstate') push('unsubscribe-' + type, 'rs=' + document.readyState + ' hash=' + h() + ' len=' + history.length) } catch (e) {}
      return removeOrig.call(window, type, listener, options)
    }

    var pushStateOrig = history.pushState
    var replaceStateOrig = history.replaceState
    history.pushState = function (s, t, u) {
      try { push('pushState', 'url=' + clean(u == null ? '(same)' : u) + ' len=' + history.length + ' idx=' + idx(s)) } catch (e) {}
      return pushStateOrig.apply(history, arguments)
    }
    history.replaceState = function (s, t, u) {
      try { push('replaceState', 'url=' + clean(u == null ? '(same)' : u) + ' len=' + history.length + ' idx=' + idx(s)) } catch (e) {}
      return replaceStateOrig.apply(history, arguments)
    }

    // Committed routes: .page[data-path] (App.jsx Page), with the swipe-back
    // shell's under/promoted state. Only elements that carry data-path are
    // logged; class and data-promoted are watched so the shell transitions
    // (under/promoted) show up as attribute lines too. Init scripts run before
    // the document is parsed, so documentElement may not exist yet (WebKit
    // refuses to observe it); the readystatechange hook still lands before the
    // app's deferred module scripts execute.
    function pageInfo(el) {
      try {
        return 'path=' + clean(el.getAttribute('data-path'))
          + (el.classList && el.classList.contains('under') ? ' under' : '')
          + (el.hasAttribute && el.hasAttribute('data-promoted') ? ' promoted' : '')
      } catch (e) { return 'path=?' }
    }
    function scan(node, why) {
      try {
        if (!node || node.nodeType !== 1) return
        if (node.classList && node.classList.contains('page') && node.hasAttribute('data-path')) push('page-' + why, pageInfo(node))
        if (node.querySelectorAll) {
          var inner = node.querySelectorAll('.page[data-path]')
          for (var i = 0; i < inner.length && i < 3; i++) push('page-' + why, pageInfo(inner[i]))
        }
      } catch (e) {}
    }
    function startObserver() {
      try {
        new MutationObserver(function (muts) {
          for (var i = 0; i < muts.length; i++) {
            var m = muts[i]
            if (m.type === 'attributes') {
              try { if (m.target.hasAttribute && m.target.hasAttribute('data-path')) push('page-attr ' + (m.attributeName || 'attr'), pageInfo(m.target)) } catch (e) {}
              continue
            }
            for (var j = 0; j < m.addedNodes.length; j++) scan(m.addedNodes[j], 'add')
            for (var k = 0; k < m.removedNodes.length; k++) scan(m.removedNodes[k], 'remove')
          }
        }).observe(document.documentElement, { childList: true, subtree: true, attributeFilter: ['data-path', 'class', 'data-promoted'] })
      } catch (e) {}
    }
    if (document.documentElement) startObserver()
    else document.addEventListener('readystatechange', function onReadyState() {
      if (!document.documentElement) return
      document.removeEventListener('readystatechange', onReadyState)
      startObserver()
    })

    // Lazy route chunks: script resource entries, name and duration only.
    try {
      new PerformanceObserver(function (list) {
        list.getEntries().forEach(function (e) {
          try {
            var n = e.name || ''
            if (n.slice(-3) !== '.js' || chunks >= CHUNK_CAP) return
            chunks++
            push('chunk', '#' + chunks + ' ' + Math.round(e.duration) + 'ms')
          } catch (e2) {}
        })
      }).observe({ type: 'resource', buffered: true })
    } catch (e) {}

    persist()
    window.__ogNavDiag = function () { persist(); return mem.length ? mem.join('\\n') : '(nav-diag: no events)' }
  } catch (e) {
    try { window.__ogNavDiag = function () { return '(nav-diag: setup failed)' } } catch (e2) {}
  }
})()
`

const patched = new WeakSet()
// The diag object of the test currently running (tests in a worker run
// sequentially, so one slot is enough): contexts it creates are tracked there
// so the failure dump can read their pages too.
let current = null

// Bounded: a page that no longer answers must not hold up the close or teardown waiting on this.
const READ_MS = 2000
const readRecorder = async page => {
  let timer
  try {
    return await Promise.race([
      page.evaluate(() => (window.__ogNavDiag ? String(window.__ogNavDiag()) : '(nav-diag: recorder absent)')),
      new Promise(resolve => { timer = setTimeout(resolve, READ_MS, '(nav-diag: the page did not answer)') }),
    ])
  } catch {
    return '(nav-diag: dump failed)'
  } finally { clearTimeout(timer) }
}

// Snapshot a closing page's timeline into the diag of the test running when the close began (the
// patch below outlives one test, so it must not close over a single test's arrays). Trimmed after
// the push, so closes that overlap keep to the cap too. Never throws.
const captureClosedPage = async (page, label) => {
  const diag = current
  if (!diag) return
  try {
    const url = routeShape(page.url())
    diag.snapshots.push(`=== ${label} (${url}) ===\n${await readRecorder(page)}`)
    if (diag.snapshots.length > 8) diag.snapshots.shift()
  } catch { /* the diagnostic must never add its own failure */ }
}

const attached = new WeakSet()

// Give one context the recorder, and keep the timeline of pages the test closes itself: the
// context's `close` and its pages' `close` (pages already open included) snapshot the recorder
// first. Once per context; every wrapped call passes straight through.
const attachTo = async context => {
  if (attached.has(context)) return
  attached.add(context)
  try {
    const wrapPage = page => {
      const origPageClose = page.close.bind(page)
      page.close = async (...closeArgs) => {
        await captureClosedPage(page, 'page (closed)')
        return origPageClose(...closeArgs)
      }
    }
    context.on('page', wrapPage)
    for (const page of context.pages()) wrapPage(page)
    const origContextClose = context.close.bind(context)
    context.close = async (...closeArgs) => {
      for (const p of context.pages()) await captureClosedPage(p, 'page (context closing)')
      return origContextClose(...closeArgs)
    }
    await context.addInitScript(NAV_DIAG_SCRIPT)
  } catch { /* closing, or no recorder on this context: nothing to record */ }
}

/**
 * Make every context this browser later creates (including a test's own
 * `browser.newContext()` second browser, as in e2e/cloud/account.e2e.mjs)
 * carry the recorder: a cloud journey's `finally` closes the second device
 * before the fixture teardown could read it. Idempotent per browser.
 */
export function startNavDiag(browser) {
  const contexts = []
  if (!patched.has(browser)) {
    const origNewContext = browser.newContext.bind(browser)
    browser.newContext = async (...args) => {
      const context = await origNewContext(...args)
      await attachTo(context)
      if (current) current.contexts.push(context)
      return context
    }
    patched.add(browser)
  }
  const previous = current
  const snapshots = []
  const diag = {
    contexts,
    snapshots,
    // What the failure dump would write right now: the snapshots of pages the
    // test closed itself first (the failing page of a cloud journey's second
    // device is usually among them), then every live page of the default
    // context and of the contexts this test created. Also the proof test's
    // window into the capture, so the closed-context path is regression-tested
    // without failing anything.
    collect: async page => {
      const sections = []
      const seen = new Set()
      let index = 0
      for (const p of page.context().pages()) {
        seen.add(p)
        sections.push(`=== page ${++index} (${routeShape(p.url())}) ===\n${await readRecorder(p)}`)
      }
      for (const c of contexts) {
        for (const p of c.pages()) {
          if (seen.has(p)) continue
          seen.add(p)
          sections.push(`=== page ${++index} (${routeShape(p.url())}) ===\n${await readRecorder(p)}`)
        }
      }
      return [...snapshots, ...sections]
    },
    // A worker's first test has its default context and page before this call (page depends on
    // it), so they are attached directly; contexts made later go through the patch.
    attachDirectly: attachTo,
    restore: () => { current = previous },
  }
  current = diag
  return diag
}


/**
 * Failure-only capture: write the collected timelines (live pages, tracked
 * contexts, and the snapshots of pages the test closed itself) as one bounded
 * text file next to Playwright's error-context.md (so it travels with the
 * same CI artifact), attached by path. Never throws.
 */
export async function dumpNavDiag(testInfo, page, diag) {
  try {
    const sections = diag ? await diag.collect(page) : ['(nav-diag: not started)']
    const path = testInfo.outputPath('nav-events.txt')
    writeFileSync(path, sections.join('\n\n') + '\n')
    await testInfo.attach('nav-events.txt', { path, contentType: 'text/plain' })
  } catch { /* the diagnostic must never add its own failure */ }
}
