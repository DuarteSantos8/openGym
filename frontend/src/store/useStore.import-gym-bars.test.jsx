// @vitest-environment happy-dom

/* A restored backup and the bars of the gym it is restored at (#1723). The restore stamps every
   setting at once, the bars and the gym the lists belong to alike, which is what a gym switch that
   changed the bars looks like too. So the gym's own bars get the restore's stamp with them: an
   older edit of the bars on another device does not take the restore back, whichever way the
   backup came in and whatever this device changes afterwards. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.js', () => ({ api: vi.fn(), setRemoteAuth: vi.fn() }))
const { toast } = vi.hoisted(() => ({ toast: vi.fn() }))
vi.mock('./useUI.js', () => ({ useUI: { getState: () => ({ toast }) } }))

import { api } from '../lib/api.js'
import { DEF, useStore } from './useStore.js'
import { syncGymInventory, settleGyms, keepGymStamps, switchGym } from '../lib/gym-inventory.js'
import { mergeStates, stampChange, highestStamp } from '../lib/sync-merge.js'

const clone = v => JSON.parse(JSON.stringify(v))
const gym = (S, id) => S.equipProfiles.find(p => p.id === id)
const bar = S => S.barDefaults?.kg?.barbell
const setBar = (S, v) => { S.barDefaults = { kg: { barbell: v } } }
const change = (prev, fn, now) => { const S = clone(prev); fn(S); syncGymInventory(S, prev, now); S._ts = stampChange(prev, S, now); keepGymStamps(S, prev); return S }
const sync = (mine, theirs) => { const m = mergeStates(mine, theirs); return settleGyms(m, highestStamp(m) + 1) }
const T = Date.now() - 86400e3
const fresh = { offline: false, pending: false, auth: false, lastError: null, lastSynced: 0, server: null }

let backup, here, other
beforeEach(() => {
  localStorage.clear(); api.mockReset(); toast.mockReset()
  api.mockResolvedValue({ ok: true, rev: 6 })
  let S = syncGymInventory({
    ...clone(DEF), unit: 'kg', _ts: 100,
    routines: [{ id: 'r1', name: 'Push', ex: [] }, { id: 'r2', name: 'Pull', ex: [] }],
    equipProfiles: [
      { id: 'home', name: 'Home gym', equipment: ['barbell'], accV: 2, _ts: 10 },
      { id: 'big', name: 'Big gym', equipment: ['barbell'], accV: 2, _ts: 11 },
    ],
    activeEquipId: 'home',
  }, null, T)
  S._ts = stampChange(null, S, T)
  S = change(S, s => { switchGym(s, 'big', T + 1000) }, T + 1000)
  // The backup: Big gym with a 17.5 kg bar.
  backup = change(S, s => { setBar(s, 17.5) }, T + 2000)
  // Since then this device made it 15, and both devices have that.
  here = change(backup, s => { setBar(s, 15) }, T + 3000)
  // The other device made it 10 after that and has not sent it yet.
  other = change(here, s => { setBar(s, 10) }, T + 4000)
})
afterEach(() => { localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: false, sync: { ...fresh } }) })

const signedIn = () => {
  localStorage.setItem('gym_owner', 'u1')
  localStorage.setItem('gym_sync', JSON.stringify({ rev: 5, ts: here._ts }))
  useStore.setState({ S: clone(here), user: { id: 'u1' }, ready: true, sync: { ...fresh } })
}
const guest = () => useStore.setState({ S: clone(here), user: null, ready: true, sync: { ...fresh } })

describe.each([
  ['replaced, signed in', signedIn, () => useStore.getState().importBackup(clone(backup))],
  ['merged into the server’s copy', signedIn, () => useStore.getState().importBackup(clone(backup), { mergeWith: { state: clone(here), rev: 5 } })],
  ['replaced, no account', guest, () => useStore.getState().importBackup(clone(backup))],
  ['merged into this device’s copy, no account', guest, () => useStore.getState().importBackup(clone(backup), { mergeWith: { device: true, state: clone(here), rev: null } })],
])('a backup %s', (_name, start, restore) => {
  it('keeps its bars at the gym over an older edit on another device, after other changes too', () => {
    start()
    restore()
    const R = useStore.getState().S
    expect(bar(R)).toBe(17.5)
    expect(bar(gym(R, 'big'))).toBe(17.5)
    expect(gym(R, 'big')._f.barDefaults).toBe(R.edited.barDefaults)
    // The routines in another order, then a setting: neither is an edit of the bars.
    useStore.getState().update(s => { s.routines = [s.routines[1], s.routines[0]] })
    useStore.getState().update(s => { s.restSec = 75 })
    const S = useStore.getState().S
    expect(S.edited.routineOrder).toBeGreaterThan(S.edited.invGym)
    for (const merged of [sync(S, other), sync(other, S)]) {
      expect(bar(merged)).toBe(17.5)
      expect(bar(gym(merged, 'big'))).toBe(17.5)
    }
  })

  it('still gives way to an edit of the bars made after it', () => {
    start()
    restore()
    const S = useStore.getState().S
    const later = change(sync(other, S), s => { setBar(s, 12.5) }, Math.max(Date.now(), S._ts) + 1000)
    for (const merged of [sync(S, later), sync(later, S)]) {
      expect(bar(merged)).toBe(12.5)
      expect(bar(gym(merged, 'big'))).toBe(12.5)
    }
  })
})
