import { beforeEach, describe, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({
  platform: 'ios',
  request: vi.fn(async () => ({ status: 200, data: '{}' }))
}))

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => true,
    getPlatform: () => native.platform
  },
  CapacitorHttp: { request: native.request }
}))

const { nativeFetch } = await import('./capacitor-fetch.js')

describe('native Coach transport timeouts', () => {
  beforeEach(() => {
    native.platform = 'ios'
    native.request.mockClear()
  })

  it('lets an iOS request outlast a slow local Coach job', async () => {
    await nativeFetch('http://ollama.test/v1/chat/completions', { method: 'POST', body: '{}' })

    expect(native.request).toHaveBeenCalledWith(expect.objectContaining({
      connectTimeout: 40 * 60000,
      readTimeout: 40 * 60000
    }))
  })

  it('keeps Android connection failures short without shortening response reads', async () => {
    native.platform = 'android'

    await nativeFetch('http://ollama.test/v1/chat/completions', { method: 'POST', body: '{}' })

    expect(native.request).toHaveBeenCalledWith(expect.objectContaining({
      connectTimeout: 30000,
      readTimeout: 40 * 60000
    }))
  })

  // Android's own stack says "Dalvik/2.1.0 ..." otherwise, and Ollama Cloud's edge answers that
  // with a bare 403 before any key is read (#1948). The WebView's UA is not passed on natively.
  it('names openGym in the User-Agent unless the caller set one (#1948)', async () => {
    native.platform = 'android'
    await nativeFetch('https://ollama.com/v1/models', { headers: { Authorization: 'Bearer k' } })
    const sent = native.request.mock.calls[0][0].headers
    expect(sent['User-Agent']).toMatch(/^openGym\//)
    expect(sent.Authorization).toBe('Bearer k')

    native.request.mockClear()
    await nativeFetch('https://nominatim.test/search', { headers: { 'user-agent': 'openGym/x (gym reminder)' } })
    const own = native.request.mock.calls[0][0].headers
    expect(own['user-agent']).toBe('openGym/x (gym reminder)')
    expect(own['User-Agent']).toBeUndefined()
  })

  it('hands on the answer\'s headers and final URL, for the Cloudflare Access check (#1529)', async () => {
    native.request.mockResolvedValueOnce({ status: 403, data: '<html/>', headers: { 'CF-Ray': '8abc-ZRH' }, url: 'https://gym.test/api/me' })
    const r = await nativeFetch('https://gym.test/api/me')
    expect(r.headers.get('cf-ray')).toBe('8abc-ZRH')
    expect(r.headers.get('x-none')).toBe(null)
    expect(r.url).toBe('https://gym.test/api/me')
  })

  it('does not dispatch a write aborted while the Capacitor bridge is being loaded', async () => {
    const controller = new AbortController()
    const request = nativeFetch('https://gym.test/api/data', { method: 'PUT', body: '{}', signal: controller.signal })
    controller.abort()
    await expect(request).rejects.toMatchObject({ name: 'AbortError' })
    expect(native.request).not.toHaveBeenCalled()
  })
})
