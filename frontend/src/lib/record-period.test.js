import { describe, it, expect } from 'vitest'
import { recordHistory, inRecordPeriod } from './record-period.js'

// Gym split (#68): records for a split exercise read only the place it is done now. 0160 is a
// cable row in the catalogue; the numbers are what matters here.
const EX = '0160'
const OTHER = '0025'
const set = (w, r = 10) => ({ w, r, done: true })
const workout = (id, d, gym, w) => ({
  id, d, start: Date.parse(d + 'T10:00:00Z'), end: Date.parse(d + 'T11:00:00Z'),
  ...(gym ? { gym: { id: gym, name: gym === 'a' ? 'Gym A' : 'Gym B' } } : {}),
  entries: [{ id: EX, sets: [set(w)], target: { id: EX, sets: 1, reps: 10, weight: w } }, { id: OTHER, sets: [set(60, 5)] }],
})
// w0 before any gym existed, w1 at gym A, w2 at gym B.
const base = over => ({
  unit: 'kg', activeEquipId: 'a',
  equipProfiles: [{ id: 'a', name: 'Gym A', equipment: [] }, { id: 'b', name: 'Gym B', equipment: [] }],
  workouts: [workout('w0', '2026-10-01', null, 12), workout('w1', '2026-10-05', 'a', 15), workout('w2', '2026-10-07', 'b', 10)],
  ...over,
})
const split = { [EX]: { split: true, _ts: 1 } }
const weightsOf = (S, exId) => (S.workouts || []).flatMap(w => (w.entries || []).filter(e => e.id === exId).map(e => e.sets[0].w))

describe('recordHistory (#68 seam)', () => {
  it('without an exercise it is the records period only, as before', () => {
    const S = base()
    expect(recordHistory(S)).toBe(S)
    const scoped = base({ recordSince: '2026-10-06' })
    expect(recordHistory(scoped).workouts.map(w => w.id)).toEqual(['w2'])
    expect(recordHistory(scoped, undefined).workouts.map(w => w.id)).toEqual(['w2'])
  })

  it('an exercise that is not split reads every gym, exactly as without the exercise', () => {
    const S = base({ exGym: split })
    expect(weightsOf(recordHistory(S, OTHER), OTHER)).toEqual([60, 60, 60])
    expect(weightsOf(recordHistory(S, EX), EX)).toEqual([15])
    expect(weightsOf(base(), EX)).toEqual([12, 15, 10])
    expect(recordHistory(base(), EX).workouts.map(w => w.id)).toEqual(['w0', 'w1', 'w2'])
  })

  it('a split exercise keeps only the current gym entries, other exercises untouched', () => {
    const S = base({ exGym: split })
    const view = recordHistory(S, EX)
    expect(weightsOf(view, EX)).toEqual([15])
    expect(view.workouts.length).toBe(3)
    expect(view.workouts[2].entries.map(e => e.id)).toEqual([OTHER])
    // Switching the gym switches the records.
    expect(weightsOf(recordHistory({ ...S, activeEquipId: 'b' }, EX), EX)).toEqual([10])
    // A running session's gym wins over the active profile, as in gym-split.js.
    expect(weightsOf(recordHistory({ ...S, active: { gym: { id: 'b' }, entries: [] } }, EX), EX)).toEqual([10])
  })

  it('combines the records period with the gym split', () => {
    const S = base({ exGym: split, recordSince: '2026-10-06' })
    // At gym A nothing is left in the period, and the unlabelled session is before it: no records.
    expect(weightsOf(recordHistory(S, EX), EX)).toEqual([])
    expect(weightsOf(recordHistory({ ...S, activeEquipId: 'b' }, EX), EX)).toEqual([10])
    expect(recordHistory(S, EX).workouts.map(w => w.id)).toEqual(['w2'])
  })

  it('unlabelled history stands in only while nothing at the current gym matches', () => {
    const S = base({ exGym: split, workouts: [workout('w0', '2026-10-01', null, 12), workout('w2', '2026-10-07', 'b', 10)] })
    expect(weightsOf(recordHistory(S, EX), EX)).toEqual([12])
    expect(weightsOf(recordHistory({ ...S, activeEquipId: 'b' }, EX), EX)).toEqual([10])
  })

  it('an explicit place reads that place instead of where the exercise is done now', () => {
    const S = base({ exGym: split })
    expect(weightsOf(recordHistory(S, EX, { gym: 'b', brand: '' }), EX)).toEqual([10])
  })

  it('returns the same workouts array for the same state, so the gym split cache hits', () => {
    const S = base({ exGym: split, recordSince: '2026-10-01' })
    expect(recordHistory(S, EX).workouts).toBe(recordHistory(S, EX).workouts)
    expect(recordHistory(S).workouts).toBe(recordHistory(S).workouts)
    const plain = base({ exGym: split })
    expect(recordHistory(plain, EX).workouts).toBe(recordHistory(plain, EX).workouts)
  })

  it('keeps the period test of a workout as it was', () => {
    expect(inRecordPeriod({}, { d: '2001-01-01' })).toBe(true)
    expect(inRecordPeriod({ recordSince: '2026-10-06' }, { d: '2026-10-05' })).toBe(false)
    expect(inRecordPeriod({ recordSince: '2026-10-06' }, { d: '2026-10-06' })).toBe(true)
  })
})
