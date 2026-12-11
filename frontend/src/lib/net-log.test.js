// Settings → About & updates → Network log (lib/net-log.js): what left the phone this session.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { addressOf, logRequest, finishRequest, clearNetLog, formatNetLog, netLog, hostsOf, startNetLog, subscribeNetLog, _resetNetLog } from './net-log.js'

beforeEach(() => _resetNetLog())

describe('network log', () => {
  it('keeps the address only, never the query, and skips the app\'s own files', () => {
    expect(addressOf('https://api.github.com/repos/x?token=secret#frag', 'https://localhost')).toEqual({ origin: 'https://api.github.com', host: 'api.github.com', path: '/repos/x' })
    expect(addressOf('/api/me', 'https://localhost')).toBe(null)
    expect(addressOf('https://localhost/assets/a.js', 'https://localhost')).toBe(null)
    expect(addressOf('data:image/png;base64,xx', 'https://localhost')).toBe(null)
    expect(addressOf('blob:https://localhost/1', 'https://localhost')).toBe(null)
    expect(addressOf('wss://gym.example/ws', 'https://localhost')?.host).toBe('gym.example')
  })

  it('counts, groups by host and tells listeners', () => {
    const fn = vi.fn()
    subscribeNetLog(fn)
    expect(netLog().total).toBe(0)
    logRequest('https://gym.example/api/data', { method: 'put', at: 1 })
    logRequest('https://gym.example/api/me', { at: 3 })
    logRequest('https://tile.openstreetmap.org/1/2/3.png', { via: 'img', at: 2 })
    logRequest('/local')
    expect(fn).toHaveBeenCalledTimes(3)
    const l = netLog()
    expect(l.total).toBe(3)
    expect(l.entries[0]).toMatchObject({ method: 'PUT', host: 'gym.example', path: '/api/data', via: 'fetch' })
    expect(hostsOf(l.entries)).toEqual([{ host: 'gym.example', count: 2, last: 3 }, { host: 'tile.openstreetmap.org', count: 1, last: 2 }])
  })

  it('wraps fetch and XMLHttpRequest without getting in their way', async () => {
    let resolveFetch
    const fetch = vi.fn(() => new Promise(r => { resolveFetch = r }))
    class XHR {
      addEventListener(ev, fn) { this._onEnd = fn }
      open() { return 'opened' }
    }
    const win = { fetch, XMLHttpRequest: XHR, navigator: {} }
    startNetLog(win)
    const fp = win.fetch('https://example.org/x?y=1', { method: 'POST' })
    expect(fetch).toHaveBeenCalledWith('https://example.org/x?y=1', { method: 'POST' })
    expect(netLog().entries[0].pending).toBe(true)
    resolveFetch({ status: 204, ok: true })
    await fp
    expect(netLog().entries[0]).toMatchObject({ status: 204, ok: true, pending: false })

    const xhr = new win.XMLHttpRequest()
    expect(xhr.open('GET', 'https://example.net/a')).toBe('opened')
    expect(netLog().entries[1].pending).toBe(true)
    xhr.status = 200
    xhr._onEnd()
    expect(netLog().entries[1]).toMatchObject({ status: 200, ok: true, pending: false })
    expect(netLog().entries.map(e => [e.method, e.host, e.via])).toEqual([['POST', 'example.org', 'fetch'], ['GET', 'example.net', 'xhr']])
    expect(netLog().since).toBeGreaterThan(0)
  })

  it('leaves an opaque no-cors answer with an unknown outcome', async () => {
    const win = { fetch: vi.fn(() => Promise.resolve({ type: 'opaque', status: 0, ok: false })), navigator: {} }
    startNetLog(win)
    await win.fetch('https://example.org/probe', { mode: 'no-cors' })
    const e = netLog().entries[0]
    expect(e).toMatchObject({ status: null, ok: null, pending: false })
    expect(e.ms).toBeGreaterThanOrEqual(0)
  })

  it('records response status, elapsed time, redacted errors, and clears cleanly', async () => {
    const id = logRequest('https://generativelanguage.googleapis.com/v1beta/models', { method: 'POST', via: 'native', at: 1000, track: true })
    expect(netLog().entries[0].pending).toBe(true)
    expect(formatNetLog(netLog().entries)).toContain('->  pending')

    finishRequest(id, { status: 503, ok: false, error: 'key=AIzaSy1234567890abcd Bearer sk-1234567890 overloaded' }, 3400)
    const entry = netLog().entries[0]
    expect(entry).toMatchObject({ status: 503, ok: false, ms: 2400, pending: false })
    expect(entry.error).not.toContain('AIzaSy1234567890abcd')
    expect(entry.error).not.toContain('sk-1234567890')
    expect(formatNetLog(netLog().entries)).toContain('POST generativelanguage.googleapis.com/v1beta/models')
    expect(formatNetLog(netLog().entries)).toContain('2.4s')

    // Untracked producers (beacon, img, etc.) are never marked pending
    logRequest('https://tile.openstreetmap.org/1/2/3.png', { via: 'img', at: 4000 })
    expect(netLog().entries[1].pending).toBe(false)
    expect(formatNetLog([netLog().entries[1]])).not.toContain('pending')

    clearNetLog()
    expect(netLog().total).toBe(0)
    expect(netLog().entries).toEqual([])
  })
})
