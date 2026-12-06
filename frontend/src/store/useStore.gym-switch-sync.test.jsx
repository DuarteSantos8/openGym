// @vitest-environment happy-dom

/* A gym switch through the store's own sync (#1723): a device that switches to a gym before it has
   pulled another device's edit of that gym's list gets the 409, merges, and both the copy it shows
   and the one it pushes hold the edited list, at the top level and in the gym's own copy. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', () => ({ api: vi.fn(), setRemoteAuth: vi.fn() }))
const { toast } = vi.hoisted(() => ({ toast: vi.fn() }))
vi.mock('./useUI.js', () => ({ useUI: { getState: () => ({ toast }) } }))

import { api } from '../lib/api.js'
import { DEF, useStore } from './useStore.js'
import { syncGymInventory, switchGym } from '../lib/gym-inventory.js'
import { withDumbbells } from '../lib/dumbbells.js'
import { stampChange, highestStamp, mergeStates } from '../lib/sync-merge.js'

const clone = value => JSON.parse(JSON.stringify(value))
const httpError = (status, data = {}) => Object.assign(new Error(data.error || 'HTTP ' + status), { status, data })
const puts = () => api.mock.calls.filter(([, o]) => o?.method === 'PUT').map(([, o]) => JSON.parse(o.body))
const USER = { id: 'user-1', name: 'One' }
const fresh = { offline: false, pending: false, auth: false, lastError: null, lastSynced: 0, server: null }
const gym = (S, id) => S.equipProfiles.find(p => p.id === id)
// One change the way the store makes it, at a time of the test's choosing (the other device's).
const change = (prev, fn, wall) => { const S = clone(prev), now = Math.max(wall, highestStamp(prev) + 1); fn(S); syncGymInventory(S, prev, now); S._ts = stampChange(prev, S, now); return S }

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('gym_owner', USER.id)
  api.mockReset(); toast.mockReset()
  useStore.setState({ S: clone(DEF), user: null, ready: false, sync: { ...fresh } })
})
afterEach(() => {
  vi.useRealTimers()
  localStorage.clear()
  useStore.setState({ S: clone(DEF), user: null, ready: false, sync: { ...fresh } })
})

it('a switch made before the pull keeps the list the other device edited at that gym', async () => {
  // Both devices: Home gym active, Big gym with 10, 20, 30.
  let shared = syncGymInventory({
    ...clone(DEF), unit: 'kg', _ts: 100,
    dumbbells: { kg: { weights: [5, 10, 15, 20], _ts: 51 } },
    equipProfiles: [
      { id: 'home', name: 'Home gym', equipment: ['dumbbell'], accV: 2, _ts: 10 },
      { id: 'big', name: 'Big gym', equipment: ['dumbbell'], accV: 2, _ts: 11 },
    ],
    activeEquipId: 'home',
  }, null, 1000)
  shared._ts = stampChange(null, shared, 1000)
  shared = change(shared, s => { switchGym(s, 'big', 2000) }, 2000)
  shared = change(shared, s => { s.dumbbells = withDumbbells(s, [10, 20, 30], 2001) }, 2001)
  shared = change(shared, s => { switchGym(s, 'home', 2100) }, 2100)

  // The other device went to Big gym and added a 40, a minute ago; the server has it.
  const then = Date.now() - 60_000
  let there = change(shared, s => { switchGym(s, 'big', then) }, then)
  there = change(there, s => { s.dumbbells = withDumbbells(s, [10, 20, 30, 40], then + 1) }, then + 1)

  // This device has not seen that. It switches to Big gym, nothing else, and syncs.
  useStore.setState({ S: clone(shared), user: USER, ready: true, sync: { ...fresh } })
  localStorage.setItem('gym_sync', JSON.stringify({ rev: 1, ts: shared._ts }))
  useStore.getState().update(s => { switchGym(s, 'big') })
  expect(useStore.getState().S.dumbbells.kg.weights).toEqual([10, 20, 30])
  api.mockRejectedValueOnce(httpError(409, { error: 'conflict', rev: 2, state: { ...there, _rev: 2 } }))
  api.mockResolvedValueOnce({ ok: true, rev: 3 })

  await useStore.getState().pushState()

  expect(puts()).toHaveLength(2)
  for (const S of [puts()[1].state, useStore.getState().S]) {
    expect(S.activeEquipId).toBe('big')
    expect(S.dumbbells.kg.weights).toEqual([10, 20, 30, 40])
    expect(gym(S, 'big').dumbbells.kg.weights).toEqual([10, 20, 30, 40])
    expect(gym(S, 'home').dumbbells.kg.weights).toEqual([5, 10, 15, 20])
  }
})

it('a switch made on a device whose clock runs behind still keeps the other deviceâ€™s edit of that gym', () => {
  let shared = syncGymInventory({
    ...clone(DEF), unit: 'kg', _ts: 100,
    dumbbells: { kg: { weights: [5, 10, 15, 20], _ts: 51 } },
    equipProfiles: [
      { id: 'home', name: 'Home gym', equipment: ['dumbbell'], accV: 2, _ts: 10 },
      { id: 'big', name: 'Big gym', equipment: ['dumbbell'], accV: 2, _ts: 11 },
    ],
    activeEquipId: 'home',
  }, null, 1000)
  shared._ts = stampChange(null, shared, 1000)
  shared = change(shared, s => { switchGym(s, 'big', 2000) }, 2000)
  shared = change(shared, s => { s.dumbbells = withDumbbells(s, [10, 20, 30], 2001) }, 2001)
  shared = change(shared, s => { switchGym(s, 'home', 2100) }, 2100)
  // The other device edits Big gym's list at 3001; the server has it.
  let there = change(shared, s => { switchGym(s, 'big', 3000) }, 3000)
  there = change(there, s => { s.dumbbells = withDumbbells(s, [10, 20, 30, 40], 3001) }, 3001)
  // This device made a change at 4000 and its clock has since fallen behind that.
  const local = change(shared, s => { s.restSec = (s.restSec || 60) + 1 }, 4000)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(1000)
  useStore.setState({ S: clone(local), user: null, ready: true, sync: { ...fresh } })
  useStore.getState().update(s => { switchGym(s, 'big') })
  const A = useStore.getState().S
  expect(A.dumbbells.kg.weights).toEqual([10, 20, 30])
  const merged = Object.assign(clone(DEF), mergeStates(A, there))
  expect(merged.dumbbells.kg.weights).toEqual([10, 20, 30, 40])
  expect(gym(merged, 'big').dumbbells.kg.weights).toEqual([10, 20, 30, 40])
})

it('the same with the bars: a slow clock’s switch still leaves the other device’s edit of that gym’s bars', () => {
  const bars = w => ({ kg: { barbell: w } })
  let shared = syncGymInventory({
    ...clone(DEF), unit: 'kg', _ts: 100, barDefaults: bars(20),
    equipProfiles: [
      { id: 'home', name: 'Home gym', equipment: ['barbell'], accV: 2, _ts: 10 },
      { id: 'big', name: 'Big gym', equipment: ['barbell'], accV: 2, _ts: 11 },
    ],
    activeEquipId: 'home',
  }, null, 1000)
  shared._ts = stampChange(null, shared, 1000)
  shared = change(shared, s => { switchGym(s, 'big', 2000) }, 2000)
  shared = change(shared, s => { s.barDefaults = bars(15) }, 2001)
  shared = change(shared, s => { switchGym(s, 'home', 2100) }, 2100)
  // The other device sets Big gym's bars to 10 at 3001; the server has it.
  let there = change(shared, s => { switchGym(s, 'big', 3000) }, 3000)
  there = change(there, s => { s.barDefaults = bars(10) }, 3001)
  // This device made a change at 4000 and its clock has since fallen behind that.
  const local = change(shared, s => { s.restSec = (s.restSec || 60) + 1 }, 4000)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(1000)
  useStore.setState({ S: clone(local), user: null, ready: true, sync: { ...fresh } })
  useStore.getState().update(s => { switchGym(s, 'big') })
  const A = useStore.getState().S
  expect(A.barDefaults).toEqual(bars(15))
  // The marker says the stamp the bars got, or it would not count.
  expect(A.barsAt[0]).toBe(A.edited.barDefaults)
  for (const merged of [mergeStates(A, there), mergeStates(there, A)]) {
    useStore.setState({ S: Object.assign(clone(DEF), clone(merged)), user: null, ready: true, sync: { ...fresh } })
    useStore.getState().update(s => { s.restSec = (s.restSec || 60) + 1 })
    const after = useStore.getState().S
    expect(after.barDefaults).toEqual(bars(10))
    expect(gym(after, 'big').barDefaults).toEqual(bars(10))
    expect(gym(after, 'home').barDefaults).toEqual(bars(20))
  }
})

it('a backup merged in keeps the list it put back when another device, which still holds the edit, synced first', () => {
  let backup = syncGymInventory({
    ...clone(DEF), unit: 'kg', _ts: 100,
    dumbbells: { kg: { weights: [5, 10, 15, 20], _ts: 51 } },
    equipProfiles: [
      { id: 'home', name: 'Home gym', equipment: ['dumbbell'], accV: 2, _ts: 10 },
      { id: 'big', name: 'Big gym', equipment: ['dumbbell'], accV: 2, _ts: 11 },
    ],
    activeEquipId: 'home',
  }, null, 1000)
  backup._ts = stampChange(null, backup, 1000)
  backup = change(backup, s => { switchGym(s, 'big', 2000) }, 2000)
  // The backup is taken with 10, 20, 30 at Big gym; a 40 is added after it and synced.
  backup = change(backup, s => { s.dumbbells = withDumbbells(s, [10, 20, 30], 2001) }, 2001)
  const server = change(backup, s => { s.dumbbells = withDumbbells(s, [10, 20, 30, 40], 3001) }, 3001)
  for (const mergeWith of [{ state: { ...clone(server), _rev: 7 }, rev: 7 }, { device: true }]) {
    localStorage.setItem('gym_sync', JSON.stringify({ rev: 7, ts: server._ts }))
    useStore.setState({ S: clone(server), user: mergeWith.device ? null : USER, ready: true, sync: { ...fresh } })
    api.mockResolvedValue({ ok: true, rev: 8 })
    useStore.getState().importBackup(clone(backup), { mergeWith })
    const R = useStore.getState().S
    expect(R.dumbbells.kg.weights).toEqual([10, 20, 30])
    // The other device changed something else and pushed first: the merge keeps what was put back.
    const other = change(server, s => { s.restSec = (s.restSec || 60) + 1 }, R._ts + 10)
    for (const merged of [mergeStates(R, other), mergeStates(other, R)]) {
      expect(merged.dumbbells.kg.weights).toEqual([10, 20, 30])
      expect(gym(merged, 'big').dumbbells.kg.weights).toEqual([10, 20, 30])
    }
  }
})
