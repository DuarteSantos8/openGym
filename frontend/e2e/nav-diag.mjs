// Test-only navigation diagnostic for the recurring iPhone-WebKit CI failures
// (Hermes 2026-12-22: URL/DOM mismatch — the hash reaches the target route but the
// committed data-path stays /home; never reproduced locally; always green on rerun).
//
// What it records, in one bounded text-only ring buffer per browser context:
//   - startup stages with per-document monotonic timestamps (performance.now),
//   - the initial hash, history length and history.state,
//   - native hashchange/popstate events (capture phase, so they are seen even if
//     the app stops them),
//   - navigation listener subscriptions and unsubscriptions (window.addEventListener
//     wrapped for those two event types only) — this separates "the URL changed
//     before the app subscribed" from "the app received the event but never
//     committed",
//   - history.pushState/replaceState calls (url + length),
//   - committed routes: .page[data-path] additions/removals and data-path changes,
//     with the under/promoted state the swipe-back shell uses,
//   - lazy chunk loads (script resource entries, name and duration).
//
// Guarantees:
//   - Never alters pass/fail: no waits, no retries, no force clicks, no event
//     consumption; every wrapped call passes straight through with identical
//     arguments and return value, and the whole recorder is inside try/catch.
//   - Failure-only capture: the buffer is attached as a text attachment only when
//     the test fails or times out. Passing tests pay for a few string pushes.
//   - Text only, bounded (400 lines), synthetic fixtures only: route paths, URLs
//     of this origin, event names and counters. No state, no storage dumps, no
//     user content, no secrets.
//   - Survives reloads within a context (sessionStorage carry-over), not
//     contexts: each context starts clean, like the app's own storage.
//
// Disable everywhere with E2E_NAV_DIAG=0 (kept minimal: default on, so the next
// natural CI failure carries the evidence).
import { writeFileSync } from 'node:fs'

export const NAV_DIAG_SCRIPT = `
;(() => {
  try {
    if (window.__ogNavDiag) return
    var KEY = 'og-e2e-nav-diag'
    var DOC_KEY = 'og-e2e-nav-diag-doc'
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
    function h() { try { return location.hash || '(none)' } catch (e) { return '?' } }
    function st(s) { try { var v = JSON.stringify(s); return v === undefined ? 'null' : v } catch (e) { return '?' } }

    push('init', 'rs=' + document.readyState + ' hash=' + h() + ' len=' + history.length + ' state=' + st(history.state))
    document.addEventListener('readystatechange', function () { push('readystatechange', 'rs=' + document.readyState) })
    document.addEventListener('DOMContentLoaded', function () { push('DOMContentLoaded', 'rs=' + document.readyState + ' hash=' + h()) })
    window.addEventListener('load', function () { push('load', 'hash=' + h() + ' len=' + history.length) })
    window.addEventListener('pagehide', persist)

    function navEvent(ev) {
      return function (e) {
        push(ev, 'from=' + (e && e.oldURL ? e.oldURL : h()) + ' to=' + (e && e.newURL ? e.newURL : h())
          + ' len=' + history.length + ' state=' + st(e && e.state))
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
      try { push('pushState', 'url=' + (u == null ? '(same)' : u) + ' len=' + history.length + ' state=' + st(s)) } catch (e) {}
      return pushStateOrig.apply(history, arguments)
    }
    history.replaceState = function (s, t, u) {
      try { push('replaceState', 'url=' + (u == null ? '(same)' : u) + ' len=' + history.length + ' state=' + st(s)) } catch (e) {}
      return replaceStateOrig.apply(history, arguments)
    }

    // Committed routes: .page[data-path] (App.jsx Page), with the swipe-back
    // shell's under/promoted state. Only these elements are logged. Init
    // scripts run before the document is parsed, so documentElement may not
    // exist yet (WebKit refuses to observe it); the readystatechange hook
    // still lands before the app's deferred module scripts execute.
    function pageInfo(el) {
      try {
        return 'path=' + el.getAttribute('data-path')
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
            if (m.type === 'attributes') { push('page-attr', pageInfo(m.target)); continue }
            for (var j = 0; j < m.addedNodes.length; j++) scan(m.addedNodes[j], 'add')
            for (var k = 0; k < m.removedNodes.length; k++) scan(m.removedNodes[k], 'remove')
          }
        }).observe(document.documentElement, { childList: true, subtree: true, attributeFilter: ['data-path'] })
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
            var slash = n.lastIndexOf('/')
            push('chunk', (slash >= 0 ? n.slice(slash + 1) : n) + ' ' + Math.round(e.duration) + 'ms')
          } catch (e2) {}
        })
      }).observe({ type: 'resource', buffered: true })
    } catch (e) {}

    persist()
    window.__ogNavDiag = function () { persist(); return mem.length ? mem.join('\\n') : '(nav-diag: no events)' }
  } catch (e) {
    try { window.__ogNavDiag = function () { return '(nav-diag failed: ' + e + ')' } } catch (e2) {}
  }
})()
`

const patched = new WeakSet()
// Contexts the current test creates itself (set by startNavDiag, read by
// dumpNavDiag; tests in a worker run sequentially, so one slot is enough).
let collector = null

/**
 * Make every context this browser later creates (including a test's own
 * `browser.newContext()` second browser, as in e2e/cloud/account.e2e.mjs)
 * carry the recorder, and collect the contexts the current test creates so
 * the failure dump can read their pages too. Idempotent per browser; the
 * wrapped call passes straight through.
 */
export function startNavDiag(browser) {
  const contexts = []
  if (!patched.has(browser)) {
    const orig = browser.newContext.bind(browser)
    browser.newContext = async (...args) => {
      const context = await orig(...args)
      await context.addInitScript(NAV_DIAG_SCRIPT)
      if (collector) collector.push(context)
      return context
    }
    patched.add(browser)
  }
  const previous = collector
  collector = contexts
  // The default context was created before this call (page depends on it), so
  // it needs the script directly; contexts made later go through the patch.
  const attachDirectly = async context => { try { await context.addInitScript(NAV_DIAG_SCRIPT) } catch { /* closing: nothing to record */ } }
  return { contexts, attachDirectly, restore: () => { collector = previous } }
}

const dumpPage = async (page, index) => {
  try {
    const text = await page.evaluate(() => (window.__ogNavDiag ? String(window.__ogNavDiag()) : '(nav-diag: recorder absent)'))
    return `=== page ${index} (${page.url()}) ===\n${text}`
  } catch (e) {
    return `=== page ${index} (dump failed: ${String(e && e.message).split('\n')[0]}) ===`
  }
}

/**
 * Failure-only capture: collect the recorder from every live page of the
 * default context and of the contexts the test created, and write one
 * bounded text file next to Playwright's own error-context.md (so it travels
 * with the same CI artifact), attached by path. Never throws.
 */
export async function dumpNavDiag(testInfo, page, contexts = []) {
  try {
    const sections = []
    const seen = new Set()
    let index = 0
    for (const p of page.context().pages()) {
      seen.add(p)
      sections.push(await dumpPage(p, ++index))
    }
    for (const c of contexts) {
      for (const p of c.pages()) {
        if (seen.has(p)) continue
        seen.add(p)
        sections.push(await dumpPage(p, ++index))
      }
    }
    const path = testInfo.outputPath('nav-events.txt')
    writeFileSync(path, sections.join('\n\n') + '\n')
    await testInfo.attach('nav-events.txt', { path, contentType: 'text/plain' })
  } catch { /* the diagnostic must never add its own failure */ }
}
