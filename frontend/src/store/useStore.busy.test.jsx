// @vitest-environment happy-dom

/* sync.busy: true while a push or "Sync now" is in flight, so the sync icon can turn its arrows.
   The background pull on its own never sets it, and a session that ended mid-push does not leave
   it stuck. Real store; api() is mocked, each call held open until the test lets it land. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', () => ({ api: vi.fn(), setRemoteAuth: vi.fn() }))
vi.mock('./useUI.js', () => ({ useUI: { getState: () => ({ toast: vi.fn() }) } }))

import { api } from '../lib/api.js'
import { DEF, useStore } from './useStore.js'

const clone = v => JSON.parse(JSON.stringify(v))
const busy = () => useStore.getState().sync.busy
const tick = () => new Promise(r => setTimeout(r, 0))
// An api() call that stays open until `.land(value)` or `.fail(error)`.
const held = () => {
  let land, fail
  const p = new Promise((res, rej) => { land = res; fail = rej })
  return { p, land, fail }
}
const signedIn = () => {
  const S = { ...clone(DEF), _ts: 100 }
  localStorage.setItem('gym_sync', JSON.stringify({ rev: 3, ts: S._ts }))
  useStore.setState({ S, config: {}, user: { id: 'u1' }, ready: true, sync: { offline: false, pending: false, lastSynced: 0 } })
}

beforeEach(() => { localStorage.clear(); api.mockReset() })
afterEach(() => { localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: false, config: null }) })

describe('sync.busy', () => {
  it('is true while a push is in flight and false after it lands', async () => {
    signedIn()
    const put = held()
    api.mockReturnValueOnce(put.p)
    const pushed = useStore.getState().pushState()
    await tick()
    expect(busy()).toBe(true)
    put.land({ ok: true, rev: 4 })
    await pushed
    expect(busy()).toBe(false)
  })

  it('is true while syncNow runs and false after, also when it rejects', async () => {
    signedIn()
    const get1 = held()
    api.mockReturnValueOnce(get1.p)
    const run = useStore.getState().syncNow()
    await tick()
    expect(busy()).toBe(true)
    get1.land({ state: { ...clone(DEF), _ts: 100, _rev: 3 }, rev: 3 })
    await run
    expect(busy()).toBe(false)

    const get2 = held()
    api.mockReturnValueOnce(get2.p)
    vi.spyOn(useStore.getState(), 'pullState').mockRejectedValueOnce(new Error('boom'))
    await expect(useStore.getState().syncNow()).rejects.toThrow('boom')
    expect(busy()).toBe(false)
  })

  it('a background pullState does not set it', async () => {
    signedIn()
    const get1 = held()
    api.mockReturnValueOnce(get1.p)
    const pulled = useStore.getState().pullState()
    await tick()
    expect(busy()).toBeFalsy()
    get1.land({ state: { ...clone(DEF), _ts: 100, _rev: 3 }, rev: 3 })
    await pulled
    expect(busy()).toBeFalsy()
  })

  it('is false after a new session starts with a push still in flight', async () => {
    signedIn()
    const old = held()
    api.mockReturnValueOnce(old.p)
    const oldPush = useStore.getState().pushState()
    await tick()
    expect(busy()).toBe(true)

    useStore.setState({ user: { id: 'u2' } })   // another account: the old push is let go of
    api.mockResolvedValueOnce({ ok: true, rev: 1 })
    await useStore.getState().pushState()
    expect(busy()).toBe(false)

    old.land({ ok: true, rev: 4 })   // the old one settling must not push the count below zero
    await oldPush
    api.mockReturnValueOnce(held().p)
    void useStore.getState().pushState()
    await tick()
    expect(busy()).toBe(true)
  })
})
