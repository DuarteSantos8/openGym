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

// #1730: "Keep profile as is" set a device's copy aside and nothing in the app brought it back.
describe('the copy "Keep profile as is" set aside', () => {
  let server
  const answered = async (local, remote) => {
    localStorage.removeItem('gym_owner')
    useStore.setState({ S: { ...clone(DEF), _ts: 500, ...local }, user: null, ready: true })
    server = { rev: 4, state: { ...clone(DEF), _ts: 400, ...remote } }
    api.mockImplementation(async (p, o) => {
      if (o?.method !== 'PUT') return clone(server)
      server = { rev: server.rev + 1, state: JSON.parse(o.body).state }
      return { ok: true, rev: server.rev }
    })
    useStore.getState().setUser({ id: 'me', name: 'Me' }, { adopt: true })
    await useStore.getState().adoptProfile(async () => false)
    return (await useStore.getState().keptChanges())[0]
  }

  it('says when its last workout was, and is added to the profile, which keeps its own', async () => {
    const k = await answered({ workouts: [w('d2', '2026-12-02'), w('d1', '2026-12-01')], theme: 'light', bodyweight: [{ d: '2026-11-20', w: 70, t: 9 }] },
      { workouts: [w('s1', '2026-11-20')], theme: 'dark', bodyweight: [{ d: '2026-11-20', w: 80, t: 5 }] })
    expect(k).toMatchObject({ uid: expect.stringMatching(/^device-/), last: '2026-12-02' })
    expect(ids(useStore.getState().S.workouts)).toEqual(['s1'])
    expect(await useStore.getState().addKept(k.server, 'device-none')).toBe(false)
    expect(await useStore.getState().addKept(k.server, k.uid)).toBe(true)
    expect(ids(server.state.workouts)).toEqual(['d1', 'd2', 's1'])
    expect(server.state.theme).toBe('dark')
    expect(await useStore.getState().keptChanges()).toEqual([])
  })

  it('a reset or a removal made on that copy says nothing about the account', async () => {
    const k = await answered({ workouts: [w('d1', '2026-12-01')], resetAt: 450, resetIds: { workouts: ['s1'] }, deleted: { workouts: { s1: 460 }, routines: { r9: 460 } } },
      { workouts: [w('s1', '2026-11-20')], routines: [{ id: 'r9', name: 'Pull', ex: [] }] })
    expect(await useStore.getState().addKept(k.server, k.uid)).toBe(true)
    expect(ids(server.state.workouts)).toEqual(['d1', 's1'])
    expect(ids(server.state.routines)).toEqual(['r9'])
    expect(server.state.resetAt).toBeUndefined()
  })

  it('a copy with only gym cards is kept too: it was asked about', async () => {
    const card = { id: 'c1', name: 'My gym', code: '123' }
    const k = await answered({ gymCards: [card] }, { workouts: [w('s1', '2026-11-20')] })
    expect(k).toMatchObject({ last: null })
    expect((await useStore.getState().keptState(k.server, k.uid)).gymCards).toEqual([card])
    expect(await useStore.getState().addKept(k.server, k.uid)).toBe(true)
    expect(server.state.gymCards.map(c => c.id)).toEqual(['c1'])
  })

  it('its plan days are added too, and the account keeps the days it planned itself', async () => {
    const edit = id => ({ r1: { ex: [{ id }] } })
    const k = await answered({ week: { 1: ['r1'], 2: ['r1'] }, dayPlan: { '2026-12-30': 'r1' }, dayEdits: { '2026-12-30': edit('bench') } },
      { workouts: [w('s1', '2026-11-20')], week: { 2: ['r2'] } })
    expect(await useStore.getState().addKept(k.server, k.uid)).toBe(true)
    expect(server.state.week).toMatchObject({ 1: ['r1'], 2: ['r2'] })
    expect(server.state.dayPlan).toEqual({ '2026-12-30': 'r1' })
    expect(server.state.dayEdits).toEqual({ '2026-12-30': edit('bench') })
    expect(await useStore.getState().keptChanges()).toEqual([])
  })

  it('another account’s kept changes cannot be added to this one', async () => {
    olgasCopy()
    useStore.getState().setUser({ id: 'yuri', name: 'Yuri' })
    const [k] = await useStore.getState().keptChanges()
    expect(await useStore.getState().addKept(k.server, k.uid)).toBe(false)
    expect(useStore.getState().S.workouts).toEqual([])
  })
})
