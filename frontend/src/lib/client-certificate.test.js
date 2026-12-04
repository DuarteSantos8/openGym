// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { selectClientCertificate } from './api.js'
import { connect, forgetRemote, loadRemote } from './remote.js'
import { clientCertificateAvailable, probeWithClientCertificate, restoreClientCertificateServer } from './client-certificate.ts'

const mocks = vi.hoisted(() => ({
  platform: 'android', native: true, available: true, activate: vi.fn(), status: vi.fn(),
  load: vi.fn(), save: vi.fn(), redeem: vi.fn(), auth: vi.fn(), clearAccess: vi.fn(),
  beginSelection: vi.fn(), select: vi.fn(), cancelSelection: vi.fn(),
}))
vi.mock('@capacitor/core', () => ({
  Capacitor: {
    getPlatform: () => mocks.platform, isNativePlatform: () => mocks.native,
    isPluginAvailable: () => mocks.available,
  },
  registerPlugin: () => ({
    activate: mocks.activate, status: mocks.status, beginSelection: mocks.beginSelection,
    select: mocks.select, cancelSelection: mocks.cancelSelection,
  }),
}))
vi.mock('./mobile.js', () => ({ MOBILE: true, loadRemoteFile: mocks.load, saveRemoteFile: mocks.save }))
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
  mocks.activate.mockReset().mockResolvedValue({})
  mocks.status.mockReset().mockResolvedValue({ configured: false })
  mocks.beginSelection.mockReset().mockResolvedValue(undefined)
  mocks.select.mockReset().mockImplementation(async ({ automatic }) => ({ configured: !automatic }))
  mocks.cancelSelection.mockReset().mockResolvedValue(undefined)
  mocks.redeem.mockReset().mockResolvedValue({ user, token: 'token' })
  vi.stubGlobal('fetch', vi.fn(async () => new Response()))
  await restoreClientCertificateServer(GYM + '/gym')
  vi.clearAllMocks()
})

afterEach(() => {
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
    finishDiscovery(null)
    await pending
    await choosing
    expect(mocks.activate).toHaveBeenLastCalledWith({ server: '' })
    expect(mocks.activate.mock.invocationCallOrder.at(-1)).toBeLessThan(mocks.beginSelection.mock.invocationCallOrder[0])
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
    expect(mocks.activate).toHaveBeenLastCalledWith({ server: GYM, restored: true })
    mocks.redeem.mockImplementationOnce(async () => {
      expect(mocks.activate).toHaveBeenLastCalledWith({ server: NEXT, pairing: true })
      return { user, token: 'token' }
    })
    const session = { mode: 'remote', base: NEXT + '/other', token: 'token', user }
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
      if (url === NEXT + '/api/health') return new Response('{"ok":true}')
      if (url !== NEXT + '/api/pair/redeem' || init.method !== 'POST') throw new Error(`Unexpected request: ${url}`)
      pairingPosts.push(selected)
      // The TLS handshake cannot complete before the user has chosen the credential.
      if (!selected) await new Promise(resolve => setTimeout(resolve, 25000))
      return new Response(JSON.stringify({ user, token: 'token' }))
    }))

    const result = connect(NEXT, 'ABCD2345').catch(error => ({ code: error.code }))
    await vi.advanceTimersByTimeAsync(25000)

    await expect(result).resolves.toEqual({ mode: 'remote', base: NEXT, token: 'token', user })
    expect(pairingPosts).toEqual([true])
  })

  it('does not send the pairing code when automatic certificate selection is canceled', async () => {
    mocks.select.mockRejectedValueOnce({ code: 'no-selection' })
    await expect(connect(NEXT, 'ABCD2345')).rejects.toMatchObject({ code: 'client-certificate' })
    expect(mocks.redeem).not.toHaveBeenCalled()
    expect(mocks.save).not.toHaveBeenCalled()
    expect(mocks.activate).toHaveBeenLastCalledWith({ server: GYM, prune: false })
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
    expect(mocks.save.mock.calls.map(([session]) => session.mode)).toEqual(['remote', 'local'])
    expect(mocks.activate).toHaveBeenLastCalledWith({ server: '', forget: true })
  })
})
