// QA 1.4.8: "Weights, plates and dumbbells follow the gym you pick", but only the dumbbells did. A
// start at the gym with two pairs of plates opened the bar at 72.5 kg; switching to that gym inside
// the workout made it 70. The start now does what the switch does, for people with two gyms or more.
import { describe, expect, it } from 'vitest'
import { buildPlannedEntry, buildSessionEntry } from './session-start.js'
import { repeatSessionEntries } from './session-repeat.js'

const BENCH = '0025'
const cfg = { id: BENCH, sets: 3, reps: 8, weight: 60, mode: 'reps' }
const routine = { id: 'r1', name: 'Push', ex: [cfg] }
const HOME = { kg: { 10: 2, 5: 2, _ts: 1 } }
const session = (d, w, r = 8) => ({
  id: 'w' + d, d, start: new Date(d + 'T10:00:00').getTime(), routineIds: ['r1'],
  entries: [{ id: BENCH, rid: 'r1', target: { ...cfg, weight: w }, sets: [1, 2, 3].map(() => ({ w, r, done: true })) }],
})
const gyms = [{ id: 'g1', name: 'Home', plates: HOME }, { id: 'g2', name: 'Big gym', plates: {} }]
const state = (over = {}) => ({ unit: 'kg', workouts: [session('2026-12-01', 70)], routines: [routine], exWeights: {}, plates: HOME, equipProfiles: gyms, activeEquipId: 'g1', ...over })
const start = (S, opts) => buildPlannedEntry(S, cfg, routine, { onPlates: true, ...opts })
const work = e => e.sets.filter(s => s.phase !== 'warmup' && !s.warmup).map(s => s.w)

describe('a start at a gym with few plates', () => {
  it('opens on what the bar can hold there, never above the prescription', () => {
    // 70 went up all the way: 72.5 is next, and two pairs of tens and fives make 70.
    expect(work(start(state({ plates: {}, activeEquipId: 'g2' })))).toEqual([72.5, 72.5, 72.5])
    const e = start(state())
    expect(work(e)).toEqual([70, 70, 70])
    expect(e.target.weight).toBe(70)
  })
  it('the same for a freestyle start and a repeated day', () => {
    const S = state({ workouts: [session('2026-12-01', 72.5)] })
    expect(work(buildSessionEntry(S, BENCH, { mode: 'reps', sets: 2, reps: 8 }, null, null, { onPlates: true }))).toEqual([70, 70])
    expect(repeatSessionEntries(S, S.workouts[0]).entries.flatMap(work).every(w => w === 70)).toBe(true)
  })
  it('changes nothing with one gym, or on standard plates', () => {
    expect(work(start(state({ equipProfiles: [gyms[0]] })))).toEqual([72.5, 72.5, 72.5])
    expect(work(start(state({ equipProfiles: undefined, activeEquipId: undefined })))).toEqual([72.5, 72.5, 72.5])
  })
  it('leaves a weight typed for the day as typed', () => {
    const e = buildPlannedEntry(state(), { ...cfg, weight: 63 }, routine, { onPlates: true, own: cfg })
    expect(work(e)).toEqual([63, 63, 63])
  })
  it('a weight under the empty bar stays, instead of going up to it', () => {
    const light = { ...cfg, weight: 12 }
    expect(work(buildPlannedEntry(state({ workouts: [] }), light, { ...routine, ex: [light] }, { onPlates: true }))).toEqual([12, 12, 12])
  })
  it('70 done there counts as done: the other gym goes on from it', () => {
    const S = state({ workouts: [session('2026-12-08', 70), session('2026-12-01', 70)], plates: {}, activeEquipId: 'g2' })
    expect(work(start(S))).toEqual([72.5, 72.5, 72.5])
  })
})
