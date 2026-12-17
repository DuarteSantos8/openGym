import { describe, it, expect } from 'vitest'
import { recordHistory, recordPhase, recordPhaseOf, allTimeHistory, RECORD_PHASE_GAP_WEEKS, RECORD_PHASE_GAP_MS } from './record-period.js'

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
  it('without an exercise it is the state as it is', () => {
    const S = base()
    expect(recordHistory(S)).toBe(S)
    expect(recordHistory(S, undefined)).toBe(S)
  })

  it('a stored recordSince (the retired cutoff) is ignored: a plain exercise compares across all history', () => {
    const S = base({ recordSince: '2026-10-06' })
    expect(recordHistory(S)).toBe(S)
    expect(recordHistory(S, EX).workouts.map(w => w.id)).toEqual(['w0', 'w1', 'w2'])
    expect(weightsOf(recordHistory(S, EX), EX)).toEqual([12, 15, 10])
    const kept = base({ exGym: split, recordSince: '2026-10-06' })
    expect(weightsOf(recordHistory(kept, EX), EX)).toEqual([15])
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
    const S = base({ exGym: split })
    expect(recordHistory(S, EX).workouts).toBe(recordHistory(S, EX).workouts)
    expect(recordHistory(S).workouts).toBe(recordHistory(S).workouts)
    const plain = base({ exGym: split })
    expect(recordHistory(plain, EX).workouts).toBe(recordHistory(plain, EX).workouts)
  })
})

// Record phases (#78): after a break of 26 weeks or more, an exercise's records start again.
describe('record phases (#78)', () => {
  const DAY = 86400000
  const at = d => Date.parse(d + 'T10:00:00Z')
  const wk = (id, d, gym, w) => ({
    id, d, start: at(d),
    ...(gym ? { gym: { id: gym, name: gym === 'a' ? 'Gym A' : 'Gym B' } } : {}),
    entries: [{ id: EX, sets: [set(w)], target: { id: EX, sets: 1, reps: 10, weight: w } }],
  })
  const plain = (...workouts) => ({ unit: 'kg', activeEquipId: 'a', equipProfiles: [{ id: 'a', name: 'Gym A', equipment: [] }, { id: 'b', name: 'Gym B', equipment: [] }], workouts })

  it('a gap of 26 weeks starts a new phase, 25 weeks does not', () => {
    const edge = RECORD_PHASE_GAP_WEEKS * 7 * DAY
    expect(RECORD_PHASE_GAP_WEEKS).toBe(26)
    expect(RECORD_PHASE_GAP_MS).toBe(edge)
    expect(recordPhaseOf([0, edge], edge)).toEqual({ start: edge, sessions: [edge] })
    expect(recordPhaseOf([0, 25 * 7 * DAY], 25 * 7 * DAY).start).toBe(0)
  })

  it('without a moment, the phase of the latest session; with one, the phase that holds it', () => {
    const edge = RECORD_PHASE_GAP_MS
    expect(recordPhaseOf([0, edge, edge + DAY]).sessions).toEqual([edge, edge + DAY])
    expect(recordPhaseOf([0, edge, edge + DAY], edge).sessions).toEqual([edge])
    expect(recordPhaseOf([0, edge], 0).sessions).toEqual([0])
    expect(recordPhaseOf([], at('2026-01-01')).start).toBe(at('2026-01-01'))
    expect(recordPhaseOf([])).toEqual({ start: null, sessions: [] })
  })

  // A 2025 best of 14, a 342-day break (2025-01-10 to 2025-12-18), then 12 and 13 kg.
  const comeback = plain(
    wk('a', '2024-12-01', null, 12), wk('b', '2025-01-10', null, 14),
    wk('c', '2025-12-18', null, 12), wk('d', '2026-01-08', null, 13),
  )
  it('after the break the records start again, and the old best stays in its own phase', () => {
    expect(recordPhase(comeback, EX).comeback).toBe(true)
    expect(recordPhase(comeback, EX).start).toBe(at('2025-12-18'))
    // Read today: the comeback phase only.
    expect(weightsOf(recordHistory(comeback, EX), EX)).toEqual([12, 13])
    // Judged at its own time, the 14 kg session is held against the sessions of its own phase.
    expect(weightsOf(recordHistory(comeback, EX, undefined, at('2025-01-10')), EX)).toEqual([12])
    // The comeback's first session has nothing before it in its phase; the next one is held against it.
    expect(weightsOf(recordHistory(comeback, EX, undefined, at('2025-12-18')), EX)).toEqual([])
    expect(weightsOf(recordHistory(comeback, EX, undefined, at('2026-01-08')), EX)).toEqual([12])
  })

  it('all-time reads the same sessions without the phases, as the reference', () => {
    expect(weightsOf(allTimeHistory(comeback, EX), EX)).toEqual([12, 14, 12, 13])
    expect(allTimeHistory(comeback)).toBe(comeback)
    expect(recordPhase(plain(wk('a', '2025-01-10', null, 14), wk('b', '2025-02-01', null, 12)), EX).comeback).toBe(false)
  })

  it('an exercise with one phase reads the same as before the phases', () => {
    const S = plain(wk('a', '2026-01-10', null, 14), wk('b', '2026-02-01', null, 12))
    expect(weightsOf(recordHistory(S, EX), EX)).toEqual([14, 12])
    expect(recordHistory(S, OTHER).workouts).toBe(S.workouts)
  })

  it('a split exercise measures its gaps on its own gym only (#68 with #78)', () => {
    const split = { [EX]: { split: true, _ts: 1 } }
    // Gym A trains in January 2025 and January 2026; gym B fills the months in between, so the
    // whole history has no gap of 26 weeks, but gym A's own sessions do.
    const workouts = [
      wk('a1', '2025-01-05', 'a', 15), wk('b1', '2025-04-05', 'b', 10), wk('b2', '2025-07-05', 'b', 10),
      wk('b3', '2025-10-05', 'b', 10), wk('b4', '2025-12-20', 'b', 10), wk('a2', '2026-01-10', 'a', 14),
    ]
    const S = { ...plain(...workouts), exGym: split }
    expect(recordPhase(plain(...workouts), EX).comeback).toBe(false)
    expect(recordPhase(S, EX, { gym: 'a', brand: '' }).comeback).toBe(true)
    expect(recordPhase(S, EX, { gym: 'b', brand: '' }).comeback).toBe(false)
    expect(weightsOf(recordHistory(S, EX), EX)).toEqual([14])
  })

  it('a moment cuts the history to the sessions before it, and the views keep their identity', () => {
    expect(recordHistory(comeback, EX).workouts).toBe(recordHistory(comeback, EX).workouts)
    expect(recordHistory(comeback, EX, undefined, at('2026-01-08')).workouts).toBe(recordHistory(comeback, EX, undefined, at('2026-01-08')).workouts)
    expect(recordHistory(comeback, undefined, undefined, at('2025-01-10'))).toBe(comeback)
  })
})
