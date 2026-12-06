import { describe, expect, it } from 'vitest'
import { RESUME_KEY, RESUME_TTL_MS, connectRoute, keepConnect, takeConnect } from './connect-resume.js'

const store = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)) }, removeItem: k => { m.delete(k) }, m } }
const ID = 'Zk3_abcDEF-0123456789xy'

describe('connectRoute', () => {
  it('accepts only the consent route', () => {
    expect(connectRoute(`/connect/${ID}`)).toBe(`/connect/${ID}`)
    for (const bad of ['/home', '/connect/', '/connect/short', `/connect/${ID}/x`, `/connect/${ID}?next=//evil.example`, `//evil.example/connect/${ID}`, `https://evil.example/connect/${ID}`, `/connect/${'a'.repeat(65)}`, null, 7]) expect(connectRoute(bad), String(bad)).toBeNull()
  })
})

describe('keeping a consent route across sign-in', () => {
  it('gives the route back once', () => {
    const s = store()
    expect(keepConnect(`/connect/${ID}`, s, 1000)).toBe(true)
    expect(takeConnect(s, 2000)).toBe(`/connect/${ID}`)
    expect(takeConnect(s, 2000)).toBeNull()
  })
  it('leaves what was kept alone when another screen is shown', () => {
    const s = store()
    keepConnect(`/connect/${ID}`, s, 1000)
    expect(keepConnect('/account', s, 1500)).toBe(false)
    expect(takeConnect(s, 2000)).toBe(`/connect/${ID}`)
  })
  it('forgets a route older than the server keeps the request, or from the future', () => {
    const s = store()
    keepConnect(`/connect/${ID}`, s, 1000)
    expect(takeConnect(s, 1000 + RESUME_TTL_MS + 1)).toBeNull()
    expect(s.getItem(RESUME_KEY)).toBeNull()
    keepConnect(`/connect/${ID}`, s, 9000)
    expect(takeConnect(s, 1000)).toBeNull()
  })
  it('never returns anything but a consent route, whatever the storage holds', () => {
    for (const raw of ['{', 'null', '"x"', JSON.stringify({ route: 'https://evil.example/', at: 1000 }), JSON.stringify({ route: '/settings/account', at: 1000 }), JSON.stringify({ route: `/connect/${ID}` })]) {
      const s = store(); s.setItem(RESUME_KEY, raw)
      expect(takeConnect(s, 1500), raw).toBeNull()
    }
  })
  it('does nothing without storage, or with storage that refuses', () => {
    expect(keepConnect(`/connect/${ID}`, null, 1)).toBe(false)
    expect(takeConnect(null, 1)).toBeNull()
    const refusing = { getItem() { throw new Error('no') }, setItem() { throw new Error('no') }, removeItem() {} }
    expect(keepConnect(`/connect/${ID}`, refusing, 1)).toBe(false)
    expect(takeConnect(refusing, 1)).toBeNull()
  })
})
