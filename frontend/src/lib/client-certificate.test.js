// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { _viaNativeForTests, selectClientCertificate, setAccessHeaders } from './api.js'
import { chooseLocal, connect, connectWithProvider, forgetRemote, loadRemote } from './remote.js'
import { clientCertificateAvailable, probeWithClientCertificate, restoreClientCertificateServer } from './client-certificate.ts'

const mocks = vi.hoisted(() => ({
  platform: 'android', native: true, available: true, activate: vi.fn(), status: vi.fn(),
  load: vi.fn(), save: vi.fn(), remove: vi.fn(), retire: vi.fn(), redeem: vi.fn(), auth: vi.fn(), clearAccess: vi.fn(),
  beginSelection: vi.fn(), select: vi.fn(), cancelSelection: vi.fn(),
  http: vi.fn(),
}))
vi.mock('@capacitor/core', () => ({
  CapacitorHttp: { request: mocks.http },
  Capacitor: {
    getPlatform: () => mocks.platform, isNativePlatform: () => mocks.native,
    isPluginAvailable: () => mocks.available,
  },
  registerPlugin: () => ({
    activate: mocks.activate, status: mocks.status, beginSelection: mocks.beginSelection,
    select: mocks.select, cancelSelection: mocks.cancelSelection,
  }),
}))
vi.mock('./mobile.js', () => ({
  MOBILE: true, loadRemoteFile: mocks.load, saveRemoteFile: mocks.save,
  retireCertificateRevocation: mocks.retire, removeDeletedPairing: mocks.remove,
}))
vi.mock('./api.js', async importOriginal => ({
  ...await importOriginal(), pairRedeem: mocks.redeem, setRemoteAuth: mocks.auth,
}))
vi.mock('./cf-access.js', () => ({ clearCfAccess: mocks.clearAccess }))

const GYM = 'https://gym.example.com'
const NEXT = 'https://gym.example.com:8443'
const user = { id: 'user' }

beforeEach(async () => {
  mocks.platform = 'android'
  mocks.native = true
  mocks.available = true
  mocks.load.mockResolvedValue({ mode: 'remote', base: GYM + '/gym', user })
  mocks.save.mockReset().mockResolvedValue(true)
  mocks.retire.mockReset().mockResolvedValue(true)
  mocks.activate.mockReset().mockResolvedValue({})
  mocks.status.mockReset().mockResolvedValue({ configured: false })
  mocks.beginSelection.mockReset().mockResolvedValue(undefined)
  mocks.select.mockReset().mockImplementation(async ({ automatic }) => ({ configured: !automatic }))
  mocks.cancelSelection.mockReset().mockResolvedValue(undefined)
  mocks.http.mockReset()
  mocks.redeem.mockReset().mockResolvedValue({ user, token: 'token' })
  vi.stubGlobal('fetch', vi.fn(async () => new Response()))
  await restoreClientCertificateServer(GYM + '/gym')
  vi.clearAllMocks()
})

afterEach(() => {
  _viaNativeForTests.clear()
  setAccessHeaders({}, '')
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('client certificate picker probe', () => {
  it('probes the exact HTTPS endpoint without redirects or authorization changes, then asks native for the live filters', async () => {
    const fetch = vi.fn(async () => { throw new TypeError('The proxy refused the handshake') })
    vi.stubGlobal('fetch', fetch)
    await expect(selectClientCertificate(NEXT + '/gym/?ignored=1#fragment')).resolves.toEqual({ configured: true })
    const { id } = mocks.beginSelection.mock.calls[0][0]
    expect(mocks.beginSelection).toHaveBeenCalledWith({ server: NEXT, id })
    expect(fetch).toHaveBeenCalledWith(NEXT + '/gym/api/health', {
      redirect: 'error', cache: 'no-store', signal: expect.any(AbortSignal),
    })
    expect(mocks.select).toHaveBeenCalledWith({ server: NEXT, id, reached: false })
    expect(mocks.beginSelection.mock.invocationCallOrder[0]).toBeLessThan(fetch.mock.invocationCallOrder[0])
    expect(mocks.activate).not.toHaveBeenCalled()
  })

  it('gives up on a stalled probe and opens the unfiltered picker only on explicit request', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn(() => new Promise(() => {}))
    vi.stubGlobal('fetch', fetch)
    mocks.select.mockRejectedValueOnce({ code: 'probe-failed' })
    const result = selectClientCertificate(GYM).catch(error => error)
    await vi.advanceTimersByTimeAsync(5000)
    expect(await result).toMatchObject({ code: 'probe-failed' })
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true)
    expect(mocks.select.mock.calls[0][0]).toMatchObject({ server: GYM, reached: false })
    await selectClientCertificate(GYM, { unfiltered: true })
    expect(mocks.select).toHaveBeenLastCalledWith({ server: GYM, id: expect.any(String), unfiltered: true })
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('stops reading the health response before opening KeyChain', async () => {
    const fetch = vi.fn(async () => new Response(new ReadableStream()))
    vi.stubGlobal('fetch', fetch)
    mocks.select.mockImplementationOnce(async () => {
      expect(fetch.mock.calls[0][1].signal.aborted).toBe(true)
      return { configured: true }
    })
    await expect(selectClientCertificate(GYM)).resolves.toEqual({ configured: true })
    expect(mocks.select.mock.calls[0][0]).toMatchObject({ server: GYM, reached: true })
  })

  it.each([NEXT, 'https://other.example.com'])('cancels the old selection when switching to %s', async next => {
    const fetch = vi.fn()
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce(new Response())
    vi.stubGlobal('fetch', fetch)
    const controller = new AbortController()
    const pending = selectClientCertificate(GYM, { signal: controller.signal }).catch(error => error)
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    const { id } = mocks.beginSelection.mock.calls[0][0]
    controller.abort()
    await expect(pending).resolves.toMatchObject({ code: 'cancelled' })
    expect(mocks.cancelSelection).toHaveBeenCalledWith({ id })
    expect(mocks.select).not.toHaveBeenCalled()
    await selectClientCertificate(next)
    expect(mocks.select).toHaveBeenLastCalledWith({ server: next, id: expect.any(String), reached: true })
  })

  it('lets passive discovery restore authorization before arming the picker probe', async () => {
    await restoreClientCertificateServer('')
    mocks.status.mockResolvedValue({ configured: true })
    let finishDiscovery
    const discover = vi.fn(() => new Promise(resolve => { finishDiscovery = resolve }))
    const pending = probeWithClientCertificate(NEXT, () => true, discover)
    await vi.waitFor(() => expect(discover).toHaveBeenCalledOnce())
    vi.stubGlobal('fetch', vi.fn(async () => new Response()))
    const choosing = selectClientCertificate(NEXT)
    expect(mocks.beginSelection).not.toHaveBeenCalled()
    let finishRestore
    mocks.activate.mockImplementationOnce(() => new Promise(resolve => { finishRestore = resolve }))
    finishDiscovery(null)
    await vi.waitFor(() => expect(finishRestore).toBeTypeOf('function'))
    expect(mocks.beginSelection).not.toHaveBeenCalled()
    finishRestore({})
    await pending
    await choosing
    expect(mocks.activate).toHaveBeenLastCalledWith({ server: '' })
    expect(mocks.activate.mock.invocationCallOrder.at(-1)).toBeLessThan(mocks.beginSelection.mock.invocationCallOrder[0])
  })

  it('reports cancellation if the caller aborts while native setup is pending', async () => {
    const controller = new AbortController()
    mocks.beginSelection.mockImplementationOnce(() => new Promise(() => {}))
    const pending = expect(selectClientCertificate(GYM, { signal: controller.signal })).rejects.toMatchObject({ code: 'cancelled' })

    await vi.waitFor(() => expect(mocks.beginSelection).toHaveBeenCalledOnce())
    controller.abort()
    await pending
    expect(mocks.select).not.toHaveBeenCalled()
  })

  it.each([false, true])('releases the picker queue once native confirms cancellation (unfiltered: %s)', async unfiltered => {
    const controller = new AbortController()
    const selection = Promise.withResolvers()
    const cancellation = Promise.withResolvers()
    mocks.select.mockReturnValueOnce(selection.promise)
    mocks.cancelSelection.mockReturnValueOnce(cancellation.promise)
    const choosing = selectClientCertificate(GYM, { unfiltered, signal: controller.signal }).catch(error => error)
    await vi.waitFor(() => expect(mocks.select).toHaveBeenCalledOnce())
    const restoring = restoreClientCertificateServer(NEXT)
    try {
      controller.abort()
      expect(mocks.cancelSelection).toHaveBeenCalledWith({ id: mocks.select.mock.calls[0][0].id })
      expect(mocks.activate).not.toHaveBeenCalled()

      cancellation.resolve()
      await vi.waitFor(() => expect(mocks.activate).toHaveBeenCalledWith({ server: NEXT }), { timeout: 500 })
      await expect(choosing).resolves.toMatchObject({ code: 'cancelled' })
    } finally {
      cancellation.resolve()
      selection.resolve({ configured: true })
      await Promise.all([choosing, restoring])
    }
  })
})

describe('client certificate authorization for pairing', () => {
  it('is only available in the Android app with the native plugin', () => {
    expect(clientCertificateAvailable()).toBe(true)
    mocks.platform = 'ios'
    expect(clientCertificateAvailable()).toBe(false)
    mocks.platform = 'android'
    mocks.native = false
    expect(clientCertificateAvailable()).toBe(false)
    mocks.native = true
    mocks.available = false
    expect(clientCertificateAvailable()).toBe(false)
  })

  it('restores the saved origin on startup and authorizes a changed port before redeeming', async () => {
    const remote = await loadRemote()
    expect(mocks.activate).not.toHaveBeenCalled()
    await restoreClientCertificateServer(remote.base)
    expect(mocks.activate).toHaveBeenLastCalledWith({ server: GYM })
    mocks.redeem.mockImplementationOnce(async () => {
      expect(mocks.activate).toHaveBeenLastCalledWith({ server: NEXT })
      return { user, token: 'token' }
    })
    const session = { mode: 'remote', base: NEXT + '/other', token: 'token', user, pairingId: expect.any(String) }
    await expect(connect('https://GYM.example.com:8443/other/', 'ABCD2345')).resolves.toEqual(session)
    expect(mocks.save).toHaveBeenCalledWith(session)
    expect(mocks.auth).not.toHaveBeenCalled()
    expect(mocks.redeem).toHaveBeenCalledWith(NEXT + '/other', 'ABCD2345')
    expect(mocks.activate).toHaveBeenLastCalledWith({ server: NEXT, prune: true })
    await forgetRemote()
    expect(mocks.activate).toHaveBeenLastCalledWith({ server: '', forget: true })
    expect(mocks.clearAccess).toHaveBeenCalledOnce()
  })

  it('pairs when the user chooses a client certificate after the pairing request would have timed out', async () => {
    vi.useFakeTimers()
    const { pairRedeem } = await vi.importActual('./api.js')
    mocks.redeem.mockImplementationOnce(pairRedeem)
    let selected = false
    mocks.select.mockImplementationOnce(async () => {
      await new Promise(resolve => setTimeout(resolve, 25000))
      selected = true
      return { configured: true }
    })
    mocks.status.mockImplementation(async () => ({ configured: selected, authorized: true }))
    const pairingPosts = []
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      if (url === NEXT + '/api/health') return new Response('Client certificate required', { status: 400 })
      if (url !== NEXT + '/api/pair/redeem' || init.method !== 'POST') throw new Error(`Unexpected request: ${url}`)
      pairingPosts.push(selected)
      // The TLS handshake cannot complete before the user has chosen the credential.
      if (!selected) await new Promise(resolve => setTimeout(resolve, 25000))
      return new Response(JSON.stringify({ user, token: 'token' }))
    }))

    const result = connect(NEXT, 'ABCD2345').catch(error => ({ code: error.code }))
    await vi.advanceTimersByTimeAsync(25000)

    await expect(result).resolves.toEqual({ mode: 'remote', base: NEXT, token: 'token', user, pairingId: expect.any(String) })
    expect(pairingPosts).toEqual([true])
  })

  it('does not send the pairing code when automatic certificate selection is canceled', async () => {
    mocks.select.mockRejectedValueOnce({ code: 'no-selection' })
    await expect(connect(NEXT, 'ABCD2345')).rejects.toMatchObject({ code: 'client-certificate' })
    expect(mocks.redeem).not.toHaveBeenCalled()
    expect(mocks.save).not.toHaveBeenCalled()
    expect(mocks.activate).toHaveBeenLastCalledWith({ server: GYM, prune: false })
  })

  it.each([
    ['certificate-change', 'Change client certificate'],
    ['certificate-select', 'Select client certificate'],
  ])('requires an explicit %s before modifying the live pairing at the same origin', async (code, message) => {
    mocks.select.mockRejectedValueOnce({ code })
    await expect(connect(GYM, 'ABCD2345')).rejects.toMatchObject({ code: 'client-certificate', message })
    expect(mocks.select).toHaveBeenCalledWith(expect.objectContaining({ automatic: true, preserveSelection: true }))
    expect(mocks.redeem).not.toHaveBeenCalled()
    expect(mocks.save).not.toHaveBeenCalled()
    expect(mocks.activate).toHaveBeenLastCalledWith({ server: GYM, prune: false })
  })

  it('still redeems an ordinary pairing when Android cannot represent the HTTPS origin', async () => {
    mocks.beginSelection.mockRejectedValueOnce({ code: 'https-required' })
    const base = 'https://my_gym.example'
    await expect(connect(base, 'ABCD2345')).resolves.toMatchObject({ base })
    expect(mocks.redeem).toHaveBeenCalledWith(base, 'ABCD2345')
  })

  it('waits for an explicit certificate-free choice after a challenge even when public health succeeds', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"ok":true}')))
    mocks.select.mockImplementation(async ({ healthy, allowWithoutCertificate }) => {
      if (!healthy) throw Object.assign(new Error('No matching credential'), { code: 'no-selection' })
      if (!allowWithoutCertificate) throw { code: 'certificate-choice' }
      return { configured: false, authorized: true, challenged: true }
    })

    await expect(connect(NEXT, 'ABCD2345')).rejects.toMatchObject({ code: 'certificate-choice' })
    expect(mocks.redeem).not.toHaveBeenCalled()
    await expect(connect(NEXT, 'ABCD2345', { allowWithoutCertificate: true })).resolves.toMatchObject({ base: NEXT, user })
    expect(mocks.select).toHaveBeenLastCalledWith(expect.objectContaining({ automatic: true, healthy: true, allowWithoutCertificate: true }))
    expect(mocks.redeem).toHaveBeenCalledOnce()
  })

  it('checks a certificate-free same-origin mount before sending the code once', async () => {
    const { pairRedeem } = await vi.importActual('./api.js')
    mocks.redeem.mockImplementationOnce(pairRedeem)
    mocks.status.mockResolvedValue({ configured: false, authorized: true, challenged: true })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('CORS')))
    mocks.http.mockResolvedValueOnce({ status: 308, headers: { Location: '/gym/api/health' } })
      .mockResolvedValueOnce({ status: 200, data: '{"ok":true}' })
      .mockResolvedValueOnce({ status: 200, data: JSON.stringify({ token: 'token', user }) })
    try {
      await expect(connect(NEXT, 'ABCD2345', { allowWithoutCertificate: true })).resolves.toMatchObject({ base: NEXT + '/gym', user })
      expect(mocks.select).toHaveBeenCalledWith(expect.objectContaining({ healthy: true, allowWithoutCertificate: true }))
      expect(mocks.http.mock.calls.map(([r]) => [r.method, r.url])).toEqual([
        ['GET', NEXT + '/api/health'], ['GET', NEXT + '/gym/api/health'], ['POST', NEXT + '/gym/api/pair/redeem'],
      ])
    } finally { _viaNativeForTests.clear() }
  })

  it('asks before provider sign-in when public health works but TLS requested a certificate', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"ok":true}')))
    mocks.select.mockImplementation(async ({ healthy, allowWithoutCertificate }) => {
      if (healthy && !allowWithoutCertificate) throw { code: 'certificate-choice' }
      return { configured: false, authorized: true, challenged: true }
    })
    const signIn = vi.fn(async () => ({ user, token: 'token' }))
    await expect(connectWithProvider(NEXT, 'Provider', signIn)).rejects.toMatchObject({ code: 'certificate-choice' })
    expect(signIn).not.toHaveBeenCalled()
    await expect(connectWithProvider(NEXT, 'Provider', signIn, { allowWithoutCertificate: true })).resolves.toMatchObject({ base: NEXT })
    expect(signIn).toHaveBeenCalledExactlyOnceWith(NEXT, 'Provider')
  })

  it.each([false, true])('pairs without an installed certificate when WebView health readability is %s', async readable => {
    const base = NEXT + '/gym'
    const access = { 'CF-Access-Client-Id': 'id', 'CF-Access-Client-Secret': 'test-secret' }
    setAccessHeaders(access, NEXT)
    const { pairRedeem, setRemoteAuth } = await vi.importActual('./api.js')
    setRemoteAuth(GYM, 'other-pairing-bearer')
    mocks.redeem.mockImplementationOnce(pairRedeem)
    mocks.status.mockResolvedValue({ configured: false, authorized: true, challenged: true, problem: 'unavailable' })
    mocks.select.mockImplementationOnce(async ({ healthy }) => {
      if (!healthy) throw Object.assign(new Error('No matching credential'), { code: 'no-selection' })
      return { configured: false, authorized: true, challenged: true }
    })
    const fetch = vi.fn(async url => {
      if (readable && url.endsWith('/api/health')) return new Response('{"ok":true}')
      throw new TypeError('Response blocked by CORS')
    })
    vi.stubGlobal('fetch', fetch)
    mocks.http.mockImplementation(async ({ url }) => url.endsWith('/api/health')
      ? { status: 200, data: '{"ok":true}' }
      : { status: 200, data: JSON.stringify({ token: 'token', user }) })

    try { await expect(connect(base, 'ABCD2345')).resolves.toMatchObject({ base, user }) }
    finally { setRemoteAuth('', null) }
    expect(fetch).toHaveBeenCalledOnce()
    expect(mocks.http).toHaveBeenNthCalledWith(1, expect.objectContaining({
      url: base + '/api/health', method: 'GET', disableRedirects: true, data: undefined,
      headers: { Accept: 'application/json', ...access, 'User-Agent': 'openGym/' + __APP_VERSION__ + ' (+https://opengym.ch)' },
      connectTimeout: 5000, readTimeout: 5000,
    }))
    expect(mocks.http).toHaveBeenNthCalledWith(2, expect.objectContaining({
      url: base + '/api/pair/redeem', method: 'POST', disableRedirects: true, data: { code: 'ABCD2345' },
    }))
    expect(mocks.http).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['is refused', { status: 496, data: 'Client certificate required' }],
    ['returns a different port', { status: 200, url: GYM + '/api/health', data: '{"ok":true}' }],
  ])('keeps readable WebView health when the native probe %s', async (_, response) => {
    const { pairRedeem } = await vi.importActual('./api.js')
    mocks.redeem.mockImplementationOnce(pairRedeem)
    const fetch = vi.fn(async url => url.endsWith('/api/health') ? new Response('{"ok":true}')
      : new Response(JSON.stringify({ token: 'token', user })))
    vi.stubGlobal('fetch', fetch)
    mocks.status.mockResolvedValue({ configured: false, authorized: true, challenged: true })
    mocks.http.mockResolvedValue(response)

    await expect(connect(NEXT, 'ABCD2345')).resolves.toMatchObject({ base: NEXT, user })
    expect(mocks.http).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      url: NEXT + '/api/health', method: 'GET', disableRedirects: true,
    }))
    expect(mocks.select).toHaveBeenCalledWith(expect.objectContaining({ automatic: true, healthy: true }))
    expect(fetch).toHaveBeenLastCalledWith(NEXT + '/api/pair/redeem', expect.objectContaining({ method: 'POST', redirect: 'error' }))
  })

  it.each([[496, 'Client certificate required'], [307, '{"ok":true}'], [200, '<html>Sign in</html>']])(
    'leaves pairing protected when the native health probe responds with %s and %s', async (status, data) => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
      mocks.status.mockResolvedValue({ configured: false, authorized: true, challenged: true, problem: 'unavailable' })
      mocks.http.mockResolvedValue({ status, data, headers: { location: GYM + '/api/health' } })
      mocks.select.mockRejectedValueOnce({ code: 'no-selection' })

      await expect(connect(NEXT, 'ABCD2345')).rejects.toMatchObject({ code: 'client-certificate' })
      expect(mocks.http).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        url: NEXT + '/api/health', method: 'GET', disableRedirects: true,
      }))
      expect(mocks.select).toHaveBeenCalledWith(expect.objectContaining({ healthy: false }))
      expect(mocks.redeem).not.toHaveBeenCalled()
    },
  )

  it.each([false, true])('keeps the configured certificate when WebView health readability is %s', async readable => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      if (readable) return new Response('{"ok":true}')
      throw new TypeError('Response blocked by CORS')
    }))
    mocks.status.mockResolvedValue({ configured: true, authorized: true, challenged: true })

    await expect(connect(NEXT, 'ABCD2345')).resolves.toMatchObject({ base: NEXT, user })
    expect(mocks.http).not.toHaveBeenCalled()
    expect(mocks.select).toHaveBeenCalledWith(expect.objectContaining({ healthy: readable }))
  })

  it('uses the entered server’s Access credentials to check whether pairing needs a certificate', async () => {
    const access = { 'CF-Access-Client-Id': 'id', 'CF-Access-Client-Secret': 'test-secret' }
    setAccessHeaders(access, NEXT)
    const fetch = vi.fn(async (_url, { headers }) => headers?.['CF-Access-Client-Secret'] === 'test-secret'
      ? new Response('{"ok":true}') : new Response('Access denied', { status: 403 }))
    vi.stubGlobal('fetch', fetch)

    await connect(NEXT, 'ABCD2345')
    expect(fetch).toHaveBeenLastCalledWith(NEXT + '/api/health', expect.objectContaining({ headers: access, redirect: 'error' }))
    expect(mocks.select).toHaveBeenLastCalledWith(expect.objectContaining({ automatic: true, healthy: true }))

    await connect(GYM, 'ABCD2345')
    expect(fetch.mock.lastCall[1].headers).toBeUndefined()
    expect(mocks.select).toHaveBeenLastCalledWith(expect.objectContaining({ automatic: true, healthy: false }))

    await selectClientCertificate(NEXT)
    expect(fetch.mock.lastCall[1].headers).toBeUndefined()
  })

  it.each([
    ['a proxy refusal', () => new Response('{"ok":true}', { status: 403 })],
    ['a successful login page', () => new Response('<html>Sign in</html>')],
    ['unrelated JSON', () => new Response('{"service":"proxy"}')],
  ])('does not treat %s as a healthy openGym response', async (_, response) => {
    vi.stubGlobal('fetch', vi.fn(async () => response()))
    await connect(NEXT, 'ABCD2345')
    expect(mocks.select).toHaveBeenCalledWith(expect.objectContaining({ automatic: true, reached: true, healthy: false }))
  })

  it('keeps the automatic probe bounded when the health response body stalls', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: () => new Promise(() => {}) })))
    const pairing = connect(NEXT, 'ABCD2345')

    await vi.advanceTimersByTimeAsync(5000)
    await pairing
    expect(mocks.select).toHaveBeenCalledWith(expect.objectContaining({ automatic: true, reached: true, healthy: false }))
  })

  it('gives certificate-free health its own budget after WebView health stalls', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    mocks.status.mockResolvedValue({ configured: false, authorized: true, challenged: true })
    const health = Promise.withResolvers()
    mocks.http.mockReturnValueOnce(health.promise)
    mocks.select.mockImplementationOnce(async ({ healthy }) => {
      if (!healthy) throw { code: 'no-selection' }
      return { configured: false, authorized: true, challenged: true }
    })
    const pairing = connect(NEXT, 'ABCD2345').catch(error => error)

    await vi.advanceTimersByTimeAsync(5000)
    await vi.advanceTimersByTimeAsync(4000)
    health.resolve({ status: 200, data: '{"ok":true}' })

    await expect(pairing).resolves.toMatchObject({ base: NEXT, user })
    expect(mocks.http).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ url: NEXT + '/api/health' }))
    expect(mocks.select).toHaveBeenCalledWith(expect.objectContaining({ healthy: true }))
    expect(mocks.redeem).toHaveBeenCalledOnce()
  })

  it('restores the old origin after failed pairing and avoids redeem on a bridge failure', async () => {
    mocks.redeem.mockRejectedValueOnce(new Error('connection failed'))
    await expect(connect(NEXT, 'ABCD2345')).rejects.toThrow('connection failed')
    expect(mocks.activate).toHaveBeenLastCalledWith({ server: GYM, prune: false })
    mocks.redeem.mockClear()
    mocks.activate.mockRejectedValueOnce(new Error('bridge unavailable'))
    await expect(connect(NEXT, 'ABCD2345')).rejects.toMatchObject({ code: 'client-certificate' })
    expect(mocks.redeem).not.toHaveBeenCalled()
    expect(mocks.activate).toHaveBeenLastCalledWith({ server: GYM, prune: false })
  })

  it('only authorizes a draft discovery probe after selection and restores the pairing afterward', async () => {
    await restoreClientCertificateServer('')
    mocks.activate.mockClear()
    const probe = vi.fn(async () => ({ oidc: true }))
    await probeWithClientCertificate(NEXT, () => true, probe)
    expect(mocks.activate).not.toHaveBeenCalled()
    mocks.status.mockResolvedValue({ configured: true })
    await expect(probeWithClientCertificate(NEXT, () => true, probe)).resolves.toEqual({ oidc: true })
    expect(mocks.activate.mock.calls).toEqual([[{ server: NEXT }], [{ server: '' }]])
  })

  it.each([false, true])('isolates discovery for a different HTTPS draft while paired (configured: %s)', async configured => {
    mocks.status.mockResolvedValue({ configured })
    const probe = vi.fn()
    const config = { oidc: true }
    const isolated = vi.fn(async () => config)
    await expect(probeWithClientCertificate(NEXT, () => true, probe, isolated)).resolves.toEqual(configured ? null : config)
    expect(mocks.activate).not.toHaveBeenCalled()
    expect(probe).not.toHaveBeenCalled()
    expect(isolated).toHaveBeenCalledTimes(configured ? 0 : 1)
  })

  it('isolates discovery for an HTTP draft while paired to HTTPS', async () => {
    const run = vi.fn()
    const config = { oidc: true }
    const isolated = vi.fn(async () => config)
    await expect(probeWithClientCertificate('http://gym.example.com', () => true, run, isolated)).resolves.toEqual(config)
    expect(run).not.toHaveBeenCalled()
    expect(isolated).toHaveBeenCalledOnce()
    expect(mocks.status).not.toHaveBeenCalled()
    expect(mocks.activate).not.toHaveBeenCalled()
  })

  it('skips a draft that changed while its authorization was being prepared', async () => {
    await restoreClientCertificateServer('')
    mocks.status.mockResolvedValue({ configured: true })
    let current = true
    mocks.activate.mockImplementationOnce(async () => { current = false })
    const probe = vi.fn()
    await expect(probeWithClientCertificate(NEXT, () => current, probe)).resolves.toBeNull()
    expect(probe).not.toHaveBeenCalled()
    expect(mocks.activate).toHaveBeenLastCalledWith({ server: '' })
  })

  it('orders a local-mode write after a pairing already in progress', async () => {
    let finishPairing
    let startPairing
    const started = new Promise(resolve => { startPairing = resolve })
    mocks.redeem.mockImplementationOnce(() => {
      startPairing()
      return new Promise(resolve => { finishPairing = resolve })
    })
    const connecting = connect(NEXT, 'ABCD2345')
    await started
    const leaving = forgetRemote()
    expect(mocks.save).not.toHaveBeenCalled()
    finishPairing({ user, token: 'token' })
    await Promise.all([connecting, leaving])
    expect(mocks.save.mock.calls.map(([session]) => session)).toEqual([
      { mode: 'remote', base: NEXT, user, token: 'token', pairingId: expect.any(String) },
      { mode: 'local', certificateRevocationPending: true, certificateRevocationId: expect.any(String) },
    ])
    expect(mocks.retire).toHaveBeenCalledExactlyOnceWith(mocks.save.mock.lastCall[0].certificateRevocationId)
    expect(mocks.activate).toHaveBeenLastCalledWith({ server: '', forget: true })
  })

  it('finishes sign-out and blocks reuse of a saved alias until a failed revocation can be retried', async () => {
    mocks.activate.mockRejectedValueOnce(new Error('bridge unavailable'))
    await forgetRemote()
    expect(mocks.auth).toHaveBeenCalledWith('', null)
    expect(mocks.save).toHaveBeenLastCalledWith({
      mode: 'local', certificateRevocationPending: true, certificateRevocationId: expect.any(String),
    })

    mocks.status.mockResolvedValue({ configured: true })
    const discover = vi.fn()
    mocks.activate.mockRejectedValueOnce(new Error('bridge unavailable'))
    await expect(probeWithClientCertificate(GYM, () => true, discover)).resolves.toBeNull()
    expect(discover).not.toHaveBeenCalled()
    mocks.activate.mockRejectedValueOnce(new Error('bridge unavailable'))
    await expect(connect(GYM, 'ABCD2345')).rejects.toMatchObject({ code: 'client-certificate' })
    expect(mocks.redeem).not.toHaveBeenCalled()

    await selectClientCertificate(GYM)
    expect(mocks.activate).toHaveBeenLastCalledWith({ server: '', forget: true })
    expect(mocks.activate.mock.invocationCallOrder.at(-1)).toBeLessThan(mocks.beginSelection.mock.invocationCallOrder[0])
    expect(mocks.retire).toHaveBeenCalledExactlyOnceWith(mocks.save.mock.lastCall[0].certificateRevocationId)
  })

  it('keeps the live alias and session when the pending marker cannot be saved', async () => {
    mocks.save.mockResolvedValueOnce(false)

    await expect(forgetRemote()).rejects.toMatchObject({ code: 'client-certificate' })
    expect(mocks.activate).not.toHaveBeenCalled()
    expect(mocks.save).toHaveBeenCalledOnce()
    expect(mocks.auth).not.toHaveBeenCalled()
    expect(mocks.clearAccess).not.toHaveBeenCalled()

    await forgetRemote()
    expect(mocks.retire).toHaveBeenCalledExactlyOnceWith(mocks.save.mock.lastCall[0].certificateRevocationId)
    expect(mocks.auth).toHaveBeenCalledWith('', null)
  })

  it('still revokes a deleted account’s certificate if the disk refuses both operations', async () => {
    mocks.save.mockResolvedValueOnce(false)
    mocks.remove.mockRejectedValueOnce(new Error('unavailable'))
    await forgetRemote({ deleted: true })
    expect(mocks.remove).toHaveBeenCalledOnce()
    expect(mocks.activate).toHaveBeenLastCalledWith({ server: '', forget: true })
    expect(mocks.auth).toHaveBeenCalledWith('', null)
    expect(mocks.clearAccess).toHaveBeenCalledOnce()
  })

  it('keeps mobile onboarding open when the iOS local-mode write fails', async () => {
    mocks.platform = 'ios'
    mocks.save.mockResolvedValueOnce(false)

    await expect(chooseLocal()).rejects.toThrow('Could not save')
    await expect(chooseLocal()).resolves.toBeUndefined()
    expect(mocks.activate).not.toHaveBeenCalled()
    mocks.save.mockResolvedValueOnce(false)
    await expect(forgetRemote()).rejects.toThrow('Could not save')
    expect(mocks.auth).not.toHaveBeenCalled()
  })

  it.each(['pairing code', 'identity provider'])('keeps the old alias when the new pairing file fails to save after using a %s', async method => {
    mocks.save.mockResolvedValueOnce(false)

    const attempt = method === 'pairing code'
      ? connect(NEXT, 'ABCD2345')
      : connectWithProvider(NEXT, 'Provider', async () => ({ user, token: 'token' }))
    await expect(attempt).rejects.toThrow(method === 'pairing code' ? 'Could not save. Make a new code.' : /^Could not save$/)
    expect(mocks.activate).toHaveBeenLastCalledWith({ server: GYM, prune: false })
    expect(mocks.activate.mock.calls.some(([options]) => options.prune)).toBe(false)
    expect(mocks.auth).not.toHaveBeenCalled()
  })

  it('retries persisted revocation on boot before discovery can reuse a saved alias', async () => {
    let acknowledge
    mocks.activate.mockImplementationOnce(() => new Promise(resolve => { acknowledge = resolve }))
    const restored = restoreClientCertificateServer('', true)
    await vi.waitFor(() => expect(mocks.activate).toHaveBeenCalledWith({ server: '', forget: true }))
    expect(mocks.save).not.toHaveBeenCalled()
    const run = vi.fn(async () => ({ oidc: false }))
    const discovery = probeWithClientCertificate(GYM, () => true, run)
    expect(mocks.status).not.toHaveBeenCalled()
    expect(run).not.toHaveBeenCalled()

    acknowledge({ configured: false })
    await restored
    await expect(discovery).resolves.toEqual({ oidc: false })
    expect(mocks.save).not.toHaveBeenCalled()
    expect(mocks.retire).toHaveBeenCalledExactlyOnceWith(undefined)
  })

  it('lets startup and a new pairing finish while retirement of the old marker is stalled', async () => {
    let finishRetirement
    const retirement = new Promise(resolve => { finishRetirement = resolve })
    mocks.save.mockImplementation(session => session.mode === 'local' ? retirement : Promise.resolve(true))
    mocks.retire.mockReturnValue(retirement)
    let started = false
    const restoring = restoreClientCertificateServer('', true, {
      mode: 'local', certificateRevocationId: 'old-marker',
    }).then(() => { started = true })

    try {
      await vi.waitFor(() => expect(started).toBe(true), { timeout: 500 })
      expect(mocks.retire).toHaveBeenCalledExactlyOnceWith('old-marker')
      await expect(connect(NEXT, 'ABCD2345')).resolves.toMatchObject({ base: NEXT })
      expect(mocks.save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ mode: 'remote', base: NEXT }))
    } finally {
      finishRetirement(true)
      await restoring
    }
  })

  it('finishes sign-out if the revocation bridge never replies', async () => {
    vi.useFakeTimers()
    mocks.activate.mockImplementationOnce(() => new Promise(() => {}))
    try {
      const disconnected = forgetRemote()
      await vi.advanceTimersByTimeAsync(5000)
      await disconnected

      expect(mocks.auth).toHaveBeenCalledWith('', null)
      expect(mocks.save).toHaveBeenLastCalledWith({
        mode: 'local', certificateRevocationPending: true, certificateRevocationId: expect.any(String),
      })
    } finally {
      // Complete the pending revocation before the next test restores its own pairing.
      await restoreClientCertificateServer('')
    }
  })
})
