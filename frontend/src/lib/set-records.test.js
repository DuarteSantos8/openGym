import { describe, expect, it } from 'vitest'
import { recordBaseline, recordKindsOf, entryRecords, savedEntryRecords, recordHint, repRecordTable, repsRecordAt, repFactor, liveRecordsOn, recordHintsOn, recordSoundOn } from './set-records.js'
import { sessionPrs, isWeightPr } from './finish-workout.ts'
import { estimate1RM, is1RMRecord } from './onerm.ts'

const BENCH = '0025'
const ASSISTED = '0017'
const set = (w, r, extra = {}) => ({ w, r, done: true, ...extra })
const wo = (id, d, sets, exId = BENCH) => ({ id, d, start: Date.parse(d + 'T10:00:00'), entries: [{ id: exId, sets }] })
const S0 = (workouts, extra = {}) => ({ workouts, bodyweight: [], exWeights: {}, ...extra })

describe('record baseline', () => {
  it('reads the best load, estimate, set volume and every done work set, warm-ups left out', () => {
    const S = S0([wo('a', '2026-10-01', [set(40, 10, { phase: 'warmup' }), set(80, 5), set(70, 8)])])
    const b = recordBaseline(S, BENCH)
    expect(b.any).toBe(true)
    expect(b.weight).toBe(80)
    expect(b.e1rm).toBe(estimate1RM(80, 5))
    expect(b.volume).toBe(560)
    expect(b.points).toEqual([{ w: 80, r: 5, rr: 5, rir: null }, { w: 70, r: 8, rr: 8, rir: null }])
  })
  it('is empty for an exercise never logged, so the first session sets no trophies', () => {
    const b = recordBaseline(S0([]), BENCH)
    expect(b.any).toBe(false)
    expect(recordKindsOf(set(100, 5), b)).toEqual([])
  })
  it('returns the same object while the history is the same array', () => {
    const S = S0([wo('a', '2026-10-01', [set(80, 5)])])
    expect(recordBaseline(S, BENCH)).toBe(recordBaseline({ ...S }, BENCH))
  })
})

describe('record kinds', () => {
  const S = S0([wo('a', '2026-10-01', [set(80, 5), set(70, 8)])])
  const b = recordBaseline(S, BENCH)
  it('keeps the four kinds apart', () => {
    expect(recordKindsOf(set(82.5, 3), b)).toEqual(['weight'])
    expect(recordKindsOf(set(80, 6), b)).toEqual(['reps', 'e1rm'])
    expect(recordKindsOf(set(70, 9), b)).toEqual(['reps', 'volume'])
    // 75 × 8: at 75 or heavier the record is 5 reps (80 × 5), so 8 is one, and so is 600 kg.
    expect(recordKindsOf(set(75, 8), b)).toEqual(['reps', 'e1rm', 'volume'])
    expect(recordKindsOf(set(60, 8), b)).toEqual([])
  })
  it('reads reps at this weight or heavier', () => {
    expect(repsRecordAt(b, 75)).toBe(5)
    expect(repsRecordAt(b, 70)).toBe(8)
    expect(repsRecordAt(b, 85)).toBeNull()
  })
  it('a load never lifted before is a weight record, not a rep record', () => {
    expect(recordKindsOf(set(90, 1), b)).toEqual(['weight'])
  })
  it('agrees with the finish summary about load PRs', () => {
    const entry = { id: BENCH, sets: [set(82.5, 3)] }
    expect(sessionPrs(S, [entry]).prs).toEqual([BENCH])
    expect(isWeightPr(S, BENCH, 82.5)).toBe(true)
    expect(entryRecords(entry, b)[0]).toContain('weight')
    // Same weight, more reps: the finish summary now uses e10RM rather than a separate e1RM PR.
    const more = { id: BENCH, sets: [set(80, 6)] }
    expect(sessionPrs(S, [more])).toMatchObject({ prs: [BENCH], e1prs: [] })
    expect(entryRecords(more, b)[0]).toContain('e1rm')
  })
  it('extrapolated high-repetition sets cannot trigger a workout PR through weight fallback', () => {
    const history = S0([wo('a', '2026-10-01', [set(5, 10)])])
    const high = { id: BENCH, sets: [set(6, 21)] }
    expect(sessionPrs(history, [high]).prs).toEqual([])
  })
  it('on an assistance machine less help is the record, and it has no 1RM or volume', () => {
    const A = S0([wo('a', '2026-10-01', [set(30, 6)], ASSISTED)])
    const ab = recordBaseline(A, ASSISTED)
    expect(ab.e1rm).toBe(0)
    expect(recordKindsOf(set(25, 4), ab)).toEqual(['weight'])
    expect(recordKindsOf(set(30, 8), ab)).toEqual(['reps'])
    expect(recordKindsOf(set(35, 5), ab)).toEqual([])
  })
  it('a bodyweight lift has rep records only', () => {
    const P = S0([wo('a', '2026-10-01', [set(0, 10)])])
    const pb = recordBaseline(P, BENCH)
    expect(recordKindsOf(set(0, 11), pb)).toEqual(['reps'])
    expect(recordKindsOf(set(0, 10), pb)).toEqual([])
  })
})

describe('entry records', () => {
  const S = S0([wo('a', '2026-10-01', [set(80, 5)])])
  const b = recordBaseline(S, BENCH)
  it('holds each set against the history and the done sets above it', () => {
    const entry = { id: BENCH, sets: [set(82.5, 5), set(85, 5), set(85, 4), { w: 90, r: 5, done: false }] }
    const rec = entryRecords(entry, b)
    expect(rec[0]).toEqual(['weight', 'e1rm', 'volume'])
    expect(rec[1]).toEqual(['weight', 'e1rm', 'volume'])
    expect(rec[2]).toEqual([])
    expect(rec[3]).toEqual([])
  })
  it('skips warm-ups and counts each side of a per-side row', () => {
    const side = { sides: { L: { w: 80, r: 6, done: true }, R: { w: 80, r: 5, done: true } }, done: true }
    const rec = entryRecords({ id: BENCH, sets: [set(100, 1, { phase: 'warmup' }), side] }, b)
    expect(rec[0]).toEqual([])
    expect(rec[1]).toEqual(['reps', 'e1rm', 'volume'])
  })
  it('marks a saved workout against the workouts before it only', () => {
    const w1 = wo('a', '2026-10-01', [set(80, 5)])
    const w2 = wo('b', '2026-10-08', [set(85, 5)])
    const w3 = wo('c', '2026-10-15', [set(90, 5)])
    const H = S0([w1, w2, w3])
    expect(savedEntryRecords(H, w1, w1.entries[0])[0]).toEqual([])
    expect(savedEntryRecords(H, w2, w2.entries[0])[0]).toContain('weight')
    expect(savedEntryRecords(H, w3, w3.entries[0])[0]).toContain('weight')
  })
})

describe('record hint', () => {
  const S = S0([wo('a', '2026-10-01', [set(100, 5), set(80, 8)])])
  const b = recordBaseline(S, BENCH)
  it('says the share of the best estimate and the reps to a rep record', () => {
    const best = estimate1RM(100, 5)
    const h = recordHint({ w: 80, r: 6 }, b)
    expect(h.pct).toBe(Math.round(estimate1RM(80, 6) / best * 100))
    expect(h.moreReps).toBe(3)
    expect(h.record).toEqual([])
  })
  it('says nothing about reps when the plan already beats them', () => {
    const h = recordHint({ w: 100, r: 6 }, b)
    expect(h.moreReps).toBeNull()
    expect(h.record).toContain('reps')
    expect(h.pct).toBeGreaterThan(100)
  })
  it('is null for the first time and for a row without reps', () => {
    expect(recordHint({ w: 80, r: 6 }, recordBaseline(S0([]), BENCH))).toBeNull()
    expect(recordHint({ w: 80, r: 0 }, b)).toBeNull()
  })
  it('follows the formula the profile chose', () => {
    const e = recordHint({ w: 80, r: 8 }, recordBaseline(S, BENCH, { formula: 'epley' }), 'epley')
    const z = recordHint({ w: 80, r: 8 }, recordBaseline(S, BENCH, { formula: 'brzycki' }), 'brzycki')
    expect(e.pct).toBe(Math.round(estimate1RM(80, 8, 'epley') / estimate1RM(100, 5, 'epley') * 100))
    expect(z.pct).toBe(Math.round(estimate1RM(80, 8, 'brzycki') / estimate1RM(100, 5, 'brzycki') * 100))
  })
})

describe('rep-record table', () => {
  it('lists the heaviest weight for at least N reps with its date, and what the 1RM says is possible', () => {
    const S = S0([wo('a', '2026-10-01', [set(100, 5)]), wo('b', '2026-10-08', [set(80, 10), set(105, 2)])])
    const rows = repRecordTable(S, BENCH)
    expect(rows).toHaveLength(12)
    expect(rows[0]).toMatchObject({ r: 1, best: { w: 105, d: '2026-10-08' } })
    expect(rows[2]).toMatchObject({ r: 3, best: { w: 100, d: '2026-10-01' } })
    expect(rows[5]).toMatchObject({ r: 6, best: { w: 80, d: '2026-10-08' } })
    expect(rows[10].best).toBeNull()
    // Best estimate 100 × 5 Epley = 116.7; 8 reps possible = 116.7 / (1 + 8/30) = 92.1 → 92.
    expect(rows[7].possible).toBe(92)
    expect(rows[0].possible).toBe(Math.round(estimate1RM(100, 5) * 2) / 2)
  })
  it('the factor inverts every formula', () => {
    for (const f of ['epley', 'brzycki', 'lombardi', 'oconner', 'mayhew', 'wathan', 'lander', 'weighted']) {
      const e = estimate1RM(80, 6, f)
      expect(80 * repFactor(6, f)).toBeCloseTo(e, 0)
    }
  })
  it('is empty without loaded rep work', () => {
    expect(repRecordTable(S0([wo('a', '2026-10-01', [set(0, 10)])]), BENCH)).toEqual([])
  })
})

describe('switches', () => {
  it('are on unless switched off', () => {
    expect(liveRecordsOn({})).toBe(true)
    expect(recordHintsOn({})).toBe(true)
    expect(recordSoundOn({})).toBe(true)
    expect(liveRecordsOn({ liveRecords: false })).toBe(false)
    expect(recordHintsOn({ recordHints: false })).toBe(false)
    expect(recordSoundOn({ recordSound: false })).toBe(false)
  })
})

it('reads every workout for an exercise that is not split, ignoring a stored recordSince', () => {
  const old = wo('old', '2026-10-01', [set(120, 5)])
  const restart = wo('restart', '2026-11-01', [set(80, 5)])
  const current = wo('current', '2026-11-02', [set(85, 5)])
  const S = { ...S0([old, restart]), recordSince: restart.d }
  expect(recordBaseline(S, BENCH).weight).toBe(120)
  expect(repRecordTable(S, BENCH)[4].best).toEqual({ w: 120, r: 5, d: old.d })
  expect(savedEntryRecords(S, current, current.entries[0])[0]).not.toContain('weight')
  expect(savedEntryRecords(S, restart, restart.entries[0])[0]).toEqual([])
  expect(S.workouts).toEqual([old, restart])
})

// A split exercise (#68) keeps its numbers per gym: the trophy and the finish PR follow the place.
describe('records follow the gym split (#68)', () => {
  const SPLIT = { [BENCH]: { split: true, _ts: 1 } }
  const at = (id, d, gym, sets) => ({ id, d, start: Date.parse(d + 'T10:00:00'), gym: { id: gym, name: gym === 'a' ? 'Gym A' : 'Gym B' }, entries: [{ id: BENCH, sets }] })
  const gyms = { equipProfiles: [{ id: 'a', name: 'Gym A', equipment: [] }, { id: 'b', name: 'Gym B', equipment: [] }] }
  // Gym A was heavier (100 kg); gym B's machine is lighter, so 90 kg there is a new record.
  const history = [at('a1', '2026-10-01', 'a', [set(90, 5)]), at('a2', '2026-10-05', 'a', [set(100, 5)]), at('b1', '2026-10-07', 'b', [set(80, 5)])]

  it('a split exercise sets a weight trophy at the new gym, a non-split one does not', () => {
    const split = S0(history, { ...gyms, activeEquipId: 'b', exGym: SPLIT })
    expect(recordKindsOf(set(90, 5), recordBaseline(split, BENCH))).toContain('weight')
    expect(isWeightPr(split, BENCH, 90)).toBe(true)

    const plain = S0(history, { ...gyms, activeEquipId: 'b' })
    expect(recordKindsOf(set(90, 5), recordBaseline(plain, BENCH))).not.toContain('weight')
    expect(isWeightPr(plain, BENCH, 90)).toBe(false)
  })

  it('a split exercise is held against its own gym: a load beating gym B\'s best is a PR, equal is not', () => {
    const split = S0(history, { ...gyms, activeEquipId: 'b', exGym: SPLIT })
    expect(isWeightPr(split, BENCH, 80)).toBe(false)
    expect(isWeightPr(split, BENCH, 85)).toBe(true)
  })

  it('a saved session keeps the trophies of the place it was done at, not the place of today', () => {
    const current = S0(history, { ...gyms, activeEquipId: 'b', exGym: SPLIT })
    const a2 = history[1]
    // Against today's gym B there is nothing before a2 at all; against gym A's own history it is a record.
    expect(savedEntryRecords(current, a2, a2.entries[0])[0]).toContain('weight')
  })

  it('the rep-record table of a split exercise reads the current gym', () => {
    const split = S0(history, { ...gyms, activeEquipId: 'b', exGym: SPLIT })
    expect(repRecordTable(split, BENCH)[4].best).toEqual({ w: 80, r: 5, d: '2026-10-07' })
    expect(repRecordTable(S0(history, { ...gyms, activeEquipId: 'b' }), BENCH)[4].best).toEqual({ w: 100, r: 5, d: '2026-10-05' })
  })
})

describe('1RM record follows the gym split (#68)', () => {
  it('is1RMRecord reads the exercise at the current gym when split', () => {
    const at = (id, d, gym, w) => ({ id, d, start: Date.parse(d + 'T10:00:00'), gym: { id: gym, name: gym }, entries: [{ id: BENCH, sets: [set(w, 5)] }] })
    const workouts = [at('a', '2026-10-05', 'a', 100), at('b', '2026-10-07', 'b', 80)]
    const entry = { id: BENCH, sets: [set(90, 5)] }
    const split = { workouts, activeEquipId: 'b', exGym: { [BENCH]: { split: true, _ts: 1 } } }
    expect(is1RMRecord(split, BENCH, entry)).not.toBeNull()
    expect(is1RMRecord({ ...split, exGym: {} }, BENCH, entry)).toBeNull()
  })
})

// QA 1.4.7 (build 86): 10 × 12+6+3 got "Most reps at this weight", the trophy on the share image too.
describe('the reps record and rest-pause or cluster sets', () => {
  const rp = (w, act, bursts, extra = {}) => set(w, act + bursts.reduce((a, b) => a + b, 0), { type: 'restpause', act: true, clusters: bursts.map(r => ({ r, restSec: 15 })), ...extra })
  const cl = (w, parts) => set(w, parts.reduce((a, b) => a + b, 0), { type: 'restpause', cluster: true, clusters: parts.map(r => ({ r, restSec: 20 })) })
  const S = S0([wo('a', '2026-10-01', [set(10, 15)])])
  const b = recordBaseline(S, BENCH)
  it('a rest-pause set counts its activation set, a cluster its biggest mini-set; the volume counts every rep', () => {
    expect(recordKindsOf(rp(10, 12, [6, 3]), b)).not.toContain('reps')
    expect(recordKindsOf(rp(10, 12, [6, 3]), b)).toContain('volume')
    expect(recordKindsOf(rp(10, 16, [4, 2]), b)).toContain('reps')
    expect(recordKindsOf(cl(10, [5, 5, 5, 5]), b)).not.toContain('reps')
  })
  it('a rest-pause set in the history is its activation set to beat, not its total', () => {
    const H = S0([wo('a', '2026-10-01', [rp(10, 5, [3, 2])])])
    const base = recordBaseline(H, BENCH)
    expect(repsRecordAt(base, 10)).toBe(5)
    expect(recordKindsOf(set(10, 6), base)).toContain('reps')
    expect(repRecordTable(H, BENCH).find(x => x.r === 6).best).toBeNull()
    expect(repRecordTable(H, BENCH).find(x => x.r === 5).best).toMatchObject({ w: 10, r: 5 })
  })
  it('the saved workout (History, the share image) marks it the same way', () => {
    const now = wo('b', '2026-10-03', [rp(10, 12, [6, 3])])
    const marks = savedEntryRecords(S0([S.workouts[0], now]), now, now.entries[0])
    expect(marks[0]).not.toContain('reps')
  })
})

// Record phases (#78): a set is judged against its own phase, and the live trophy against now.
describe('record phases in the set trophies (#78)', () => {
  const at = d => Date.parse(d + 'T10:00:00')
  // A 2025 best of 14 kg, then 342 days off, then 12 and 13 kg back in the gym.
  const H = S0([
    wo('a', '2024-12-01', [set(12, 10)]),
    wo('b', '2025-01-10', [set(14, 10)]),
    wo('c', '2025-12-18', [set(12, 10)]),
    wo('d', '2026-01-08', [set(13, 10)]),
  ])

  it('the live trophy after the break is read against the comeback phase, not the old best', () => {
    // Today (no moment given) the phase is the comeback's: 13 kg beats its 12 kg, 14 kg is a new best.
    const base = recordBaseline(H, BENCH, { at: at('2026-01-20') })
    expect(base.weight).toBe(13)
    expect(recordKindsOf(set(13.5, 10), base)).toContain('weight')
    expect(recordKindsOf(set(13, 10), base)).not.toContain('weight')
  })

  it('a saved session is judged in the phase it belongs to', () => {
    // The 14 kg session of January 2025 still sets its weight record against its own phase.
    const b = wo('b', '2025-01-10', [set(14, 10)])
    expect(savedEntryRecords(H, b, b.entries[0])[0]).toContain('weight')
    // The comeback's first session has nothing before it in its phase.
    const c = wo('c', '2025-12-18', [set(12, 10)])
    expect(savedEntryRecords(H, c, c.entries[0])[0]).not.toContain('weight')
    // The next one beats its 12 kg, and reads nothing from the phase before the break.
    const d = wo('d', '2026-01-08', [set(13, 10)])
    expect(savedEntryRecords(H, d, d.entries[0])[0]).toContain('weight')
  })

  it('the cache follows the moment, so the same history judged at two times gives two answers', () => {
    const early = recordBaseline(H, BENCH, { at: at('2025-01-10') })
    const late = recordBaseline(H, BENCH, { at: at('2026-01-20') })
    expect(early.weight).toBe(12)
    expect(late.weight).toBe(13)
  })
})
