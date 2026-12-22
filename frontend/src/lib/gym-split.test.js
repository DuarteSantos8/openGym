import { describe, it, expect } from 'vitest'
import { isGymSplit, brandAt, withExGym, gymSplitView, matchesContext, splitLabel, placesOf, onlyPlace, cleanBrand, currentGymId } from './gym-split.js'
import { lastEntryFor } from './history.ts'
import { nextPrescription } from './progression.ts'
import { buildPlannedEntry } from './session-start.js'
import { finishCompare } from './finish-compare.js'
import { lastTimeBefore } from './set-trend.js'
import { replaceSlotExercise } from './routines.ts'
import { addDeload } from './deload-cycle.js'
import { todayISO, weekKey, weekStartOf } from './format.ts'
import { buildCompletedWorkout } from './finish-workout.ts'
import { mergeStates, STAMPED_MAPS } from './sync-merge.ts'
import { STAMPED_MAPS as API_STAMPED_MAPS } from '../../../api/sync-stamps.js'

// 0160 is a cable row in the catalogue; the numbers are what matters here.
const EX = '0160'
const set = (w, r = 10) => ({ w, r, done: true })
const workout = (id, d, gym, w, brand) => ({
  id, d, start: Date.parse(d + 'T10:00:00Z'), end: Date.parse(d + 'T11:00:00Z'),
  ...(gym ? { gym: { id: gym, name: gym === 'a' ? 'Gym A' : 'Gym B' } } : {}),
  entries: [{ id: EX, sets: [set(w), set(w), set(w)], target: { id: EX, sets: 3, reps: 10, weight: w }, ...(brand ? { brand } : {}) }, { id: '0025', sets: [set(60, 5)] }],
})
const base = over => ({
  unit: 'kg', activeEquipId: 'a',
  equipProfiles: [{ id: 'a', name: 'Gym A', equipment: [] }, { id: 'b', name: 'Gym B', equipment: [] }],
  workouts: [workout('w0', '2026-10-01', null, 12), workout('w1', '2026-10-05', 'a', 15), workout('w2', '2026-10-07', 'b', 10)],
  ...over,
})
const split = (brands) => ({ [EX]: { split: true, ...(brands ? { brands } : {}), _ts: 1 } })

describe('gym split (#988)', () => {
  it('reads every session for an exercise that is not split', () => {
    const S = base()
    expect(gymSplitView(S, EX)).toBe(S)
    expect(lastEntryFor(S, EX).sets[0].w).toBe(10)
  })

  it('reads only the gym the session is at once split, other exercises untouched', () => {
    const S = base({ exGym: split() })
    expect(lastEntryFor(S, EX).sets[0].w).toBe(15)
    expect(lastEntryFor({ ...S, activeEquipId: 'b' }, EX).sets[0].w).toBe(10)
    // The running session's gym wins over the active profile.
    expect(lastEntryFor({ ...S, active: { gym: { id: 'b' }, entries: [] } }, EX).sets[0].w).toBe(10)
    expect(lastEntryFor(S, '0025').sets[0].w).toBe(60)
    expect(gymSplitView(S, EX).workouts.length).toBe(3)
  })

  it('falls back to the sessions from before any gym, never to another gym', () => {
    const S = base({ exGym: split(), equipProfiles: [{ id: 'c', name: 'New' }], activeEquipId: 'c' })
    expect(lastEntryFor(S, EX).sets[0].w).toBe(12)
    const noOld = { ...S, workouts: S.workouts.slice(1) }
    expect(lastEntryFor(noOld, EX)).toBe(null)
  })

  it('a brand matches the same brand at any gym, and the gym when no brand is set', () => {
    expect(matchesContext({ gym: 'b', brand: 'Life Fitness' }, { gym: 'a', brand: 'life fitness' })).toBe(true)
    expect(matchesContext({ gym: 'a', brand: 'Matrix' }, { gym: 'a', brand: 'Life Fitness' })).toBe(false)
    expect(matchesContext({ gym: 'a', brand: '' }, { gym: 'a', brand: 'Life Fitness' })).toBe(true)
    expect(matchesContext({ gym: 'a', brand: 'Matrix' }, { gym: 'a', brand: '' })).toBe(true)
    expect(matchesContext({ gym: 'b', brand: '' }, { gym: 'a', brand: '' })).toBe(false)
    const S = base({ exGym: split({ a: 'Life Fitness' }), workouts: [...base().workouts, workout('w3', '2026-10-09', 'b', 14, 'Life Fitness')] })
    expect(lastEntryFor(S, EX).sets[0].w).toBe(14)
  })

  it('progression follows the gym too', () => {
    const cfg = { id: EX, sets: 3, reps: 10, weight: 15, prog: 'linear', inc: 2.5 }
    const atA = nextPrescription(base({ exGym: split() }), cfg, null)
    const atB = nextPrescription(base({ exGym: split(), activeEquipId: 'b' }), cfg, null)
    expect(atA.weight).toBeGreaterThan(atB.weight)
    expect(atB.weight).toBeLessThan(15)
  })

  it('withExGym sets the switch and a brand per gym, stamped, without mutating', () => {
    const m0 = {}
    const m1 = withExGym(m0, EX, { split: true }, 5)
    expect(m0).toEqual({})
    expect(isGymSplit({ exGym: m1 }, EX)).toBe(true)
    const m2 = withExGym(m1, EX, { brand: '  Life   Fitness ', gymId: 'a' }, 6)
    expect(m2[EX]).toEqual({ split: true, brands: { a: 'Life Fitness' }, _ts: 6 })
    expect(brandAt({ exGym: m2 }, EX, 'a')).toBe('Life Fitness')
    expect(brandAt({ exGym: m2 }, EX, 'b')).toBe('')
    const m3 = withExGym(m2, EX, { brand: '', gymId: 'a' }, 7)
    expect(m3[EX]).toEqual({ split: true, _ts: 7 })
    expect(cleanBrand('x'.repeat(80)).length).toBe(40)
  })

  it('the workout card names the gym and brand only for a split exercise', () => {
    expect(splitLabel(base(), EX, 'Gym A')).toBe('')
    expect(splitLabel(base({ exGym: split({ a: 'Matrix' }) }), EX, 'Gym A')).toBe('Gym A · Matrix')
    expect(currentGymId({ activeEquipId: 'a', active: { gym: { id: 'b' } } })).toBe('b')
  })

  it('a finished workout keeps the brand an entry was done on', () => {
    const active = { id: 'x', d: '2026-11-01', start: 1, entries: [{ id: EX, sets: [set(15)] }, { id: '0025', sets: [set(60)] }], gym: { id: 'a', name: 'Gym A' } }
    const w = buildCompletedWorkout(active, { end: 2, brandFor: id => (id === EX ? 'Matrix' : '') })
    expect(w.entries[0].brand).toBe('Matrix')
    expect('brand' in w.entries[1]).toBe(false)
    // One already on the entry (an edited workout) is kept.
    const again = buildCompletedWorkout({ ...active, entries: [{ ...active.entries[0], brand: 'Old' }] }, { end: 2, brandFor: () => 'New' })
    expect(again.entries[0].brand).toBe('Old')
  })

  it('history lists the places and shows one at a time', () => {
    const S = base({ workouts: [...base().workouts, workout('w3', '2026-10-09', 'b', 14, 'Matrix')] })
    expect(placesOf(S, EX).map(p => [p.key, p.label, p.n])).toEqual([['b:matrix', 'Matrix', 1], ['g:b', 'Gym B', 1], ['g:a', 'Gym A', 1]])
    const onlyA = onlyPlace(S, EX, 'g:a')
    expect(onlyA.workouts.filter(w => w.entries.some(e => e.id === EX)).map(w => w.id)).toEqual(['w1'])
    expect(onlyPlace(S, EX, '')).toBe(S)
  })

  it('syncs per exercise, the newer choice winning, on both sides', () => {
    expect(STAMPED_MAPS).toContain('exGym')
    expect(API_STAMPED_MAPS).toEqual(STAMPED_MAPS)
    const local = { _ts: 2, exGym: { [EX]: { split: true, _ts: 20 }, a: { split: false, _ts: 1 } } }
    const remote = { _ts: 3, exGym: { [EX]: { split: false, _ts: 10 }, a: { split: true, _ts: 5 } } }
    const m = mergeStates(local, remote)
    expect(m.exGym[EX].split).toBe(true)
    expect(m.exGym.a.split).toBe(true)
  })
})

// 15 kg at gym A, then 10 at gym B, then 15 at A again: level with last time there, not up on B's.
describe('a split exercise is held against its own gym everywhere', () => {
  const again = () => base({ exGym: split(), workouts: [...base().workouts, workout('w3', '2026-10-09', 'a', 15)] })

  it('on the finish summary', () => {
    const S = again()
    const row = st => finishCompare(st, st.workouts.at(-1)).find(r => r.id === EX)
    expect(row(S).last.map(s => s.w)).toEqual([15, 15, 15])
    expect(row(S).trend).toBe(0)
    // Not split: the last session anywhere, as before.
    expect(row({ ...S, exGym: {} }).last.map(s => s.w)).toEqual([10, 10, 10])
    expect(row({ ...S, exGym: {} }).trend).toBe(1)
  })

  it('on the finish summary by brand, and with nothing from here a first time', () => {
    const S = again()
    S.workouts[2].entries[0].brand = 'Matrix'
    S.workouts[3].entries[0].brand = 'Matrix'
    expect(finishCompare(S, S.workouts[3])[0].last.map(s => s.w)).toEqual([10, 10, 10])
    const first = base({ exGym: split(), workouts: [workout('w1', '2026-10-05', 'a', 15), workout('w2', '2026-10-07', 'b', 10)] })
    expect(finishCompare(first, first.workouts[1])[0]).toMatchObject({ last: null, trend: null })
  })

  it('on History’s arrows, wherever you are when you look', () => {
    for (const activeEquipId of ['a', 'b', null]) {
      const S = { ...again(), activeEquipId }
      const last = i => lastTimeBefore(S, S.workouts[i], S.workouts[i].entries[0])
      expect(last(3).sets[0].w).toBe(15)
      // The first one at B has only the session from before any gym to go by.
      expect(last(2).sets[0].w).toBe(12)
    }
  })

  it('in a deload week', () => {
    const cfg = { id: EX, sets: 3, reps: 10, weight: 15, prog: 'linear', inc: 2.5 }
    const r = { id: 'r1', name: 'Pull', ex: [cfg] }
    const S = base({ exGym: split(), routines: [r] })
    addDeload(S, weekKey(todayISO(), weekStartOf(S)))
    const built = buildPlannedEntry(S, cfg, r)
    expect(built.deload).toBe(true)
    expect(built.target.weight).toBe(15)
    expect(buildPlannedEntry({ ...S, activeEquipId: 'b' }, cfg, r).target.weight).toBe(10)
  })

  it('put into a routine: the weight is this gym’s', () => {
    const slot = { id: '0025', sets: 3, reps: 10, weight: 60 }
    expect(replaceSlotExercise(slot, EX, base({ exGym: split() })).weight).toBe(15)
    expect(replaceSlotExercise(slot, EX, base({ exGym: split(), activeEquipId: 'b' })).weight).toBe(10)
  })

  it('a first visit opens at the plan, not at the working weight from another gym', () => {
    const cfg = { id: EX, sets: 3, reps: 10, weight: 8, prog: 'linear', inc: 2.5 }
    const S = base({ exWeights: { [EX]: { w: 15, d: '2026-10-05' } }, workouts: base().workouts.slice(1), activeEquipId: 'new' })
    S.equipProfiles.push({ id: 'new', name: 'New gym', equipment: [] })
    const opens = st => buildPlannedEntry(st, cfg, { id: 'r1', name: 'Pull', ex: [cfg] })
    expect(opens({ ...S, exGym: split() }).sets.map(s => s.w)).toEqual([8, 8, 8])
    expect(opens({ ...S, exGym: split(), workouts: [] }).target.weight).toBe(8)
    // Not split and nothing logged: the working weight, as before.
    expect(opens({ ...S, exGym: {}, workouts: [] }).sets.map(s => s.w)).toEqual([15, 15, 15])
  })
})
