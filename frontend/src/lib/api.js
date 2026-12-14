// Backend + WebAuthn helpers (ported from the vanilla app).
import { t } from './i18n-core.ts'
import { MOBILE } from './mobile.js'
import { appBase } from './app-base.js'
import { nativeFetch, inAndroidApp } from './capacitor-fetch.js'
import { chooseClientCertificate, clientCertificateStatus, clientCertificateConnectionError } from './client-certificate.ts'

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
// same-origin cookies, so the paired base and bearer stay empty and api() behaves as before.
let remote = { base: '', token: null, pairingId: '' }
export function setRemoteAuth(base, token, pairingId = '') {
  const next = { base: base || '', token: token || null, pairingId }
  if (next.base === remote.base && next.token === remote.token && pairingId === remote.pairingId) return
  // A different pairing must prove its optional route again. Token renewal within an
  // identified pairing keeps its route but still invalidates any old-Bearer retries.
  if (!pairingId || pairingId !== remote.pairingId || next.base !== remote.base) {
    for (const [origin, route] of viaNative) if (route.optional) viaNative.delete(origin)
  }
  remote = next
}
// A Cloudflare Access service token (lib/cf-access.js): sent only to the origin it was entered
// for, never on a same-origin request, where the browser's own Access session cookie already
// does the job, and never to a server that merely happens to be paired or typed in.
let accessHeaders = {}
let accessOrigin = ''
export function setAccessHeaders(h, origin) { accessHeaders = Object.assign({}, h); accessOrigin = origin || '' }
export const accessHeadersActive = () => !!accessOrigin && Object.keys(accessHeaders).length > 0
const originOf = base => { try { return new URL(base).origin } catch { return '' } }
const accessFor = base => (base && accessOrigin && originOf(base) === accessOrigin ? accessHeaders : {})
const remoteHeaders = ({ base, token } = remote) => Object.assign({}, accessFor(base), token ? { Authorization: 'Bearer ' + token } : {})
// The paired server and what a request to it carries (the token, an Access service token for that
// origin), for the phone's background check (lib/nudge-check.js), which runs with no WebView and
// so has to be handed them. null when this is not a paired phone.
export const remoteAuth = () => (remote.base && remote.token ? { base: remote.base, headers: remoteHeaders(), ...(remote.pairingId ? { pairingId: remote.pairingId } : {}) } : null)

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
  const pairing = remote
  // A phone with no server to talk to: local mode, or a pairing that is gone. There is no
  // relative URL to fall back on here — the WebView's own origin is Capacitor's local asset
  // server, which answers ANY path, PUT included, with index.html and a 200, so a push "landed"
  // there and the change was marked as synced while the server never saw it. status 0, not
  // undefined: this is not "offline", and the store must not show it as such.
  if (MOBILE && !pairing.base) throw failure(t('This phone is not connected to a server.'), 'not-paired', 0)
  const headers = Object.assign({ 'Content-Type': 'application/json' }, init.headers, remoteHeaders(pairing))
  // A paired phone has an absolute base of its own; everyone else is relative to where the app
  // is served, so a subpath deployment reaches its own API instead of the proxy's root.
  const url = pairing.base ? pairing.base + path : appBase().replace(/\/$/, '') + path
  const ms = timeout != null ? timeout : (init.method || 'GET').toUpperCase() === 'GET' ? TIMEOUT_GET_MS : TIMEOUT_MS
  return request(url, { ...init, headers }, ms, (url, init) => transport(url, init, { pairing }))
}

// One exchange, bounded by `ms`. No status on the timeout, like a fetch that failed outright: to
// the store both mean the server could not be reached, and the device says it is offline instead
// of waiting forever.
async function request(url, init, ms, send = transport) {
  const ctl = typeof AbortController === 'function' ? new AbortController() : null
  let timer = null
  const expired = new Promise((_, reject) => {
    if (ms > 0) timer = setTimeout(() => { if (ctl) ctl.abort(); reject(failure(t('The server did not answer in time.'), 'timeout')) }, ms)
  })
  const answer = exchange(url, ctl ? Object.assign({}, init, { signal: ctl.signal }) : init, send)
  answer.catch(() => {})   // it may still settle after the timeout has answered; nobody is listening then
  try { return await Promise.race([answer, expired]) }
  finally { clearTimeout(timer) }
}

// Servers the Android WebView could not reach and the app's own network stack could (#870):
// requests to them go the native way for the rest of the run. The WebView is a browser with rules
// of its own: newer ones keep a page from reaching addresses on the home network, and a private
// CA or plain http can be refused there while the app itself, under its network security config,
// talks to the same server fine. Retry only safe reads. A lost response cannot tell us
// whether a write landed, and the native stack cannot present a WebView client certificate.
const viaNative = new Map()
export const _viaNativeForTests = viaNative
function forgetCertificateFreeRoute(origin) {
  if (viaNative.get(origin)?.optional) viaNative.delete(origin)
}
// If the bridge cannot confirm its state, use the WebView and fail closed on a fallback.
const certificatePolicy = async url => {
  const policy = await clientCertificateStatus(url).catch(() => ({ configured: true }))
  const origin = originOf(url)
  if (policy.configured) forgetCertificateFreeRoute(origin)
  // A challenged server can still be tried natively after an explicit certificate-free
  // pairing choice or a safe read. A refusal invalidates this route.
  if (policy.challenged && !policy.configured && viaNative.get(origin)?.optional) {
    return { ...policy, challenged: false, problem: undefined }
  }
  return policy
}
const webViewOnly = policy => policy.configured || policy.challenged

function sameOriginRedirect(response, url, origin) {
  if (![307, 308].includes(response.status)) return null
  const location = response.headers.get('Location')
  if (!location) return null
  try {
    const target = new URL(location, url)
    return ['https:', 'http:'].includes(target.protocol) && target.origin === origin && !target.username && !target.password ? target : null
  } catch { return null }
}

async function nativeCertificateRefused(response) {
  if ([495, 496].includes(response.status)) return true
  if (response.status !== 400) return false
  // Nginx can expose the client-certificate refusal as its default HTTP 400 page.
  const body = await (response.clone?.() ?? response).text().catch(() => '')
  return /No required SSL certificate was sent|The SSL certificate error/i.test(body)
}

async function transport(url, opts, { redemption = '', refresh = false, pairing = null, resolved } = {}) {
  const { gzip, ...init } = opts || {}
  const pairingUnchanged = () => !pairing || pairing === remote
  const origin = /^https?:\/\//i.test(url) ? originOf(url) : ''
  const android = !!origin && await inAndroidApp()
  const androidRedemption = redemption && android
  const stopRedirects = android && !!(pairing?.base || redemption)
  const nativeRedemption = androidRedemption && await nativeRedemptionRoute(redemption, init.signal, refresh)
  const policy = await certificatePolicy(origin)
  if (init.signal?.aborted || !pairingUnchanged()) throw new DOMException('Aborted', 'AbortError')
  const sendNative = async () => {
    const route = viaNative.get(origin)
    const expire = () => { if (route && viaNative.get(origin) === route) viaNative.delete(origin) }
    let response
    try {
      response = await nativeFetch(url, stopRedirects ? { ...init, redirect: 'error' } : init)
    } catch (error) {
      // The TLS stack can report a proxy's new client-certificate requirement as a connection
      // failure. Recheck on the next request and let this attempt end with the actual error.
      if (error?.name !== 'AbortError') expire()
      throw error
    }
    if (android && await nativeCertificateRefused(response)) {
      expire()
      throw clientCertificateConnectionError()
    }
    return response
  }
  // A native probe protects the one-time POST from a lost CORS response. Only a
  // failed WebView read justifies switching ordinary sync away from WebView gzip.
  const route = viaNative.get(origin)
  if (origin && (androidRedemption ? nativeRedemption : route && !route.discovery) && !webViewOnly(policy)) {
    if (androidRedemption) url = nativeRedemption + url.slice(redemption.length)
    const response = await sendNative()
    if (androidRedemption && response.ok) resolved?.(nativeRedemption)
    return response
  }
  const request = gzip && !pairing?.skipGzip ? await gzipInit(init) : init
  try {
    if (init.signal?.aborted || !pairingUnchanged()) throw new DOMException('Aborted', 'AbortError')
    return await fetch(url, webViewOnly(policy) || stopRedirects ? { ...request, redirect: 'error' } : request)
  } catch (e) {
    if (!origin || e?.name === 'AbortError' || init.signal?.aborted || !pairingUnchanged()) throw e
    // A proxy can allow JSON but reject Content-Encoding on the CORS preflight. Fetch
    // cannot tell us whether the PUT landed. Only change the next push for this pairing.
    if (android && pairing && gzip && e instanceof TypeError && navigator.onLine !== false) {
      pairing.skipGzip = request.headers?.['Content-Encoding'] === 'gzip'
    }
    const current = await certificatePolicy(origin)
    // The WebView can submit a one-time code and then lose the response to CORS.
    if (androidRedemption) throw current.problem ? clientCertificateConnectionError(current.problem) : e
    if (webViewOnly(policy) || webViewOnly(current)) {
      // Reconfirm an optional challenge on the first paired read after a process restart.
      const pairedRead = (init.method || 'GET').toUpperCase() === 'GET' &&
        pairing?.token && originOf(pairing.base) === origin && pairingUnchanged()
      const confirmed = android && pairedRead && !policy.configured && !current.configured &&
        await confirmPairingWithoutCertificate(pairing.base, init.signal, { pairing }).catch(() => false)
      if (!confirmed || webViewOnly(await certificatePolicy(origin)) || !pairingUnchanged()) {
        // Fetch reports network loss, refused redirects and some TLS failures the same way.
        throw current.problem ? clientCertificateConnectionError(current.problem) : e
      }
    }
    const method = (init.method || 'GET').toUpperCase()
    if (!android || !['GET', 'HEAD', 'OPTIONS'].includes(method) || init.signal?.aborted || !pairingUnchanged()) throw e
    let r
    try {
      r = await sendNative()
    } catch (retryError) {
      if (retryError?.code === 'client-certificate') throw retryError
      throw e   // unreachable both ways: the WebView's error explains it
    }
    if (pairingUnchanged() && viaNative.get(origin) === route) viaNative.set(origin, {})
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
const accessLogin = (value, base) => {
  try {
    const url = new URL(value, base)
    return ['https:', 'http:'].includes(url.protocol) &&
      (url.hostname.endsWith('.cloudflareaccess.com') || /\/cdn-cgi\/access\//i.test(url.pathname))
  } catch { return false }
}
export function cfAccessRefusal(r, body) {
  const url = String((r && r.url) || '')
  if (accessLogin(url)) return true
  const location = header(r, 'Location')
  if (location && [301, 302, 303, 307, 308].includes(r?.status) && accessLogin(location, url || undefined)) return true
  if (!r || (r.status !== 401 && r.status !== 403)) return false
  if (body && typeof body.error === 'string') return false   // openGym's own refusal
  return !!(header(r, 'cf-ray') || header(r, 'cf-access-domain') || /cloudflareaccess/i.test(header(r, 'www-authenticate')))
}

// Every API route answers JSON. A 2xx HTML login page or the local app shell must
// never mark a pending sync as accepted.
async function exchange(url, init, send) {
  const r = await send(url, init)
  let data
  let parsed = true
  try { data = await r.json() } catch { parsed = false }
  const body = parsed && data && typeof data === 'object' ? data : null
  // Cloudflare Access at the edge, not openGym, said no (#1529): it was shown as a plain server
  // error, or as "not openGym" for its login page. Its own words say what to look at.
  if (cfAccessRefusal(r, body)) throw failure(t('Cloudflare Access refused the request'), 'cf-access', r.status)
  // An older pairing may still use the address before a proxy's mount redirect.
  // Offer to edit it without following the redirect or forwarding the bearer.
  if (MOBILE && [307, 308].includes(r.status) && (init.method || 'GET') === 'GET') {
    const target = sameOriginRedirect(r, url, originOf(url))
    const path = new URL(url).pathname
    const apiPath = path.match(/\/api\/.*$/)?.[0]
    if (apiPath && target?.pathname.endsWith(apiPath) && target.pathname !== path && !target.search && !target.hash) {
      throw failure('HTTP ' + r.status, 'mount-redirect', r.status)
    }
  }
  if (!body && !r.ok && [400, 495, 496].includes(r.status) && webViewOnly(await certificatePolicy(url))) {
    throw clientCertificateConnectionError()
  }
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

const mediaUrl = (path, pairing) => (pairing.base ? pairing.base + path : appBase().replace(/\/$/, '') + path)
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
  const pairing = remote
  if (MOBILE && !pairing.base) throw notPaired()
  const url = mediaUrl(path, pairing)
  const headers = remoteHeaders(pairing)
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
    const policy = await orStall(certificatePolicy(url))
    const stopRedirects = webViewOnly(policy) || (!!pairing.base && await orStall(inAndroidApp()))
    if (idle) throw timedOut()
    if (pairing !== remote) throw new DOMException('Aborted', 'AbortError')
    const r = await orStall(fetchImpl(url, { headers, cache: 'no-store', ...(ctl ? { signal: ctl.signal } : {}), ...(stopRedirects ? { redirect: 'error' } : {}) }))
    if (!r.ok) {
      let body = null
      try { body = await orStall(r.json()) } catch { if (idle) throw timedOut() /* otherwise a proxy's page */ }
      throw Object.assign(new Error(refusal(r.status, body)), { status: r.status, code: (body && body.code) || 'http', data: body || {} })
    }
    const announced = Number(r.headers?.get?.('content-length'))
    if (Number.isFinite(announced) && announced > max) { ctl?.abort(); throw tooBig(r.status) }
    const reader = r.body && typeof r.body.getReader === 'function' ? r.body.getReader() : null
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

// Fetch cannot report upload progress. Allow the API's default 100 MiB video cap to transfer
// at 10 KiB/s when a proxy buffers the upload, with a finite bound if Fetch never returns.
const PROTECTED_UPLOAD_MS = 3 * 60 * 60_000
const PROTECTED_UPLOAD_BYTES_PER_SECOND = 10 * 1024

/**
 * PUT a file (XMLHttpRequest for upload progress, or fetch to refuse redirects with mTLS). `mime` is the type the
 * MediaRef records, sent explicitly — a Blob read back from a phone's file carries whatever the
 * local server guessed. Resolves with the server's JSON answer. Rejects with { status, code }:
 * the server's own code on a refusal, plus `retryAfter` on a 429; 'proxy-too-large' for a 413
 * that is not the API's JSON (nginx's client_max_body_size, Cloudflare's 100 MB); 'timeout' after
 * `idleMs` without progress (with mTLS, while waiting for the bridge or reading the response);
 * no status at all when the network failed or `signal` canceled the upload.
 */
export async function apiUpload(path, blob, mime, { onProgress, idleMs = 60000, XHR = globalThis.XMLHttpRequest, headers = null, signal } = {}) {
  const pairing = remote
  if (MOBILE && !pairing.base) throw notPaired()
  const abortedUpload = () => failure('aborted', 'network')
  if (signal?.aborted) throw abortedUpload()
  const url = mediaUrl(path, pairing)
  const authHeaders = remoteHeaders(pairing)
  const ctl = new AbortController()
  let xhr = null
  let timer = null
  let abortError
  const interrupted = new Promise((_, reject) => {
    ctl.signal.addEventListener('abort', () => reject(abortError), { once: true })
  })
  const orAbort = promise => Promise.race([promise, interrupted])
  const abort = error => {
    if (ctl.signal.aborted) return
    abortError = error
    ctl.abort()
    xhr?.abort()
  }
  const cancel = () => abort(abortedUpload())
  const arm = (ms = idleMs) => {
    clearTimeout(timer)
    if (!ctl.signal.aborted) timer = setTimeout(() => abort(timedOut()), ms)
  }
  signal?.addEventListener('abort', cancel, { once: true })
  arm()
  try {
    const policy = await orAbort(certificatePolicy(url))
    const stopRedirects = webViewOnly(policy) || (!!pairing.base && await orAbort(inAndroidApp()))
    if (ctl.signal.aborted) throw abortError
    if (pairing !== remote) throw abortedUpload()
    if (stopRedirects) {
      // XHR follows redirects, including a downgrade to HTTP. fetch can refuse them before
      // sending the file again, and reports completion instead of per-byte upload progress.
      const transferMs = Math.ceil(blob.size * 1000 / PROTECTED_UPLOAD_BYTES_PER_SECOND)
      arm(Math.min(transferMs, PROTECTED_UPLOAD_MS) + idleMs)
      const requestHeaders = { 'Content-Type': mime, ...authHeaders, ...headers }
      try {
        const r = await orAbort(fetch(url, { method: 'PUT', headers: requestHeaders, body: blob, redirect: 'error', signal: ctl.signal }))
        arm()
        const text = await orAbort(r.text())
        if (ctl.signal.aborted) throw abortError
        const answer = uploadAnswer(r.status, text, r.headers.get('Retry-After'))
        onProgress?.(blob.size, blob.size)
        return answer
      } catch (e) {
        if (ctl.signal.aborted) throw abortError
        if (e instanceof TypeError) throw failure('network', 'network')
        throw e
      }
    }
    return await orAbort(new Promise((resolve, reject) => {
      xhr = new XHR()
      xhr.open('PUT', url)
      xhr.setRequestHeader('Content-Type', mime)
      for (const [k, v] of Object.entries(authHeaders)) xhr.setRequestHeader(k, v)
      // The account the upload is meant for (GHSA-699c-6p5r-q574), and anything else the caller adds.
      if (headers) for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v)
      if (xhr.upload) xhr.upload.onprogress = e => { arm(); if (onProgress && e.lengthComputable) onProgress(e.loaded, e.total) }
      xhr.onprogress = () => arm()
      xhr.onload = () => {
        try { resolve(uploadAnswer(xhr.status, xhr.responseText, xhr.getResponseHeader?.('Retry-After'))) }
        catch (e) { reject(e) }
      }
      xhr.onerror = () => reject(failure('network', 'network'))
      xhr.onabort = () => reject(abortError || abortedUpload())
      arm()
      xhr.send(blob)
    }))
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }
}

function uploadAnswer(status, text, retryAfter) {
  let body = null
  try { body = JSON.parse(text) } catch { /* not JSON: a proxy's page */ }
  if (body && typeof body !== 'object') body = null
  if (status >= 200 && status < 300) {
    if (body) return body
    throw failure(t('The server answered with something other than openGym data.'), 'bad-response', status)
  }
  if (status === 413 && !body) throw failure('HTTP 413', 'proxy-too-large', 413)
  const e = Object.assign(new Error(refusal(status, body)), { status, code: body?.code || 'http', data: body || {} })
  if (status === 429) {
    const seconds = Number(retryAfter)
    e.retryAfter = Number(body?.retryAfter) || (Number.isFinite(seconds) && seconds > 0 ? seconds : 60)
  }
  throw e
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
    const policy = await certificatePolicy(base)
    const url = base + '/api/health'
    const init = { method: 'GET', headers: { Accept: 'application/json' }, ...(ctl ? { signal: ctl.signal } : {}) }
    const res = await Promise.race([
      webViewOnly(policy) ? fetch(url, { ...init, redirect: 'error' }) : nativeFetch(url, init),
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
/** The Android app's own error for a server it cannot reach, in the system's words; '' elsewhere. */
async function nativeWhy(base, ms) {
  if (!(await inAndroidApp()) || webViewOnly(await certificatePolicy(base))) return ''
  let timer = null
  try {
    await Promise.race([
      nativeFetch(base + '/api/health', { method: 'GET', headers: { Accept: 'application/json' } }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms) }),
    ])
    return ''
  } catch (e) {
    return String(e?.message || e || '').replace(/\s+/g, ' ').trim().slice(0, 200)
  } finally { clearTimeout(timer) }
}
async function whyUnreachable(base, ms) {
  const policy = await certificatePolicy(base)
  if (webViewOnly(policy)) {
    if (policy.problem) return clientCertificateConnectionError(policy.problem)
    return failure(t('Could not reach {0}. Check the address and that this phone can reach it.', hostOfBase(base)), 'unreachable')
  }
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
  const detail = await nativeWhy(base, ms)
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
async function redeem(serverBase, path, body, refresh = false) {
  let base = serverBase
  const { token, user } = await request(serverBase + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...accessFor(serverBase) }, body: JSON.stringify(body),
  }, TIMEOUT_GET_MS, (url, init) => transport(url, init, { redemption: serverBase, refresh, resolved: value => { base = value } }))
  if (typeof token !== 'string' || !token || typeof user?.id !== 'string' || !user.id) {
    throw failure(t('The server answered with something other than openGym data.'), 'bad-response', 200)
  }
  // Only the checked same-origin health redirect can change where the phone sends this token.
  return base === serverBase ? { token, user } : { token, user, resolvedBase: base }
}

export async function pairRedeem(serverBase, code, { probeMs = PROBE_MS } = {}) {
  try {
    return await redeem(serverBase, '/api/pair/redeem', { code })
  } catch (e) {
    // A wrong, spent or expired code is the one refusal a person can fix, and the server says it
    // in English only ('invalid or expired code'), so it is said here in the UI language.
    if (e && e.status === 400) throw failure(t('That code didn’t work. Codes last 5 minutes and work once, so grab a fresh one.'), 'pair-invalid', 400)
    // The server answered (any status) or did not answer in time: that error says it already.
    if (e && (e.status != null || e.code)) throw e
    throw await whyUnreachable(serverBase, probeMs)
  }
}

// The phone app's provider sign-in (lib/oidc-app.js): the one-time code from opengym://oidc and
// the verifier only this app holds, traded for the same token a pairing gives. Straight to the
// server typed in, like pairRedeem.
export function oidcRedeem(serverBase, code, verifier) {
  return redeem(serverBase, '/api/oidc/app/redeem', { code, verifier }, true)
}

// What a server offers before this phone is connected to it (the provider button on the
// connect sheet). null when it cannot be read: the pairing code still works then.
export async function serverConfig(serverBase, { isolated = false } = {}) {
  const url = serverBase + '/api/config'
  const headers = accessFor(serverBase)
  const init = { headers, ...(Object.keys(headers).length ? { redirect: 'error' } : {}) }
  try {
    if (!isolated) return await request(url, init, 8000)
    const endpoint = new URL(url)
    const config = await request(endpoint.href, init, 8000, async (url, init) => {
      const response = await nativeFetch(url, { ...init, redirect: 'error' }, { nativeOnly: true })
      if (response.url !== url) throw new TypeError('Unexpected config response URL')
      return response
    })
    // A one-time OIDC code could be consumed before CORS hides the WebView response.
    // Remember the exact origin, subject to the certificate policy when sending the code.
    if (!viaNative.has(endpoint.origin)) viaNative.set(endpoint.origin, { discovery: true })
    return config
  } catch { return null }
}

function certificateHealthUrl(serverBase) {
  const url = new URL(serverBase)
  url.pathname = url.pathname.replace(/\/+$/, '') + '/api/health'
  url.search = ''
  url.hash = ''
  return url
}

export function probeClientCertificateHealth(serverBase, signal, { useAccess = false } = {}) {
  const url = certificateHealthUrl(serverBase)
  if (useAccess) forgetCertificateFreeRoute(url.origin)
  // Only pairing needs a readable openGym response through an Access gate. Credentials stay
  // scoped to this origin, and the WebView refuses redirects for both kinds of probe.
  const headers = useAccess ? accessFor(url.href) : {}
  return fetch(url.href, { redirect: 'error', cache: 'no-store', signal, ...(Object.keys(headers).length ? { headers } : {}) })
}

async function readCertificateFreeHealth(url, signal, { canonicalize = false, providerBase } = {}) {
  const request = {
    method: 'GET', redirect: 'error', signal,
    headers: { Accept: 'application/json', ...accessFor(url.href) },
  }
  const deadline = Date.now() + PROBE_MS
  const origin = url.origin
  for (let redirects = 0; redirects <= 5 && !signal?.aborted; redirects++) {
    const timeoutMs = redirects ? deadline - Date.now() : PROBE_MS
    if (timeoutMs <= 0) return false
    const response = await nativeFetch(url.href, request, { nativeOnly: true, timeoutMs })
    // Some proxies expose OIDC discovery but hide health. Recheck the exact discovery
    // endpoint within the same deadline, without following a redirect or sending a code.
    if (providerBase && !redirects && response.status === 404 && response.url === url.href) {
      const config = providerBase + '/api/config'
      const remaining = deadline - Date.now()
      if (remaining <= 0 || signal?.aborted) return false
      const r = await nativeFetch(config, request, { nativeOnly: true, timeoutMs: remaining })
      return r.ok && r.url === config && (await r.json())?.oidc && !signal?.aborted ? providerBase : false
    }
    if (response.ok) {
      const suffix = '/api/health'
      if (response.url !== url.href || !url.pathname.endsWith(suffix) || url.search || url.hash ||
          (await response.json())?.ok !== true || signal?.aborted) return false
      return url.origin + url.pathname.slice(0, -suffix.length).replace(/\/+$/, '')
    }
    const target = canonicalize && sameOriginRedirect(response, url.href, origin)
    if (!target) return false
    url = target
  }
  return false
}

async function nativeRedemptionRoute(base, signal, refresh) {
  try {
    const url = certificateHealthUrl(base)
    if (url.username || url.password) return false
    if (url.protocol === 'http:') {
      return await readCertificateFreeHealth(url, signal, { canonicalize: true }).catch(() => false) ||
        (viaNative.has(url.origin) && base)
    }
    if (url.protocol !== 'https:') return false
    const status = await clientCertificateStatus(url.href)
    if (signal?.aborted || status.configured !== false) return false
    // On return from the system browser, recheck an authorized origin because TLS policy
    // could have changed since discovery and the WebView may not have seen a challenge yet.
    if (refresh && status.authorized) {
      const known = viaNative.get(url.origin)
      if (!status.challenged && known && !known.optional) {
        const pairing = remote
        const checked = await readCertificateFreeHealth(url, signal, { canonicalize: true, providerBase: base })
        return pairing === remote && viaNative.get(url.origin) === known && checked
      }
      if (!await confirmPairingWithoutCertificate(base, signal, { refresh: true, canonicalize: true })) return false
    }
    const route = viaNative.get(url.origin)
    if (route?.optional && route.from === base) return route.base
    if (status.challenged) return false
    return await readCertificateFreeHealth(url, signal, { canonicalize: true }).catch(() => false) ||
      (!!route && base)
  } catch { return false }
}

export async function confirmPairingWithoutCertificate(serverBase, signal, { refresh = false, pairing = remote, canonicalize = false } = {}) {
  const url = certificateHealthUrl(serverBase)
  if (url.protocol !== 'https:' || url.username || url.password) return false
  const status = await clientCertificateStatus(url.href)
  if (signal?.aborted || pairing !== remote || status.configured !== false || !status.authorized || (!refresh && !status.challenged)) return false
  // A fresh preflight must not fall through to a previously confirmed optional route.
  if (refresh) forgetCertificateFreeRoute(url.origin)
  // Native HTTP never supplies the alias, and this read carries no pairing code or bearer.
  const base = await readCertificateFreeHealth(url, signal, { canonicalize })
  if (!base || pairing !== remote) return false
  viaNative.set(url.origin, { optional: true, from: serverBase, base })
  return true
}

export function selectClientCertificate(serverBase, options) {
  return chooseClientCertificate(serverBase, signal => probeClientCertificateHealth(serverBase, signal), options)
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
