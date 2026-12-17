import { describe, expect, it } from 'vitest'
import { entryRecordKinds, recordBaseline, savedEntryRecords, RECORD_KINDS } from './set-records.js'
import { isEntryRecord, workoutRecords } from './tenrm.js'
import { recomputeTrophies } from './record-rebuild.js'
import { sessionPrs } from './finish-workout.ts'

// Stored trophies (w.prs) follow the live record kinds (lib/set-records.js), #79.
const PULLUP = 'pullup-test'
const PENDULUM = 'pendulum-test'
const ASSISTED = '0017'
const PLANK = 'plank-test'
const BENCH = '0025'

const row = (w, r, extra = {}) => ({ w, r, done: true, ...extra })
const hold = (sec, extra = {}) => ({ sec, done: true, ...extra })
const day = d => Date.parse(d + 'T10:00:00')
const wo = (id, d, sets, exId, extra = {}) => ({
  id, d, start: day(d), end: day(d) + 3600000, entries: [{ id: exId, sets, target: extra.target }], prs: [],
})
const S0 = workouts => ({ workouts, bodyweight: [], exWeights: {} })
// A saved workout's entry, judged as the stored PR judges it: at its own time, in no gym.
const judge = (S, exId, sets, d, target) => workoutRecords(S, [{ id: exId, sets, target }], { id: 'new-' + d, d, start: day(d), entries: [] })
const kinds = (S, exId, sets, d, target) => entryRecordKinds(S, { id: exId, sets, target }, { at: day(d) })

describe('a stored PR follows the live reader: reps at load', () => {
  it('a pull-up at 0 kg: 9 reps after the best of 8 is a PR, 8 again is not', () => {
    const S = S0([wo('a', '2026-10-01', [row(0, 8)], PULLUP, { mode: 'reps' })])
    expect(kinds(S, PULLUP, [row(0, 9)], '2026-10-08')).toEqual(['reps'])
    expect(judge(S, PULLUP, [row(0, 9)], '2026-10-08')).toEqual([PULLUP])
    expect(judge(S, PULLUP, [row(0, 8)], '2026-10-08')).toEqual([])
  })

  it('0 kg is an ordinary load step: a loaded set does not stand against the bodyweight sets', () => {
    // 12 body-only reps, then 5 kg × 5: the 5 kg set is no rep record against body-only reps, and
    // 5 kg × 6 is, against the 5 kg sets only.
    const S = S0([wo('a', '2026-10-01', [row(0, 12)], PULLUP), wo('b', '2026-10-02', [row(5, 5)], PULLUP)])
    expect(kinds(S, PULLUP, [row(0, 9)], '2026-10-08')).toEqual([])
    expect(kinds(S, PULLUP, [row(5, 6)], '2026-10-08')).toEqual(['reps', 'e1rm', 'volume'])
    expect(judge(S, PULLUP, [row(5, 6)], '2026-10-08')).toEqual([PULLUP])
    expect(judge(S, PULLUP, [row(5, 5)], '2026-10-08')).toEqual([])
  })

  it('an empty pendulum (0 kg, no plates) at 15 after 14 is a PR', () => {
    const S = S0([wo('a', '2026-10-01', [row(0, 14)], PENDULUM)])
    expect(judge(S, PENDULUM, [row(0, 15)], '2026-10-08')).toEqual([PENDULUM])
    expect(judge(S, PENDULUM, [row(0, 14)], '2026-10-08')).toEqual([])
  })
})

describe('a stored PR follows the live reader: load', () => {
  it('a heavier weight is a PR; an equal one with the same reps is not', () => {
    const S = S0([wo('a', '2026-10-01', [row(100, 5)], BENCH)])
    expect(judge(S, BENCH, [row(105, 5)], '2026-10-08')).toEqual([BENCH])
    expect(judge(S, BENCH, [row(100, 5)], '2026-10-08')).toEqual([])
  })

  it('+5 kg × 6 is a PR when the best at 5 kg or more was × 5 (bodyweight sets do not count)', () => {
    const S = S0([wo('a', '2026-10-01', [row(0, 12)], PULLUP), wo('b', '2026-10-02', [row(5, 5)], PULLUP)])
    expect(judge(S, PULLUP, [row(5, 6)], '2026-10-08')).toEqual([PULLUP])
  })

  it('a high-repetition estimate sets no PR, by weight either', () => {
    const S = S0([wo('a', '2026-10-01', [row(5, 10)], BENCH)])
    expect(judge(S, BENCH, [row(6, 21)], '2026-10-08')).toEqual([])
  })
})

describe('assistance: less help is more load', () => {
  it('30 kg of help is a PR after 40 kg; 40 kg again with 9 reps is a reps record; 50 kg of help is none', () => {
    const S = S0([wo('a', '2026-10-01', [row(40, 8)], ASSISTED)])
    expect(kinds(S, ASSISTED, [row(30, 8)], '2026-10-08')).toEqual(['weight'])
    expect(judge(S, ASSISTED, [row(30, 8)], '2026-10-08')).toEqual([ASSISTED])
    expect(kinds(S, ASSISTED, [row(40, 9)], '2026-10-08')).toEqual(['reps'])
    expect(judge(S, ASSISTED, [row(50, 8)], '2026-10-08')).toEqual([])
  })
})

describe('holds: longer seconds', () => {
  const H = (secs) => S0(secs.map((sec, i) => wo('h' + i, `2026-10-0${i + 1}`, [hold(sec)], PLANK, { target: { mode: 'time' } })))

  it('a longer hold is a PR, an equal or shorter one is not', () => {
    const S = H([60])
    expect(kinds(S, PLANK, [hold(75)], '2026-10-08', { mode: 'time' })).toEqual(['hold'])
    expect(judge(S, PLANK, [hold(75)], '2026-10-08', { mode: 'time' })).toEqual([PLANK])
    expect(judge(S, PLANK, [hold(60)], '2026-10-08', { mode: 'time' })).toEqual([])
  })

  it('the first hold of an exercise sets nothing (no earlier hold to beat), and cardio has no record', () => {
    expect(kinds(S0([]), PLANK, [hold(75)], '2026-10-08', { mode: 'time' })).toEqual([])
    const cardio = { min: 20, sec: 1200, done: true }
    expect(kinds(H([600]), PLANK, [cardio], '2026-10-08', { mode: 'cardio' })).toEqual([])
  })
})

describe('live and stored agree on one fixture', () => {
  // Bench, one history: every saved session judged against the sessions before it.
  const sessions = [
    wo('s1', '2026-10-01', [row(80, 8), row(80, 7)], BENCH),
    wo('s2', '2026-10-08', [row(80, 9), row(82.5, 5)], BENCH),
    wo('s3', '2026-10-15', [row(82.5, 5), row(80, 10)], BENCH),
    wo('s4', '2026-10-22', [row(70, 12), row(70, 11)], BENCH),
    wo('s5', '2026-10-29', [row(85, 3)], BENCH),
  ]
  const S = S0(sessions)
  const PR = ['weight', 'reps', 'hold']

  it('the stored PR is the live reader on the same saved entry, for every session after the first', () => {
    for (const w of sessions.slice(1)) {
      const entry = w.entries[0]
      const live = savedEntryRecords(S, w, entry).flat().some(k => PR.includes(k))
      const stored = workoutRecords(S, w.entries, w).includes(BENCH)
      expect(stored, w.id).toBe(live)
    }
  })

  it('the live reader names the kinds of a saved session, and the stored PR sees the same record', () => {
    // 80 × 9 is one more rep than the 80 kg best (8); 82.5 × 5 is the heaviest load yet.
    expect(savedEntryRecords(S, sessions[1], sessions[1].entries[0])).toEqual([
      ['reps', 'e1rm', 'volume'], ['weight'],
    ])
    expect(sessionPrs({ workouts: sessions.slice(0, 1) }, sessions[1].entries, sessions[1]).prs).toEqual([BENCH])
  })

  it('the kinds of the workouts are in RECORD_KINDS order, and the baseline reads the same history', () => {
    const base = recordBaseline(S, BENCH, { at: day('2026-10-29') })
    expect(base.any).toBe(true)
    expect(RECORD_KINDS.indexOf('weight')).toBeLessThan(RECORD_KINDS.indexOf('reps'))
    expect(isEntryRecord(S, sessions[4].entries[0], undefined, day('2026-10-29'))).toBe(true)
  })
})

describe('recomputeTrophies for a date range (#79)', () => {
  const CABLE = '0160'
  const CURL = '0285'
  const set = (w, r = 5) => ({ w, r, done: true })
  const dated = (id, d, gym, entries, prs = []) => ({
    id, d, start: Date.parse(d + 'T10:00:00Z'), end: Date.parse(d + 'T11:00:00Z'),
    ...(gym ? { gym: { id: gym, name: gym } } : {}), entries, prs, _ts: 1,
  })
  const base = () => ({
    equipProfiles: [{ id: 'a', name: 'Gym A', equipment: [] }, { id: 'b', name: 'Gym B', equipment: [] }],
    activeEquipId: 'b', exGym: { [CABLE]: { split: true, _ts: 1 } },
    workouts: [
      dated('a1', '2026-10-01', 'a', [{ id: CABLE, sets: [set(90)] }], [CURL]),
      dated('a2', '2026-10-02', 'a', [{ id: CURL, sets: [set(20, 10)] }]),
      dated('b1', '2026-10-03', 'b', [{ id: CABLE, sets: [set(70)] }]),
      dated('b2', '2026-10-07', 'b', [{ id: CABLE, sets: [set(80)] }]),
      dated('b3', '2026-10-08', 'b', [{ id: CURL, sets: [set(18, 10)] }], [CURL]),
    ],
  })
  const byId = (S, id) => S.workouts.find(w => w.id === id)

  it('with a from date only the workouts from it on are reset; earlier prs stay as they are', () => {
    const r = recomputeTrophies(base(), 42, { from: '2026-10-07' })
    expect(byId(r, 'a1').prs).toEqual([CURL])
    expect(byId(r, 'a2').prs).toEqual([])
    expect(byId(r, 'b1').prs).toEqual([])
    expect(byId(r, 'b2').prs).toEqual([CABLE])
    expect(byId(r, 'b3').prs).toEqual([])
    expect(byId(r, 'b2')._ts).toBe(42)
    expect(r.removed).toContainEqual({ date: '2026-10-08', id: CURL })
  })

  it('a to date stops the recompute, and the later workouts keep their prs', () => {
    const S = base()
    S.workouts = S.workouts.map(w => (w.id === 'b3' ? { ...w, prs: [CURL] } : w))
    const r = recomputeTrophies(S, 42, { to: '2026-10-03' })
    expect(byId(r, 'b3')).toBe(S.workouts[4])
    expect(byId(r, 'b3').prs).toEqual([CURL])
    expect(byId(r, 'a1').prs).toEqual([CABLE])
    expect(byId(r, 'b1').prs).toEqual([CABLE])
  })

  it('an empty range recomputes nothing; no range recomputes everything, as before', () => {
    const S = base()
    expect(recomputeTrophies(S, 42, { from: '2027-01-01' })).toMatchObject({ added: [], removed: [] })
    const all = recomputeTrophies(S, 42)
    // a2 is the first curl session (a first load sets its PR, as it always has); b3 is no record.
    expect(all.workouts.map(w => w.prs)).toEqual([[CABLE], [CURL], [CABLE], [CABLE], []])
  })

  it('a scoped recompute on its own result changes nothing', () => {
    const once = recomputeTrophies(base(), 42, { from: '2026-10-03' })
    expect(recomputeTrophies({ ...base(), workouts: once.workouts }, 42, { from: '2026-10-03' }).added).toEqual([])
  })
})
