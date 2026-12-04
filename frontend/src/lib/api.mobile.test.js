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

import { _viaNativeForTests, api, apiBlob, apiUpload, beacon, serverConfig, setAccessHeaders, setRemoteAuth } from './api.js'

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

describe('api() on the phone build', () => {
  it('can discover an ordinary draft without touching WebView connections or following redirects', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const draft = 'https://gym.example.com:8443'
    mocks.native.mockResolvedValue(new Response('{"oidc":true}'))
    await expect(serverConfig(draft, { isolated: true })).resolves.toEqual({ oidc: true })
    expect(mocks.native).toHaveBeenCalledWith(draft + '/api/config', expect.objectContaining({ redirect: 'error' }), { nativeOnly: true })
    expect(fetch).not.toHaveBeenCalled()
  })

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

  it('uses the WebView for a configured origin even if it previously preferred native HTTP', async () => {
    const base = 'https://gym.example.com'
    const fetch = vi.fn(async () => new Response('{"rev":3}'))
    vi.stubGlobal('fetch', fetch)
    _viaNativeForTests.add(base)
    mocks.status.mockResolvedValue({ configured: true })
    setRemoteAuth(base, 'TOKEN')
    setAccessHeaders({ 'CF-Access-Client-Id': 'access-id' }, base)
    await expect(api('/api/data/rev')).resolves.toEqual({ rev: 3 })
    expect(fetch).toHaveBeenCalledWith(base + '/api/data/rev', expect.objectContaining({
      redirect: 'error', headers: expect.objectContaining({ Authorization: 'Bearer TOKEN', 'CF-Access-Client-Id': 'access-id' }),
    }))
    expect(mocks.native).not.toHaveBeenCalled()
    fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(api('/api/data/rev')).rejects.toMatchObject({ code: 'client-certificate' })
    expect(mocks.native).not.toHaveBeenCalled()
  })

  it('does not send a timed-out write on a cached native route when the policy check completes late', async () => {
    vi.useFakeTimers()
    const base = 'https://gym.example.com'
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    setRemoteAuth(base, 'TOKEN')
    _viaNativeForTests.add(base)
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
