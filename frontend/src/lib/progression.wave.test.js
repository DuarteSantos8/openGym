import { describe, it, expect } from 'vitest'
import { nextPrescription, POLICIES, POLICIES_FOR, POLICY_NAME, POLICY_DESC, WAVE_WEEKS, WAVE_DELOAD, waveWeeksOf, applyPrescription, readSession } from './progression.js'
import { buildSessionEntries, plannedConfigOf } from './session-start.js'
import { entryAs } from './dumbbells.js'
import { isWarmupRow } from './workout-model.js'
import { EXDB, isAssisted } from './exercises.js'
import { mapTargetWeights, convertStateUnit } from './units.js'
import { replaceSlotExercise } from './routines.js'
import { barFloor } from './history.js'

// The wave (O12, issues #70 and #153): sets at percentages of a training max, the weeks in turn,
// the training max one step up per wave when the closing week's last set makes its reps.
const LIFT = EXDB.find(e => e.bp !== 'cardio' && !['upper legs', 'lower legs', 'back', 'hips', 'glutes'].includes(e.bp) && !['body weight', 'band', 'resistance band'].includes(e.eq) && !isAssisted(e.id)).id
const work = rows => rows.filter(s => !isWarmupRow(s))

function rig(cfg, extra = {}) {
  const routine = { id: 'r', name: 'A', ex: [cfg] }
  let day = 0
  let st = { unit: 'kg', workouts: [], exWeights: {}, routines: [routine], ...extra }
  return {
    get st() { return st },
    set cfg(c) { routine.ex = [c] },
    routine,
    train(lift = aim => aim) {
      const [entry] = buildSessionEntries(st, routine)
      let k = -1
      const rows = work(entry.sets)
      const sets = entry.sets.map(s => { if (isWarmupRow(s)) return { ...s, done: true }; k++; return { ...s, r: lift(s.r, k, rows.length), done: true } })
      day++
      const w = { d: `2026-02-${String(day).padStart(2, '0')}`, routineId: 'r', entries: [{ ...entry, rid: 'r', sets }] }
      st = { ...st, workouts: [...st.workouts, w] }
      return entry
    },
  }
}
const cfg = (extra = {}) => ({ id: LIFT, sets: 3, reps: 5, weight: 60, inc: 2.5, mode: 'reps', prog: 'wave', tm: 100, ...extra })
const shape = e => work(e.sets).map(s => [s.w, s.r])

describe('wave is a policy like the others', () => {
  it('is offered for rep work, with a name and an explanation', () => {
    expect(POLICIES).toContain('wave')
    expect(POLICIES_FOR.reps).toContain('wave')
    expect(POLICIES_FOR.time).not.toContain('wave')
    expect(POLICY_NAME.wave).toBe('Wave (percentage of training max)')
    expect(POLICY_DESC.wave).not.toMatch(/—/)
  })

  it('has the usual three weeks and an optional deload week', () => {
    expect(WAVE_WEEKS.map(w => w.pct)).toEqual([[65, 75, 85], [70, 80, 90], [75, 85, 95]])
    expect(WAVE_WEEKS.map(w => w.reps)).toEqual([[5, 5, 5], [3, 3, 3], [5, 3, 1]])
    expect(waveWeeksOf({})).toEqual(WAVE_WEEKS)
    expect(waveWeeksOf({ wave: { deload: true } })).toEqual([...WAVE_WEEKS, WAVE_DELOAD])
  })

  it('takes weeks of your own, and the defaults for anything it cannot read', () => {
    const own = [{ pct: [70, 80], reps: [8, 6] }, { pct: [75, 90], reps: [6, 4] }]
    expect(waveWeeksOf({ wave: { weeks: own } })).toEqual(own)
    for (const weeks of [[], 'x', [{ pct: [70], reps: [5, 5] }], [{ pct: [200], reps: [5] }], [{ pct: [70], reps: [0] }], Array(7).fill({ pct: [70], reps: [5] })]) {
      expect(waveWeeksOf({ wave: { weeks } }), JSON.stringify(weeks)).toEqual(WAVE_WEEKS)
    }
  })
})

describe('the wave, session by session', () => {
  it('opens week 1 at its percentages of the training max and stamps where it is', () => {
    const r = rig(cfg())
    const e = r.train()
    expect(shape(e)).toEqual([[65, 5], [75, 5], [85, 5]])
    expect(e.target.waveAt).toMatchObject({ week: 0, tm: 100, base: 100 })
    expect(e.target.rowReps).toEqual([5, 5, 5])
    expect(e.target.weight).toBe(85)
  })

  it('runs the weeks in turn, and one step up after a wave whose last set made its reps', () => {
    const r = rig(cfg())
    const weeks = [r.train(), r.train(), r.train()]
    expect(weeks.map(shape)).toEqual([
      [[65, 5], [75, 5], [85, 5]],
      [[70, 3], [80, 3], [90, 3]],
      [[75, 5], [85, 3], [95, 1]],
    ])
    const next = r.train()
    expect(next.target.waveAt).toMatchObject({ week: 0, tm: 102.5, base: 100 })
    expect(next.plan.kind).toBe('up')
    expect(work(next.sets).map(s => s.w)).toEqual([67.5, 77.5, 87.5])
  })

  it('holds the training max when that last set fell short', () => {
    const r = rig(cfg())
    r.train(); r.train()
    r.train((aim, k, n) => (k === n - 1 ? 0 : aim))
    const next = r.train()
    expect(next.target.waveAt).toMatchObject({ week: 0, tm: 100, base: 100 })
    expect(next.plan.kind).toBe('hold')
  })

  it('a deload week comes after the third, and the decision is still the third week\'s', () => {
    const r = rig(cfg({ wave: { deload: true } }))
    r.train(); r.train(); r.train()
    const deload = r.train(() => 0) // a deload week nobody finished
    expect(shape(deload)).toEqual([[40, 5], [50, 5], [60, 5]])
    const next = r.train()
    expect(next.target.waveAt).toMatchObject({ week: 0, tm: 102.5, base: 100 })
  })

  it('a session in between without a stamp (a deload week, a programme) does not reset the wave', () => {
    const r = rig(cfg())
    r.train(); r.train()
    const { waveAt, rowReps, ...plain } = r.st.workouts[1].entries[0].target
    r.st.workouts.push({ d: '2026-02-20', routineId: 'r', entries: [{ id: LIFT, rid: 'r', target: plain, sets: [{ w: 60, r: 5, done: true }] }] })
    expect(r.train().target.waveAt.week).toBe(2)
  })

  it('the settings sheet reopens with the wave settings, not the stamp', () => {
    const own = [{ pct: [70, 80], reps: [8, 6] }]
    const e = rig(cfg({ wave: { deload: true, weeks: own } })).train()
    expect(e.target.wave).toEqual({ deload: true, weeks: own })
    expect(e.target.waveAt).toMatchObject({ week: 0, tm: 100, base: 100 })
    const opened = plannedConfigOf(e)
    expect(opened.wave).toEqual({ deload: true, weeks: own })
    expect(opened.waveAt).toBeUndefined()
  })

  it('a dumbbell switched from total to per bell reads the stamped training max per bell too', () => {
    const DB = '0289' // dumbbell bench press, two bells
    const entry = { id: DB, target: { dbLoad: 'total', waveAt: { week: 1, tm: 40, base: 40 } }, sets: [{ w: 34, r: 5, done: true }] }
    const each = entryAs(entry, 'each')
    expect(each.target.waveAt).toMatchObject({ week: 1, tm: 20, base: 40 })
    expect(each.sets[0].w).toBe(17)
  })

  it('a closing set taken lighter does not raise the training max, whatever its reps', () => {
    const r = rig(cfg())
    r.train(); r.train(); r.train()
    const closing = r.st.workouts[2].entries[0].sets.filter(s => !isWarmupRow(s)).at(-1)
    closing.w = 20
    const next = r.train()
    expect(next.target.waveAt).toMatchObject({ week: 0, tm: 100, base: 100 })
    expect(next.plan.kind).toBe('hold')
  })

  it('a raised training max keeps the digits a dumbbell switch gave it', () => {
    const stamp = (d, week, w, r) => ({ d, entries: [{ id: LIFT, target: { sets: 3, reps: 5, rowReps: [5, 3, 1].slice(0, 3), waveAt: { week, tm: 18.65, base: null } }, sets: [w * 0.75, w * 0.85, w].map(x => ({ w: x, r, done: true })) }] })
    const S = { unit: 'kg', routines: [], workouts: [stamp('2026-03-02', 2, 20, 5)] }
    const out = nextPrescription(S, cfg({ tm: undefined }), null)
    expect(out.waveAt.tm).toBe(21.15)
  })

  it('never prescribes a set under the bar', () => {
    const BENCH = '0025' // barbell bench press
    const S = { unit: 'kg', workouts: [], routines: [] }
    expect(barFloor(S, BENCH)).toBe(20)
    const out = nextPrescription(S, cfg({ id: BENCH, tm: 30, wave: { weeks: [{ pct: [40, 50, 60, 80], reps: [5, 5, 5, 5] }] } }), null)
    expect(out.rowWeights).toEqual([20, 20, 20, 25])
  })

  it('two routines running the lift at different training maxes keep their own waves', () => {
    const stamp = (d, tm, week) => ({ d, entries: [{ id: LIFT, target: { sets: 3, reps: 5, rowReps: [5, 5, 5], waveAt: { week, tm, base: tm } }, sets: [5, 5, 5].map(r => ({ w: tm * 0.8, r, done: true })) }] })
    const S = { unit: 'kg', routines: [], workouts: [stamp('2026-03-02', 100, 0), stamp('2026-03-05', 80, 0)] }
    expect(nextPrescription(S, cfg({ tm: 100 }), null).waveAt).toEqual({ week: 1, tm: 100, base: 100 })
    expect(nextPrescription(S, cfg({ tm: 80 }), null).waveAt).toEqual({ week: 1, tm: 80, base: 80 })
  })

  it('"Last set to failure" still marks the wave\'s closing set', () => {
    const e = rig(cfg({ lastToFailure: true })).train()
    expect(e.sets.filter(s => !isWarmupRow(s)).map(s => !!s.failure)).toEqual([false, false, true])
  })

  it('another wave that reached the same training max does not decide this one', () => {
    const at = (d, week, tm, base, r) => ({ d, entries: [{ id: LIFT, target: { sets: 3, reps: 5, rowReps: [5, 3, 1], waveAt: { week, tm, base } }, sets: [77.5, 87.5, 97.5].map(w => ({ w, r, done: true })) }] })
    const S = { unit: 'kg', routines: [], workouts: [at('2026-03-02', 2, 102.5, 100, 0), at('2026-03-05', 2, 102.5, 102.5, 5)] }
    const out = nextPrescription(S, cfg({ tm: 100 }), null)
    expect(out.waveAt).toEqual({ week: 0, tm: 102.5, base: 100 })
    expect(out.kind).toBe('hold')
  })

  it('a workout holding the lift for two waves advances both', () => {
    const entry = (tm, week) => ({ id: LIFT, target: { sets: 3, reps: 5, rowReps: [5, 5, 5], waveAt: { week, tm, base: tm } }, sets: [5, 5, 5].map(r => ({ w: tm * 0.8, r, done: true })) })
    const S = { unit: 'kg', routines: [], workouts: [{ d: '2026-03-02', entries: [entry(100, 0), entry(80, 0)] }] }
    expect(nextPrescription(S, cfg({ tm: 100 }), null).waveAt).toEqual({ week: 1, tm: 100, base: 100 })
    expect(nextPrescription(S, cfg({ tm: 80 }), null).waveAt).toEqual({ week: 1, tm: 80, base: 80 })
  })

  it('grades the closing set by its own load, not by a heavier set before it', () => {
    const S = { unit: 'kg', routines: [], workouts: [{ d: '2026-03-02', entries: [{ id: LIFT, target: { sets: 3, reps: 5, rowReps: [5, 3, 1], waveAt: { week: 2, tm: 100, base: 100, load: 95 } }, sets: [[75, 5], [95, 3], [90, 1]].map(([w, r]) => ({ w, r, done: true })) }] }] }
    const out = nextPrescription(S, cfg({ tm: 100 }), null)
    expect(out.waveAt).toEqual({ week: 0, tm: 100, base: 100 })
    expect(out.kind).toBe('hold')
  })

  it('grades the closing set against the load the session was built with', () => {
    // A layoff capped the closing set at 85: making it at 85 is the wave done.
    const S = { unit: 'kg', routines: [], workouts: [{ d: '2026-03-02', entries: [{ id: LIFT, target: { sets: 3, reps: 5, rowReps: [5, 3, 1], waveAt: { week: 2, tm: 100, base: 100, load: 85 } }, sets: [[75, 5], [85, 3], [85, 1]].map(([w, r]) => ({ w, r, done: true })) }] }] }
    expect(nextPrescription(S, cfg({ tm: 100 }), null).waveAt).toEqual({ week: 0, tm: 102.5, base: 100 })
  })

  it('stamps the closing load and converts it with the units', () => {
    const e = rig(cfg()).train()
    expect(e.target.waveAt.load).toBe(85)
    expect(mapTargetWeights({ waveAt: { week: 0, tm: 100, base: 100, load: 85 } }, v => v * 2).waveAt.load).toBe(170)
  })

  it('a training max typed back to an earlier number starts a new wave in that routine', () => {
    const at = (d, tm, week) => ({ d, routineId: 'r1', entries: [{ id: LIFT, target: { sets: 3, reps: 5, rowReps: [5, 5, 5], waveAt: { week, tm, base: tm } }, sets: [5, 5, 5].map(r => ({ w: tm * 0.8, r, done: true })) }] })
    const S = { unit: 'kg', routines: [{ id: 'r1' }], workouts: [at('2026-03-02', 100, 0), at('2026-03-05', 100, 1), at('2026-03-09', 90, 0)] }
    expect(nextPrescription(S, cfg({ tm: 100 }), { id: 'r1' }).waveAt).toEqual({ week: 0, tm: 100, base: 100 })
    // Another routine at the same max still continues the shared wave.
    expect(nextPrescription(S, cfg({ tm: 100 }), { id: 'r2' }).waveAt).toEqual({ week: 2, tm: 100, base: 100 })
  })

  it('a made closing set still counts after the profile switches to pounds', () => {
    const r = rig(cfg())
    r.train(); r.train(); r.train()
    const lb = convertStateUnit(r.st, 'lb')
    const stamp = lb.workouts.at(-1).entries[0].target.waveAt
    const out = nextPrescription(lb, cfg({ tm: stamp.base }), null)
    expect(out.kind).toBe('up')
    expect(out.waveAt.week).toBe(0)
  })

  it('a training max stays with its lift when the exercise is replaced', () => {
    const out = replaceSlotExercise({ id: LIFT, sets: 3, reps: 5, policy: 'wave', tm: 100 }, '0289', { workouts: [] }, 'r')
    expect('tm' in out).toBe(false)
    expect(out.policy).toBe('wave')
  })

  it('a combined workout reads each routine\'s own week at a shared training max', () => {
    const e = (rid, week) => ({ id: LIFT, rid, target: { sets: 3, reps: 5, rowReps: [5, 5, 5], waveAt: { week, tm: 100, base: 100 } }, sets: [5, 5, 5].map(r => ({ w: 80, r, done: true })) })
    const S = { unit: 'kg', routines: [{ id: 'a' }, { id: 'b' }], workouts: [{ d: '2026-03-02', entries: [e('a', 1), e('b', 0)] }] }
    expect(nextPrescription(S, cfg({ tm: 100 }), { id: 'b' }).waveAt.week).toBe(1)
    expect(nextPrescription(S, cfg({ tm: 100 }), { id: 'a' }).waveAt.week).toBe(2)
  })

  it('a routine\'s own entry that does not count leaves the other routine\'s week to read', () => {
    const e = (rid, extra) => ({ id: LIFT, rid, ...extra, target: { sets: 3, reps: 5, rowReps: [5, 5, 5], waveAt: { week: 0, tm: 100, base: 100 } }, sets: [5, 5, 5].map(r => ({ w: 80, r, done: true })) })
    const S = { unit: 'kg', routines: [{ id: 'a' }, { id: 'b' }], workouts: [{ d: '2026-03-02', entries: [e('a'), e('b', { noProg: true })] }] }
    expect(nextPrescription(S, cfg({ tm: 100 }), { id: 'b' }).waveAt.week).toBe(1)
  })

  it('a rest-pause or drop-set plan leaves the wave\'s sets as they are', () => {
    const e = rig(cfg({ intensifier: { type: 'restpause', totalReps: 8, restSec: 15 } })).train()
    expect(shape(e)).toEqual([[65, 5], [75, 5], [85, 5]])
  })

  it('a training max you change starts the wave again from it', () => {
    const r = rig(cfg())
    r.train(); r.train()
    r.cfg = cfg({ tm: 120 })
    const e = r.train()
    expect(e.target.waveAt).toMatchObject({ week: 0, tm: 120, base: 120 })
    expect(work(e.sets).map(s => s.w)).toEqual([77.5, 90, 102.5])
  })

  it('without a training max of yours: a baseline first, then 90% of the estimated max', () => {
    const r = rig(cfg({ tm: undefined }))
    const first = r.train()
    expect(first.plan.kind).toBe('first')
    expect(first.target.waveAt).toBeUndefined()
    const e = r.train()
    // 60 × 5: Epley 70, so a training max of 63 on the 2.5 grid is 62.5.
    expect(e.target.waveAt).toMatchObject({ week: 0, tm: 62.5, base: null })
    expect(work(e.sets).map(s => s.w)).toEqual([40, 47.5, 52.5])
  })

  it('back-off sets stay out of a wave: its sets climb', () => {
    const e = rig(cfg({ backoff: true })).train()
    expect(work(e.sets).map(s => s.w)).toEqual([65, 75, 85])
    expect(e.target.backoffStep).toBeUndefined()
  })

  it('reps double for a per-side lift, as every set counts both sides', () => {
    const out = nextPrescription({ unit: 'kg', workouts: [], routines: [] }, cfg({ side: true }), null)
    expect(out.rowReps).toEqual([10, 10, 10])
  })

  it('leaves the RPE cap out of it: the percentages decide', () => {
    const r = rig(cfg({ maxRpe: 7 }))
    r.train(aim => aim)
    const st = r.st
    st.workouts[0].entries[0].sets = st.workouts[0].entries[0].sets.map(s => ({ ...s, rpe: 10 }))
    const out = nextPrescription(st, cfg({ maxRpe: 7 }), r.routine)
    expect(out.rowWeights).toEqual([70, 80, 90])
  })
})

describe('the rows of a wave session', () => {
  it('applyPrescription writes each set its own weight and reps', () => {
    const rows = [0, 1, 2].map(() => ({ w: 60, r: 5, done: false }))
    const out = applyPrescription(rows, { kind: 'hold', weight: 95, rowWeights: [75, 85, 95], rowReps: [5, 3, 1] })
    expect(work(out).map(s => [s.w, s.r])).toEqual([[75, 5], [85, 3], [95, 1]])
  })

  it('readSession grades each set by its own reps', () => {
    const entry = { id: LIFT, target: { sets: 3, reps: 5, rowReps: [5, 3, 1] }, sets: [[75, 5], [85, 3], [95, 4]].map(([w, r]) => ({ w, r, done: true })) }
    const s = readSession(entry)
    expect(s.ok).toBe(true)
    expect(s.weight).toBe(95)
    expect(s.amrap).toBe(4)
  })

  it('the training max and the wave stamp convert with the weights, the weeks do not', () => {
    const toLb = v => Math.round(v * 2.20462 * 2) / 2
    const out = mapTargetWeights({ weight: 100, tm: 100, waveAt: { week: 1, tm: 100, base: 100 } }, toLb)
    expect(out).toMatchObject({ tm: 220.5, waveAt: { week: 1, tm: 220.5, base: 220.5 } })
    expect(mapTargetWeights({ tm: 100, wave: { deload: true } }, toLb).wave).toEqual({ deload: true })
  })
})
