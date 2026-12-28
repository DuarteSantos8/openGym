// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'

const bridge = vi.hoisted(() => ({
  status: vi.fn(), request: vi.fn(), read: vi.fn(), cancel: vi.fn(async () => {}),
  addListener: vi.fn(async () => ({ remove() {} })), append: vi.fn(async () => {}),
  http: vi.fn(async () => ({ status: 200, headers: {}, data: { ok: true } })),
}))
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => bridge.platform || 'ios', isNativePlatform: () => true, isPluginAvailable: () => true },
  registerPlugin: () => bridge,
  CapacitorHttp: { request: bridge.http },
}))

vi.stubEnv('VITE_MOBILE', '1')
const { pairRedeem, api, apiUpload, apiBlob, setRemoteAuth, setAccessHeaders } = await import('./api.js')
const { netLog } = await import('./net-log.js')
vi.unstubAllEnvs()
const { useStore } = await import('../store/useStore.js')
const { connectionView } = await import('../components/ServerSync.jsx')
const server = 'https://gym.test:8443'
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  bridge.platform = 'ios'
  setRemoteAuth('', null)
  setAccessHeaders({}, '')
})

it('redeems once through the selected identity and never retries a refused request in WebKit', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('unexpected WebKit request')))
  bridge.status.mockResolvedValue({ revision: 'original', configured: true, authorized: true })
  bridge.request.mockResolvedValueOnce({ status: 200, body: btoa('{"token":"session","user":{"id":"a"}}') })
  setAccessHeaders({ 'CF-Access-Client-Id': 'example' }, server)
  expect(await pairRedeem(server, '1234')).toMatchObject({ token: 'session' })
  expect(bridge.request).toHaveBeenCalledWith(expect.objectContaining({
    url: server + '/api/pair/redeem', method: 'POST', headers: expect.objectContaining({ 'CF-Access-Client-Id': 'example' }),
  }))
  setRemoteAuth(server, 'session')
  bridge.request.mockRejectedValue({ code: 'unavailable' })
  await expect(api('/api/data')).rejects.toMatchObject({ code: 'client-certificate' })
  expect(fetch).not.toHaveBeenCalled()
})

it('refuses to stage an upload without a selection revision', async () => {
  setRemoteAuth(server, 'session')
  bridge.status.mockResolvedValue({ configured: true })
  await expect(apiUpload('/api/media/example', new Blob(['x']), 'image/png'))
    .rejects.toMatchObject({ code: 'client-certificate', tlsReason: 'unavailable' })
  expect(bridge.append).not.toHaveBeenCalled()
  expect(bridge.request).not.toHaveBeenCalled()
})

it('does not send staged media with a replacement certificate', async () => {
  setRemoteAuth(server, 'session')
  let current = 'first'
  bridge.status.mockImplementation(async () => ({ configured: true, revision: current }))
  bridge.append.mockImplementationOnce(async () => { current = 'second' })
  bridge.request.mockImplementation(async ({ revision }) => {
    if (revision !== undefined && revision !== current) throw { code: 'unavailable' }
    return { status: 200, body: btoa('{"ok":true}') }
  })
  await expect(apiUpload('/api/media/example', new Blob(['x']), 'image/png'))
    .rejects.toMatchObject({ code: 'client-certificate', tlsReason: 'unavailable' })
})

it('round trips binary media and reports upload completion without following redirects in WebKit', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('unexpected WebKit request')))
  setRemoteAuth(server, 'session')
  bridge.status.mockResolvedValue({ revision: 'original', configured: true })
  bridge.request.mockResolvedValueOnce({ status: 200, body: 'AP+A' })
    .mockResolvedValueOnce({ status: 200, body: btoa('{"ok":true}') })
  const blob = await apiBlob('/api/media/example', { expectSize: 3 })
  expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual([0, 255, 128])
  const onProgress = vi.fn()
  await apiUpload('/api/media/example', blob, 'image/png', { onProgress })
  expect(bridge.append).toHaveBeenCalledWith(expect.objectContaining({ data: 'AP+A' }))
  expect(onProgress).toHaveBeenCalledWith(3, 3)
  expect(fetch).not.toHaveBeenCalled()
})

it('keeps ordinary PUT fallback on Android and overrides the remembered route once mTLS is enabled', async () => {
  bridge.platform = 'android'
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('WebView offline')))
  bridge.status.mockResolvedValue({ configured: false })
  setRemoteAuth(server, 'session')
  const put = () => api('/api/data', { method: 'PUT', body: '{}' })
  expect(await put()).toEqual({ ok: true })
  bridge.status.mockResolvedValue({ revision: 'original', configured: true })
  bridge.request.mockRejectedValue({ code: 'trust' })
  await expect(put()).rejects.toMatchObject({ message: 'Server certificate is not trusted' })
  expect(fetch).toHaveBeenCalledOnce()
  expect(bridge.http).toHaveBeenCalledOnce()
})

it('never sends a code or suggests HTTP when native binding storage cannot be read', async () => {
  vi.stubGlobal('fetch', vi.fn())
  bridge.status.mockRejectedValue(new Error('locked'))
  await expect(pairRedeem('https://192.168.1.1', '1234')).rejects.toMatchObject({
    code: 'client-certificate', message: 'Client certificate key is unavailable',
  })
  expect(fetch).not.toHaveBeenCalled()
  expect(bridge.request).not.toHaveBeenCalled()
})

it('uses ordinary media requests only when the phone can confirm there is no selection', async () => {
  setRemoteAuth(server, 'session')
  const sent = []
  class XHR {
    open() {}
    setRequestHeader() {}
    send(body) {
      sent.push(body)
      this.status = 201
      this.responseText = '{"ok":true}'
      this.onload()
    }
  }
  const fetchImpl = vi.fn(async () => new Response('file'))
  const upload = () => apiUpload('/api/media/example', new Blob(['x']), 'image/png', { XHR })
  const download = () => apiBlob('/api/media/example', { fetchImpl })
  bridge.status.mockResolvedValue({ configured: false })
  expect(await upload()).toEqual({ ok: true })
  expect((await download()).size).toBe(4)
  bridge.status.mockRejectedValue(new Error('locked'))
  await expect(upload()).rejects.toMatchObject({ code: 'client-certificate' })
  await expect(download()).rejects.toMatchObject({ code: 'client-certificate' })
  expect(sent).toHaveLength(1)
  expect(fetchImpl).toHaveBeenCalledOnce()
})

it('does not send an identity or an Access token to a different port', async () => {
  setAccessHeaders({ 'CF-Access-Client-Id': 'example' }, server)
  bridge.status.mockImplementation(async ({ server: target }) => ({ revision: 'original', configured: target === server }))
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{"ok":true}')))
  setRemoteAuth('https://gym.test', 'session')
  expect(await api('/api/health')).toEqual({ ok: true })
  expect(fetch.mock.calls[0][1].headers).not.toHaveProperty('CF-Access-Client-Id')
  expect(bridge.request).not.toHaveBeenCalled()
})

it('records a native request in the phone network log without query, headers or body', async () => {
  setRemoteAuth(server, 'session')
  setAccessHeaders({ 'CF-Access-Client-Secret': 'example' }, server)
  bridge.status.mockResolvedValue({ revision: 'original', configured: true })
  bridge.request.mockResolvedValue({ status: 200, body: btoa('{"ok":true}') })
  const before = netLog().total
  await api('/api/data?private=value', { method: 'PUT', body: '{"notes":"private"}' })
  expect(netLog().total).toBe(before + 1)
  expect(netLog().entries.at(-1)).toEqual({
    at: expect.any(Number), via: 'native', method: 'PUT', origin: server, host: 'gym.test:8443', path: '/api/data',
  })
})

it('reports the final upload count once when the bridge already sent it', async () => {
  setRemoteAuth(server, 'session')
  bridge.status.mockResolvedValue({ revision: 'original', configured: true })
  let transfer
  bridge.addListener.mockImplementationOnce(async (_, listener) => {
    transfer = listener
    return { remove() {} }
  })
  bridge.request.mockImplementationOnce(async ({ id }) => {
    transfer({ id, bytes: 1 })
    transfer({ id, bytes: 3 })
    return { status: 201, body: btoa('{"ok":true}') }
  })
  const onProgress = vi.fn()
  await apiUpload('/api/media/example', new Blob(['abc']), 'image/png', { onProgress })
  expect(onProgress.mock.calls).toEqual([[1, 3], [3, 3]])
})

it('keeps a slow upload alive while staging chunks without reporting them as sent', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  setRemoteAuth(server, 'session')
  bridge.status.mockResolvedValue({ revision: 'original', configured: true })
  const blob = new Blob([new Uint8Array(4 * 1024 * 1024)])
  const onProgress = vi.fn()
  bridge.append.mockImplementation(async () => { vi.advanceTimersByTime(15) })
  bridge.request.mockImplementation(async () => {
    vi.advanceTimersByTime(15)
    return { status: 200, body: btoa('{"ok":true}') }
  })
  await expect(apiUpload('/api/media/example', blob, 'video/mp4', { idleMs: 20, onProgress })).resolves.toEqual({ ok: true })
  expect(onProgress.mock.calls).toEqual([[blob.size, blob.size]])
})

it('extends the download idle deadline for each chunk received over the bridge', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  setRemoteAuth(server, 'session')
  bridge.status.mockResolvedValue({ revision: 'original', configured: true })
  bridge.request.mockImplementation(async () => {
    vi.advanceTimersByTime(15)
    return { status: 200, body: btoa('first'), more: true }
  })
  bridge.read.mockImplementation(async () => {
    vi.advanceTimersByTime(15)
    return { body: btoa('last') }
  })
  const blob = await apiBlob('/api/media/example', { idleMs: 20, expectSize: 9 })
  expect(await blob.text()).toBe('firstlast')
})

it('bounds a stalled native upload even if cancellation never answers', async () => {
  setRemoteAuth(server, 'session')
  bridge.status.mockResolvedValue({ revision: 'original', configured: true })
  bridge.request.mockReturnValue(new Promise(() => {}))
  await expect(apiUpload('/api/media/example', new Blob(['x']), 'image/png', { idleMs: 20 }))
    .rejects.toMatchObject({ code: 'timeout' })
  expect(bridge.cancel).toHaveBeenCalledWith({ id: bridge.request.mock.calls[0][0].id })
}, 500)

it('keeps the normal upload network error when the native connection drops', async () => {
  setRemoteAuth(server, 'session')
  bridge.status.mockResolvedValue({ revision: 'original', configured: true })
  bridge.request.mockRejectedValueOnce({ code: 'network' })
  await expect(apiUpload('/api/media/example', new Blob(['x']), 'image/png'))
    .rejects.toMatchObject({ code: 'network' })
})

it('reports an explicit proxy certificate refusal instead of blaming a pairing code', async () => {
  bridge.status.mockResolvedValue({ revision: 'original', configured: true })
  bridge.request.mockResolvedValue({ status: 400, body: btoa('<html>No required SSL certificate was sent</html>') })
  await expect(pairRedeem(server, '1234')).rejects.toMatchObject({ message: 'Client certificate required' })
})

it.each([
  ['TLSV13_ALERT_CERTIFICATE_REQUIRED', 'Client certificate required'],
  ['Read error: TLSV13_ALERT_CERTIFICATE_REQUIRED', 'Client certificate required', 'SSLProtocolException'],
  ['Read error: OPENSSL_internal:TLSV1_CERTIFICATE_REQUIRED', 'Client certificate required', 'SSLProtocolException'],
  ['Read error during TLS', 'Secure connection failed', 'SSLProtocolException'],
  ['Received fatal alert: certificate_required', 'Client certificate required'],
  ['Trust anchor for certification path not found.', 'Server certificate is not trusted'],
  ['java.security.cert.CertificateException: No subjectAltNames on the certificate match', 'Server certificate does not match the hostname'],
  ['Peer not authenticated', 'Secure connection failed'],
  ['SSLV3_ALERT_HANDSHAKE_FAILURE', 'Secure connection failed'],
])('keeps an explicit Android TLS diagnostic before selection (%s)', async (detail, message, code = 'SSLHandshakeException') => {
  bridge.platform = 'android'
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
  bridge.status.mockResolvedValue({ configured: false })
  bridge.http.mockRejectedValue(Object.assign(new Error(detail), { code }))
  await expect(pairRedeem('https://gym.lan', '1234')).rejects.toMatchObject({
    message, code: 'client-certificate',
  })
  expect(bridge.http).toHaveBeenCalledOnce()
  expect(fetch).toHaveBeenCalledOnce()
})

it('shows the TLS cause in sync status and the banner, even when the next failure changes', async () => {
  const before = useStore.getState()
  setRemoteAuth(server, 'session')
  bridge.platform = 'android'
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
  bridge.status.mockResolvedValue({ configured: false })
  bridge.http.mockRejectedValue(Object.assign(new Error('TLSV1_ALERT_CERTIFICATE_REQUIRED'), { code: 'SSLProtocolException' }))
  useStore.setState({ user: { id: 'user-1' }, ready: true })
  try {
    await useStore.getState().pullState()
    let view = connectionView(useStore.getState().sync)
    expect(view.line).toBe('Client certificate required')
    expect(view.banner).toContain('Client certificate required')
    expect(view.action).toBe('retry')

    bridge.status.mockResolvedValue({ revision: 'original', configured: true })
    bridge.request.mockRejectedValue({ code: 'expired', message: 'native detail' })
    await useStore.getState().pullState()
    view = connectionView(useStore.getState().sync)
    expect(view.line).toContain('Expired')
    expect(view.banner).toContain('Expired')
    expect(view.banner).not.toContain('native detail')
    expect(useStore.getState().sync.auth).toBe(false)
  } finally { useStore.setState(before, true) }
})

it('includes the certificate lookup in the media upload idle deadline', async () => {
  setRemoteAuth(server, 'session')
  bridge.status.mockReturnValue(new Promise(() => {}))
  await expect(apiUpload('/api/media/example', new Blob(['x']), 'image/png', { idleMs: 20 }))
    .rejects.toMatchObject({ code: 'timeout' })
  expect(bridge.request).not.toHaveBeenCalled()
}, 500)

it('uses the same HTTPS origin for media regardless of scheme casing', async () => {
  setRemoteAuth('HTTPS://gym.test:8443', 'session')
  bridge.status.mockResolvedValue({ revision: 'original', configured: true })
  bridge.request.mockResolvedValue({ status: 200, body: btoa('file') })
  const fetchImpl = vi.fn().mockRejectedValue(new Error('unexpected WebView request'))
  expect((await apiBlob('/api/media/example', { fetchImpl })).size).toBe(4)
  expect(fetchImpl).not.toHaveBeenCalled()
  expect(bridge.status).toHaveBeenCalledWith({ server })
})

it('honours a new selection before retrying a failed Android WebView request', async () => {
  bridge.platform = 'android'
  setRemoteAuth('https://changed.example', 'session')
  bridge.status.mockResolvedValue({ configured: false })
  vi.stubGlobal('fetch', vi.fn(async () => {
    bridge.status.mockResolvedValue({ revision: 'original', configured: true })
    throw new TypeError('WebView offline')
  }))
  bridge.request.mockResolvedValue({ status: 200, body: btoa('{"via":"certificate"}') })
  expect(await api('/api/data')).toEqual({ via: 'certificate' })
  expect(bridge.http).not.toHaveBeenCalled()
})

it.each([true, false])('stops certificate-free diagnostics when a selection changes during the health probe (reachable %s)', async reached => {
  const base = 'https://gym.lan'
  bridge.platform = 'android'
  bridge.status.mockResolvedValue({ configured: false })
  bridge.http.mockRejectedValueOnce(new TypeError('no connection'))
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    if (init.mode === 'no-cors') {
      bridge.status.mockResolvedValue({ revision: 'original', configured: true })
      if (reached) return new Response()
    }
    throw new TypeError('offline')
  }))
  await expect(pairRedeem(base, '1234')).rejects.toMatchObject({
    code: 'unreachable', message: 'The server cannot be reached',
  })
  expect(bridge.http.mock.calls.map(([request]) => request.url)).toEqual([base + '/api/pair/redeem'])
})

it.each(['text', 'bytes'])('sends a large %s sync body without an oversized bridge message', async type => {
  setRemoteAuth(server, 'session')
  bridge.status.mockResolvedValue({ revision: 'original', configured: true })
  const text = JSON.stringify({ notes: '🔑'.repeat(800000) })
  const bytes = new TextEncoder().encode(text)
  let received = ''
  bridge.append.mockImplementation(async ({ data }) => {
    if (data.length > 4 * 1024 * 1024) throw Error('oversize')
    received += data
  })
  bridge.request.mockImplementation(async ({ body, binary }) => {
    if (body || binary) throw Error('oversize')
    return { status: 200, body: btoa('{"ok":true}') }
  })
  await expect(api('/api/data', { method: 'PUT', body: type === 'text' ? text : bytes })).resolves.toEqual({ ok: true })
  expect(Buffer.from(received, 'base64').toString('utf8') === text).toBe(true)
})

it('checks the identity after preparing a compressed sync body', async () => {
  setRemoteAuth('https://compress.example', 'session')
  let prepared = false
  const Compressor = globalThis.CompressionStream
  vi.stubGlobal('CompressionStream', class extends Compressor {
    constructor(...args) { super(...args); prepared = true }
  })
  bridge.status.mockImplementation(async () => ({ revision: 'original', configured: prepared }))
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"via":"web"}')))
  bridge.request.mockResolvedValue({ status: 200, body: btoa('{"via":"certificate"}') })
  expect(await api('/api/data', { method: 'PUT', body: '{}', gzip: true })).toEqual({ via: 'certificate' })
  expect(fetch).not.toHaveBeenCalled()
})

it('cancels the native exchange when the caller aborts a sync', async () => {
  setRemoteAuth(server, 'session')
  bridge.status.mockResolvedValue({ revision: 'original', configured: true })
  const controller = new AbortController()
  bridge.request.mockImplementationOnce(() => {
    controller.abort()
    return new Promise(() => {})
  })
  await expect(api('/api/data', { signal: controller.signal, timeout: 100 }))
    .rejects.toMatchObject({ name: 'AbortError' })
  expect(bridge.cancel).toHaveBeenCalledWith({ id: bridge.request.mock.calls[0][0].id })
})
