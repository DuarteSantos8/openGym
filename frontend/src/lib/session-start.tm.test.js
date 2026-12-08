// Training-max rules (lib/training-max.ts) through the real session path: started the way
// beginWorkout starts a routine (buildSessionEntries), logged the way the finish path saves it
// (buildCompletedWorkout), and the next one built from that history. Ported from giulioleuci's
// engine v2 (#823 to #825).
import { describe, it, expect } from 'vitest'
import { buildSessionEntries, plannedConfigOf } from './session-start.js'
import { buildCompletedWorkout } from './finish-workout.js'
import { isWarmupRow } from './workout-model.ts'
import { saveProgramme, startProgramme } from './programmes.js'
import { buildReady } from './watch-sync.ts'

const BENCH = '0025'   // barbell bench press: loaded, 2.5 kg step
const work = e => e.sets.filter(s => !isWarmupRow(s))
const clone = v => JSON.parse(JSON.stringify(v))
const W531 = { id: BENCH, sets: 5, reps: 5, weight: 60, inc: 2.5, prog: 'wendler', tm: 100 }

function rig(cfg, extra = {}) {
  const st = { unit: 'kg', exWeights: {}, routines: [{ id: 'A', name: 'Day A', ex: [clone(cfg)] }], workouts: [], week: {}, dayPlan: {}, ...extra }
  let day = 1
  return {
    st,
    routine: () => st.routines[0],
    start: () => buildSessionEntries(st, st.routines[0]),
    // Tick every row as built, or with `typed(k)` merged into work row k.
    train(typed) {
      const entries = buildSessionEntries(st, st.routines[0]).map(e => {
        let k = -1
        return { ...e, rid: 'A', sets: e.sets.map(s => {
          if (isWarmupRow(s)) return { ...s, done: true }
          k++
          return { ...s, ...(typed ? typed(k) : {}), done: true }
        }) }
      })
      const d = `2026-08-${String(day).padStart(2, '0')}`
      const active = { id: 'w' + day, d, start: day * 1000, routineIds: ['A'], name: 'x', entries }
      day++
      st.workouts.push(buildCompletedWorkout(active, { end: active.start + 1 }))
      return entries[0]
    },
  }
}

describe('5/3/1 through the session', () => {
  it('builds the week’s three rows, stamps the TM and the week, and marks the AMRAP row', () => {
    const r = rig(W531)
    const [e] = r.start()
    expect(work(e).map(s => [s.w, s.r])).toEqual([[65, 5], [75, 5], [85, 5]])
    expect(work(e).map(s => !!s.failure)).toEqual([false, false, true])
    expect(e.target).toMatchObject({ tm: 100, tmU: 'kg', wk: 0, sets: 3, reps: 5, weight: 65, rowReps: [5, 5, 5], rowWeights: [65, 75, 85] })
    expect(e.target.ph).toBeUndefined()
    expect(e.planned).toMatchObject({ sets: 5, reps: 5, tm: 100 })
  })

  it('runs the cycle session by session and raises the TM after the deload week', () => {
    const r = rig(W531)
    const seen = []
    for (let i = 0; i < 5; i++) {
      const e = r.train(k => (k === 2 ? { r: 8 } : {}))
      seen.push([e.target.wk, e.target.tm, work(e).map(s => s.w)])
    }
    expect(seen).toEqual([
      [0, 100, [65, 75, 85]],
      [1, 100, [70, 80, 90]],
      [2, 100, [75, 85, 95]],
      [3, 100, [40, 50, 60]],
      [0, 102.5, [67.5, 77.5, 87.5]],
    ])
    // The deload week has no AMRAP row.
    expect(work(r.st.workouts[3].entries[0]).some(s => s.failure)).toBe(false)
  })

  it('a missed AMRAP or a light row does not stop the cycle', () => {
    const r = rig(W531)
    r.train(k => (k === 2 ? { r: 2, w: 80 } : {}))
    const [e] = r.start()
    expect(e.target.wk).toBe(1)
  })

  it('a TM edit starts the cycle again, an edit of the sets or reps does not', () => {
    const r = rig(W531)
    r.train(); r.train()
    r.routine().ex[0].reps = 8
    expect(r.start()[0].target).toMatchObject({ wk: 2, tm: 100 })
    r.routine().ex[0].tm = 110
    expect(r.start()[0].target).toMatchObject({ wk: 0, tm: 110 })
    expect(r.start()[0].plan.why[0]).toBe('5/3/1 starts at week 1 on a training max of {0} {1}, from your plan.')
  })

  it('a slot an older app saved without its TM goes on from the last stamped one', () => {
    const r = rig(W531)
    r.train()
    delete r.routine().ex[0].tm
    expect(r.start()[0].target).toMatchObject({ wk: 1, tm: 100 })
  })

  it('rounds to the dumbbells the gym owns', () => {
    const CURL = '0315'   // incline biceps curl
    const r = rig({ id: CURL, sets: 3, reps: 5, inc: 2, prog: 'wendler', tm: 30 }, { dumbbells: { kg: { weights: [8, 10, 12, 14, 16, 18, 20, 22, 24], _ts: 1 } } })
    const [e] = r.start()
    // 65, 75 and 85 % of 30 are 19.5, 22.5 and 25.5: the nearest bells the rack holds.
    expect(work(e).map(s => s.w)).toEqual([20, 22, 24])
    expect(e.target.rowWeights).toEqual([20, 22, 24])
  })

  it('works in lb: the step and the TM in the profile’s unit, stamped as lb', () => {
    const r = rig({ ...W531, inc: 5, tm: 225 }, { unit: 'lb' })
    const [e] = r.start()
    expect(work(e).map(s => s.w)).toEqual([145, 170, 190])
    expect(e.target).toMatchObject({ tm: 225, tmU: 'lb' })
  })

  it('reads the rows to the watches as ordinary rows with their own weight and reps', () => {
    const S = { unit: 'kg', exWeights: {}, routines: [{ id: 'A', name: 'Day A', ex: [clone(W531)] }], workouts: [], week: { 2: ['A'] }, dayPlan: {} }
    const ready = buildReady(S, '2026-10-13')   // a Tuesday
    const rows = ready.today.entries[0].sets.filter(s => !s.warmup)
    expect(rows.map(s => [s.w, s.r])).toEqual([[65, 5], [75, 5], [85, 5]])
  })
})

describe('accumulation / intensification through the session', () => {
  const ACC = { id: BENCH, sets: 3, reps: 10, repsMin: 8, inc: 2.5, prog: 'accumulation', tm: 100, intWins: 1 }
  it('climbs, moves to intensification and back with a heavier TM', () => {
    const r = rig(ACC)
    const seen = []
    for (let i = 0; i < 5; i++) {
      const e = r.train()
      seen.push([e.target.ph, e.target.tm, work(e).map(s => [s.w, s.r])])
    }
    expect(seen).toEqual([
      ['acc', 100, [[65, 8], [65, 8], [65, 8]]],
      ['acc', 100, [[65, 9], [65, 9], [65, 9]]],
      ['acc', 100, [[65, 10], [65, 10], [65, 10]]],
      ['int', 100, [[80, 4], [80, 4], [80, 4]]],
      ['acc', 102.5, [[67.5, 8], [67.5, 8], [67.5, 8]]],
    ])
    expect(r.st.workouts[0].entries[0].target.wk).toBeUndefined()
  })

  it('a row lifted lighter than planned is not a clean session', () => {
    const r = rig(ACC)
    r.train(k => (k === 0 ? { w: 60 } : {}))
    expect(work(r.start()[0]).map(s => s.r)).toEqual([8, 8, 8])
  })
})

describe('a training-max rule and the rest of the plan', () => {
  it('ignores a running programme’s %1RM', () => {
    const today = '2026-10-19'
    const r = rig(W531, { weekStart: 1, programmes: {}, programme: null, active: { d: today } })
    r.st.workouts.push(buildCompletedWorkout({ id: 'h', d: '2026-10-01', start: 1, routineIds: ['A'], name: 'x', entries: [{ id: BENCH, rid: 'A', target: { id: BENCH, sets: 1, reps: 5, weight: 100 }, sets: [{ w: 100, r: 5, done: true }] }] }, { end: 2 }))
    saveProgramme(r.st, { id: 'P', name: 'Block', at: 1, days: { 1: ['A'] }, weeks: [{ t: { [BENCH]: { pct: 75 } } }] })
    startProgramme(r.st, 'P', today)
    // The same routine on linear follows the programme, so the programme is really running.
    const linear = buildSessionEntries(r.st, { ...r.routine(), ex: [{ ...W531, prog: 'linear' }] })[0]
    expect(linear.plan.kind).toBe('programme')
    const [e] = buildSessionEntries(r.st, r.routine())
    expect(e.plan.kind).not.toBe('programme')
    expect(e.target.tm).toBeGreaterThan(0)
  })

  it('ignores a deload week of your own: its own fourth week is the deload', () => {
    const r = rig(W531, { weekStart: 1, deloadCycle: { every: 4, from: '2026-11-02' }, active: { d: '2026-11-25' } })
    const linear = buildSessionEntries(r.st, { ...r.routine(), ex: [{ ...W531, prog: 'linear' }] })[0]
    expect(linear.plan.kind).toBe('deloadweek')
    const [e] = buildSessionEntries(r.st, r.routine())
    expect(e.plan.kind).not.toBe('deloadweek')
    expect(e.noProg).toBeUndefined()
    expect(work(e)).toHaveLength(3)
  })

  it('clears the stamps on a target that picked them up from a copied config', () => {
    const r = rig({ id: BENCH, sets: 3, reps: 5, weight: 60, prog: 'linear', tm: 100, tmU: 'kg', wk: 2, ph: 'int', rowWeights: [1, 2, 3] })
    const [e] = r.start()
    for (const k of ['tm', 'tmU', 'wk', 'ph', 'rowWeights']) expect(e.target[k]).toBeUndefined()
    expect(work(e).map(s => s.w)).toEqual([60, 60, 60])
  })

  it('opens the settings sheet at the plan’s TM, without the session’s week or rows', () => {
    const r = rig(W531)
    for (let i = 0; i < 4; i++) r.train()
    const [e] = r.start()
    expect(e.target.tm).toBe(102.5)
    const cfg = plannedConfigOf(e)
    expect(cfg).toMatchObject({ tm: 100, sets: 5, reps: 5 })
    for (const k of ['wk', 'ph', 'rowWeights']) expect(cfg[k]).toBeUndefined()
    // A TM that came from the 1RM was never the plan's.
    const { tm: _tm, ...noTm } = W531
    const r2 = rig(noTm)
    r2.train()
    expect(plannedConfigOf(r2.start()[0]).tm).toBeUndefined()
  })
})
