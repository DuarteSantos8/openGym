// Backend + WebAuthn helpers (ported from the vanilla app).
import { t } from './i18n-core.ts'
import { certificateError, certificateRevision } from './client-certificate.ts'
import { identityFetch } from './identity-fetch.ts'
import { MOBILE } from './mobile.js'
import { appBase } from './app-base.js'
import { nativeFetch, inAndroidApp } from './capacitor-fetch.js'

export const IS_APPLE = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent)
export const IS_ANDROID = /Android/.test(navigator.userAgent)
export const BIO = IS_APPLE ? 'Face ID / Touch ID' : IS_ANDROID ? 'fingerprint or face unlock' : 'your fingerprint, face or PIN'
// The same phrase in the UI language. It goes into translated sentences ("confirm with {0}"),
// so the English constant above left an English phrase in the middle of every other language.
// Functions, not constants: the pack is loaded after this module is.
export const bio = () => (IS_APPLE ? t('Face ID / Touch ID') : IS_ANDROID ? t('fingerprint or face unlock') : t('your fingerprint, face or PIN'))
// PublicKeyCredential is the WebAuthn-specific capability signal. Do not also gate the UI on
// navigator.credentials: some browsers expose WebAuthn while that generic Credential Management
// API check produces a false negative (notably Chrome on iOS). The real create/get calls still run
// only after the user chooses a passkey action and surface any genuine browser error there.
export const webauthnOK = () => typeof window.PublicKeyCredential !== 'undefined'

// The paired mobile app (lib/remote.js) is the only caller of these — everywhere else stays on
// same-origin cookies, so remoteBase/remoteToken stay empty and api() behaves exactly as before.
let remoteBase = ''
let remoteToken = null
export function setRemoteAuth(base, token) { remoteBase = base || ''; remoteToken = token || null }
// A Cloudflare Access service token (lib/cf-access.js): sent only to the origin it was entered
// for, never on a same-origin request, where the browser's own Access session cookie already
// does the job, and never to a server that merely happens to be paired or typed in.
let accessHeaders = {}
let accessOrigin = ''
export function setAccessHeaders(h, origin) { accessHeaders = Object.assign({}, h); accessOrigin = origin || '' }
export const accessHeadersActive = () => !!accessOrigin && Object.keys(accessHeaders).length > 0
const originOf = base => { try { return new URL(base).origin } catch { return '' } }
const accessFor = base => (base && accessOrigin && originOf(base) === accessOrigin ? accessHeaders : {})
const remoteHeaders = () => Object.assign({}, accessFor(remoteBase), remoteToken ? { Authorization: 'Bearer ' + remoteToken } : {})
// The paired server and what a request to it carries (the token, an Access service token for that
// origin), for the phone's background check (lib/nudge-check.js), which runs with no WebView and
// so has to be handed them. null when this is not a paired phone.
export const remoteAuth = () => (remoteBase && remoteToken ? { base: remoteBase, headers: remoteHeaders() } : null)

export { appBase }

// How long one request may take before it counts as no answer at all. A black-holed connection
// (captive portal, half-open socket, a phone between two networks) never settles on its own, and
// the store runs one push and one pull at a time: a single hung request used to hold every later
// sync behind it, silently, for as long as the socket hung. A GET is small; a PUT carries the
// whole profile over what may be a slow uplink. A caller that knows its request is slow on
// purpose (the admin's provider test) passes its own `timeout`; 0 means none.
const TIMEOUT_GET_MS = 20000
const TIMEOUT_MS = 60000

const failure = (message, code, status) => Object.assign(new Error(message), { code, status })
// The message an error answer is shown with. The server's English `error`, except a write the
// origin check refused (or a passkey made at another address): a self-hoster whose ORIGIN is not
// the address they opened only ever saw "cross-origin request refused", and nobody could tell
// what to change. The answer names ORIGIN, so the sentence can too (api/verify-error.js).
function refusal(status, body) {
  if (body && body.code === 'origin-mismatch') return t('This server only takes changes made at {0}. If you opened openGym at another address, whoever runs the server can set ORIGIN and RP_ID to match it (the self-hosting guide shows how).', String(body.expected || '?'))
  return (body && body.error) || ('HTTP ' + status)
}

export async function api(path, opts) {
  const { timeout, ...init } = opts || {}
  // A phone with no server to talk to: local mode, or a pairing that is gone. There is no
  // relative URL to fall back on here — the WebView's own origin is Capacitor's local asset
  // server, which answers ANY path, PUT included, with index.html and a 200, so a push "landed"
  // there and the change was marked as synced while the server never saw it. status 0, not
  // undefined: this is not "offline", and the store must not show it as such.
  if (MOBILE && !remoteBase) throw failure(t('This phone is not connected to a server.'), 'not-paired', 0)
  const headers = Object.assign({ 'Content-Type': 'application/json' }, init.headers, remoteHeaders())
  // A paired phone has an absolute base of its own; everyone else is relative to where the app
  // is served, so a subpath deployment reaches its own API instead of the proxy's root.
  const url = remoteBase ? remoteBase + path : appBase().replace(/\/$/, '') + path
  const ms = timeout != null ? timeout : (init.method || 'GET').toUpperCase() === 'GET' ? TIMEOUT_GET_MS : TIMEOUT_MS
  return request(url, Object.assign({}, init, { headers }), ms)
}

// One exchange, bounded by `ms`. No status on the timeout, like a fetch that failed outright: to
// the store both mean the server could not be reached, and the device says it is offline instead
// of waiting forever.
async function request(url, init, ms) {
  const { signal } = init
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  const ctl = typeof AbortController === 'function' ? new AbortController() : null
  let timer, abort
  const stopped = new Promise((_, reject) => {
    const stop = error => { reject(error); ctl?.abort() }
    abort = () => stop(new DOMException('Aborted', 'AbortError'))
    signal?.addEventListener('abort', abort, { once: true })
    if (ms > 0) timer = setTimeout(() => stop(timedOut()), ms)
  })
  const answer = exchange(url, ctl ? Object.assign({}, init, { signal: ctl.signal }) : init)
  try { return await Promise.race([answer, stopped]) }
  finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}

// Every route of the API answers JSON (api/server.js json()). A 2xx whose body is not JSON is
// therefore someone else's answer: Capacitor's local server on a phone that lost its pairing, an
// auth proxy's login page, a proxy that sends /api/* to the app's index.html. Reading it as {}
// made a push look accepted by a server "from before revisions" — the change was marked synced
// and dropped from the queue. It is an error, with the status it came with.
// Servers the Android WebView could not reach and the app's own network stack could (#870):
// requests to them go the native way for the rest of the run. The WebView is a browser with rules
// of its own: newer ones keep a page from reaching addresses on the home network, and a private
// CA or plain http can be refused there while the app itself, under its network security config,
// talks to the same server fine. Only a request that never got an answer is retried; an answer of
// any kind, or an abort, stands.
const viaNative = new Set()
export const _viaNativeForTests = viaNative
// Upload and diagnostic probes start outside request()'s deadline.
async function certificateWithin(url, ms) {
  let timer
  try {
    return await Promise.race([
      certificateRevision(url),
      new Promise((_, reject) => { timer = setTimeout(() => reject(timedOut()), ms) }),
    ])
  } finally { clearTimeout(timer) }
}

// CapacitorHttp supplies the Android exception class as the rejection code. A
// WebView network error alone cannot tell us whether the proxy requested a key.
function nativeTlsFailure(error) {
  if (!['SSLHandshakeException', 'SSLPeerUnverifiedException', 'SSLProtocolException', 'SSLException'].includes(error?.code)) return null
  const reason = String(error.message || '')
  // Android 11 reports TLSV1_CERTIFICATE_REQUIRED without an ALERT prefix.
  if (/(?:alert[:_ ]+|\btlsv1_)certificate[_ ]required\b/i.test(reason)) return certificateError('required')
  if (/trust anchor for certification path not found/i.test(reason)) return certificateError('trust')
  if (/hostname .*not verified|no subject alternative .* matching|no subjectAltNames on the certificate match/i.test(reason)) return certificateError('hostname')
  return certificateError('tls')
}

async function transport(url, opts) {
  const { gzip, ...init } = opts || {}
  const origin = /^https?:\/\//i.test(url) ? originOf(url) : ''
  // Compression can outlive a change of identity. Check the binding at dispatch.
  const prepared = gzip ? await gzipInit(init) : init
  const revision = origin && await certificateRevision(origin)
  if (revision) return identityFetch(url, prepared, { revision })
  if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  if (origin && viaNative.has(origin)) {
    try { return await nativeFetch(url, init) }
    catch (e) { throw nativeTlsFailure(e) || e }
  }
  try {
    return await fetch(url, prepared)
  } catch (e) {
    if (!origin || e?.name === 'AbortError' || init?.signal?.aborted || !(await inAndroidApp())) throw e
    // A user can select a certificate while the WebView request is pending.
    const replacement = await certificateRevision(origin)
    if (replacement) return identityFetch(url, prepared, { revision: replacement })
    if (init.signal?.aborted) throw e
    let r
    try { r = await nativeFetch(url, init) }
    catch (native) { throw nativeTlsFailure(native) || e }
    viaNative.add(origin)
    return r
  }
}

// `gzip: true` is the sync push to a server whose /api/config says `gzip_body` (#1489): the whole
// profile goes up after every set, and gzipped it is about a tenth of the bytes. A WebView or
// browser without CompressionStream sends it plain, and so does the native retry above, whose
// transport only takes a string body. The server caps what the body unzips to, same 5 MiB.
export async function gzipInit(init) {
  if (typeof CompressionStream !== 'function' || typeof init.body !== 'string') return init
  try {
    const stream = new Blob([init.body]).stream().pipeThrough(new CompressionStream('gzip'))
    const body = new Uint8Array(await new Response(stream).arrayBuffer())
    return { ...init, body, headers: { ...init.headers, 'Content-Encoding': 'gzip' } }
  } catch { return init }
}

// An answer from Cloudflare Access rather than from openGym: a 401/403 whose body is not openGym's
// JSON from a Cloudflare edge (cf-ray) or with Access's own markers, or any answer that ended on
// Access's sign-in page (the redirect a request without a valid token gets).
const header = (r, k) => { try { return (r.headers && typeof r.headers.get === 'function' && r.headers.get(k)) || '' } catch { return '' } }
export function cfAccessRefusal(r, body) {
  const url = String((r && r.url) || '')
  const location = header(r, 'location') || ''
  if (r?.status >= 300 && r.status < 400 && (/^https:\/\/[\w.-]+\.cloudflareaccess\.com\//i.test(location) || /\/cdn-cgi\/access\//i.test(location))) return true
  if (/\.cloudflareaccess\.com\//i.test(url) || /\/cdn-cgi\/access\//i.test(url)) return true
  if (!r || (r.status !== 401 && r.status !== 403)) return false
  if (body && typeof body.error === 'string') return false   // openGym's own refusal
  return !!(header(r, 'cf-ray') || header(r, 'cf-access-domain') || /cloudflareaccess/i.test(header(r, 'www-authenticate')))
}

async function exchange(url, init) {
  const r = await transport(url, init)
  let data
  let parsed = true
  if (MOBILE && [400, 495, 496].includes(r.status)) {
    const text = await r.text()
    try { data = JSON.parse(text) } catch {
      parsed = false
      // Only a specific proxy error page or status distinguishes this from an invalid code.
      if (r.status === 496 || /No required SSL certificate was sent/i.test(text)) throw certificateError('required')
      if (r.status === 495 || /The SSL certificate error/i.test(text)) throw certificateError('rejected')
    }
  } else {
    try { data = await r.json() } catch { parsed = false }
  }
  const body = parsed && data && typeof data === 'object' ? data : null
  // Cloudflare Access at the edge, not openGym, said no (#1529): it was shown as a plain server
  // error, or as "not openGym" for its login page. Its own words say what to look at.
  if (cfAccessRefusal(r, body)) throw failure(t('Cloudflare Access refused the request'), 'cf-access', r.status)
  // The body rides along on the error: a 409 from /api/data carries the server's document.
  if (!r.ok) { const e = new Error(refusal(r.status, body)); e.status = r.status; e.data = body || {}; throw e }
  if (!body) throw failure(t('The server answered with something other than openGym data.'), 'bad-response', r.status)
  return body
}

// A "left" signal sent as the page goes: sendBeacon outlives a closing tab, where fetch may not.
// Only the web app sends one, to its own origin with its session cookie. A beacon carries no
// Authorization header, so a paired phone's server could not tell whose it is, and the phone's own
// origin is Capacitor's asset server, which answers every path with index.html: the phones sent
// every "left" to https://localhost/api/activity. The api() call beside it reaches the server.
export function beacon(path, body) {
  if (MOBILE) return false
  try {
    if (typeof navigator === 'undefined' || typeof navigator.sendBeacon !== 'function') return false
    return !!navigator.sendBeacon(appBase().replace(/\/$/, '') + path, new Blob([JSON.stringify(body)], { type: 'application/json' }))
  } catch { return false }
}

/* ------------------------------------------------ photos and videos of custom exercises ------
   Two transports beside api(), for the one kind of body that is not JSON. Both go to the same
   base api() uses and carry the paired phone's Bearer token the same way (the server's CORS
   answer allows it for GET and PUT); both refuse to run on a phone without a server, like api(). */

const mediaUrl = path => (remoteBase ? remoteBase + path : appBase().replace(/\/$/, '') + path)
const mediaHeaders = remoteHeaders
const notPaired = () => failure(t('This phone is not connected to a server.'), 'not-paired', 0)
const timedOut = () => failure(t('The server did not answer in time.'), 'timeout')

/**
 * GET a file as a Blob (lib/media-sync.js fetchToStore, which checks its hash before keeping it).
 * An answer that announces more than `expectSize` (+1 KB) is refused before a byte is read, and
 * one that turns out longer is cut off: a login page or a proxy's error is never read into
 * memory. There is no total time limit — a video on a slow line takes what it takes — only an
 * idle one: no bytes for `idleMs` and the download counts as offline (code 'timeout').
 * Errors carry { status, code } like api()'s: the server's code on a refusal (media-missing).
 */
export async function apiBlob(path, { expectSize, idleMs = 30000, fetchImpl = globalThis.fetch } = {}) {
  if (MOBILE && !remoteBase) throw notPaired()
  const max = typeof expectSize === 'number' && expectSize >= 0 ? expectSize + 1024 : Infinity
  const ctl = typeof AbortController === 'function' ? new AbortController() : null
  let timer = null
  let idle = false
  // The stall is raced against every await, not left to the abort alone: a WebView whose reader
  // does not settle on abort would otherwise hang the download for good.
  let stalled = null
  const stall = new Promise((_, reject) => { stalled = reject })
  stall.catch(() => {})
  const arm = () => { clearTimeout(timer); timer = setTimeout(() => { idle = true; ctl?.abort(); stalled(timedOut()) }, idleMs) }
  const tooBig = status => failure('HTTP ' + status, 'too-large', status)
  // What loses the race may still reject afterwards, with nobody left listening.
  const orStall = p => { p.catch(() => {}); return Promise.race([p, stall]) }
  arm()
  try {
    const url = mediaUrl(path)
    const init = { headers: mediaHeaders(), cache: 'no-store', ...(ctl ? { signal: ctl.signal } : {}) }
    const selected = await orStall(certificateRevision(url))
    const r = await orStall(selected
      ? identityFetch(url, init, { revision: selected, activity: arm, max, download: true })
      : fetchImpl(url, init))
    if (!r.ok) {
      let body = null
      try { body = await r.json() } catch { /* not JSON: a proxy's page */ }
      throw Object.assign(new Error(refusal(r.status, body)), { status: r.status, code: (body && body.code) || 'http', data: body || {} })
    }
    const announced = Number(r.headers?.get?.('content-length'))
    if (Number.isFinite(announced) && announced > max) { ctl?.abort(); throw tooBig(r.status) }
    // The native path already assembled a bounded Blob. Reading it back into
    // JavaScript chunks would hold a second copy of the entire video.
    const reader = !selected && r.body && typeof r.body.getReader === 'function' ? r.body.getReader() : null
    if (!reader) {
      const b = await orStall(r.blob())
      if (b.size > max) throw tooBig(r.status)
      return b
    }
    const parts = []
    let n = 0
    for (;;) {
      arm()
      const { done, value } = await orStall(reader.read())
      if (done) break
      n += value.length
      if (n > max) { ctl?.abort(); throw tooBig(r.status) }
      parts.push(value)
    }
    return new Blob(parts)
  } catch (e) {
    if (idle) throw timedOut()
    throw e
  } finally { clearTimeout(timer) }
}

function uploadAnswer(status, text, retryAfter) {
  let body = null
  try { body = JSON.parse(text) } catch { /* not JSON */ }
  if (body && typeof body !== 'object') body = null
  if (status >= 200 && status < 300) {
    if (body) return body
    throw failure(t('The server answered with something other than openGym data.'), 'bad-response', status)
  }
  if (status === 413 && !body) throw failure('HTTP 413', 'proxy-too-large', 413)
  const e = Object.assign(new Error(refusal(status, body)), { status, code: (body && body.code) || 'http', data: body || {} })
  if (status === 429) {
    const header = Number(retryAfter)
    e.retryAfter = Number(body && body.retryAfter) || (Number.isFinite(header) && header > 0 ? header : 60)
  }
  throw e
}

/**
 * PUT a file (XMLHttpRequest or the selected native identity). `mime` is the type the
 * MediaRef records, sent explicitly — a Blob read back from a phone's file carries whatever the
 * local server guessed. Resolves with the server's JSON answer. Rejects with { status, code }:
 * the server's own code on a refusal, plus `retryAfter` on a 429; 'proxy-too-large' for a 413
 * that is not the API's JSON (nginx's client_max_body_size, Cloudflare's 100 MB); 'timeout' after
 * `idleMs` without progress; no status at all when the network failed.
 */
export async function apiUpload(path, blob, mime, { onProgress, idleMs = 60000, XHR = globalThis.XMLHttpRequest, headers = null } = {}) {
  if (MOBILE && !remoteBase) return Promise.reject(notPaired())
  const url = mediaUrl(path)
  const auth = mediaHeaders()
  const base = remoteBase
  const token = remoteToken
  const selected = await certificateWithin(url, idleMs)
  if (remoteBase !== base || remoteToken !== token) throw failure('aborted', 'network')
  if (selected) {
    const ctl = new AbortController()
    // The last native progress event can arrive before the HTTP response.
    let reported = -1
    const progress = bytes => {
      if (bytes <= reported) return
      reported = bytes
      onProgress?.(bytes, blob.size)
    }
    let timer
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => ctl.abort(), idleMs) }
    arm()
    try {
      const r = await identityFetch(url, {
        method: 'PUT', body: blob, headers: { 'Content-Type': mime, ...auth, ...headers }, signal: ctl.signal,
      }, { revision: selected, activity: arm, progress })
      const answer = uploadAnswer(r.status, await r.text(), r.headers.get('Retry-After'))
      progress(blob.size)
      return answer
    } catch (error) {
      if (ctl.signal.aborted) throw timedOut()
      throw error
    } finally { clearTimeout(timer) }
  }
  return new Promise((resolve, reject) => {
    const xhr = new XHR()
    let timer = null
    let idle = false
    const arm = () => { clearTimeout(timer); timer = setTimeout(() => { idle = true; xhr.abort() }, idleMs) }
    xhr.open('PUT', url)
    xhr.setRequestHeader('Content-Type', mime)
    for (const [k, v] of Object.entries(auth)) xhr.setRequestHeader(k, v)
    // The account the upload is meant for (GHSA-699c-6p5r-q574), and anything else the caller adds.
    if (headers) for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v)
    if (xhr.upload) xhr.upload.onprogress = e => { arm(); if (onProgress && e.lengthComputable) onProgress(e.loaded, e.total) }
    xhr.onprogress = arm
    xhr.onload = () => {
      clearTimeout(timer)
      try { resolve(uploadAnswer(xhr.status, xhr.responseText, xhr.getResponseHeader?.('Retry-After'))) }
      catch (error) { reject(error) }
    }
    xhr.onerror = () => { clearTimeout(timer); reject(Object.assign(new Error('network'), { code: 'network' })) }
    xhr.onabort = () => { clearTimeout(timer); reject(idle ? timedOut() : Object.assign(new Error('aborted'), { code: 'network' })) }
    arm()
    xhr.send(blob)
  })
}

// "Failed to fetch" is all the WebView says when pairing never got an answer (#329), and it says
// the same for a wrong address and for a reverse proxy that answered the CORS preflight itself
// without letting the app's origin in (a Traefik `headers` middleware with an allow-list, which
// never passes the OPTIONS on to openGym). A no-cors request needs no preflight and tells the two
// apart: it settles when the server is there at all. Its answer cannot be read, nor needs to be.
const PROBE_MS = 5000
const hostOfBase = base => {
  try { const u = new URL(base); return u.host + u.pathname.replace(/\/$/, '') } catch { return base || '' }
}
// What /api/health says when it can be read (the app's native fetch reads it past CORS):
// 'opengym', 'front' when something in front of openGym answered in its place (a redirect, a
// 401/403 or an HTML page: an SSO login, forward-auth, a proxy rule), 'other' for an answer that
// is just not openGym's (another app's JSON, a proxy's plain "404 page not found"), and null
// when nothing readable came back.
async function healthAnswer(base, ms) {
  const ctl = typeof AbortController === 'function' ? new AbortController() : null
  let timer = null
  try {
    const res = await Promise.race([
      nativeFetch(base + '/api/health', { method: 'GET', headers: { Accept: 'application/json' }, ...(ctl ? { signal: ctl.signal } : {}) }),
      new Promise((_, reject) => { timer = setTimeout(() => { if (ctl) ctl.abort(); reject(new Error('timeout')) }, ms) }),
    ])
    const text = await res.text()
    let body = null
    try { body = JSON.parse(text) } catch { body = null }
    if (res.ok && body && typeof body === 'object' && body.ok === true) return 'opengym'
    const type = (res.headers && typeof res.headers.get === 'function' && res.headers.get('content-type')) || ''
    const html = /html/i.test(type) || /^\s*</.test(text || '')
    if ((res.status >= 300 && res.status < 400) || res.status === 401 || res.status === 403 || res.status === 407 || html) return 'front'
    return 'other'
  } catch {
    return null
  } finally { clearTimeout(timer) }
}
/** The Android app's own error for a server it cannot reach, in the system's words. */
async function nativeWhy(base, ms) {
  let timer = null
  try {
    await Promise.race([
      nativeFetch(base + '/api/health', { method: 'GET', headers: { Accept: 'application/json' } }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms) }),
    ])
    return ''
  } catch (e) {
    const tls = nativeTlsFailure(e)
    if (tls) throw tls
    return String(e?.message || e || '').replace(/\s+/g, ' ').trim().slice(0, 200)
  } finally { clearTimeout(timer) }
}
export async function testClientCertificate(base) {
  const health = await request(base + '/api/health', { headers: accessFor(base) }, PROBE_MS)
  if (health.ok !== true) throw failure(t('That address answers, but it isn’t an openGym server. Check the URL.'), 'not-opengym')
}

async function whyUnreachable(base, ms) {
  if (await certificateWithin(base, ms)) return failure(t('The server cannot be reached'), 'unreachable')
  let reached = false
  const ctl = typeof AbortController === 'function' ? new AbortController() : null
  let timer = null
  try {
    await Promise.race([
      fetch(base + '/api/health', { mode: 'no-cors', cache: 'no-store', ...(ctl ? { signal: ctl.signal } : {}) }),
      new Promise((_, reject) => { timer = setTimeout(() => { if (ctl) ctl.abort(); reject(new Error('timeout')) }, ms) }),
    ])
    reached = true
  } catch { /* not reachable either */ }
  finally { clearTimeout(timer) }
  // The no-cors probe can take several seconds. A new selection also rules out
  // the ordinary native probes below and the suggestion to switch to HTTP.
  const android = !reached && await inAndroidApp()
  if (await certificateWithin(base, ms)) return failure(t('The server cannot be reached'), 'unreachable')
  // Something answered. Whether it is openGym needs a readable answer: in the app the native
  // fetch reads /api/health past CORS. A login page or a proxy rule answering in openGym's place
  // is not a wrong address, and a page that is simply not openGym's is (#329). No readable
  // answer at all leaves the CORS explanation.
  const answer = reached ? await healthAnswer(base, ms) : null
  if (answer === 'front') {
    return failure(t('That address answers, but a login page or proxy rule replied instead of openGym. Let /api/ through to openGym unchanged. See “Phone app and CORS” in docs/SELF_HOSTING.md.'), 'proxy-answered')
  }
  if (answer === 'other') {
    return failure(t('That address answers, but it isn’t an openGym server. Check the URL.'), 'not-opengym')
  }
  if (reached) {
    const origin = globalThis.location?.origin || 'https://localhost'
    return failure(t('Your server was reached, but it refused the app’s request (CORS). If a reverse proxy such as Traefik adds CORS headers, let requests from {0} through to openGym unchanged. See “Phone app and CORS” in docs/SELF_HOSTING.md.', origin), 'cors')
  }
  // What the app's own network stack said (#870): "Unable to resolve host", "Trust anchor for
  // certification path not found", "Failed to connect to /192.168.1.5:443". The WebView only ever
  // says "Failed to fetch", so without this a phone that cannot reach a server its browser opens
  // (another DNS, a VPN the app is not in, a certificate store of the browser's own) cannot say why.
  const detail = android ? await nativeWhy(base, ms) : ''
  const said = msg => failure(detail ? `${msg} (${detail})` : msg, 'unreachable')
  // An address typed without a scheme is tried as https://. A home server on plain http gives
  // that try nothing to talk to, while the phone's browser, which tries http, opens it (#428).
  let u = null
  try { u = new URL(base) } catch { /* said as it is below */ }
  if (u && u.protocol === 'https:' && looksLocal(u.hostname)) {
    return said(t('Could not reach {0} over https://. If your server runs on plain http (common at home), type http://{0} instead.', hostOfBase(base)))
  }
  return said(t('Could not reach {0}. Check the address and that this phone can reach it.', hostOfBase(base)))
}

// An address that only makes sense on a home network: a private or link-local IP, a name
// without a dot ("nas"), or a LAN-only suffix (.local, .lan, .home.arpa, .internal). Those are
// where a server most often runs on plain http, so an https:// try that got nowhere is worth a
// hint about http:// (#428). A public name gets the plain "could not reach" instead.
export function looksLocal(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (!h) return false
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h)
  if (v4) {
    const a = +v4[1], b = +v4[2]
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127)
  }
  if (h.includes(':')) return h === '::1' || /^f[cd]/.test(h) || /^fe[89ab]/.test(h)
  return !h.includes('.') || /\.(local|lan|home|home\.arpa|internal|localdomain)$/.test(h)
}

// Bootstraps the connection itself: the base isn't configured yet (that's what this call decides),
// so it talks straight to the server the user typed in, no Authorization header. A Cloudflare
// Access token goes along when it was entered for that server: without it Access never lets
// the code through, and to any other server it would be handed to a stranger.
export async function pairRedeem(serverBase, code, { probeMs = PROBE_MS } = {}) {
  let data
  try {
    data = await request(serverBase + '/api/pair/redeem', {
      method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, accessFor(serverBase)), body: JSON.stringify({ code })
    }, TIMEOUT_GET_MS)
  } catch (e) {
    // A wrong, spent or expired code is the one refusal a person can fix, and the server says it
    // in English only ('invalid or expired code'), so it is said here in the UI language.
    if (e && e.status === 400) throw failure(t('That code didn’t work. Codes last 5 minutes and work once, so grab a fresh one.'), 'pair-invalid', 400)
    // The server answered (any status) or did not answer in time: that error says it already.
    if (e && (e.status != null || e.code)) throw e
    throw await whyUnreachable(serverBase, probeMs)
  }
  // Anything that is not a pairing would be saved as one — and the phone would then send every
  // change to a server that never gave it a token.
  if (!data.token || !data.user) throw failure(t('The server answered with something other than openGym data.'), 'bad-response', 200)
  return data
}

// The phone app's provider sign-in (lib/oidc-app.js): the one-time code from opengym://oidc and
// the verifier only this app holds, traded for the same token a pairing gives. Straight to the
// server typed in, like pairRedeem.
export async function oidcRedeem(serverBase, code, verifier) {
  const data = await request(serverBase + '/api/oidc/app/redeem', {
    method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, accessFor(serverBase)), body: JSON.stringify({ code, verifier })
  }, TIMEOUT_GET_MS)
  if (!data.token || !data.user) throw failure(t('The server answered with something other than openGym data.'), 'bad-response', 200)
  return data
}

// What a server offers before this phone is connected to it (the provider button on the
// connect sheet). null when it cannot be read: the pairing code still works then.
export async function serverConfig(serverBase) {
  try { return await request(serverBase + '/api/config', { headers: accessFor(serverBase) }, 8000) }
  catch { return null }
}

const bufToB64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const b64uToBuf = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)).buffer

function toCreationOptions(o) {
  o.challenge = b64uToBuf(o.challenge)
  o.user.id = b64uToBuf(o.user.id)
  ;(o.excludeCredentials || []).forEach(c => { c.id = b64uToBuf(c.id) })
  return o
}
function toRequestOptions(o) {
  o.challenge = b64uToBuf(o.challenge)
  ;(o.allowCredentials || []).forEach(c => { c.id = b64uToBuf(c.id) })
  return o
}
function credToJSON(cred) {
  const r = cred.response
  const out = {
    id: cred.id, rawId: bufToB64u(cred.rawId), type: cred.type,
    clientExtensionResults: cred.getClientExtensionResults ? cred.getClientExtensionResults() : {},
    authenticatorAttachment: cred.authenticatorAttachment || null,
    response: { clientDataJSON: bufToB64u(r.clientDataJSON) }
  }
  if (r.attestationObject) {
    out.response.attestationObject = bufToB64u(r.attestationObject)
    out.response.transports = r.getTransports ? r.getTransports() : ['internal']
  }
  if (r.authenticatorData) {
    out.response.authenticatorData = bufToB64u(r.authenticatorData)
    out.response.signature = bufToB64u(r.signature)
    out.response.userHandle = r.userHandle ? bufToB64u(r.userHandle) : null
  }
  return out
}
// A passkey sign-in or sign-up the server refused, in the UI language. The routes send a stable
// `code` beside their English message; an answer without one (an older server, a verify error)
// is shown as it came.
export function passkeyError(e, fallback) {
  switch (e?.data?.code) {
    case 'invite': return t('That invite code is not valid.')
    case 'unknown-credential': return t('This server doesn’t know that passkey. Make a profile first.')
    case 'disabled': return t('This account has been disabled.')
    case 'challenge-expired': return t('That took a little too long. Give it another go.')
    case 'origin-mismatch': return refusal(e.status, e.data)
  }
  return e?.message || fallback
}
export async function passkeyRegister(name, code) {
  const { cid, options } = await api('/api/register/options', { method: 'POST', body: JSON.stringify({ name, code: code || '' }) })
  const cred = await navigator.credentials.create({ publicKey: toCreationOptions(options) })
  const res = await api('/api/register/verify', { method: 'POST', body: JSON.stringify({ cid, credential: credToJSON(cred) }) })
  return res.user
}
// One passkey ceremony, not yet sent anywhere: /api/login/verify turns it into a sign-in, and
// the account routes take it as proof that the owner is here (#118, #95). `signal` calls the
// prompt off — a sheet that asked for it and was closed meanwhile (components/PasswordAuth.jsx,
// ProveOwner) — which then rejects with an AbortError.
export async function passkeyAssertion({ signal } = {}) {
  const { cid, options } = await api('/api/login/options', { method: 'POST', body: '{}' })
  const cred = await navigator.credentials.get({ publicKey: toRequestOptions(options), ...(signal ? { signal } : {}) })
  return { cid, credential: credToJSON(cred) }
}
export async function passkeyLogin() {
  const res = await api('/api/login/verify', { method: 'POST', body: JSON.stringify(await passkeyAssertion()) })
  return res.user
}
// A creation ceremony on options the server has already handed out: another passkey for a
// signed-in profile, or one made with a code from another device (#95, components/Passkeys.jsx).
// The options come in an earlier step so the prompt opens straight from the tap that asks for it.
// They are copied first — the conversion writes buffers into them, and a prompt dismissed by
// mistake is tried again with the same ones.
export async function createPasskey(options) {
  const cred = await navigator.credentials.create({ publicKey: toCreationOptions(JSON.parse(JSON.stringify(options))) })
  return credToJSON(cred)
}

// Name-and-password sign-in, on an instance that offers it (config.password_login). Each of
// these answers with the same session cookie a passkey sign-in sets, so callers treat the user
// they return exactly alike.
const post = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body) })
// `name` is whatever was typed in "Name or e-mail": it goes in the original `name` field, which
// the server matches against the profile's sign-in e-mail when it holds an "@" and against the
// name otherwise — so the app and a server a version apart still understand each other.
export async function passwordLogin(name, password) {
  return (await post('/api/login/password', { name, password })).user
}
// `email` is optional, and sent only when there is one: a server from before the field would
// otherwise ignore it without a word, which is the same thing.
export async function passwordRegister(name, password, code, email) {
  return (await post('/api/register/password', { name, password, code: code || '', ...(email ? { email } : {}) })).user
}
export async function passwordResetRedeem(name, code, next) {
  return (await post('/api/login/password-reset', { name, code, next })).user
}
