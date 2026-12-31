import { describe, expect, it } from 'vitest'
import { recordBaseline, recordKindsOf, entryRecords, savedEntryRecords, recordExercises, recordHint, repRecordTable, repsRecordAt, repFactor, liveRecordsOn, recordHintsOn, recordSoundOn } from './set-records.js'
import { sessionPrs, isWeightPr } from './finish-workout.ts'
import { estimate1RM } from './onerm.ts'
import { exerciseHistory } from './exercise-history.js'
import { entryDbLoad } from './dumbbells.ts'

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

// #2138: "Don't count for progression" on an exercise or the whole workout is not a claim about
// your best: no trophy on its sets, no PR in the summary or the saved workout.
describe('kept out of progression', () => {
  const S = S0([wo('a', '2026-10-01', [set(80, 5)])])
  const b = recordBaseline(S, BENCH)
  it('sets no record, live or in the summary', () => {
    const entry = { id: BENCH, noProg: true, sets: [set(100, 5)] }
    expect(entryRecords(entry, b)).toEqual([[]])
    expect(sessionPrs(S, [entry])).toEqual({ prs: [], e1prs: [] })
    // the same lift counted is a record
    expect(sessionPrs(S, [{ id: BENCH, sets: [set(100, 5)] }]).prs).toEqual([BENCH])
  })
  it('a saved workout kept out as a whole, from before entries carried the flag, shows no trophies', () => {
    const later = { ...wo('b', '2026-10-08', [set(100, 5)]), excludeFromProgression: true }
    const H = S0([...S.workouts, later])
    expect(savedEntryRecords(H, later, later.entries[0])).toEqual([[]])
    const counted = wo('c', '2026-10-08', [set(100, 5)])
    expect(savedEntryRecords(S0([...S.workouts, counted]), counted, counted.entries[0])[0]).toContain('weight')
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
    // Same weight, more reps: the summary's e1RM line, and the set's e1RM trophy.
    const more = { id: BENCH, sets: [set(80, 6)] }
    expect(sessionPrs(S, [more])).toMatchObject({ prs: [], e1prs: [{ id: BENCH }] })
    expect(entryRecords(more, b)[0]).toContain('e1rm')
  })
  // #2103: one ticked side of a per-side set is a load PR in the summary, as it is in Exercise
  // History and on the set's live trophy; a side left unticked is not.
  it('agrees with Exercise History about a per-side set with one side done', () => {
    const CURL = '1663'
    const sideSet = (w, doneL, doneR) => ({ w, r: 16, done: doneL && doneR, sides: { L: { w, r: 8, done: doneL }, R: { w, r: 8, done: doneR } } })
    const H = S0([wo('a', '2026-10-01', [sideSet(20, true, true)], CURL)])
    const hb = recordBaseline(H, CURL)
    expect(sessionPrs(H, [{ id: CURL, sets: [sideSet(25, false, true)] }]).prs).toEqual([CURL])
    expect(entryRecords({ id: CURL, sets: [sideSet(25, false, true)] }, hb)[0]).toContain('weight')
    expect(exerciseHistory(S0([...H.workouts, wo('b', '2026-10-08', [sideSet(25, false, true)], CURL)]), CURL)).toMatchObject({ best: 25, prId: 'b' })
    // neither side ticked: no record anywhere
    expect(sessionPrs(H, [{ id: CURL, sets: [sideSet(25, false, false)] }]).prs).toEqual([])
    expect(exerciseHistory(S0([...H.workouts, wo('b', '2026-10-08', [sideSet(25, false, false)], CURL)]), CURL)).toMatchObject({ best: 20, prId: 'a' })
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

// #2259: a routine whose volume goes up twice. The second workout had trophies on its sets and no
// badge in History, because the badge only read `w.prs`, the exercises with a heavier top set.
describe('the exercises with a record, for the list and the workout alike (#2259)', () => {
  const finish = (S, w) => ({ ...S, workouts: [...S.workouts, { ...w, prs: sessionPrs(S, w.entries).prs }] })
  const sets = (w, r) => [set(w, r), set(w, r), set(w, r)]
  let S = S0([])
  S = finish(S, wo('one', '2026-12-15', sets(80, 8)))
  S = finish(S, wo('heavier', '2026-12-19', sets(82.5, 8)))
  S = finish(S, wo('more-reps', '2026-12-23', sets(82.5, 10)))
  S = finish(S, wo('same', '2026-12-26', sets(82.5, 10)))
  const byId = id => S.workouts.find(w => w.id === id)

  it('counts more reps at the same weight, which the saved records leave out', () => {
    expect(byId('more-reps').prs).toEqual([])
    expect(savedEntryRecords(S, byId('more-reps'), byId('more-reps').entries[0])[0]).toEqual(['reps', 'e1rm', 'volume'])
    expect(recordExercises(S, byId('more-reps'))).toEqual([BENCH])
  })
  it('counts a heavier set once, and nothing for a workout that only repeats the last', () => {
    expect(recordExercises(S, byId('heavier'))).toEqual([BENCH])
    expect(recordExercises(S, byId('same'))).toEqual([])
  })
  it('keeps what was saved with the workout, and only that with the trophies switched off', () => {
    expect(recordExercises(S, byId('one'))).toEqual([BENCH])
    expect(recordExercises({ ...S, liveRecords: false }, byId('more-reps'))).toEqual([])
    expect(recordExercises({ ...S, liveRecords: false }, byId('heavier'))).toEqual([BENCH])
  })
  it('gives the trophies of every set, whatever was logged', () => {
    let seed = 7
    const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n }
    const DB = '0289' // a dumbbell lift, its weight meant three ways
    for (let run = 0; run < 40; run++) {
      const workouts = [...Array(30)].map((_, i) => ({
        id: 'w' + i, d: '2026-01-01', start: 1e12 + rnd(24) * 86400000, prs: [],
        ...(rnd(12) === 0 ? { excludeFromProgression: true } : {}),
        entries: [BENCH, ASSISTED, DB, ...(rnd(4) ? [] : [BENCH])].filter(() => rnd(4) > 0).map(id => ({
          id, ...(rnd(10) === 0 ? { noProg: true } : {}), ...(rnd(8) === 0 ? { topW: 30 } : {}),
          target: { mode: 'reps', ...(id === DB ? { dbLoad: ['as', 'each', 'total'][rnd(3)] } : {}) },
          sets: [...Array(1 + rnd(4))].map((_, j) => rnd(6) === 0
            ? { w: 0, r: 0, done: true, sides: { L: { w: 10 + rnd(8) * 2.5, r: 4 + rnd(8), done: true }, R: { w: 10 + rnd(8) * 2.5, r: 4 + rnd(8), done: rnd(3) > 0 } } }
            : { w: rnd(5) ? 10 + rnd(12) * 2.5 : 0, r: rnd(9) ? 3 + rnd(10) : [0, 6.5][rnd(2)], done: rnd(8) > 0, ...(j === 0 && rnd(3) === 0 ? { phase: 'warmup' } : {}) }),
        })),
      }))
      const H = S0(workouts)
      for (const w of workouts) {
        const slow = [...new Set(w.entries.filter(e => savedEntryRecords(H, w, e, { as: e.target.dbLoad || 'as', formula: 'epley' }).some(k => k.length)).map(e => e.id))]
        expect(recordExercises({ ...H, oneRmFormula: 'epley' }, w).sort(), w.id).toEqual(slow.sort())
      }
    }
  })
})

// A list of rows asks recordExercises, a workout opened asks savedEntryRecords: one answer.
describe('the trophy in a list and the one on the set', () => {
  it('agree on every workout, dumbbell meanings, kept out and shared start times included', () => {
    const DB = '0289', days = ['2026-10-01', '2026-10-03', '2026-10-03', '2026-10-06', '2026-10-08', '2026-10-10']
    const S = S0(days.map((d, i) => ({ id: 'w' + i, d, start: Date.parse(d + 'T10:00:00'), entries: [
      { id: BENCH, noProg: i === 3, sets: [set(80 + i * 2, 5), set(70, 8 + (i % 2))] },
      { id: DB, target: { dbLoad: i % 2 ? 'each' : 'total' }, sets: [set(i % 2 ? 20 + i : 40 + i, 8)] },
      ...(i > 3 ? [{ id: ASSISTED, sets: [set(30 - i, 8)] }] : []),
    ] })))
    const won = S.workouts.map(w => recordExercises(S, w))
    expect(won).toEqual(S.workouts.map(w => w.entries.filter(e => savedEntryRecords(S, w, e, { as: entryDbLoad(e) }).some(k => k.length)).map(e => e.id)))
    expect(won.flat().length).toBeGreaterThan(2)
    expect(won[3]).not.toContain(BENCH)
  })

  it('follows the 1RM formula you pick, though the log stays the same', () => {
    // 92 x 10 after 100 x 5: more by Epley (122.7 after 116.7), less by Lombardi (115.8 after 117.5).
    // The 13 reps are over the cap for an estimate: they only keep this from being a rep or volume record.
    const S = S0([wo('a', '2026-10-01', [set(100, 5), set(92, 13)]), wo('b', '2026-10-03', [set(92, 10)])])
    const by = f => recordExercises({ ...S, oneRmFormula: f }, S.workouts[1])
    expect(by('epley')).toEqual([BENCH])
    expect(by('lombardi')).toEqual([])
  })
})
