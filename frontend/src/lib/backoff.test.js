// Back-off sets (lib/backoff.js): the top set is planned and progressed, every set after it is
// one step lighter, and the sequence only moves up when every planned set reached its target.
import { describe, it, expect } from 'vitest'
import { isBackoff, backoffAt, backoffWeights, applyBackoff, backoffPctAt, backoffPctOf, backoffRepsOf, applyBackoffReps, gridBackoffRowWeights } from './backoff.js'
import { buildSessionEntries } from './session-start.js'
import { readSession, nextPrescription } from './progression.ts'
import { cascadeWeight } from './history.ts'
import { isWarmupRow, makeSideSet } from './workout-model.ts'

const LIFT = '0025'

describe('backoffAt / backoffWeights', () => {
  it('steps each set down by the step', () => {
    expect(backoffWeights(26, 3, 2)).toEqual([26, 24, 22])
    expect(backoffWeights(80, 4, 5)).toEqual([80, 75, 70, 65])
    expect(backoffWeights(60, 3, 2.5)).toEqual([60, 57.5, 55])
  })

  it('stays on the grid the top set is on, and steps from an off-grid top set as typed', () => {
    // one decimal, the way snapWeight and every stepper in the app show a 1.25 step
    expect(backoffWeights(62.5, 3, 1.25)).toEqual([62.5, 61.3, 60])
    expect(backoffWeights(27, 3, 2)).toEqual([27, 25, 23])        // a top set off the 2 kg grid
  })

  it('never goes below one step, and never above the top set', () => {
    expect(backoffWeights(6, 5, 2)).toEqual([6, 4, 2, 2, 2])
    expect(backoffAt(1, 3, 2)).toBe(1)
  })

  it('leaves a missing load alone', () => {
    expect(backoffAt(0, 2, 2)).toBe(0)
    expect(backoffAt(30, 2, 0)).toBe(30)
  })
})

describe('isBackoff', () => {
  it('is off unless switched on, so older plans build as before', () => {
    expect(isBackoff({ id: LIFT, sets: 3, reps: 6, weight: 26 })).toBe(false)
    expect(isBackoff({ id: LIFT, sets: 3, reps: 6, weight: 26, backoff: true })).toBe(true)
  })
  it('does not apply to a timed hold, a pyramid or a rest-pause', () => {
    expect(isBackoff({ mode: 'time', backoff: true })).toBe(false)
    expect(isBackoff({ backoff: true, pyramid: [12, 10, 8] })).toBe(false)
    expect(isBackoff({ backoff: true, intensifier: { type: 'restpause' } })).toBe(false)
    expect(isBackoff({ backoff: true, intensifier: { type: 'dropset', count: 1, pct: 20 } })).toBe(true)
  })
})

describe('applyBackoff', () => {
  it('steps the work rows from the first one and leaves warm-ups and logged rows alone', () => {
    const rows = [
      { w: 10, r: 6, phase: 'warmup', done: false },
      { w: 26, r: 6, done: false },
      { w: 26, r: 6, done: true },
      { w: 26, r: 6, done: false },
    ]
    expect(applyBackoff(rows, 2).map(r => r.w)).toEqual([10, 26, 26, 22])
  })
  it('never snaps a back-off row above its planned weight', () => {
    const rows = [{ w: 10, r: 5 }, { w: 10, r: 5 }, { w: 10, r: 5 }]
    expect(applyBackoff(rows, 2.5, 0, () => 20).map(r => r.w)).toEqual([10, 7.5, 5])
  })

  it('leaves rows alone when the loadable grid has no positive weight', () => {
    const rows = [{ w: 100, r: 5 }, { w: 100, r: 5 }, { w: 100, r: 5 }]
    expect(applyBackoff(rows, 10, 0, () => 0).map(r => r.w)).toEqual([100, 100, 100])
    expect(applyBackoff(rows, 10, 90, () => 0).map(r => r.w)).toEqual([100, 100, 100])
  })

  it('keeps the off-grid sequence for a numeric increment fallback', () => {
    const rows = [{ w: 27, r: 5 }, { w: 27, r: 5 }, { w: 27, r: 5 }]
    expect(applyBackoff(rows, 2, 0, 2).map(r => r.w)).toEqual([27, 25, 23])
  })

  it('steps both sides of a per-side row', () => {
    const rows = [makeSideSet({ w: 20, r: 12 }), makeSideSet({ w: 20, r: 12 })]
    const out = applyBackoff(rows, 2)
    expect(out[1].sides.L.w).toBe(18)
    expect(out[1].sides.R.w).toBe(18)
    expect(out[1].w).toBe(18)
  })

  it('snaps a cascaded grid back-off onto the loadable weights', () => {
    const rows = [{ w: 17, r: 5 }, { w: 10, r: 5 }, { w: 10, r: 5 }]
    const out = cascadeWeight(rows, 0, 17, undefined, 2.5, { grid: w => Math.floor(w / 5) * 5 })
    expect(out.map(r => r.w)).toEqual([17, 10, 10])
    expect(cascadeWeight(rows, 0, 17, undefined, 2.5, { grid: () => 0 }).map(r => r.w)).toEqual([17, 10, 10])
    const ownedRows = [{ w: 10, r: 5 }, { w: 10, r: 5 }, { w: 10, r: 5 }]
    expect(cascadeWeight(ownedRows, 0, 10, undefined, 2.5, { grid: [10, 15] }).map(r => r.w)).toEqual([10, 10, 10])
  })

  it('synchronizes the top reference while preserving completed back-off thresholds', () => {
    const entry = { id: LIFT, target: { sets: 3, reps: 6, weight: 15, backoff: true, rowWeights: [15, 12.5, 10] } }
    const rows = [{ w: 20, r: 6, done: true }, { w: 17.5, r: 6 }, { w: 15, r: 6 }]
    expect(gridBackoffRowWeights(entry, rows)).toEqual([20, 17.5, 15])
    const completed = { ...entry, target: { ...entry.target, rowWeights: [20, 17.5, 15] }, sets: rows.map(row => ({ ...row, done: true })) }
    expect(readSession(completed).ok).toBe(true)
    const doneBackoff = [{ w: 20, r: 6, done: true }, { w: 17.5, r: 6, done: true }, { w: 15, r: 6 }]
    expect(gridBackoffRowWeights(entry, doneBackoff)).toEqual([20, 12.5, 15])
  })
})

// The spec's main acceptance criterion, walked through the same builder the app uses: build a
// session, do it, save it, build the next one.
describe('a routine with back-off sets, session by session', () => {
  const cfg = { id: LIFT, sets: 3, reps: 6, weight: 26, inc: 2, backoff: true }
  const routine = { id: 'r', prog: 'linear', ex: [cfg] }
  const start = workouts => buildSessionEntries({ unit: 'kg', exWeights: {}, routines: [routine], workouts }, routine)[0]
  const work = entry => entry.sets.filter(s => !isWarmupRow(s))
  const weights = entry => work(entry).map(s => s.w)
  // Log the session: `reps` per planned set, at the weights on the screen unless `ws` overrides.
  const perform = (entry, reps, ws, extra = []) => ({
    ...entry,
    sets: [...work(entry).map((s, i) => ({ ...s, r: reps[i], w: ws ? ws[i] : s.w, done: true })), ...extra],
  })
  let day = 0
  const save = (workouts, entry) => [...workouts, { d: `2026-01-${String(++day).padStart(2, '0')}`, routineIds: ['r'], entries: [entry] }]

  it('opens at the plan with every set one step lighter', () => {
    const first = start([])
    expect(weights(first)).toEqual([26, 24, 22])
    expect(first.target.backoffStep).toBe(2)
    expect(work(first).every(s => s.r === 6)).toBe(true)
  })

  it('TEST 1: every planned set hit → the whole sequence goes up one step', () => {
    const hist = save([], perform(start([]), [6, 6, 6]))
    expect(weights(start(hist))).toEqual([28, 26, 24])
  })

  for (const [name, reps] of [['TEST 2: last back-off short', [6, 6, 5]], ['TEST 3: middle back-off short', [6, 5, 6]], ['TEST 4: top set short', [5, 6, 6]]]) {
    it(`${name} → the same sequence again`, () => {
      const hist = save([], perform(start([]), reps))
      const next = start(hist)
      expect(next.plan.kind).toBe('hold')
      expect(weights(next)).toEqual([26, 24, 22])
    })
  }

  it('TEST 5: an extra set on top does not count either way', () => {
    const hist = save([], perform(start([]), [6, 6, 6], null, [{ w: 18, r: 3, done: true }]))
    expect(weights(start(hist))).toEqual([28, 26, 24])
  })

  it('a back-off set taken lighter than planned is not the sequence done', () => {
    const lighter = perform(start([]), [6, 6, 6], [26, 24, 20])
    expect(readSession(lighter).ok).toBe(false)
    expect(weights(start(save([], lighter)))).toEqual([26, 24, 22])
    // heavier than planned is fine
    expect(readSession(perform(start([]), [6, 6, 6], [26, 25, 24])).ok).toBe(true)
  })

  it('TEST 7: a failed session retries, and the next clean one moves on', () => {
    let hist = save([], perform(start([]), [6, 6, 6]))             // 26/24/22 clean
    expect(weights(start(hist))).toEqual([28, 26, 24])
    hist = save(hist, perform(start(hist), [6, 6, 5]))             // 28/26/24, last one short
    expect(weights(start(hist))).toEqual([28, 26, 24])
    hist = save(hist, perform(start(hist), [6, 6, 6]))             // clean
    expect(weights(start(hist))).toEqual([30, 28, 26])
    hist = save(hist, perform(start(hist), [6, 6, 5]))             // 30 × 6, 28 × 6, 26 × 5
    expect(weights(start(hist))).toEqual([30, 28, 26])
  })

  it('repeated misses fall into the existing deload, and the back-off sets follow it down', () => {
    let hist = []
    for (let i = 0; i < 3; i++) hist = save(hist, perform(start(hist), [6, 6, 4]))
    const next = start(hist)
    expect(next.plan.kind).toBe('deload')
    const w = weights(next)
    expect(w[0]).toBeLessThan(26)
    expect(w).toEqual(backoffWeights(w[0], 3, 2))
  })

  it('uses the exercise step, whatever it is: a 5 kg lever machine', () => {
    const lever = { ...cfg, weight: 80, inc: 5 }
    const r = { ...routine, ex: [lever] }
    const first = buildSessionEntries({ unit: 'kg', exWeights: {}, routines: [r], workouts: [] }, r)[0]
    expect(weights(first)).toEqual([80, 75, 70])
  })

  it('warm-ups still ramp toward the top set', () => {
    const r = { ...routine, ex: [{ ...cfg, weight: 40, warmupSets: 2 }] }
    const entry = buildSessionEntries({ unit: 'kg', exWeights: {}, routines: [r], workouts: [] }, r)[0]
    const warm = entry.sets.filter(isWarmupRow).map(s => s.w)
    expect(warm.every(w => w < 40)).toBe(true)
    expect(weights(entry)).toEqual([40, 38, 36])
  })

  it('works under double progression too: the top set moves when every set reaches the top of the range', () => {
    const dbl = { ...cfg, prog: 'double', reps: 8, repsMin: 6 }
    const r = { ...routine, ex: [dbl] }
    const st = workouts => ({ unit: 'kg', exWeights: {}, routines: [r], workouts })
    const go = workouts => buildSessionEntries(st(workouts), r)[0]
    let hist = save([], perform(go([]), [7, 7, 6]))
    expect(weights(go(hist))).toEqual([26, 24, 22])
    hist = save(hist, perform(go(hist), [8, 8, 8]))
    const up = go(hist)
    expect(weights(up)).toEqual([28, 26, 24])
    expect(work(up).every(s => s.r === 6)).toBe(true)
  })
})

describe('TEST 8: nothing changes without the switch', () => {
  it('a plan without back-off opens every set at the same weight and stamps no step', () => {
    const cfg = { id: LIFT, sets: 3, reps: 6, weight: 26, inc: 2 }
    const r = { id: 'r', prog: 'linear', ex: [cfg] }
    const entry = buildSessionEntries({ unit: 'kg', exWeights: {}, routines: [r], workouts: [] }, r)[0]
    expect(entry.sets.map(s => s.w)).toEqual([26, 26, 26])
    expect(entry.target.backoffStep).toBeUndefined()
  })
  it('a session without a stamped step reads exactly as before, lighter sets and all', () => {
    const entry = { id: LIFT, target: { sets: 3, reps: 6, weight: 26 }, sets: [26, 24, 20].map(w => ({ w, r: 6, done: true })) }
    expect(readSession(entry).ok).toBe(true)
  })
  it('an assistance machine is left out, where lighter is harder', () => {
    const r = { id: 'r', prog: 'linear', ex: [{ id: LIFT, assisted: true, sets: 3, reps: 6, weight: 30, inc: 5, backoff: true }] }
    const entry = buildSessionEntries({ unit: 'kg', exWeights: {}, routines: [r], workouts: [] }, r)[0]
    expect(entry.sets.map(s => s.w)).toEqual([30, 30, 30])
  })
})

describe('editing a weight mid-session', () => {
  const rows = () => [{ w: 26, r: 6, done: false }, { w: 24, r: 6, done: false }, { w: 22, r: 6, done: false }]
  it('carries a top-set change down the sequence', () => {
    expect(cascadeWeight(rows(), 0, 28, undefined, 2).map(r => r.w)).toEqual([26, 26, 24])
  })
  it('from a back-off set, steps down from there', () => {
    expect(cascadeWeight(rows(), 1, 20, undefined, 2).map(r => r.w)).toEqual([26, 24, 18])
  })
  it('keeps the old flat cascade when the session has no back-off', () => {
    expect(cascadeWeight(rows(), 0, 28).map(r => r.w)).toEqual([26, 28, 28])
  })
  it('with the old weight given, back-off rows still step down from the edited one', () => {
    expect(cascadeWeight(rows(), 0, 28, undefined, 2, { prev: 26 }).map(r => r.w)).toEqual([26, 26, 24])
  })
  it('a logged set in between keeps its place in the sequence', () => {
    const r = rows(); r[1] = { ...r[1], done: true }
    expect(cascadeWeight(r, 0, 30, undefined, 2).map(x => x.w)).toEqual([26, 24, 26])
  })
})

describe('grid back-off targets follow the logged top set', () => {
  const entry = weights => ({
    id: LIFT,
    target: { sets: 3, reps: 6, weight: 15, backoff: true, rowWeights: [15, 10, 10] },
    sets: weights.map(w => ({ w, r: 6, done: true })),
  })

  it('keeps individual back-off rows aligned when the top set was edited', () => {
    expect(readSession(entry([17, 12, 12])).ok).toBe(true)
    expect(readSession(entry([17, 10, 12])).ok).toBe(false)
    expect(readSession(entry([17, 12, 10])).ok).toBe(false)
  })
})

describe('nextPrescription with back-off', () => {
  it('decides only the top set; the rows derive the rest', () => {
    const cfg = { id: LIFT, sets: 3, reps: 6, weight: 26, inc: 2, backoff: true, prog: 'linear' }
    const S = { unit: 'kg', workouts: [{ d: '2026-01-01', entries: [{ id: LIFT, target: { ...cfg, backoffStep: 2 }, sets: [26, 24, 22].map(w => ({ w, r: 6, done: true })) }] }] }
    const p = nextPrescription(S, cfg)
    expect(p.kind).toBe('up')
    expect(p.weight).toBe(28)
  })
})

// Top set, then % back-off (giulioleuci's engine v2, #823 to #825, golden top_set_backoff): the
// back-off sets at a share of the top set and reps of their own, the top set alone deciding.
describe('backoffPctAt / backoffPctOf', () => {
  it('takes the share of the top set on its grid', () => {
    expect(backoffPctAt(100, 90, 2.5)).toBe(90)
    expect(backoffPctAt(102.5, 90, 2.5)).toBe(92.5)
    expect(backoffPctAt(105, 90, 2.5)).toBe(95)
    expect(backoffPctAt(27, 80, 2)).toBe(22)          // a top set off the grid: still a loadable weight
    expect(backoffPctAt(3, 50, 2.5)).toBe(2.5)        // never below a step
    expect(backoffPctAt(0, 90, 2.5)).toBe(0)
  })
  // QA 1.4.7 (build 86): 90 % of a 77.5 kg top set opened at 69.8 kg, "1.15 kg short".
  it('preserves zero when the loadable grid cannot make a back-off weight', () => {
    expect(backoffPctAt(100, 90, 2.5, () => 0)).toBe(0)
  })

  it('lands on a weight you can load, never on a tenth', () => {
    expect(backoffPctAt(77.5, 90, 5)).toBe(70)
    expect(backoffPctAt(82.5, 90, 5)).toBe(75)
    expect(backoffPctAt(77.5, 90, 2.5)).toBe(70)
    // A sled logged with its own weight (397 lb, 10 lb plates): the top set less whole plates.
    expect(backoffPctAt(397, 90, 10)).toBe(357)
    // The gym's own plates (plates.js dropGrid): the nearest load they make.
    expect(backoffPctAt(77.5, 90, 5, w => Math.floor((w - 20) / 10) * 10 + 20)).toBe(70)
    expect(backoffPctAt(75, 90, 5, w => Math.floor((w - 20) / 10) * 10 + 20)).toBe(70)
    // The dumbbells you own.
    expect(backoffPctAt(24, 80, 2, [10, 12.5, 15, 17.5, 20, 22.5, 24])).toBe(20)
    expect(backoffPctAt(24, 75, 2, [10, 12.5, 15, 17.5, 20, 22.5, 24])).toBe(17.5)
  })
  it('a session at a share builds its back-off rows on the gym\'s plates', () => {
    const S = { unit: 'kg', exWeights: {}, plates: { kg: { 10: 2, 5: 2, 2.5: 2, _ts: 1 } }, workouts: [] }
    const c = { id: LIFT, sets: 3, reps: 5, weight: 77.5, inc: 5, backoff: true, backoffPct: 90 }
    const r = { id: 'r', prog: 'off', ex: [c] }
    const e = buildSessionEntries({ ...S, routines: [r] }, r)[0]
    const w = e.sets.filter(s => !isWarmupRow(s)).map(s => s.w)
    expect(w[0]).toBe(77.5)
    expect(w.slice(1)).toEqual([70, 70])
  })
  it('is only a share when back-off is on and the number makes sense', () => {
    expect(backoffPctOf({ id: LIFT, backoff: true, backoffPct: 90 })).toBe(90)
    expect(backoffPctOf({ id: LIFT, backoffPct: 90 })).toBe(0)
    expect(backoffPctOf({ id: LIFT, backoff: true, backoffPct: 120 })).toBe(0)
    expect(backoffPctOf({ id: LIFT, backoff: true })).toBe(0)
    expect(backoffRepsOf({ id: LIFT, backoff: true, backoffPct: 90, backoffReps: 8 })).toBe(8)
    expect(backoffRepsOf({ id: LIFT, backoff: true, backoffReps: 8 })).toBe(0)
  })
  it('applies to the open back-off rows, both sides of a per-side row', () => {
    const rows = [{ w: 20, r: 5, warmup: true, phase: 'warmup' }, { w: 100, r: 6 }, { w: 100, r: 6, done: true }, { w: 100, r: 6 }]
    expect(applyBackoff(rows, 2.5, 90).map(s => s.w)).toEqual([20, 100, 100, 90])
    expect(applyBackoffReps(rows, 8).map(s => s.r)).toEqual([5, 6, 6, 8])
    const side = applyBackoffReps([makeSideSet({ w: 10, r: 10 }), makeSideSet({ w: 10, r: 10 })], 16)
    expect(side[1].sides.L.r).toBe(8)
  })
})

describe('a routine with % back-off sets, session by session (golden top_set_backoff)', () => {
  const cfg = { id: LIFT, sets: 4, reps: 6, weight: 100, inc: 2.5, backoff: true, backoffPct: 90, backoffReps: 8 }
  const routine = { id: 'r', prog: 'linear', ex: [cfg] }
  const start = (workouts, c = cfg) => buildSessionEntries({ unit: 'kg', exWeights: {}, routines: [{ ...routine, ex: [c] }], workouts }, { ...routine, ex: [c] })[0]
  const work = entry => entry.sets.filter(s => !isWarmupRow(s))
  const rowsOf = entry => work(entry).map(s => `${s.r}@${s.w}`)
  let day = 0
  const run = (outcome, hist) => {
    const e = start(hist)
    const n = work(e).length
    const sets = work(e).map((s, k) => ({ ...s, done: true,
      w: outcome === 'light' ? s.w - 5 : s.w,
      r: outcome === 'bad' ? s.r - 2 : outcome === 'miss' && k === n - 1 ? s.r - 1 : s.r }))
    return [e, [...hist, { d: `2026-02-${String(++day).padStart(2, '0')}`, routineIds: ['r'], entries: [{ ...e, rid: 'r', sets }] }]]
  }

  it('opens with the top set and three back-off sets at 90 % and 8 reps, stamped', () => {
    const e = start([])
    expect(rowsOf(e)).toEqual(['6@100', '8@90', '8@90', '8@90'])
    expect(e.target).toMatchObject({ backoffPct: 90, rowWeights: [100, 90, 90, 90], rowReps: [6, 8, 8, 8] })
    expect(e.target.backoffStep).toBeUndefined()
  })

  it('only the top set decides; a back-off set short of its reps holds nothing back', () => {
    let hist = []
    const seen = []
    for (const o of ['hit', 'miss', 'light', 'bad', 'hit']) { const [e, h] = run(o, hist); seen.push(rowsOf(e)); hist = h }
    expect(seen).toEqual([
      ['6@100', '8@90', '8@90', '8@90'],
      ['6@102.5', '8@92.5', '8@92.5', '8@92.5'],
      ['6@105', '8@95', '8@95', '8@95'],
      // The engine holds 105 after a top set taken 5 kg light; openGym progresses from what was
      // lifted, so 100 × 6 clean earns 102.5 (a deliberate difference, see the port notes).
      ['6@102.5', '8@92.5', '8@92.5', '8@92.5'],
      ['6@102.5', '8@92.5', '8@92.5', '8@92.5'],
    ])
    expect(rowsOf(start(hist))).toEqual(['6@105', '8@95', '8@95', '8@95'])
  })

  it('a back-off set taken lighter than its share does not count as done', () => {
    const e = start([])
    const sets = work(e).map((s, k) => ({ ...s, done: true, w: k === 1 ? 80 : s.w }))
    const read = readSession({ ...e, sets })
    expect(read.reps).toEqual([6, 0, 8, 8])
    expect(read.ok).toBe(true)
    expect(read.low).toBe(6)
  })

  it('keeps the top set’s reps without back-off reps, and steps by the step without a share', () => {
    expect(rowsOf(start([], { ...cfg, backoffReps: undefined }))).toEqual(['6@100', '6@90', '6@90', '6@90'])
    const stepped = start([], { ...cfg, backoffPct: undefined, backoffReps: undefined })
    expect(rowsOf(stepped)).toEqual(['6@100', '6@97.5', '6@95', '6@92.5'])
    expect(stepped.target.backoffStep).toBe(2.5)
    expect(stepped.target.rowWeights).toBeUndefined()
  })

  it('reads as a plain session in an app that only knows the step', () => {
    // An older app reads the rows against target.reps / rowReps with no step-down to check.
    const e = start([])
    expect(e.target.backoffStep).toBeUndefined()
    expect(e.target.rowReps).toEqual([6, 8, 8, 8])
  })

  it('under double progression the top set climbs the range', () => {
    const c = { ...cfg, reps: 8, repsMin: 6 }
    const r2 = { ...routine, prog: 'double', ex: [c] }
    const e = buildSessionEntries({ unit: 'kg', exWeights: {}, routines: [r2], workouts: [] }, r2)[0]
    const sets = work(e).map(s => ({ ...s, done: true }))
    const hist = [{ d: '2026-03-01', routineIds: ['r'], entries: [{ ...e, rid: 'r', sets }] }]
    // The top of the range on the top set: the weight goes up, the top set back to the bottom.
    const next = buildSessionEntries({ unit: 'kg', exWeights: {}, routines: [r2], workouts: hist }, r2)[0]
    expect(rowsOf(next)).toEqual(['6@102.5', '8@92.5', '8@92.5', '8@92.5'])
    hist.push({ d: '2026-03-02', routineIds: ['r'], entries: [{ ...next, rid: 'r', sets: work(next).map(s => ({ ...s, done: true })) }] })
    const third = buildSessionEntries({ unit: 'kg', exWeights: {}, routines: [r2], workouts: hist }, r2)[0]
    expect(rowsOf(third)).toEqual(['7@102.5', '8@92.5', '8@92.5', '8@92.5'])
  })
})
