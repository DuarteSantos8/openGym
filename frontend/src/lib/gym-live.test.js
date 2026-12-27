import { describe, expect, it } from 'vitest'
import { switchGymLive } from './gym-live.js'
import { buildSessionEntries } from './session-start.js'

const EX = '0160', OTHER = '0025'
const wk = (d, gym, w) => ({ id: d, d, start: Date.parse(d + 'T10:00:00Z'), gym: { id: gym, name: gym }, entries: [EX, OTHER].map(id => ({
  id, rid: 'r', target: { sets: 2, reps: 10, weight: w }, planned: { sets: 2, reps: 10, weight: 20 }, sets: [{ w, r: 10, done: true }, { w, r: 10, done: true }] })) })
function live() {
  const routine = { id: 'r', name: 'Pull', prog: 'linear', ex: [{ id: EX, sets: 2, reps: 10, weight: 20 }, { id: OTHER, sets: 2, reps: 10, weight: 20 }] }
  const S = { unit: 'kg', activeEquipId: 'a', invGym: 'a', equipProfiles: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
    exGym: { [EX]: { split: true, _ts: 1 } }, exWeights: {}, routines: [routine], workouts: [wk('2026-10-01', 'b', 80), wk('2026-10-03', 'a', 50)] }
  S.active = { id: 'w', d: '2026-10-05', start: 1, gym: { id: 'a', name: 'A' }, entries: buildSessionEntries(S, routine).map(e => ({ ...e, rid: 'r', note: 'mine' })) }
  return S
}
const weights = (S, i) => S.active.entries[i].sets.map(s => s.w)

describe('switching gym in a running workout', () => {
  it('an untouched exercise kept per gym opens at the new gym’s numbers, the others stay', () => {
    const S = live(), before = weights(S, 0), other = weights(S, 1)
    expect(before[0]).toBeGreaterThan(50); expect(before[0]).toBeLessThan(60)
    expect(switchGymLive(S, 'b')).toBe(true)
    expect(weights(S, 0)[0]).toBeGreaterThan(80)
    expect(S.active.entries[0].target.weight).toBe(weights(S, 0)[0])
    expect(S.active.entries[0]).toMatchObject({ rid: 'r', note: 'mine' })
    expect(weights(S, 1)).toEqual(other)
    switchGymLive(S, 'a')
    expect(weights(S, 0)).toEqual(before)
  })
  it('keeps what you ticked or typed', () => {
    const ticked = live(); ticked.active.entries[0].sets[0].done = true
    const typed = live(); typed.active.entries[0].sets[1].w = 47.5
    for (const S of [ticked, typed]) { const was = weights(S, 0); switchGymLive(S, 'b'); expect(weights(S, 0)).toEqual(was) }
  })
  it('without a workout, or with a saved one open, it only switches', () => {
    const S = live(); S.active = null
    expect(switchGymLive(S, 'b')).toBe(true); expect(S.activeEquipId).toBe('b')
    const E = live(); E.active.editingWorkoutId = 'x'; const was = weights(E, 0)
    switchGymLive(E, 'b'); expect(weights(E, 0)).toEqual(was)
    expect(switchGymLive(E, 'nope')).toBe(false)
  })
})
