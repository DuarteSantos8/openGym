// @vitest-environment happy-dom

/* A push whose failure handling throws while the page is being torn down must not become an
   unhandled rejection. WebKit cancels an in-flight PUT on navigation and reports it as an access
   control error; doPush catches that, but its catch runs failed() -> setSync() -> set(), and a
   subscriber that throws there (a listener mid-teardown) made doPush reject. pushState promises
   "never throws" (see settle), and several callers drop the promise: the pagehide flush, the
   debounce timer, and the follow-up inside .finally. The boundary keeps the contract: the copy
   stays owed and nothing leaks. Found by the cloud-webkit guest-10 E2E on Windows (PR #173
   baseline acceptance); the same test passes on Chromium and CI Linux WebKit by timing. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', () => ({ api: vi.fn(), setRemoteAuth: vi.fn() }))
const { toast } = vi.hoisted(() => ({ toast: vi.fn() }))
vi.mock('../sheets.jsx', () => ({ askAddDeviceData: vi.fn(async () => 'keep') }))
vi.mock('./useUI.js', () => ({ useUI: { getState: () => ({ toast, stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { api } from '../lib/api.js'
import { DEF, useStore } from './useStore.js'

const clone = value => JSON.parse(JSON.stringify(value))
const USER = { id: 'user-1', name: 'One' }
const fresh = { offline: false, pending: false, auth: false, lastError: null, lastSynced: 0, server: null }
// What WebKit says when it cancels a fetch mid-navigation: no status, so doPush sees a network error.
const cancelled = () => new Error('Fetch API cannot load http://localhost/api/data due to access control checks.')

let unsubscribe = null
beforeEach(() => {
  localStorage.clear()
  api.mockReset(); toast.mockReset()
  useStore.setState({ S: clone(DEF), user: USER, ready: true, sync: { ...fresh }, config: null })
  api.mockImplementation(() => Promise.reject(cancelled()))
  // A listener that throws when the push's failure marks the device offline: the teardown stand-in.
  unsubscribe = useStore.subscribe((s, prev) => {
    if (s.sync?.offline && !prev.sync?.offline) throw new Error('subscriber mid-teardown')
  })
})
afterEach(() => {
  if (unsubscribe) { unsubscribe(); unsubscribe = null }
  vi.restoreAllMocks()
  // As the sibling store tests do (useStore.sync.test.jsx): without this the next case inherits
  // `user`/`ready` and the module-level `offlineChanges`/`toldTooLarge` of the one before it.
  localStorage.clear()
  useStore.setState({ S: clone(DEF), user: null, ready: false, sync: { ...fresh } })
})

describe('a push whose failure handling throws', () => {
  it('keeps the never-throws contract and leaves the copy owed', async () => {
    await expect(useStore.getState().pushState()).resolves.toBeUndefined()
    expect(api).toHaveBeenCalledWith('/api/data', expect.objectContaining({ method: 'PUT' }))
    expect(localStorage.getItem('gym_dirty')).toBe('1')
  })

  it('marks the copy owed when doPush throws before its own handling (the boundary catch)', async () => {
    // syncBody and JSON.stringify run before doPush's try, so a throw there never reaches its own
    // catch: pushState's boundary `.catch` is what keeps the contract and marks this session's
    // copy owed. A circular copy is the simplest stand-in for that throw.
    const circular = clone(DEF)
    circular.self = circular
    useStore.setState({ S: circular })
    await expect(useStore.getState().pushState()).resolves.toBeUndefined()
    expect(api).not.toHaveBeenCalled()
    expect(localStorage.getItem('gym_dirty')).toBe('1')
  })

  it('a second push asked for while one is in flight settles too (the dropped follow-up)', async () => {
    // This listener throws on every failure the pushes record, not only the first offline
    // transition, so the queued follow-up PUT hits the teardown throw as well.
    unsubscribe(); let throws = 0
    unsubscribe = useStore.subscribe((s, prev) => {
      if (s.sync !== prev.sync && s.sync?.lastError) { throws++; throw new Error('subscriber mid-teardown') }
    })
    // The follow-up fails differently (a server error after the cancelled fetch), so its failure
    // handling changes the sync state and the listener throws again; an identical failure would
    // be a no-op set (setSync skips unchanged state) and never reach the listener.
    api.mockReset()
    api.mockImplementationOnce(() => Promise.reject(cancelled()))
    let failFollowUp
    const followUp = new Promise((_, reject) => { failFollowUp = reject })
    api.mockImplementationOnce(() => followUp)
    const leaked = []
    const onLeak = e => leaked.push(e)
    process.on('unhandledRejection', onLeak)
    try {
      const first = useStore.getState().pushState()
      let secondSettled = false
      const second = useStore.getState().pushState().finally(() => { secondSettled = true })
      await first
      expect(api).toHaveBeenCalledTimes(2)
      await new Promise(r => setTimeout(r, 0))
      expect(secondSettled).toBe(false)
      failFollowUp(Object.assign(new Error('server error'), { status: 500 }))
      const settled = await Promise.all([first, second])
      expect(settled.every(v => v == null)).toBe(true)
      await new Promise(r => setTimeout(r, 0))
      // Two PUTs: the first, and the follow-up the queued call asked for. Each one's failure
      // handling threw, and neither throw escaped.
      const puts = api.mock.calls.filter(([url, o]) => url === '/api/data' && o?.method === 'PUT')
      expect(puts).toHaveLength(2)
      // At least one throw per failure: the exact count is setSync's business (a status write it
      // adds later must not turn a correct change red), the two PUTs above are the contract.
      expect(throws).toBeGreaterThanOrEqual(2)
      expect(leaked).toEqual([])
      expect(localStorage.getItem('gym_dirty')).toBe('1')
    } finally {
      process.off('unhandledRejection', onLeak)
    }
  })

  it('marks a web edit owed on suspension without pagehide and keeps the normal debounce', async () => {
    vi.useFakeTimers()
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    try {
      useStore.getState().update(s => { s.unit = 'lb' })
      expect(localStorage.getItem('gym_dirty')).toBeNull()
      document.dispatchEvent(new Event('visibilitychange'))
      expect(localStorage.getItem('gym_dirty')).toBe('1')
      expect(JSON.parse(localStorage.getItem('gym_state_v1')).unit).toBe('lb')
      await vi.advanceTimersByTimeAsync(1499)
      expect(api).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(api).toHaveBeenCalledWith('/api/data', expect.objectContaining({ method: 'PUT' }))
    } finally {
      window.dispatchEvent(new Event('pagehide'))
      visibility.mockRestore()
      vi.useRealTimers()
    }
  })

  it('keeps a web change owed across navigation and cancels the entire debounce', async () => {
    vi.useFakeTimers()
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    try {
      useStore.getState().update(s => { s.unit = 'lb' })
      expect(localStorage.getItem('gym_dirty')).toBeNull()
      expect(JSON.parse(localStorage.getItem('gym_state_v1')).unit).toBe('lb')
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('pagehide'))
      expect(localStorage.getItem('gym_dirty')).toBe('1')
      await vi.advanceTimersByTimeAsync(1501)
      expect(api).not.toHaveBeenCalled()
    } finally {
      window.dispatchEvent(new Event('pagehide'))
      visibility.mockRestore()
      vi.useRealTimers()
    }
  })
})

describe('a pull whose failure handling throws', () => {
  it('keeps the never-throws contract (setSync survives a subscriber mid-teardown)', async () => {
    // The same subscriber throws when failed() marks the device offline; pullState's catch calls
    // failed() -> setSync(). The status notification must not turn the caught fetch failure into a
    // rejection of the dropped pull promise.
    await expect(useStore.getState().pullState()).resolves.toBeUndefined()
    expect(api).toHaveBeenCalledWith('/api/data')
    expect(useStore.getState().sync.offline).toBe(true)
  })
})

describe('a status update whose subscriber throws', () => {
  it('does not leak from the revision check the online event drops (setSync guard)', async () => {
    // checkRev is the caller with no boundary catch of its own: the `online` listener drops its
    // promise. Without the guard in setSync the throwing subscriber makes failed() throw, checkRev
    // rejects, and the dropped promise becomes an unhandled rejection. A marker with nothing owed
    // takes checkRev past its pull branch to the revision GET.
    localStorage.setItem('gym_sync', JSON.stringify({ rev: 1, ts: 0 }))
    api.mockReset()
    api.mockImplementation(() => Promise.reject(cancelled()))
    const leaked = []
    const onLeak = e => leaked.push(e)
    process.on('unhandledRejection', onLeak)
    try {
      window.dispatchEvent(new Event('online'))   // checkRev(true), dropped by the listener
      await new Promise(r => setTimeout(r, 0))
      await new Promise(r => setTimeout(r, 0))
      expect(api).toHaveBeenCalledWith('/api/data/rev')
      expect(useStore.getState().sync.offline).toBe(true)
      expect(leaked).toEqual([])
    } finally {
      process.off('unhandledRejection', onLeak)
    }
  })
})