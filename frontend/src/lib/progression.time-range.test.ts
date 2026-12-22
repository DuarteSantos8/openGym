import { describe, expect, it } from 'vitest'
import { DELOAD_AFTER, nextPrescription, planChanged, plannedOf, POLICIES_FOR, ROUTINE_POLICIES, secRange } from './progression.ts'
import { buildSessionEntries, plannedConfigOf } from './session-start.js'
import { routineFromSession } from './session-routines.js'
import { exLine } from './history.ts'
import { mergeStates } from './sync-merge.ts'
import type { ExerciseCfg } from '../types/training.ts'

// #1621, asked for by @Brandon168: a hold's time climbs a range, then the weight goes up.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any
const HOLD = '0025'  // any barbell lift; 0009 would be an assistance machine
const cfg: Any = { id: HOLD, sets: 2, mode: 'time', sec: 40, secMin: 30, weight: 10, prog: 'timeDouble' }
const routineOf = (c: Any) => ({ id: 'r', name: 'A', ex: [c] })
let day = 0
const fresh = (c: Any = cfg, extra: Any = {}): Any => { day = 0; return { unit: 'kg', workouts: [], exWeights: {}, routines: [routineOf(c)], ...extra } }
/** One session as the app builds it, each hold kept for `hold(goal, set)` seconds. */
function train(st: Any, hold: (goal: number, k: number) => number = g => g, weigh: (w: number, k: number) => number = w => w) {
  const [entry] = (buildSessionEntries as Any)(st, st.routines[0])
  const opened = entry.sets.map((s: Any) => [s.w, s.sec])
  const sets = entry.sets.map((s: Any, k: number) => ({ ...s, sec: hold(s.sec, k), w: weigh(s.w, k), done: true }))
  day++
  st.workouts = [...st.workouts, { id: 'w' + day, d: `2026-01-${String(day).padStart(2, '0')}`, routineId: 'r', entries: [{ ...entry, rid: 'r', sets }] }]
  return opened[0]
}
const next = (st: Any) => nextPrescription(st, st.routines[0].ex[0], st.routines[0])

describe('add time, then weight', () => {
  it('is a rule for holds only, and not a routine default', () => {
    expect(POLICIES_FOR.time).toEqual(['off', 'time', 'timeDouble'])
    expect(POLICIES_FOR.reps).not.toContain('timeDouble')
    expect(ROUTINE_POLICIES).not.toContain('timeDouble')
    expect(DELOAD_AFTER.timeDouble).toBe(3)
  })
  it('climbs from the bottom to the top, then adds weight and starts again', () => {
    const st = fresh()
    const seen = Array.from({ length: 5 }, () => train(st))
    expect(seen).toEqual([[10, 30], [10, 35], [10, 40], [12.5, 30], [12.5, 35]])
  })
  it('never asks for more than the top, whatever the step', () => {
    const st = fresh({ ...cfg, inc: 7 })
    expect([train(st), train(st), train(st), train(st)]).toEqual([[10, 30], [10, 37], [10, 40], [12.5, 30]])
  })
  it('goes straight to the next weight when every set was held to the top', () => {
    const st = fresh()
    train(st, () => 45)
    expect(next(st)).toMatchObject({ kind: 'up', weight: 12.5, sec: 30, why: ['Held {0}s in every set! {1} {2} more, back to {3}s.', 40, 2.5, 'kg', 30] })
  })
  it('repeats a goal that was missed, and takes weight off after three, keeping the seconds', () => {
    const st = fresh({ ...cfg, weight: 40 })
    train(st)
    for (let i = 0; i < 2; i++) {
      train(st, (g, k) => (k ? g - 5 : g))
      expect(next(st)).toMatchObject({ kind: 'hold', weight: 40, sec: 35 })
    }
    train(st, g => g - 5)
    expect(next(st)).toMatchObject({ kind: 'deload', weight: 35, sec: 35 })
    // The lighter weight carries on from there.
    train(st)
    expect(next(st)).toMatchObject({ kind: 'up', weight: 35, sec: 40 })
  })
  it('a set held at less weight does not count as clean', () => {
    const st = fresh()
    train(st, () => 40, (w, k) => (k ? 5 : w))
    expect(next(st)).toMatchObject({ kind: 'hold', weight: 10, sec: 30 })
  })
  it('keeps the weight of each side of a per-side hold, and moves both by the same step', () => {
    const st = fresh({ ...cfg, side: true })
    // Every L at 7.5, every R at 10, all held for the full time.
    const uneven = () => { train(st, g => g, (w, k) => (k % 2 ? w : 7.5)); return next(st) }
    const open = () => (buildSessionEntries as Any)(st, st.routines[0])[0].sets.map((s: Any) => [s.side, s.w, s.sec])
    expect(uneven()).toMatchObject({ kind: 'up', weight: 10, sec: 35 })
    expect(open()).toEqual([['L', 7.5, 35], ['R', 10, 35], ['L', 7.5, 35], ['R', 10, 35]])
    train(st); train(st)
    expect(next(st)).toMatchObject({ kind: 'up', weight: 12.5, sec: 30 })
    expect(open()).toEqual([['L', 10, 30], ['R', 12.5, 30], ['L', 10, 30], ['R', 12.5, 30]])
    // One set of a side taken lighter than that side's others is still not clean.
    train(st, g => g, (w, k) => (k === 2 ? w - 2.5 : w))
    expect(next(st)).toMatchObject({ kind: 'hold', weight: 12.5, sec: 30 })
  })
  it('opens at the bottom with a weight the plan got after a history without one', () => {
    // The rule and the weight at once.
    const a = fresh({ ...cfg, sec: 45, secMin: undefined, weight: 0, prog: 'time' })
    train(a)
    a.routines = [routineOf({ ...cfg, sec: 45 })]
    expect(next(a)).toMatchObject({ kind: 'hold', weight: 10, sec: 30 })
    // The weight later, on the rule already.
    const b = fresh({ ...cfg, weight: 0 })
    train(b); train(b)
    b.routines = [routineOf(cfg)]
    expect(next(b)).toMatchObject({ kind: 'hold', weight: 10, sec: 30 })
    // In the plan all along, and the session logged at 0.
    const c = fresh()
    train(c, g => g, () => 0)
    expect(next(c)).toMatchObject({ kind: 'hold', weight: 10, sec: 30 })
  })
  it('without a weight it is plain "Add time"', () => {
    const plain = fresh({ ...cfg, weight: 0, secMin: undefined, prog: 'time' })
    const st = fresh({ ...cfg, weight: 0 })
    for (const s of [plain, st]) { train(s); train(s) }
    const { policy: _a, ...one } = next(plain), { policy: _b, ...two } = next(st)
    expect(two).toEqual(one)
    expect(two.sec).toBe(50)
  })
  it('walks the dumbbells you own, and holds at the heaviest', () => {
    const own = { dumbbells: { kg: { weights: [10, 16], _ts: 1 } } }
    const st = fresh({ ...cfg, id: '0294' }, own)
    train(st, () => 40)
    expect(next(st)).toMatchObject({ kind: 'up', weight: 16, sec: 30 })
    train(st, () => 40)
    expect(next(st)).toMatchObject({ kind: 'hold', weight: 16, sec: 40 })
  })
  it('switched on over plain time, it carries on where the hold stood, inside the range', () => {
    const st = fresh({ ...cfg, sec: 35, secMin: undefined, prog: 'time' })
    train(st)
    st.routines = [routineOf(cfg)]
    expect(next(st)).toMatchObject({ kind: 'hold', weight: 10, sec: 35 })
    // A new weight typed with it starts at the bottom.
    st.routines = [routineOf({ ...cfg, weight: 15 })]
    expect(next(st)).toMatchObject({ kind: 'hold', weight: 15, sec: 30 })
  })
  it('has a range without one in the plan, or with one upside down', () => {
    expect(secRange({ sec: 40 })).toEqual({ sec: 40, secMin: 30 })
    expect(secRange({ sec: 40, secMin: 50 })).toEqual({ sec: 40, secMin: 30 })
    expect(secRange({ sec: 5 })).toEqual({ sec: 5, secMin: 2 })
    expect(secRange({})).toEqual({ sec: 45, secMin: 35 })
    const r = secRange({ sec: 1 } as ExerciseCfg)
    expect(r.secMin).toBeLessThan(r.sec)
  })
})

describe('the range as part of the plan', () => {
  it('is stamped, compared, copied and shown; every other hold stays as it was', () => {
    expect(plannedOf(cfg)).toEqual({ sets: 2, sec: 40, secMin: 30, weight: 10 })
    expect(planChanged(plannedOf(cfg), { ...cfg, secMin: 25 })).toBe(true)
    expect(plannedOf({ ...cfg, prog: 'time', secMin: undefined })).toEqual({ sets: 2, sec: 40, weight: 10 })
    expect(exLine(cfg, 'kg')).toContain('0:30–0:40')
    expect(exLine({ ...cfg, prog: 'time' }, 'kg')).not.toContain('–')
    const st = fresh()
    train(st)
    const entry = st.workouts[0].entries[0]
    expect(entry.target.sec).toBe(30)
    expect(plannedConfigOf(entry)).toMatchObject({ sec: 40, secMin: 30 })
    expect((routineFromSession as Any)(st.workouts[0], 'Copy', st.routines).ex[0]).toMatchObject({ sec: 40, secMin: 30, prog: 'timeDouble' })
  })
  it('survives a sync merge with a phone that changed something else', () => {
    const base = { unit: 'kg', _ts: 1, workouts: [], bodyweight: [], routines: [{ ...routineOf(cfg), _m: 1 }], deleted: {}, edited: {} } as Any
    const other = { ...structuredClone(base), _ts: 2, workouts: [{ id: 'x', d: '2026-01-01', start: 1, end: 2, entries: [] }] }
    const out = (mergeStates as Any)(base, other)
    expect(out.routines[0].ex[0]).toMatchObject({ prog: 'timeDouble', sec: 40, secMin: 30 })
  })
})
