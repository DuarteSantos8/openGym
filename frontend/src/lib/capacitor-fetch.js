// A fetch for the phone that does not go through the WebView.
//
// The Coach's HTTP adapters take an injectable `fetch`. In the native app the WebView's origin
// is capacitor://localhost, and a provider that has no CORS story for that origin would refuse
// the preflight before a single byte of the request went out. CapacitorHttp.request() makes
// the call from native code instead, where CORS does not exist.
//
// Deliberately an explicit shim rather than the `plugins.CapacitorHttp.enabled` switch: that
// flag replaces window.fetch for the whole app, which would silently reroute every api() call
// a paired phone makes to its own server as well. Paired requests opt in only without a client certificate.
//
// Only the subset the adapters use is implemented: method, headers, a JSON body, an abort
// signal, and a response with ok/status/text()/json().
import { logRequest } from './net-log.js'

const USER_AGENT = 'openGym/' + (typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev') + ' (+https://opengym.ch)'

export async function nativeFetch(url, init = {}, { nativeOnly = false, timeoutMs } = {}) {
  let cap = null
  try { cap = await import('@capacitor/core') } catch { /* not a Capacitor build */ }
  if (!cap?.Capacitor?.isNativePlatform()) {
    if (nativeOnly) throw new Error('Native HTTP is unavailable')
    return fetch(url, init)
  }
  // Past the WebView, so the page's own wrappers never see it: Settings → Network log (lib/net-log.js).
  logRequest(url, { method: init.method || 'GET', via: 'native' })

  const headers = { ...(init.headers || {}) }
  // Without one Android sends "Dalvik/2.1.0 ...", which Ollama Cloud's edge refuses with a 403 (#1948).
  if (!Object.keys(headers).some(k => k.toLowerCase() === 'user-agent')) headers['User-Agent'] = USER_AGENT
  let data = init.body
  if (typeof data === 'string') { try { data = JSON.parse(data) } catch { /* send as-is */ } }

  const readTimeout = timeoutMs ?? 40 * 60000
  // Capacitor iOS maps connectTimeout to URLRequest.timeoutInterval and ignores readTimeout
  // whenever both are present. Give that single timer the full transport budget; Android keeps
  // the two phases separate and can still fail a dead connection quickly.
  const connectTimeout = timeoutMs ?? (cap.Capacitor.getPlatform() === 'ios' ? readTimeout : 30000)
  if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  const request = cap.CapacitorHttp.request({
    url, method: init.method || 'GET', headers, data,
    ...(init.redirect === 'error' ? { disableRedirects: true } : {}),
    // The read timeout is not the job timeout: that is the AbortSignal's job (see abortOf),
    // and coach-local.js derives it from the provider. This only has to be longer than any
    // job may legitimately run, so a local model on a laptop is never cut off by the transport.
    responseType: 'text', connectTimeout, readTimeout
  })
  const res = init.signal ? await Promise.race([request, abortOf(init.signal)]) : await request
  const text = typeof res.data === 'string' ? res.data : res.data == null ? '' : JSON.stringify(res.data)
  // Headers and the final URL as well: lib/api.js tells a Cloudflare Access refusal by them (#1529).
  const hdrs = {}
  for (const [k, v] of Object.entries(res.headers || {})) hdrs[k.toLowerCase()] = String(v)
  return {
    ok: res.status >= 200 && res.status < 300,
    status: res.status,
    url: res.url || url,
    headers: { get: k => (hdrs[String(k).toLowerCase()] ?? null) },
    text: async () => text,
    json: async () => JSON.parse(text)
  }
}

function abortOf(signal) {
  return new Promise((_, reject) => {
    const err = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
    if (signal.aborted) return err()
    signal.addEventListener('abort', err, { once: true })
  })
}

/** Whether this is the Android app, where the WebView and the app's own network stack differ. */
export async function inAndroidApp() {
  try {
    const cap = await import('@capacitor/core')
    return !!(cap?.Capacitor?.isNativePlatform?.() && cap.Capacitor.getPlatform() === 'android')
  } catch { return false }
}
