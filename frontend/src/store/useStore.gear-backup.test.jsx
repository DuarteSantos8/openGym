// @vitest-environment happy-dom
// Gear through a backup, JSON and ZIP (R13, lib/gear.js): the distance life, the hours life, what a
// piece came with and the links on activities and workouts are the same after as before, and so are
// the sums (lib/gear-totals.js). A backup from before the hours life reads as it always did.
import { beforeEach, afterEach, expect, test, vi } from 'vitest'
vi.mock('../lib/api.js', () => ({ api: vi.fn(), setRemoteAuth: vi.fn() }))
import { DEF, useStore } from './useStore.js'
import { exportBackupZip, readBackupFile } from '../lib/backup-media.js'
import { gearOf } from '../lib/gear.js'
import { gearSummary } from '../lib/gear-totals.js'
const clone = structuredClone
const S = () => useStore.getState().S
const set = fn => useStore.getState().update(fn)
const at = (h, m = 0) => new Date(2026, 10, 6, h, m).getTime()
beforeEach(() => { localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: true }) })
afterEach(() => { useStore.setState({ user: null, ready: false }); localStorage.clear() })

const seed = () => set(s => {
  s.gear = {
    road: { name: 'Road shoes', kind: 'shoes', startKm: 100, lifeKm: 700, startMin: 600, lifeMin: 6000, sport: 'run', _ts: 1 },
    belt: { name: 'Treadmill belt', kind: 'other', lifeMin: 6000, _ts: 1 },
    old: { name: 'Old shoes', kind: 'shoes', startKm: 20, lifeKm: 500, retired: true, _ts: 1 },
  }
  s.activities = {
    // The watch's copy of the treadmill run below, a few minutes into it: one session, not two, at the
    // larger distance (4.1 km against the workout's 4).
    a1: { d: '2026-11-06', sport: 'run', min: 35, km: 4.1, at: at(7, 2), gear: 'road', src: 'import', _ts: 1 },
    a2: { d: '2026-11-06', sport: 'ride', min: 50, km: 10, at: at(9), gear: 'road', src: 'manual', _ts: 1 },
    a3: { d: '2026-11-07', sport: 'swim', min: 45, gear: 'belt', src: 'manual', _ts: 1 },
  }
  s.workouts = [{ id: 'w1', d: '2026-11-06', start: at(7), end: at(7, 35), gear: 'road', entries: [{ id: '0685', sets: [{ min: 35, km: 4, done: true }] }] }]
})
const without = (list, ...keys) => list.map(g => Object.fromEntries(Object.entries(g).filter(([k]) => !keys.includes(k))))

for (const zip of [false, true]) {
  const how = zip ? 'ZIP' : 'JSON'
  const through = async state => {
    const blob = zip ? (await exportBackupZip(state, { media: { get: async () => null } })).blob : new Blob([JSON.stringify(state)])
    return (await readBackupFile(new File([blob], zip ? 'backup.zip' : 'backup.json'))).state
  }

  test(`a ${how} backup keeps both lives of a piece, its links and its sums, each session once`, async () => {
    seed()
    const before = gearSummary(S())
    expect(before.find(g => g.id === 'road')).toMatchObject({ km: 114.1, min: 685, n: 2, startKm: 100, startMin: 600, lifeKm: 700, lifeMin: 6000 })
    const backup = await through(clone(S()))
    useStore.setState({ S: clone(DEF) })
    expect(gearOf(S())).toEqual([])
    useStore.getState().importBackup(backup)
    expect(S().gear.road).toMatchObject({ startKm: 100, lifeKm: 700, startMin: 600, lifeMin: 6000 })
    expect(S().gear.belt).toMatchObject({ lifeMin: 6000 })
    expect(S().gear.belt.lifeKm).toBeUndefined()
    expect(S().activities.a1.gear).toBe('road')
    expect(S().workouts[0].gear).toBe('road')
    expect(gearSummary(S())).toEqual(before)
  })

  test(`a ${how} backup from before the hours life reads as it always did`, async () => {
    seed()
    set(s => { for (const g of Object.values(s.gear)) { delete g.startMin; delete g.lifeMin } })
    const before = gearSummary(S())
    expect(before.every(g => !('startMin' in g) && !('lifeMin' in g))).toBe(true)
    const backup = await through(clone(S()))
    useStore.setState({ S: clone(DEF) })
    useStore.getState().importBackup(backup)
    const after = gearSummary(S())
    expect(after).toEqual(before)
    expect(without(gearOf(S()), 'id').every(g => !('startMin' in g) && !('lifeMin' in g))).toBe(true)
    expect(after.find(g => g.id === 'road')).toMatchObject({ km: 114.1, min: 85, n: 2, lifeKm: 700 })
  })
}
