// Settings → About & updates → Network log (phone app): every request this copy of the app made
// since it started, so anyone can see for themselves that a phone kept on its own talks to nobody.
//
// What counts: fetch and XMLHttpRequest from the page, EventSource and WebSocket, sendBeacon, the
// native calls that skip the WebView (lib/capacitor-fetch.js nativeFetch: the Coach, WebDAV, the
// gym search; lib/update.js: the APK download), and everything the page loads by itself (pictures
// such as map tiles, frames such as a YouTube player), which the browser's resource timing reports.
// What does not: the app's own files (same origin, data:, blob:), which never leave the phone.
//
// Only the address is kept, without its query string or fragment (a token can sit there), and
// only in memory: closing the app starts the count again at 0. Nothing is sent anywhere, of course.

const MAX = 300
let entries = []
let total = 0
let startedAt = 0
let started = false
let nextId = 1
const subs = new Set()

const notify = () => subs.forEach(fn => { try { fn() } catch { /* a listener's own trouble */ } })

function redactNetError(msg) {
  return String(msg == null ? '' : msg)
    .replace(/\b(sk|pk|rk|ak)-[A-Za-z0-9_-]{8,}/g, '$1-…')
    .replace(/\bAIza[0-9A-Za-z_-]{10,}/g, 'AIza…')
    .replace(/\b(api[-_ ]?key|x-api-key|x-goog-api-key|authorization|access[-_ ]?token|secret|password|key)\b\s*[:=]\s*(?:(?:bearer|basic|token)\s+)?(?:"[^"]*"|'[^']*'|[^\s,;&}]+)/gi, '$1=…')
    .replace(/\bBearer\s+[A-Za-z0-9._-]{8,}/gi, 'Bearer …')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
}

/** The page's own origin: what the app serves itself (https://localhost, capacitor://localhost). */
const ownOrigin = () => { try { return globalThis.location?.origin || '' } catch { return '' } }

/** `raw` as { origin, host, path } for the log, or null for the app's own files. */
export function addressOf(raw, own = ownOrigin()) {
  let u
  try { u = new URL(String(raw), own && own !== 'null' ? own : undefined) } catch { return null }
  if (!/^(https?|wss?):$/.test(u.protocol)) return null
  if (own && u.origin === own) return null
  return { origin: u.origin, host: u.host, path: u.pathname || '/' }
}

/** Notes one request. `via` says how it went out: fetch, xhr, native, img, iframe, ... Returns the entry id or false. */
export function logRequest(url, { method = 'GET', via = 'fetch', at = Date.now(), track = false } = {}) {
  const a = addressOf(url)
  if (!a) return false
  total++
  const id = nextId++
  entries = [...entries, { id, at, method: String(method || 'GET').toUpperCase(), via, ...a, status: null, ok: null, ms: null, error: null, pending: Boolean(track) }]
  if (entries.length > MAX) entries = entries.slice(-MAX)
  notify()
  return id
}

/** Records the response status, elapsed time, and redacted error for a logged request. */
export function finishRequest(id, { status = null, ok = null, error = null } = {}, at = Date.now()) {
  if (!id) return false
  const idx = entries.findIndex(e => e.id === id)
  if (idx < 0) return false
  const cur = entries[idx]
  const ms = Math.max(0, at - cur.at)
  const cleanErr = error ? redactNetError(error) : null
  const next = entries.slice()
  next[idx] = { ...cur, status, ok, ms, error: cleanErr, pending: false }
  entries = next
  notify()
  return true
}

export function clearNetLog() {
  entries = []
  total = 0
  startedAt = Date.now()
  notify()
}

export function formatNetLog(list) {
  return (list || []).map(e => {
    const t = (() => {
      try { return new Date(e.at).toISOString().slice(11, 19) } catch { return '' }
    })()
    const dur = e.ms != null ? ` (${(e.ms / 1000).toFixed(e.ms >= 10000 ? 0 : 1)}s)` : ''
    const out = e.error ? `ERR${dur} ${e.error}` : e.status != null ? `${e.status}${dur}` : e.ok === true ? `OK${dur}` : e.ok === false ? `ERR${dur}` : e.pending ? 'pending' : null
    return `${t}  ${e.method} ${e.host}${e.path}${out ? `  ->  ${out}` : ''}  [${e.via}]`
  }).join('\n')
}

/** { total, entries (oldest first, the last MAX), since } for the page. */
export function netLog() {
  return { total, entries, since: startedAt }
}

export function subscribeNetLog(fn) {
  subs.add(fn)
  return () => subs.delete(fn)
}

/** The log by host, most requests first: [{ host, count, last }]. */
export function hostsOf(list) {
  const m = new Map()
  for (const e of list || []) {
    const h = m.get(e.host) || { host: e.host, count: 0, last: 0 }
    h.count++
    if (e.at > h.last) h.last = e.at
    m.set(e.host, h)
  }
  return [...m.values()].sort((a, b) => b.count - a.count || b.last - a.last)
}

// Resource-timing entries the wrappers below already counted.
const WRAPPED = new Set(['fetch', 'xmlhttprequest', 'beacon', 'other'])

/** Starts listening (main.jsx, phone app). Safe to call twice. `win` for the tests. */
export function startNetLog(win = globalThis) {
  if (started || !win) return
  started = true
  startedAt = Date.now()

  const f = win.fetch
  if (typeof f === 'function') {
    win.fetch = function (input, init) {
      let id = false
      try {
        const url = typeof input === 'string' || input instanceof URL ? String(input) : input?.url
        id = logRequest(url, { method: init?.method || input?.method || 'GET', via: 'fetch', track: true })
      } catch { /* never in the way of the request */ }
      let p
      try {
        p = f.apply(win, arguments)
      } catch (err) {
        if (id) finishRequest(id, { ok: false, error: err?.message || 'network error' })
        throw err
      }
      if (id) {
        if (p && typeof p.then === 'function') {
          p.then(
            // A no-cors answer is opaque (status 0, ok false) though it reached the server: outcome unknown, not failed.
            res => finishRequest(id, res?.type === 'opaque' ? {} : { status: res?.status ?? null, ok: res?.ok ?? null }),
            err => finishRequest(id, { ok: false, error: err?.name === 'AbortError' ? 'aborted' : (err?.message || 'network error') })
          )
        } else {
          finishRequest(id, {})
        }
      }
      return p
    }
  }
  const X = win.XMLHttpRequest
  if (X?.prototype?.open) {
    const open = X.prototype.open
    X.prototype.open = function (method, url) {
      let id = false
      const tracked = typeof this.addEventListener === 'function'
      try { id = logRequest(url, { method, via: 'xhr', track: tracked }) } catch { /* as above */ }
      if (id && tracked) {
        try {
          this.addEventListener('loadend', () => {
            finishRequest(id, {
              status: this.status || null,
              ok: this.status ? (this.status >= 200 && this.status < 300) : false,
              error: this.status === 0 ? 'network error' : null
            })
          }, { once: true })
        } catch { finishRequest(id, {}) }
      }
      try {
        return open.apply(this, arguments)
      } catch (err) {
        if (id) finishRequest(id, { ok: false, error: err?.message || 'network error' })
        throw err
      }
    }
  }
  const nav = win.navigator
  if (nav && typeof nav.sendBeacon === 'function') {
    const beacon = nav.sendBeacon
    try {
      nav.sendBeacon = function (url) {
        try { logRequest(url, { method: 'POST', via: 'beacon' }) } catch { /* as above */ }
        return beacon.apply(this, arguments)
      }
    } catch { /* read-only in this browser */ }
  }
  for (const [name, via] of [['EventSource', 'eventsource'], ['WebSocket', 'websocket']]) {
    const C = win[name]
    if (typeof C !== 'function') continue
    const Wrapped = function (url, opts) {
      try { logRequest(url, { via }) } catch { /* as above */ }
      return new C(url, opts)
    }
    Wrapped.prototype = C.prototype
    Object.assign(Wrapped, C)
    try { win[name] = Wrapped } catch { /* read-only */ }
  }
  // Pictures, frames, media, styles: whatever the page loads without a script asking.
  const PO = win.PerformanceObserver
  if (typeof PO === 'function') {
    try {
      new PO(list => {
        for (const e of list.getEntries()) {
          if (!WRAPPED.has(e.initiatorType)) logRequest(e.name, { via: e.initiatorType || 'load' })
        }
      }).observe({ type: 'resource', buffered: true })
    } catch { /* no resource timing here */ }
  }
}

/** For the tests. */
export function _resetNetLog() { entries = []; total = 0; startedAt = 0; started = false; nextId = 1; subs.clear() }
