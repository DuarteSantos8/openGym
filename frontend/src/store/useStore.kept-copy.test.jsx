// @vitest-environment happy-dom

/* A different account signing in on a copy whose session ended without a sign-out wiped that copy
   unless it owed its server something. When the server had lost the account (rebuilt, the
   account deleted, the data directory gone), that was the last copy of weeks of history; and a
   workout running here, which never reaches a server, was wiped even for an account that comes
   back. Now the copy is kept aside, comes back when that account signs in here again, and can be
   saved as a backup file. (QA 2026-10-06, also in v1.3.9.) */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', () => ({ api: vi.fn(), setRemoteAuth: vi.fn() }))
vi.mock('./useUI.js', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { api } from '../lib/api.js'
import { DEF, useStore } from './useStore.js'

const clone = v => JSON.parse(JSON.stringify(v))
const w = (id, d = '2026-09-01') => ({ id, d, start: 1, end: 2, entries: [] })
const ids = xs => (xs || []).map(x => x.id).sort()

beforeEach(() => { localStorage.clear(); api.mockReset() })
afterEach(() => { localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: false }) })

// Olga's copy, in step with her server, whose session has ended (boot's 401 leaves it so)
const olgasCopy = (extra = {}) => {
  localStorage.setItem('gym_owner', 'olga')
  localStorage.setItem('gym_owner_name', 'Olga')
  localStorage.setItem('gym_sync', JSON.stringify({ rev: 9, ts: 500 }))
  useStore.setState({ S: { ...clone(DEF), _ts: 500, workouts: [w('o1'), w('o2', '2026-09-02')], routines: [{ id: 'r1', name: 'Push', ex: [] }], ...extra }, user: null, ready: true })
}

describe('another account on a copy whose session ended', () => {
  it('a synced copy is kept aside, not wiped, and can be read back for a backup file', async () => {
    olgasCopy()
    useStore.getState().setUser({ id: 'yuri', name: 'Yuri' })
    expect(useStore.getState().S.workouts).toEqual([])
    const kept = await useStore.getState().keptChanges()
    expect(kept.map(k => k.uid)).toEqual(['olga'])
    const state = await useStore.getState().keptState(kept[0].server, 'olga')
    expect(ids(state.workouts)).toEqual(['o1', 'o2'])
    expect(state.routines.map(r => r.id)).toEqual(['r1'])
  })

  // #1269: a copy for a server that is never coming back can be thrown away.
  it('a kept copy can be removed for good, and the others stay', async () => {
    olgasCopy()
    useStore.getState().setUser({ id: 'yuri', name: 'Yuri' })
    const [k] = await useStore.getState().keptChanges()
    expect(await useStore.getState().dropKept(k.server, 'nobody')).toBe(false)
    expect(await useStore.getState().dropKept(k.server, 'olga')).toBe(true)
    expect(await useStore.getState().keptChanges()).toEqual([])
    expect(await useStore.getState().keptState(k.server, 'olga')).toBe(null)
  })

  it('a running workout comes back when that account signs in here again', async () => {
    olgasCopy({ active: { id: 'run', start: 1, entries: [{ id: 'bench', sets: [{ w: 60, r: 5, done: true }] }] } })
    useStore.getState().setUser({ id: 'yuri', name: 'Yuri' })
    expect(useStore.getState().S.active).toBe(null)
    // Yuri signs out; Olga signs in again
    useStore.setState({ user: null })
    localStorage.removeItem('gym_owner')
    const server = { ...clone(DEF), _ts: 500, workouts: [w('o1'), w('o2', '2026-09-02')], _rev: 9 }
    api.mockImplementation(async (p, o) => (o?.method === 'PUT' ? { ok: true, rev: 10 } : { state: clone(server), rev: 9 }))
    useStore.getState().setUser({ id: 'olga', name: 'Olga' }, { adopt: true })
    await useStore.getState().adoptProfile(async () => false)
    expect(useStore.getState().S.active?.id).toBe('run')
  })

  it('a proper sign-out still leaves nothing behind for the next account', async () => {
    localStorage.removeItem('gym_owner')
    useStore.setState({ S: { ...clone(DEF), _ts: 500, workouts: [w('g1')] }, user: null, ready: true })
    useStore.getState().setUser({ id: 'yuri', name: 'Yuri' })
    expect(await useStore.getState().keptChanges()).toEqual([])
  })
})

// GitHub #1730: "Keep profile as is" set a device's week of workouts aside, and nothing in the app
// could bring it back but exporting a file and importing it again.
describe('the copy "Keep profile as is" set aside', () => {
  it('is added to the profile with one call, and goes once it is', async () => {
    // A week logged here, then a connection that answered "Keep profile as is".
    localStorage.removeItem('gym_owner')
    useStore.setState({ S: { ...clone(DEF), _ts: 500, workouts: [w('d1', '2026-12-01'), w('d2', '2026-12-02')] }, user: null, ready: true })
    const server = { ...clone(DEF), _ts: 400, workouts: [w('s1', '2026-11-20')], _rev: 4 }
    api.mockImplementation(async (p, o) => (o?.method === 'PUT' ? { ok: true, rev: 5 } : { state: clone(server), rev: 4 }))
    useStore.getState().setUser({ id: 'me', name: 'Me' }, { adopt: true })
    await useStore.getState().adoptProfile(async () => false)
    expect(ids(useStore.getState().S.workouts)).toEqual(['s1'])
    const [k] = await useStore.getState().keptChanges()
    expect(k.uid).toMatch(/^device-/)

    expect(await useStore.getState().addKept(k.server, 'device-nothing')).toBe(false)
    expect(await useStore.getState().addKept(k.server, k.uid)).toBe(true)
    expect(ids(useStore.getState().S.workouts)).toEqual(['d1', 'd2', 's1'])
    expect(await useStore.getState().keptChanges()).toEqual([])
  })

  // CodeRabbit on #1884: a guest's reset must not reset the account.
  it('does not carry the kept copy\'s own reset into the profile', async () => {
    localStorage.removeItem('gym_owner')
    useStore.setState({ S: { ...clone(DEF), _ts: 500, resetAt: 9e12, resetIds: { workouts: ['x'] }, workouts: [w('d1', '2026-12-01')] }, user: null, ready: true })
    const server = { ...clone(DEF), _ts: 400, workouts: [w('s1', '2026-11-20')], _rev: 4 }
    api.mockImplementation(async (p, o) => (o?.method === 'PUT' ? { ok: true, rev: 5 } : { state: clone(server), rev: 4 }))
    useStore.getState().setUser({ id: 'me', name: 'Me' }, { adopt: true })
    await useStore.getState().adoptProfile(async () => false)
    const [k] = await useStore.getState().keptChanges()
    expect(await useStore.getState().addKept(k.server, k.uid)).toBe(true)
    const S = useStore.getState().S
    expect(ids(S.workouts)).toEqual(['d1', 's1'])
    expect(S.resetAt || 0).toBe(0)
  })

  // CodeRabbit on #1884, second round: a guest's removal of a day's weigh-in is not the account's.
  it('does not let the kept copy\'s removals take the account\'s entries', async () => {
    localStorage.removeItem('gym_owner')
    useStore.setState({ S: { ...clone(DEF), _ts: 500, workouts: [w('d1', '2026-12-01')], deleted: { bodyweight: { '2026-11-20': 9e12 } } }, user: null, ready: true })
    const server = { ...clone(DEF), _ts: 400, workouts: [w('s1', '2026-11-20')], bodyweight: [{ d: '2026-11-20', w: 80, t: 1000 }], _rev: 4 }
    api.mockImplementation(async (p, o) => (o?.method === 'PUT' ? { ok: true, rev: 5 } : { state: clone(server), rev: 4 }))
    useStore.getState().setUser({ id: 'me', name: 'Me' }, { adopt: true })
    await useStore.getState().adoptProfile(async () => false)
    const [k] = await useStore.getState().keptChanges()
    expect(await useStore.getState().addKept(k.server, k.uid)).toBe(true)
    expect(useStore.getState().S.bodyweight.map(e => e.d)).toEqual(['2026-11-20'])
  })

  it('keeps the kept copy when the device cannot store and the server cannot be reached', async () => {
    localStorage.removeItem('gym_owner')
    useStore.setState({ S: { ...clone(DEF), _ts: 500, workouts: [w('d1', '2026-12-01')] }, user: null, ready: true })
    const server = { ...clone(DEF), _ts: 400, workouts: [w('s1', '2026-11-20')], _rev: 4 }
    api.mockImplementation(async (p, o) => (o?.method === 'PUT' ? { ok: true, rev: 5 } : { state: clone(server), rev: 4 }))
    useStore.getState().setUser({ id: 'me', name: 'Me' }, { adopt: true })
    await useStore.getState().adoptProfile(async () => false)
    const [k] = await useStore.getState().keptChanges()
    // Out of storage, and the push does not land.
    const set = vi.spyOn(localStorage, 'setItem').mockImplementation(key => { if (key === 'gym_state_v1') throw new Error('quota') })
    api.mockImplementation(async () => { throw new Error('offline') })
    try { expect(await useStore.getState().addKept(k.server, k.uid)).toBe(false) } finally { set.mockRestore() }
    expect((await useStore.getState().keptChanges()).length).toBe(1)
  })

  // CodeRabbit on #1884, third round: the server never keeps a running workout.
  it('keeps the kept copy when a running workout could not be saved on the device, even if the push lands', async () => {
    localStorage.removeItem('gym_owner')
    const active = { id: 'run', start: 1, entries: [{ id: 'bench', sets: [{ w: 60, r: 5, done: true }] }] }
    useStore.setState({ S: { ...clone(DEF), _ts: 500, active, workouts: [w('d1', '2026-12-01')] }, user: null, ready: true })
    const server = { ...clone(DEF), _ts: 400, workouts: [w('s1', '2026-11-20')], _rev: 4 }
    api.mockImplementation(async (p, o) => (o?.method === 'PUT' ? { ok: true, rev: 5 } : { state: clone(server), rev: 4 }))
    useStore.getState().setUser({ id: 'me', name: 'Me' }, { adopt: true })
    await useStore.getState().adoptProfile(async () => false)
    const [k] = await useStore.getState().keptChanges()
    const set = vi.spyOn(localStorage, 'setItem').mockImplementation(key => { if (key === 'gym_state_v1') throw new Error('quota') })
    try { expect(await useStore.getState().addKept(k.server, k.uid)).toBe(false) } finally { set.mockRestore() }
    expect((await useStore.getState().keptChanges()).length).toBe(1)
  })

  it('stays where it is when nobody is signed in', async () => {
    olgasCopy()
    useStore.getState().setUser({ id: 'yuri', name: 'Yuri' })
    const [k] = await useStore.getState().keptChanges()
    useStore.setState({ user: null })
    expect(await useStore.getState().addKept(k.server, k.uid)).toBe(false)
    expect((await useStore.getState().keptChanges()).length).toBe(1)
  })
})
