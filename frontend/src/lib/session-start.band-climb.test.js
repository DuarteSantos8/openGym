import { describe, expect, it } from 'vitest'
import { buildSessionEntries } from './session-start.js'
import { setKnownBands } from './bands.js'

// Night QA 146: every set at the top with Red, and the next session handed out Green AND 13 reps.
const BANDS = [
  { id: 'y', name: 'Yellow', color: '#f2c94c', kg: 5 },
  { id: 'r', name: 'Red', color: '#eb5757', kg: 10 },
  { id: 'g', name: 'Green', color: '#27ae60', kg: 15 },
]
const routine = { id: 'r1', name: 'Bands', ex: [{ id: '0005', sets: 2, reps: 12, weight: 0, mode: 'reps', bands: ['r'] }] }
const stateAfter = reps => ({
  unit: 'kg', bands: BANDS, routines: [routine], week: {},
  workouts: [{ id: 'w1', d: '2026-11-01', start: 1, end: 2, routineId: 'r1', name: 'Bands',
    entries: [{ id: '0005', target: { reps: 12, weight: 0, mode: 'reps' }, sets: reps.map(r => ({ w: 0, r, bands: ['r'], done: true })) }] }],
})

describe('bands that go up start the reps again', () => {
  it('the heavier band at the plan reps, not one rep more as well', () => {
    setKnownBands(BANDS)
    const [entry] = buildSessionEntries(stateAfter([12, 12]), routine)
    const work = entry.sets.filter(s => s.phase !== 'warmup')
    expect(work.map(s => s.bands)).toEqual([['g'], ['g']])
    expect(work.map(s => s.r)).toEqual([12, 12])
    // No "go for 13 this time" over rows that say 12.
    expect(entry.plan?.why).toBeUndefined()
  })
  it('a session that fell short keeps the band and the prescription as before', () => {
    setKnownBands(BANDS)
    const [entry] = buildSessionEntries(stateAfter([12, 10]), routine)
    expect(entry.sets.map(s => s.bands)).toEqual([['r'], ['r']])
  })
})

// The RPE ceiling (cfg.maxRpe) holds all progress, and for bands the heavier band is the progress
// (review on #210): a session at the top of the range but above the cap keeps its band and reps.
describe('the RPE ceiling holds the band', () => {
  const capped = (rpe, cfg = {}) => {
    const r = { ...routine, ex: [{ ...routine.ex[0], maxRpe: 8, ...cfg }] }
    const S = stateAfter([12, 12])
    S.routines = [r]
    S.workouts[0].routineIds = ['r1']
    S.workouts[0].entries[0].sets = S.workouts[0].entries[0].sets.map(s => ({ ...s, rpe }))
    return buildSessionEntries(S, r)[0]
  }
  it('above the cap: same band, same reps, and the reason is the cap', () => {
    setKnownBands(BANDS)
    const entry = capped(9)
    const work = entry.sets.filter(s => s.phase !== 'warmup')
    expect(work.map(s => s.bands)).toEqual([['r'], ['r']])
    expect(work.map(s => s.r)).toEqual([12, 12])
    expect(entry.plan.rpeCap).toEqual({ rpe: 9, cap: 8 })
  })
  it('at the cap the band still goes up', () => {
    setKnownBands(BANDS)
    const entry = capped(8)
    expect(entry.sets.filter(s => s.phase !== 'warmup').map(s => s.bands)).toEqual([['g'], ['g']])
    expect(entry.plan.rpeCap).toBeUndefined()
  })
  it('holds a later row that could climb even if the first band is already the heaviest', () => {
    setKnownBands(BANDS)
    const cfg = { ...routine.ex[0], sets: 6, repsMax: 12, maxRpe: 8 }
    const r = { ...routine, ex: [cfg] }
    const S = stateAfter(Array(6).fill(12))
    S.routines = [r]
    S.workouts[0].entries[0].target = { ...cfg }
    S.workouts[0].entries[0].sets = S.workouts[0].entries[0].sets.map((s, i) => ({ ...s, rpe: 9, bands: i === 0 ? ['g', 'r'] : ['r'] }))
    const [entry] = buildSessionEntries(S, r)
    expect(entry.sets.map(s => s.bands)).toEqual([['g', 'r'], ['r'], ['r'], ['r'], ['r'], ['r']])
    expect(entry.plan.rpeCap).toEqual({ rpe: 9, cap: 8 })
  })
  it('does not report a cap when no band or scalar target can increase', () => {
    setKnownBands(BANDS)
    const cfg = { ...routine.ex[0], sets: 6, repsMax: 12, maxRpe: 8 }
    const r = { ...routine, ex: [cfg] }
    const S = stateAfter(Array(6).fill(12))
    S.routines = [r]
    S.workouts[0].entries[0].target = { ...cfg }
    S.workouts[0].entries[0].sets = S.workouts[0].entries[0].sets.map(s => ({ ...s, rpe: 9, bands: ['g', 'r'] }))
    const [entry] = buildSessionEntries(S, r)
    expect(entry.sets.map(s => s.bands)).toEqual(Array.from({ length: 6 }, () => ['g', 'r']))
    expect(entry.plan.rpeCap).toBeUndefined()
  })
  // Review on #210: at the rep and set ceilings the policy plans nothing more, but the band still
  // climbs, so the cap must still hold it.
  it('at the rep and set ceilings the cap still holds the band', () => {
    setKnownBands(BANDS)
    const r = { ...routine, ex: [{ ...routine.ex[0], sets: 6, reps: 12, repsMin: 8, repsMax: 12, maxRpe: 8 }] }
    const S = stateAfter([12, 12, 12, 12, 12, 12])
    S.routines = [r]
    S.workouts[0].routineIds = ['r1']
    S.workouts[0].entries[0].sets = S.workouts[0].entries[0].sets.map(s => ({ ...s, rpe: 9 }))
    const entry = buildSessionEntries(S, r)[0]
    const work = entry.sets.filter(s => s.phase !== 'warmup')
    expect(work.map(s => s.bands)).toEqual(Array(6).fill(['r']))
    expect(work.map(s => s.r)).toEqual(Array(6).fill(12))
    expect(entry.plan.rpeCap).toEqual({ rpe: 9, cap: 8 })
  })
})
