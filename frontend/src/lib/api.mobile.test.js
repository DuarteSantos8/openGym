// @vitest-environment happy-dom

/* The phone build with no server to talk to. Its WebView's own origin is Capacitor's local asset
   server, which answers every path — PUT /api/data included — with index.html and a 200. A phone
   whose pairing was gone sent its pushes there and marked every change as synced. Without a
   paired base, api() now refuses before any request goes out. */
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('./mobile.js', () => ({ MOBILE: true }))
const mocks = vi.hoisted(() => ({ status: vi.fn(), native: vi.fn() }))
vi.mock('./client-certificate.ts', async importOriginal => ({
  ...await importOriginal(), clientCertificateStatus: mocks.status,
}))
vi.mock('./capacitor-fetch.js', () => ({ nativeFetch: mocks.native, inAndroidApp: async () => true }))

import { _viaNativeForTests, api, apiBlob, apiUpload, beacon, oidcRedeem, pairRedeem, serverConfig, setAccessHeaders, setRemoteAuth } from './api.js'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  setRemoteAuth('', null)
  setAccessHeaders({}, '')
  _viaNativeForTests.clear()
  mocks.status.mockReset()
  mocks.native.mockReset()
})
mocks.status.mockResolvedValue({ configured: false })

const nativeResponse = (url, body, status = 200) =>
  Object.defineProperty(new Response(body, { status }), 'url', { value: url })

describe('api() on the phone build', () => {
  it('can discover an ordinary draft without touching WebView connections or following redirects', async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError('Response blocked by CORS'))
    vi.stubGlobal('fetch', fetch)
    const draft = 'https://gym.example.com:8443'
    mocks.status.mockResolvedValue({ configured: false })
    mocks.native.mockImplementation(async url => url.endsWith('/api/config')
      ? nativeResponse(url, '{"oidc":true}')
      : new Response('{"token":"session","user":{"id":"a"}}'))
    await expect(serverConfig(draft, { isolated: true })).resolves.toEqual({ oidc: true })
    expect(mocks.native).toHaveBeenCalledWith(draft + '/api/config', expect.objectContaining({ redirect: 'error' }), { nativeOnly: true })
    await expect(oidcRedeem(draft, 'openid-code', 'verifier')).resolves.toMatchObject({ token: 'session' })
    expect(mocks.native).toHaveBeenLastCalledWith(draft + '/api/oidc/app/redeem', expect.objectContaining({
      method: 'POST', redirect: 'error',
    }))
    expect(mocks.native).toHaveBeenCalledTimes(3)
    expect(fetch).not.toHaveBeenCalled()
    expect(_viaNativeForTests.has('https://gym.example.com')).toBe(false)
  })

  it.each([
    ['a refused config request', 403, '{"oidc":true}', '/api/config'],
    ['a non-JSON response', 200, '<html>Sign in</html>', '/api/config'],
    ['a different endpoint', 200, '{"oidc":true}', '/login'],
  ])('does not remember native transport after %s', async (_, status, body, path) => {
    const draft = 'https://gym.example.com:8443'
    mocks.native.mockResolvedValue(nativeResponse(draft + path, body, status))
    await expect(serverConfig(draft, { isolated: true })).resolves.toBeNull()
    expect(_viaNativeForTests.has(draft)).toBe(false)
  })

  it.each([{ configured: true }, { configured: false, challenged: true }])(
    'honors certificate policy %j after isolated discovery', async policy => {
      const base = 'https://gym.example.com'
      mocks.native.mockResolvedValue(nativeResponse(base + '/api/config', '{"oidc":true}'))
      await expect(serverConfig(base, { isolated: true })).resolves.toEqual({ oidc: true })
      const fetch = vi.fn().mockResolvedValue(new Response('{"token":"session","user":{"id":"a"}}'))
      vi.stubGlobal('fetch', fetch)
      mocks.status.mockResolvedValue(policy)

      await expect(oidcRedeem(base, 'openid-code', 'verifier')).resolves.toMatchObject({ token: 'session' })
      expect(fetch).toHaveBeenCalledExactlyOnceWith(base + '/api/oidc/app/redeem', expect.objectContaining({ redirect: 'error' }))
      expect(mocks.native).toHaveBeenCalledOnce()
    },
  )

  it('without a paired server it refuses with not-paired (status 0) and never calls fetch', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    await expect(api('/api/data', { method: 'PUT', body: '{}' })).rejects.toMatchObject({ code: 'not-paired', status: 0 })
    await expect(api('/api/me')).rejects.toMatchObject({ code: 'not-paired', status: 0 })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('paired, it talks to the server with the pairing token', async () => {
    mocks.status.mockResolvedValue({ configured: false })
    const fetch = vi.fn(async () => new Response(JSON.stringify({ rev: 3 }), { status: 200, headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', fetch)
    setRemoteAuth('https://gym.example.com', 'TOKEN')
    await expect(api('/api/data/rev')).resolves.toEqual({ rev: 3 })
    expect(fetch.mock.calls[0][0]).toBe('https://gym.example.com/api/data/rev')
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer TOKEN')
  })

  it('does not send media with the old bearer when pairing changes during the certificate check', async () => {
    const policy = Promise.withResolvers()
    mocks.status.mockReturnValue(policy.promise)
    const fetch = vi.fn(async () => new Response('{"ok":true}'))
    vi.stubGlobal('fetch', fetch)
    const base = 'https://gym.example.com'
    setRemoteAuth(base, 'OLD-TOKEN', 'old-pairing')
    const download = apiBlob('/api/media/example').catch(error => error)
    const upload = apiUpload('/api/media/example', new Blob(['image']), 'image/png').catch(error => error)
    expect(mocks.status).toHaveBeenCalledTimes(2)

    setRemoteAuth(base, 'NEW-TOKEN', 'new-pairing')
    policy.resolve({ configured: true })
    const results = await Promise.all([download, upload])
    expect(fetch).not.toHaveBeenCalled()
    expect(results).toEqual([expect.objectContaining({ name: 'AbortError' }), expect.objectContaining({ code: 'network' })])
  })

  it('uses the WebView for a configured origin even if it previously preferred native HTTP', async () => {
    const base = 'https://gym.example.com'
    const fetch = vi.fn(async () => new Response('{"rev":3}'))
    vi.stubGlobal('fetch', fetch)
    _viaNativeForTests.set(base, {})
    mocks.status.mockResolvedValue({ configured: true })
    setRemoteAuth(base, 'TOKEN')
    setAccessHeaders({ 'CF-Access-Client-Id': 'access-id' }, base)
    await expect(api('/api/data/rev')).resolves.toEqual({ rev: 3 })
    expect(fetch).toHaveBeenCalledWith(base + '/api/data/rev', expect.objectContaining({
      redirect: 'error', headers: expect.objectContaining({ Authorization: 'Bearer TOKEN', 'CF-Access-Client-Id': 'access-id' }),
    }))
    expect(mocks.native).not.toHaveBeenCalled()
  })

  it('evicts an ordinary native route after an explicit certificate refusal without repeating the request', async () => {
    const base = 'https://gym.example.com'
    setRemoteAuth(base, 'TOKEN')
    _viaNativeForTests.set(base, {})
    mocks.status.mockResolvedValue({ configured: false })
    mocks.native.mockResolvedValueOnce(nativeResponse(base + '/api/data', 'Certificate required', 496))
    const fetch = vi.fn(async () => new Response('{"rev":3}'))
    vi.stubGlobal('fetch', fetch)

    await expect(api('/api/data', { method: 'PUT', body: '{}' })).rejects.toMatchObject({ code: 'client-certificate' })
    expect(mocks.native).toHaveBeenCalledOnce()
    expect(fetch).not.toHaveBeenCalled()
    await expect(api('/api/data/rev')).resolves.toEqual({ rev: 3 })
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('tries plain on the next push after a blocked gzip preflight, without replay or leaking the choice to another pairing', async () => {
    const base = 'https://gym.example.com'
    mocks.status.mockResolvedValue({ configured: false })
    const fetch = vi.fn(async () => new Response('{"rev":3}'))
      .mockRejectedValueOnce(new TypeError('Preflight blocked'))
    vi.stubGlobal('fetch', fetch)
    const push = body => api('/api/data', { method: 'PUT', body, gzip: true })
    setRemoteAuth(base, 'TOKEN', 'first')
    await expect(push('{"rev":1}')).rejects.toThrow('Preflight blocked')
    expect(fetch).toHaveBeenCalledOnce()
    await api('/api/data')
    await push('{"rev":2}')
    setRemoteAuth(base, 'OTHER', 'second')
    await push('{"rev":3}')
    const puts = fetch.mock.calls.map(([, opts]) => opts).filter(opts => opts.method === 'PUT')
    expect(puts.map(opts => opts.headers['Content-Encoding'])).toEqual(['gzip', undefined, 'gzip'])
    expect(puts[1].body).toBe('{"rev":2}')
    expect(mocks.native).not.toHaveBeenCalled()
  })

  it.each([
    ['/gym/api/me', 'mount-redirect'],
    ['https://other.example/gym/api/me', undefined],
    ['/login', undefined],
    ['/cdn-cgi/access/login', 'cf-access'],
  ])('identifies a paired server mount redirect without following %s', async (location, code) => {
    const base = 'https://gym.example.com'
    setRemoteAuth(base, 'TOKEN')
    mocks.status.mockResolvedValue({ configured: false })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Redirect refused')))
    const redirect = new Response(null, { status: 308, headers: { Location: location } })
    mocks.native.mockResolvedValue(Object.defineProperty(redirect, 'url', { value: base + '/api/me' }))
    const error = await api('/api/me').catch(e => e)
    expect(error.status).toBe(308)
    expect(error.code).toBe(code)
    expect(mocks.native).toHaveBeenCalledExactlyOnceWith(base + '/api/me', expect.objectContaining({ redirect: 'error' }))
  })

  it('refuses redirects even when a certificate is selected during sync compression', async () => {
    const base = 'https://gym.example.com'
    setRemoteAuth(base, 'TOKEN')
    mocks.status.mockResolvedValue({ configured: false })
    const started = Promise.withResolvers()
    const compressed = Promise.withResolvers()
    vi.stubGlobal('CompressionStream', class {
      constructor() {
        return new TransformStream({
          async transform(chunk, controller) {
            started.resolve()
            await compressed.promise
            controller.enqueue(chunk)
          },
        })
      }
    })
    const fetch = vi.fn(async () => new Response('{"ok":true}'))
    vi.stubGlobal('fetch', fetch)
    const put = api('/api/data', { method: 'PUT', body: '{}', gzip: true })
    await started.promise
    mocks.status.mockResolvedValue({ configured: true })
    compressed.resolve()
    await put
    expect(fetch).toHaveBeenCalledExactlyOnceWith(base + '/api/data', expect.objectContaining({
      method: 'PUT', redirect: 'error', headers: expect.objectContaining({ 'Content-Encoding': 'gzip' }),
    }))
    expect(mocks.native).not.toHaveBeenCalled()
  })

  it('keeps an ambiguous protected Fetch failure on the offline path', async () => {
    const network = new TypeError('Failed to fetch')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(network))
    mocks.status.mockResolvedValue({ configured: true })
    setRemoteAuth('https://gym.example.com', 'TOKEN')
    await expect(api('/api/data/rev')).rejects.toBe(network)
    expect(mocks.native).not.toHaveBeenCalled()
  })

  it('reports an explicit KeyChain failure and a known proxy rejection without retrying natively', async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response('<p>Client certificate required</p>', { status: 496 }))
    vi.stubGlobal('fetch', fetch)
    mocks.status.mockResolvedValue({ configured: true, problem: 'unavailable' })
    setRemoteAuth('https://gym.example.com', 'TOKEN')
    await expect(api('/api/data/rev')).rejects.toMatchObject({ code: 'client-certificate' })
    mocks.status.mockResolvedValue({ configured: true })
    await expect(api('/api/data/rev')).rejects.toMatchObject({ code: 'client-certificate' })
    expect(mocks.native).not.toHaveBeenCalled()
  })

  it('restores a paired read after a restart when the proxy only requests an optional certificate', async () => {
    const base = 'https://gym.example.com/gym'
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Response blocked by CORS')))
    mocks.status.mockResolvedValueOnce({ configured: false })
      .mockResolvedValue({ configured: false, authorized: true, challenged: true, problem: 'unavailable' })
    mocks.native.mockImplementation(async url => url.endsWith('/api/health')
      ? { ok: true, url, json: async () => ({ ok: true }) }
      : new Response('{"user":{"id":"a"}}'))
    setRemoteAuth(base, 'TOKEN', 'pairing-id')

    await expect(api('/api/me')).resolves.toEqual({ user: { id: 'a' } })
    expect(mocks.native).toHaveBeenNthCalledWith(1, base + '/api/health', expect.objectContaining({
      method: 'GET', redirect: 'error', headers: { Accept: 'application/json' },
    }), { nativeOnly: true, timeoutMs: 5000 })
    expect(mocks.native).toHaveBeenNthCalledWith(2, base + '/api/me', expect.objectContaining({
      redirect: 'error', headers: expect.objectContaining({ Authorization: 'Bearer TOKEN' }),
    }))
  })

  it.each([495, 496])('forgets a certificate-free route after proxy status %i without replaying the write', async status => {
    const base = 'https://gym.example.com'
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError('Response blocked by CORS'))
      .mockResolvedValueOnce(new Response('{"rev":2}'))
    vi.stubGlobal('fetch', fetch)
    mocks.status.mockResolvedValue({ configured: false, authorized: true, challenged: true })
    mocks.native.mockResolvedValueOnce(nativeResponse(base + '/api/health', '{"ok":true}'))
      .mockResolvedValueOnce(nativeResponse(base + '/api/data/rev', '{"rev":1}'))
      .mockResolvedValueOnce(nativeResponse(base + '/api/data', '<p>Client certificate refused</p>', status))
    setRemoteAuth(base, 'TOKEN', 'pairing-id')

    await expect(api('/api/data/rev')).resolves.toEqual({ rev: 1 })
    await expect(api('/api/data', { method: 'PUT', body: '{}' })).rejects.toMatchObject({ code: 'client-certificate' })
    expect(fetch).toHaveBeenCalledOnce()
    expect(mocks.native).toHaveBeenCalledTimes(3)
    expect(_viaNativeForTests.has(base)).toBe(false)
    await expect(api('/api/data/rev')).resolves.toEqual({ rev: 2 })
    expect(mocks.native).toHaveBeenCalledTimes(3)
  })

  it.each(['nginx 400', 'native connection failure'])('rechecks the certificate-free route after %s without replaying a write', async kind => {
    const base = 'https://gym.example.com'
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError('Response blocked by CORS'))
      .mockResolvedValueOnce(new Response('{"rev":2}'))
    vi.stubGlobal('fetch', fetch)
    mocks.status.mockResolvedValue({ configured: false, authorized: true, challenged: true })
    mocks.native.mockResolvedValueOnce(nativeResponse(base + '/api/health', '{"ok":true}'))
      .mockResolvedValueOnce(nativeResponse(base + '/api/data/rev', '{"rev":1}'))
    if (kind === 'nginx 400') mocks.native.mockResolvedValueOnce(nativeResponse(base + '/api/data', '<h1>No required SSL certificate was sent</h1>', 400))
    else mocks.native.mockRejectedValueOnce(new TypeError('Connection failed'))
    setRemoteAuth(base, 'TOKEN', 'pairing-id')

    await expect(api('/api/data/rev')).resolves.toEqual({ rev: 1 })
    const writing = api('/api/data', { method: 'PUT', body: '{}' })
    if (kind === 'nginx 400') await expect(writing).rejects.toMatchObject({ code: 'client-certificate' })
    else await expect(writing).rejects.toThrow('Connection failed')
    expect(fetch).toHaveBeenCalledOnce()
    expect(_viaNativeForTests.has(base)).toBe(false)
    await expect(api('/api/data/rev')).resolves.toEqual({ rev: 2 })
    expect(mocks.native).toHaveBeenCalledTimes(3)
  })

  it('does not resubmit a paired POST after a lost response unless the route was known before sending', async () => {
    const base = 'https://gym.example.com'
    const network = new TypeError('Response blocked by CORS')
    const fetch = vi.fn().mockRejectedValue(network)
    vi.stubGlobal('fetch', fetch)
    mocks.status.mockResolvedValue({ configured: false })
    setRemoteAuth(base, 'TOKEN', 'pairing-id')
    const opts = { method: 'POST', body: '{}' }

    await expect(api('/api/logout', opts)).rejects.toBe(network)
    expect(fetch).toHaveBeenCalledOnce()
    expect(mocks.native).not.toHaveBeenCalled()

    _viaNativeForTests.set(base, {})
    mocks.native.mockResolvedValueOnce(nativeResponse(base + '/api/logout', '{"ok":true}'))
    await expect(api('/api/logout', opts)).resolves.toEqual({ ok: true })
    expect(fetch).toHaveBeenCalledOnce()
    expect(mocks.native).toHaveBeenCalledOnce()
  })

  it('uses the WebView if the native route was refused during an overlapping policy check', async () => {
    const base = 'https://gym.example.com'
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError('Response blocked by CORS'))
      .mockResolvedValueOnce(new Response('{"rev":2}'))
    vi.stubGlobal('fetch', fetch)
    mocks.status.mockResolvedValue({ configured: false, authorized: true, challenged: true })
    const writing = Promise.withResolvers()
    const refusal = Promise.withResolvers()
    mocks.native.mockResolvedValueOnce(nativeResponse(base + '/api/health', '{"ok":true}'))
      .mockResolvedValueOnce(nativeResponse(base + '/api/data/rev', '{"rev":1}'))
      .mockImplementationOnce(() => { writing.resolve(); return refusal.promise })
      .mockResolvedValue(nativeResponse(base + '/api/data/rev', '{"rev":1}'))
    setRemoteAuth(base, 'TOKEN', 'pairing-id')
    await api('/api/data/rev')

    const write = expect(api('/api/data', { method: 'PUT', body: '{}' })).rejects.toMatchObject({ code: 'client-certificate' })
    await writing.promise
    const checking = Promise.withResolvers()
    const policy = Promise.withResolvers()
    mocks.status.mockImplementationOnce(() => { checking.resolve(); return policy.promise })
    const read = api('/api/data/rev')
    await checking.promise
    refusal.resolve(nativeResponse(base + '/api/data', '<p>Client certificate refused</p>', 496))
    await write
    policy.resolve({ configured: false, authorized: true, challenged: false })

    await expect(read).resolves.toEqual({ rev: 2 })
    expect(mocks.native).toHaveBeenCalledTimes(3)
  })

  it('does not probe or retry a paired read if the pairing changes while Fetch is pending', async () => {
    const base = 'https://gym.example.com/gym'
    const started = Promise.withResolvers()
    const response = Promise.withResolvers()
    const fetch = vi.fn(() => { started.resolve(); return response.promise })
    vi.stubGlobal('fetch', fetch)
    mocks.status.mockResolvedValue({ configured: false, authorized: true, challenged: true })
    mocks.native.mockImplementation(async url => nativeResponse(url, url.endsWith('/api/health') ? '{"ok":true}' : '{"rev":1}'))

    setRemoteAuth(base, 'OLD-TOKEN', 'old-pairing')
    const result = expect(api('/api/data/rev')).rejects.toBeInstanceOf(Error)
    await started.promise
    setRemoteAuth(base, 'NEW-TOKEN', 'new-pairing')
    response.reject(new TypeError('Response blocked by CORS'))

    await result
    expect(fetch).toHaveBeenCalledWith(base + '/api/data/rev', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer OLD-TOKEN' }),
    }))
    expect(mocks.native).not.toHaveBeenCalled()
  })

  it('does not let stalled optional-mTLS health publish a native route for a replacement pairing', async () => {
    const base = 'https://gym.example.com/gym'
    const started = Promise.withResolvers()
    const health = Promise.withResolvers()
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError('Response blocked by CORS'))
      .mockResolvedValue(new Response('{"rev":2}'))
    vi.stubGlobal('fetch', fetch)
    mocks.status.mockResolvedValue({ configured: false, authorized: true, challenged: true })
    mocks.native.mockImplementationOnce(url => { started.resolve(url); return health.promise })
      .mockImplementation(async url => nativeResponse(url, '{"rev":1}'))

    setRemoteAuth(base, 'OLD-TOKEN', 'old-pairing')
    const result = expect(api('/api/data/rev')).rejects.toBeInstanceOf(Error)
    expect(await started.promise).toBe(base + '/api/health')
    setRemoteAuth(base, 'NEW-TOKEN', 'new-pairing')
    health.resolve(nativeResponse(base + '/api/health', '{"ok":true}'))

    await result
    await expect(api('/api/data/rev')).resolves.toEqual({ rev: 2 })
    expect(fetch).toHaveBeenLastCalledWith(base + '/api/data/rev', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer NEW-TOKEN' }),
    }))
    expect(mocks.native).toHaveBeenCalledOnce()
  })

  it('leaves a confirmed optional route with its pairing when the origin stays the same', async () => {
    const base = 'https://gym.example.com/gym'
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError('Response blocked by CORS'))
      .mockResolvedValue(new Response('{"rev":2}'))
    vi.stubGlobal('fetch', fetch)
    mocks.status.mockResolvedValue({ configured: false, authorized: true, challenged: true })
    mocks.native.mockImplementation(async url => nativeResponse(url, url.endsWith('/api/health') ? '{"ok":true}' : '{"rev":1}'))

    setRemoteAuth(base, 'OLD-TOKEN', 'old-pairing')
    await expect(api('/api/data/rev')).resolves.toEqual({ rev: 1 })
    setRemoteAuth(base, 'RENEWED-TOKEN', 'old-pairing')
    await expect(api('/api/data/rev')).resolves.toEqual({ rev: 1 })
    setRemoteAuth(base, 'NEW-TOKEN', 'new-pairing')
    await expect(api('/api/data/rev')).resolves.toEqual({ rev: 2 })

    expect(mocks.native).toHaveBeenCalledTimes(3)
    expect(mocks.native).toHaveBeenLastCalledWith(base + '/api/data/rev', expect.objectContaining({
      redirect: 'error', headers: expect.objectContaining({ Authorization: 'Bearer RENEWED-TOKEN' }),
    }))
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['https', '/api/pair/redeem', 307, { code: 'ABCD2345' }],
    ['http', '/api/pair/redeem', 307, { code: 'ABCD2345' }],
    ['http', '/api/pair/redeem', 308, { code: 'ABCD2345' }],
    ['http', '/api/oidc/app/redeem', 307, { code: 'openid-code', verifier: 'verifier' }],
    ['http', '/api/oidc/app/redeem', 308, { code: 'openid-code', verifier: 'verifier' }],
  ])('refuses to send redemption twice after a same-origin %s redirect for %s (%s)', async (scheme, path, status, body) => {
    const base = scheme + '://gym.example.com'
    const fetch = vi.fn().mockRejectedValue(new TypeError('Redirect refused'))
    vi.stubGlobal('fetch', fetch)
    mocks.status.mockResolvedValue({ configured: false })
    if (scheme === 'https') _viaNativeForTests.set(base, {})
    mocks.native.mockResolvedValueOnce(nativeResponse(base + '/api/health', '{"ok":true}'))
    mocks.native.mockResolvedValueOnce(new Response(null, { status, headers: { Location: '/gym' + path } }))

    const result = body.verifier ? oidcRedeem(base, body.code, body.verifier) : pairRedeem(base, body.code)
    await expect(result).rejects.toMatchObject({ status })
    const request = expect.objectContaining({ method: 'POST', redirect: 'error', body: JSON.stringify(body) })
    expect(fetch).not.toHaveBeenCalled()
    expect(mocks.native).toHaveBeenCalledTimes(2)
    expect(mocks.native).toHaveBeenNthCalledWith(1, base + '/api/health', expect.objectContaining({ method: 'GET', redirect: 'error' }), expect.anything())
    expect(mocks.native).toHaveBeenNthCalledWith(2, base + path, request)
  })

  it('redeems a pairing code once when config already needed native HTTP', async () => {
    const base = 'https://gym.example.com'
    let consumed = false
    const fetch = vi.fn(async url => {
      if (url.endsWith('/api/pair/redeem')) consumed = true
      throw new TypeError('Response blocked by CORS')
    })
    vi.stubGlobal('fetch', fetch)
    mocks.status.mockResolvedValue({ configured: false })
    mocks.native.mockImplementation(async url => {
      if (url.endsWith('/api/config')) return new Response('{"oidc":true}')
      if (url.endsWith('/api/health')) return nativeResponse(url, '{"ok":true}')
      if (consumed) return new Response('{"error":"invalid or expired code"}', { status: 400 })
      consumed = true
      return new Response('{"token":"session","user":{"id":"a"}}')
    })

    await expect(serverConfig(base)).resolves.toEqual({ oidc: true })
    await expect(pairRedeem(base, 'ABCD2345')).resolves.toMatchObject({ token: 'session' })
    expect(fetch).toHaveBeenCalledOnce()
    expect(mocks.native).toHaveBeenLastCalledWith(base + '/api/pair/redeem', expect.objectContaining({
      method: 'POST', redirect: 'error', body: JSON.stringify({ code: 'ABCD2345' }),
    }))
  })

  it.each(['/api/pair/redeem', '/api/oidc/app/redeem'])('does not send %s twice if the WebView lost the response', async path => {
    const base = 'https://gym.example.com'
    const submit = vi.fn()
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      if (init?.method === 'POST') submit(url)
      throw new TypeError('Response blocked by CORS')
    }))
    mocks.status.mockResolvedValue({ configured: false, authorized: true })
    mocks.native.mockImplementation(async (url, init) => {
      if (init.method === 'POST') {
        submit(url)
        return nativeResponse(url, '{"error":"invalid or expired code"}', 400)
      }
      return nativeResponse(url, '{"error":"unavailable"}', 503)
    })

    const result = path.includes('oidc') ? oidcRedeem(base, 'openid-code', 'verifier') : pairRedeem(base, 'ABCD2345')
    await expect(result).rejects.toBeInstanceOf(Error)
    expect(submit).toHaveBeenCalledExactlyOnceWith(base + path)
  })

  it.each([false, true])('keeps gzip after ordinary HTTPS redemption (isolated discovery: %s)', async isolated => {
    const base = 'https://gym.example.com'
    mocks.status.mockResolvedValue({ configured: false, authorized: true })
    if (isolated) {
      mocks.native.mockResolvedValueOnce(nativeResponse(base + '/api/config', '{"oidc":true}'))
      await expect(serverConfig(base, { isolated })).resolves.toEqual({ oidc: true })
    }
    mocks.native.mockResolvedValueOnce(nativeResponse(base + '/api/health', '{"ok":true}'))
      .mockResolvedValueOnce(nativeResponse(base + '/api/pair/redeem', '{"token":"session","user":{"id":"a"}}'))
      .mockImplementation(async url => nativeResponse(url, '{"ok":true}'))
    const fetch = vi.fn(async () => new Response('{"ok":true}'))
    vi.stubGlobal('fetch', fetch)
    const { token } = await pairRedeem(base, 'ABCD2345')
    setRemoteAuth(base, token)
    await api('/api/data', { method: 'PUT', body: '{}', gzip: true })
    expect(fetch).toHaveBeenCalledExactlyOnceWith(base + '/api/data', expect.objectContaining({
      method: 'PUT', redirect: 'error', headers: expect.objectContaining({ 'Content-Encoding': 'gzip', Authorization: 'Bearer session' }),
    }))
    expect(mocks.native).toHaveBeenCalledTimes(isolated ? 3 : 2)
  })

  it('uses a read-only health response to choose native HTTPS before submitting the pairing code', async () => {
    const base = 'https://gym.example.com/gym'
    const fetch = vi.fn().mockRejectedValue(new TypeError('Response blocked by CORS'))
    vi.stubGlobal('fetch', fetch)
    mocks.status.mockResolvedValue({ configured: false, authorized: true })
    mocks.native.mockResolvedValueOnce(nativeResponse(base + '/api/health', '{"ok":true}'))
      .mockResolvedValueOnce(nativeResponse(base + '/api/pair/redeem', '{"token":"session","user":{"id":"a"}}'))

    await expect(pairRedeem(base, 'ABCD2345')).resolves.toMatchObject({ token: 'session' })
    expect(mocks.native).toHaveBeenNthCalledWith(1, base + '/api/health', expect.objectContaining({ method: 'GET', redirect: 'error' }), expect.anything())
    expect(mocks.native).toHaveBeenNthCalledWith(2, base + '/api/pair/redeem', expect.objectContaining({ method: 'POST', redirect: 'error' }))
    expect(mocks.native).toHaveBeenCalledTimes(2)
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    ['https', 'https://other.example/redeem'],
    ['https', 'https://gym.example.com:8443/redeem'],
    ['https', 'http://gym.example.com/redeem'],
    ['http', 'http://other.example/redeem'],
    ['http', 'http://gym.example.com:8080/redeem'],
    ['http', 'https://gym.example.com/redeem'],
    ['http', 'http://user@gym.example.com/redeem'],
    ['http', 'blob:http://gym.example.com/redeem'],
  ])('refuses a pairing redirect from %s to %s', async (scheme, location) => {
    const base = scheme + '://gym.example.com'
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Redirect refused') }))
    mocks.status.mockResolvedValue({ configured: false })
    _viaNativeForTests.set(base, {})
    mocks.native.mockResolvedValueOnce(nativeResponse(base + '/api/health', '{"ok":true}'))
      .mockResolvedValueOnce(new Response('{}', { status: 307, headers: { Location: location } }))

    await expect(pairRedeem(base, 'ABCD2345')).rejects.toMatchObject({ status: 307 })
    expect(mocks.native).toHaveBeenCalledWith(base + '/api/pair/redeem', expect.objectContaining({ method: 'POST', redirect: 'error' }))
    expect(mocks.native).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['https://team.cloudflareaccess.com/cdn-cgi/access/login/gym', 'cf-access'],
    ['/cdn-cgi/access/login/gym', 'cf-access'],
    ['/login?next=https://team.cloudflareaccess.com/', undefined],
  ])('classifies a stopped pairing redirect to %s without following it', async (location, code) => {
    const base = 'https://gym.example.com'
    const url = base + '/api/pair/redeem'
    const fetch = vi.fn().mockRejectedValue(new TypeError('Redirect refused'))
    vi.stubGlobal('fetch', fetch)
    mocks.status.mockResolvedValue({ configured: false })
    _viaNativeForTests.set(base, {})
    mocks.native.mockResolvedValueOnce(nativeResponse(base + '/api/health', '{"ok":true}'))
      .mockResolvedValueOnce(Object.defineProperty(new Response(null, {
      status: 302, headers: { Location: location },
    }), 'url', { value: url }))

    const result = await pairRedeem(base, 'ABCD2345').catch(error => error)
    expect(result).toBeInstanceOf(Error)
    expect(result).toMatchObject({ status: 302 })
    expect(result.code).toBe(code)
    expect(fetch).not.toHaveBeenCalled()
    expect(mocks.native).toHaveBeenCalledTimes(2)
    expect(mocks.native).toHaveBeenLastCalledWith(url, expect.objectContaining({ method: 'POST', redirect: 'error' }))
  })

  it('uses the checked native path for provider redemption on an origin known to native HTTP', async () => {
    const base = 'https://gym.example.com'
    const fetch = vi.fn().mockResolvedValue(new Response('{"token":"session","user":{"id":"a"}}'))
    vi.stubGlobal('fetch', fetch)
    mocks.status.mockResolvedValue({ configured: false })
    _viaNativeForTests.set(base, {})
    mocks.native.mockResolvedValue(new Response('{"token":"session","user":{"id":"a"}}'))

    await expect(oidcRedeem(base, 'openid-code', 'verifier')).resolves.toMatchObject({ token: 'session' })
    expect(mocks.native).toHaveBeenCalledWith(base + '/api/oidc/app/redeem', expect.objectContaining({ redirect: 'error' }))
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    ['a recorded certificate challenge', 'https://optional-oidc.example:8443', true],
    ['authorization just reset the challenge', 'https://fresh-oidc.example:8443', false],
  ])('confirms native HTTP before OIDC redemption when %s', async (_, origin, challenged) => {
    const base = origin + '/gym'
    const fetch = vi.fn().mockRejectedValue(new TypeError('Redemption preflight blocked'))
    vi.stubGlobal('fetch', fetch)
    setRemoteAuth('https://paired.example', 'PAIRED-TOKEN')
    setAccessHeaders({ 'CF-Access-Client-Id': 'access-id' }, origin)
    mocks.status.mockResolvedValue({ configured: false, authorized: true, challenged })
    mocks.native.mockImplementation(async url => url === base + '/api/health'
      ? nativeResponse(url, '{"ok":true}')
      : nativeResponse(url, '{"token":"session","user":{"id":"a"}}'))

    await expect(oidcRedeem(base, 'openid-code', 'verifier')).resolves.toMatchObject({ token: 'session' })
    expect(mocks.native).toHaveBeenNthCalledWith(1, base + '/api/health', expect.objectContaining({
      method: 'GET', redirect: 'error', headers: { Accept: 'application/json', 'CF-Access-Client-Id': 'access-id' },
    }), { nativeOnly: true, timeoutMs: 5000 })
    expect(mocks.native).toHaveBeenNthCalledWith(2, base + '/api/oidc/app/redeem', expect.objectContaining({
      method: 'POST', redirect: 'error', body: JSON.stringify({ code: 'openid-code', verifier: 'verifier' }),
    }))
    expect(mocks.native).toHaveBeenCalledTimes(2)
    expect(fetch).not.toHaveBeenCalled()
    expect(_viaNativeForTests.has('https://paired.example')).toBe(false)
  })

  it.each([
    ['an alias is configured', { authorized: true, configured: true, challenged: true }, null],
    ['the probe returned another port', { authorized: true, configured: false, challenged: true }, 'https://webview-oidc.example:9443/gym/api/health'],
    ['the origin is not authorized', { authorized: false, configured: false, challenged: true }, null],
  ])('keeps OIDC redemption in the WebView when %s', async (_, status, probeUrl) => {
    const base = 'https://webview-oidc.example:8443/gym'
    mocks.status.mockResolvedValue(status)
    if (probeUrl) mocks.native.mockResolvedValue(nativeResponse(probeUrl, '{"ok":true}'))
    const fetch = vi.fn(async () => new Response('{"token":"session","user":{"id":"a"}}'))
    vi.stubGlobal('fetch', fetch)

    await expect(oidcRedeem(base, 'openid-code', 'verifier')).resolves.toMatchObject({ token: 'session' })
    expect(fetch).toHaveBeenCalledExactlyOnceWith(base + '/api/oidc/app/redeem', expect.objectContaining({
      method: 'POST', redirect: 'error',
    }))
    expect(mocks.native).toHaveBeenCalledTimes(probeUrl ? 1 : 0)
    if (probeUrl) expect(mocks.native).toHaveBeenCalledWith(base + '/api/health', expect.objectContaining({ redirect: 'error' }), expect.anything())
  })

  it.each([
    [404, false, true, 'native'],
    [404, true, true, 'webview'],
    [404, false, false, 'webview'],
    [496, false, true, 'webview'],
  ])('rechecks OIDC discovery after HTTP %s (challenge %s, provider still present %s)', async (status, challenged, provider, route) => {
    const base = 'https://gym.example.com/gym'
    mocks.status.mockResolvedValue({ configured: false, authorized: true, challenged })
    const fetch = vi.fn(async () => new Response('{"token":"webview","user":{"id":"a"}}'))
    vi.stubGlobal('fetch', fetch)
    mocks.native.mockResolvedValueOnce(nativeResponse(base + '/api/config', '{"oidc":true}'))
    await serverConfig(base, { isolated: true })
    mocks.native.mockImplementation(async url => {
      if (url.endsWith('/api/health')) return nativeResponse(url, '{}', status)
      if (url.endsWith('/api/config')) return nativeResponse(url, JSON.stringify({ oidc: provider }))
      return nativeResponse(url, '{"token":"native","user":{"id":"a"}}')
    })
    await expect(oidcRedeem(base, 'code', 'verifier')).resolves.toMatchObject({ token: route })
    const calls = [...mocks.native.mock.calls, ...fetch.mock.calls]
    expect(calls.filter(([, opts]) => opts.method === 'POST')).toHaveLength(1)
    if (route === 'native') expect(mocks.native).toHaveBeenNthCalledWith(3, base + '/api/config',
      expect.objectContaining({ method: 'GET', redirect: 'error' }), expect.objectContaining({ nativeOnly: true }))
  })

  it('does not use a previous certificate-free proof after a failed OIDC health check', async () => {
    const base = 'https://changed-oidc.example'
    const fetch = vi.fn(async () => new Response('{"token":"session","user":{"id":"a"}}'))
    vi.stubGlobal('fetch', fetch)
    mocks.status.mockResolvedValue({ configured: false, authorized: true, challenged: true })
    mocks.native.mockResolvedValue(nativeResponse(base + '/api/oidc/app/redeem', '{"error":"Certificate required"}', 496))
      .mockResolvedValueOnce(nativeResponse(base + '/api/health', '{"ok":true}'))
      .mockResolvedValueOnce(nativeResponse(base + '/api/oidc/app/redeem', '{"token":"session","user":{"id":"a"}}'))
      .mockResolvedValueOnce(nativeResponse(base + '/api/health', '{"error":"Certificate required"}', 496))

    await oidcRedeem(base, 'first-code', 'verifier')
    await expect(oidcRedeem(base, 'second-code', 'verifier')).resolves.toMatchObject({ token: 'session' })
    expect(fetch).toHaveBeenCalledExactlyOnceWith(base + '/api/oidc/app/redeem', expect.objectContaining({
      body: JSON.stringify({ code: 'second-code', verifier: 'verifier' }),
    }))
    expect(mocks.native).toHaveBeenCalledTimes(3)
  })

  it.each([['/gym/api/health', true], ['https://elsewhere.example/api/health', false]])(
    'checks a canonical health redirect to %s before the one-time OIDC POST', async (location, local) => {
      const base = 'https://gym.example.com'
      const path = '/api/oidc/app/redeem'
      const fetch = vi.fn(async () => new Response('{"token":"webview","user":{"id":"a"}}'))
      vi.stubGlobal('fetch', fetch)
      mocks.status.mockResolvedValue({ configured: false, authorized: true })
      _viaNativeForTests.set(base, {})
      mocks.native.mockResolvedValueOnce(new Response(null, { status: 307, headers: { Location: location } }))
        .mockResolvedValueOnce(nativeResponse(base + location, '{"ok":true}'))
        .mockResolvedValueOnce(nativeResponse(base + '/gym' + path, '{"token":"native","user":{"id":"a"}}'))

      await expect(oidcRedeem(base, 'openid-code', 'verifier')).resolves.toMatchObject({ token: local ? 'native' : 'webview' })
      expect(mocks.native.mock.calls.map(([url, opts]) => [url, opts.method])).toEqual(local
        ? [[base + '/api/health', 'GET'], [base + location, 'GET'], [base + '/gym' + path, 'POST']]
        : [[base + '/api/health', 'GET']])
      expect(fetch).toHaveBeenCalledTimes(local ? 0 : 1)
    },
  )

  it.each(['pair', 'oidc'])('ignores a server-supplied sync destination during %s redemption', async method => {
    const base = 'https://gym.example.com'
    mocks.status.mockResolvedValue({ configured: true, authorized: true })
    const response = { token: 'session', user: { id: 'a' }, resolvedBase: 'https://elsewhere.example' }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(response))))

    const result = await (method === 'pair' ? pairRedeem(base, 'ABCD2345') : oidcRedeem(base, 'code', 'verifier'))
    expect(result).toEqual({ token: 'session', user: { id: 'a' } })
    expect(mocks.native).not.toHaveBeenCalled()
  })

  it.each(['http', 'https'])('pairs through a canonical same-origin %s mount without a cached route', async scheme => {
    const base = scheme + '://gym.example.com'
    const fetch = vi.fn().mockRejectedValue(new TypeError('Redirect refused'))
    vi.stubGlobal('fetch', fetch)
    mocks.status.mockResolvedValue({ configured: false })
    mocks.native.mockResolvedValueOnce(new Response(null, { status: 308, headers: { Location: '/gym/api/health' } }))
      .mockResolvedValueOnce(nativeResponse(base + '/gym/api/health', '{"ok":true}'))
      .mockResolvedValueOnce(nativeResponse(base + '/gym/api/pair/redeem', '{"token":"native","user":{"id":"a"}}'))

    await expect(pairRedeem(base, 'ABCD2345')).resolves.toMatchObject({ token: 'native', resolvedBase: base + '/gym' })
    expect(mocks.native.mock.calls.map(([url, opts]) => [url, opts.method])).toEqual([
      [base + '/api/health', 'GET'], [base + '/gym/api/health', 'GET'],
      [base + '/gym/api/pair/redeem', 'POST'],
    ])
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    '/gym/api/oidc/app/redeem',
    'https://other.example/redeem',
    'https://gym.example.com:8443/redeem',
    'http://gym.example.com/redeem',
  ])('does not follow a provider redemption redirect to %s', async location => {
    const base = 'https://gym.example.com'
    const fetch = vi.fn().mockRejectedValue(new TypeError('Redirect refused'))
    vi.stubGlobal('fetch', fetch)
    mocks.status.mockResolvedValue({ configured: false })
    _viaNativeForTests.set(base, {})
    mocks.native.mockResolvedValueOnce(nativeResponse(base + '/api/health', '{"ok":true}'))
      .mockResolvedValueOnce(new Response('{}', { status: 307, headers: { Location: location } }))

    const result = oidcRedeem(base, 'openid-code', 'verifier')
    await expect(result).rejects.toMatchObject({ status: 307 })
    const request = expect.objectContaining({ method: 'POST', redirect: 'error', body: JSON.stringify({ code: 'openid-code', verifier: 'verifier' }) })
    expect(fetch).not.toHaveBeenCalled()
    expect(mocks.native).toHaveBeenCalledTimes(2)
    expect(mocks.native).toHaveBeenLastCalledWith(base + '/api/oidc/app/redeem', request)
  })

  it('does not follow a same-origin redirect using native HTTP once the server requires the WebView', async () => {
    const base = 'https://gym.example.com'
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Redirect refused')))
    mocks.status.mockResolvedValueOnce({ configured: false })
      .mockResolvedValueOnce({ configured: false })
      .mockResolvedValue({ configured: true })
    _viaNativeForTests.set(base, {})
    mocks.native.mockResolvedValueOnce(nativeResponse(base + '/api/health', '{"ok":true}'))
      .mockResolvedValueOnce(new Response(null, { status: 308, headers: { Location: '/gym/api/pair/redeem' } }))

    await expect(pairRedeem(base, 'ABCD2345')).rejects.toMatchObject({ status: 308 })
    expect(mocks.native).toHaveBeenCalledTimes(2)
  })

  it('does not send a timed-out write on a cached native route when the policy check completes late', async () => {
    vi.useFakeTimers()
    const base = 'https://gym.example.com'
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    setRemoteAuth(base, 'TOKEN')
    _viaNativeForTests.set(base, {})
    let reply
    mocks.status.mockReturnValue(new Promise(resolve => { reply = resolve }))

    const result = expect(api('/api/data', { method: 'PUT', body: '{}', timeout: 20 })).rejects.toMatchObject({ code: 'timeout' })
    await vi.advanceTimersByTimeAsync(20)
    await result
    reply({ configured: false })
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.native).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('refuses redirects for protected file uploads and keeps the upload headers', async () => {
    const base = 'https://gym.example.com'
    const fetch = vi.fn(async () => new Response('{"ok":true}'))
    vi.stubGlobal('fetch', fetch)
    mocks.status.mockResolvedValue({ configured: true })
    setRemoteAuth(base, 'TOKEN')
    const blob = new Blob(['image'])
    await expect(apiUpload('/api/media/example', blob, 'image/png', { headers: { 'X-Account': 'u1' } })).resolves.toEqual({ ok: true })
    expect(fetch).toHaveBeenCalledWith(base + '/api/media/example', expect.objectContaining({
      redirect: 'error', method: 'PUT', body: blob,
      headers: { Authorization: 'Bearer TOKEN', 'Content-Type': 'image/png', 'X-Account': 'u1' },
    }))
  })

  it('allows a protected 20 MiB upload to finish over a steady 32 KiB/s uplink', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn(async () => {
      await new Promise(resolve => setTimeout(resolve, 640_000))
      return new Response('{"ok":true}')
    })
    vi.stubGlobal('fetch', fetch)
    mocks.status.mockResolvedValue({ configured: true })
    setRemoteAuth('https://gym.example.com', 'TOKEN')

    const upload = apiUpload('/api/media/example', new Blob([new Uint8Array(20 * 1024 ** 2)]), 'video/mp4')
      .catch(error => ({ code: error.code }))
    await vi.advanceTimersByTimeAsync(640_000)
    await expect(upload).resolves.toEqual({ ok: true })
    expect(fetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ redirect: 'error' }))
  })

  it.each(['connection lost', 'redirect refused'])('reports %s during a protected upload as a transport failure', async reason => {
    const fetch = vi.fn().mockRejectedValue(new TypeError(reason))
    vi.stubGlobal('fetch', fetch)
    mocks.status.mockResolvedValue({ configured: true })
    setRemoteAuth('https://gym.example.com', 'TOKEN')

    const error = await apiUpload('/api/media/example', new Blob(['image']), 'image/png').catch(e => e)
    expect(error).toMatchObject({ code: 'network' })
    expect(error.status).toBeUndefined()
    expect(fetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ redirect: 'error' }))
    expect(mocks.native).not.toHaveBeenCalled()
  })

  it('allows a protected 20 MiB upload to finish after 31 minutes on a steady 10 KiB/s uplink', async () => {
    vi.useFakeTimers()
    const transferMs = Math.ceil(20 * 1024 ** 2 / (10 * 1024) * 1000)
    vi.stubGlobal('fetch', vi.fn(async () => {
      await new Promise(resolve => setTimeout(resolve, transferMs))
      return new Response('{"ok":true}')
    }))
    mocks.status.mockResolvedValue({ configured: true })
    setRemoteAuth('https://gym.example.com', 'TOKEN')

    const upload = apiUpload('/api/media/example', new Blob([new Uint8Array(20 * 1024 ** 2)]), 'video/mp4')
      .catch(error => ({ code: error.code }))
    await vi.advanceTimersByTimeAsync(transferMs)
    await expect(upload).resolves.toEqual({ ok: true })
  })

  it('times out a stalled small protected upload shortly after the usual idle wait', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn(() => new Promise(() => {}))
    vi.stubGlobal('fetch', fetch)
    mocks.status.mockResolvedValue({ configured: true })
    setRemoteAuth('https://gym.example.com', 'TOKEN')

    const upload = apiUpload('/api/media/example', new Blob(['image']), 'image/png', { idleMs: 60_000 })
    const outcome = upload.catch(error => error.code)
    await vi.advanceTimersByTimeAsync(60_000)
    const { signal } = fetch.mock.calls[0][1]
    expect(signal.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(100)
    expect(signal.aborted).toBe(true)
    await expect(outcome).resolves.toBe('timeout')
  })

  it('returns to the normal wait for a protected upload response body', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn(async () => ({ text: () => new Promise(() => {}) })))
    mocks.status.mockResolvedValue({ configured: true })
    setRemoteAuth('https://gym.example.com', 'TOKEN')

    const upload = apiUpload('/api/media/example', new Blob(['image']), 'image/png', { idleMs: 20 })
    const rejected = expect(upload).rejects.toMatchObject({ code: 'timeout' })
    await vi.advanceTimersByTimeAsync(20)
    await rejected
  })

  it('times out a stalled certificate policy check before starting any media transfer', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn(), XHR = vi.fn()
    vi.stubGlobal('fetch', fetch)
    setRemoteAuth('https://gym.example.com', 'TOKEN')
    let reply
    mocks.status.mockReturnValue(new Promise(resolve => { reply = resolve }))

    const download = expect(apiBlob('/api/media/example', { idleMs: 20 })).rejects.toMatchObject({ code: 'timeout' })
    const upload = expect(apiUpload('/api/media/example', new Blob(['image']), 'image/png', { idleMs: 20, XHR }))
      .rejects.toMatchObject({ code: 'timeout' })
    await vi.advanceTimersByTimeAsync(20)
    await Promise.all([download, upload])
    reply({ configured: false })
    await vi.advanceTimersByTimeAsync(0)
    expect(fetch).not.toHaveBeenCalled()
    expect(XHR).not.toHaveBeenCalled()
  })

  it('cancels the protected upload when its account retires, even if fetch does not settle on abort', async () => {
    let started
    const fetchSignal = new Promise(resolve => { started = resolve })
    const fetch = vi.fn((_, { signal }) => {
      started(signal)
      return new Promise(() => {})
    })
    vi.stubGlobal('fetch', fetch)
    mocks.status.mockResolvedValue({ configured: true })
    setRemoteAuth('https://gym.example.com', 'TOKEN')
    const controller = new AbortController()

    const result = expect(apiUpload('/api/media/example', new Blob(['image']), 'image/png', { signal: controller.signal }))
      .rejects.toMatchObject({ code: 'network' })
    const signal = await fetchSignal
    expect(signal.aborted).toBe(false)
    controller.abort()
    await result
    expect(signal.aborted).toBe(true)
  })
})

// The workout screen's "left" beacon went to https://localhost/api/activity on every phone, paired
// or not: Capacitor's asset server answered it with index.html (Android QA, v1.3.9).
describe('the "left" beacon on the phone build', () => {
  it('is never sent, paired or not: the api() call beside it is the one that reaches the server', () => {
    const sendBeacon = vi.fn(() => true)
    vi.stubGlobal('navigator', { ...navigator, sendBeacon })
    expect(beacon('/api/activity', { active: false })).toBe(false)
    setRemoteAuth('https://gym.example.com', 'TOKEN')
    expect(beacon('/api/activity', { active: false })).toBe(false)
    expect(sendBeacon).not.toHaveBeenCalled()
  })
})
