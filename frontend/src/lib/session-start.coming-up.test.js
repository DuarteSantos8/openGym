// The weight a plan line shows is the one Start opens at (#1985), whatever decides it.
import { describe, expect, it } from 'vitest'
import { buildSessionEntries, comingUpSlots } from './session-start.js'
import { planPrintHTML } from './plan-share.js'
import { buildWidgetSnapshot } from './widgets.js'
import { isWarmupRow } from './workout-model.ts'
import { todayISO } from './format.ts'

const BENCH = '0025', DIP = '0251'
const done = (id, w, reps = 5, d = '2026-01-05', extra = {}) => ({ id: 'w' + d + id, d, start: Date.parse(d), end: Date.parse(d) + 1, rid: 'r', name: 'R',
  entries: [{ id, rid: 'r', target: { id, sets: 3, reps: 5, mode: 'reps', weight: w, ...extra }, sets: [1, 2, 3].map(() => ({ w, r: reps, done: true })) }] })
const st = (slot, workouts = [], extra = {}) => ({ unit: 'kg', routines: [{ id: 'r', name: 'R', ex: [slot] }], workouts, exWeights: {}, week: {}, dayPlan: {}, ...extra })
const line = (S, day) => comingUpSlots(S, S.routines[0], day)[0]
const start = S => buildSessionEntries(S, S.routines[0])[0].sets.find(s => !isWarmupRow(s)).w
const slot = { id: BENCH, sets: 3, reps: 5, weight: 70, prog: 'linear' }

describe('comingUpSlots', () => {
  it('reads the progressed weight and leaves the slot, its sets and its reps alone', () => {
    const S = st(slot, [done(BENCH, 77.5)])
    expect(line(S).weight).toBe(80)
    expect(line(S).weight).toBe(start(S))
    expect(line(S)).toEqual({ ...slot, weight: 80 })
    expect(S.routines[0].ex[0]).toEqual(slot)
  })
  it('is the slot itself with no history, and while a workout runs reads the same', () => {
    expect(line(st(slot))).toBe(slot)
    const S = st(slot, [done(BENCH, 77.5)])
    expect(line({ ...S, active: { d: '2026-01-06', entries: [] } }).weight).toBe(80)
  })
  it('a dip last done without the belt shows no added weight', () => {
    const S = st({ id: DIP, sets: 3, reps: 5, weight: 10, prog: 'off', bodyweight: true }, [done(DIP, 0, 5, '2026-01-05', { bodyweight: true })], { startFrom: 'last' })
    expect(start(S)).toBe(0)
    expect(line(S).weight).toBe(0)
  })
  it('a loaded lift with no weight anywhere keeps its slot', () => {
    const bare = { id: BENCH, sets: 3, reps: 5, prog: 'linear' }
    expect(line(st(bare))).toBe(bare)
  })
  it('leaves a pyramid, a timed hold, a training-max rule and a deload routine as planned', () => {
    for (const x of [{ ...slot, pyramid: [10, 8, 6], pyramidWeight: [60, 70, 80] }, { ...slot, mode: 'time', sec: 45 }, { ...slot, prog: 'wendler', tm: 100 }]) {
      expect(line(st(x, [done(BENCH, 77.5)]))).toBe(x)
    }
    const S = st(slot, [done(BENCH, 77.5)])
    S.routines[0].excludeFromProgression = true
    expect(line(S)).toBe(slot)
  })
  it('a weight typed for one day is that day\'s, the routine keeps the progressed one', () => {
    const S = st(slot, [done(BENCH, 77.5)], { dayEdits: { '2999-01-01': { r: { ex: [{ ...slot, weight: 50 }], at: 1, unit: 'kg' } } } })
    expect(line(S, '2999-01-01').weight).toBe(50)
    expect(line(S).weight).toBe(80)
  })
  it('the printed plan and today in the widget say the same', () => {
    const today = todayISO()
    const S = st(slot, [done(BENCH, 77.5)], { dayPlan: { [today]: 'r' } })
    expect(planPrintHTML(S, 'x')).toContain('80 kg')
    expect(planPrintHTML(S, 'x', { routineId: 'r' })).not.toContain('70 kg')
    expect(buildWidgetSnapshot(S, { today }).days[0].exercises[0].line).toContain('80 kg')
  })
})
