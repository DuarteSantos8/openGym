import { describe, it, expect } from 'vitest'
import { nextPrescription, policyFor, profileRule, applyPrescription, readSession, plannedOf, POLICIES, POLICIES_FOR, ROUTINE_POLICIES, POLICY_NAME, POLICY_DESC } from './progression.ts'
import { EXDB, isAssisted } from './exercises.ts'
import { buildSessionEntries } from './session-start.js'
import { isWarmupRow } from './workout-model.ts'

// 5/3/1 and accumulation / intensification as progression rules (lib/training-max.ts), the way
// nextPrescription dispatches them. Ported from giulioleuci's engine v2 (#823 to #825).
const LIFT = EXDB.find((e: { id: string; bp: string; eq: string }) => e.bp !== 'cardio' && !['upper legs', 'lower legs', 'back', 'hips', 'glutes'].includes(e.bp) && !['body weight', 'band', 'resistance band'].includes(e.eq) && !isAssisted(e.id))!.id
const ASSISTED = EXDB.find((e: { id: string }) => isAssisted(e.id))!.id

const W531 = { id: LIFT, sets: 3, reps: 5, inc: 2.5, mode: 'reps', prog: 'wendler', tm: 100 }
const workout = (d: string, entry: Record<string, unknown>) => ({ d, routineId: 'r', entries: [{ id: LIFT, rid: 'r', ...entry }] })
const rows = (ws: number[], rs: number[], done = true) => ws.map((w, k) => ({ w, r: rs[k], done }))

describe('the rule lists', () => {
  it('offers the training-max rules for rep work only, with a name and an explanation', () => {
    for (const p of ['wendler', 'accumulation'] as const) {
      expect(POLICIES).toContain(p)
      expect(POLICIES_FOR.reps).toContain(p)
      expect(POLICIES_FOR.time).not.toContain(p)
      expect(POLICY_NAME[p]).toBeTruthy()
      expect(POLICY_DESC[p]).not.toMatch(/—/)
    }
    expect(POLICY_NAME.wendler).toBe('5/3/1')
    expect(POLICY_NAME.accumulation).toBe('Accumulation / intensification')
  })

  it('keeps them out of the routine and profile defaults', () => {
    expect(ROUTINE_POLICIES).toEqual(POLICIES_FOR.reps.filter(p => p !== 'wendler' && p !== 'accumulation'))
    expect(profileRule({ progDefault: 'wendler' } as never)).toBe('linear')
    expect(profileRule({ progDefault: 'double' } as never)).toBe('double')
    expect(policyFor({ id: LIFT }, { prog: 'wendler' }, 'reps')).toBe('off')
    expect(policyFor({ id: LIFT }, null, 'reps', 'accumulation')).toBe('off')
    expect(policyFor({ id: LIFT, prog: 'wendler' }, { prog: 'double' }, 'reps')).toBe('wendler')
    expect(policyFor({ id: LIFT, prog: 'accumulation', mode: 'time' }, null, 'time')).toBe('off')
  })

  it('reads as off in an app that does not know them (the 1.4.7 list)', () => {
    const saved = [...POLICIES_FOR.reps]
    POLICIES_FOR.reps.splice(0, POLICIES_FOR.reps.length, ...saved.filter(p => p !== 'wendler' && p !== 'accumulation'))
    try {
      expect(policyFor({ id: LIFT, prog: 'wendler' }, null, 'reps')).toBe('off')
      expect(nextPrescription({ unit: 'kg', workouts: [] } as never, W531)).toEqual({ policy: 'off', kind: 'off' })
    } finally {
      POLICIES_FOR.reps.splice(0, POLICIES_FOR.reps.length, ...saved)
    }
  })
})

describe('nextPrescription under a training-max rule', () => {
  it('opens 5/3/1 at week 1 of the plan’s TM, every row its own weight and the last one AMRAP', () => {
    const p = nextPrescription({ unit: 'kg', workouts: [] } as never, W531)
    expect(p).toMatchObject({ policy: 'wendler', kind: 'hold', tm: 100, wk: 0, sets: 3, weight: 65, reps: 5, rowReps: [5, 5, 5], rowWeights: [65, 75, 85], rowAmrap: [false, false, true] })
  })

  it('reads on from the last stamped session across routines, and an old session without stamps is skipped', () => {
    const S = {
      unit: 'kg',
      workouts: [
        workout('2026-03-01', { target: { ...W531, tm: 100, tmU: 'kg', wk: 1, rowReps: [3, 3, 3], rowWeights: [70, 80, 90] }, planned: { sets: 3, reps: 5, tm: 100 }, sets: rows([70, 80, 90], [3, 3, 3]) }),
        // An older app ran the exercise at its plan numbers and stamped nothing.
        { d: '2026-03-03', routineId: 'other', entries: [{ id: LIFT, rid: 'other', target: { ...W531 }, planned: { sets: 3, reps: 5, tm: 100 }, sets: rows([60, 60, 60], [5, 5, 5]) }] },
      ],
    }
    const p = nextPrescription(S as never, W531, { id: 'r', name: 'A', ex: [W531] } as never)
    expect(p).toMatchObject({ wk: 2, tm: 100, rowReps: [5, 3, 1], rowWeights: [75, 85, 95] })
  })

  it('falls back to the last stamped TM when the slot lost its own', () => {
    const { tm: _tm, ...lost } = W531
    const S = { unit: 'kg', workouts: [workout('2026-03-01', { target: { ...W531, tm: 102.5, tmU: 'kg', wk: 0 }, planned: { sets: 3, reps: 5, tm: 100 }, sets: rows([67.5, 77.5, 87.5], [5, 5, 8]) })] }
    expect(nextPrescription(S as never, lost)).toMatchObject({ tm: 102.5, wk: 1, rowWeights: [72.5, 82.5, 92.5] })
  })

  it('starts again at week 1 when the TM was edited, and not for an edit of the sets or reps', () => {
    const S = { unit: 'kg', workouts: [workout('2026-03-01', { target: { ...W531, tm: 100, tmU: 'kg', wk: 1 }, planned: { sets: 3, reps: 5, tm: 100 }, sets: rows([70, 80, 90], [3, 3, 3]) })] }
    expect(nextPrescription(S as never, { ...W531, tm: 120 })).toMatchObject({ tm: 120, wk: 0, why: ['5/3/1 starts at week 1 on a training max of {0} {1}, from your plan.', 120, 'kg'] })
    expect(nextPrescription(S as never, { ...W531, sets: 5, reps: 8 })).toMatchObject({ tm: 100, wk: 2 })
  })

  it('derives the TM from the best estimated 1RM, and sets a baseline without one', () => {
    const { tm: _tm, ...noTm } = W531
    expect(nextPrescription({ unit: 'kg', workouts: [] } as never, noTm)).toMatchObject({ kind: 'first', why: ['Nothing logged yet, so this session sets the baseline.'] })
    // 100 × 6 is an Epley 1RM of 120: a TM of 108, on the step 107.5.
    const S = { unit: 'kg', workouts: [workout('2026-03-01', { target: { ...noTm }, sets: rows([100], [6]) })] }
    expect(nextPrescription(S as never, noTm)).toMatchObject({ tm: 107.5, wk: 0, rowWeights: [70, 80, 92.5] })
  })

  it('runs accumulation from the bottom of the range at 65 %', () => {
    const cfg = { id: LIFT, sets: 4, reps: 12, repsMin: 8, inc: 2.5, mode: 'reps', prog: 'accumulation', tm: 100 }
    expect(nextPrescription({ unit: 'kg', workouts: [] } as never, cfg)).toMatchObject({ ph: 'acc', sets: 4, reps: 8, weight: 65, rowWeights: [65, 65, 65, 65] })
  })

  it('leaves an assistance machine alone', () => {
    expect(nextPrescription({ unit: 'kg', workouts: [] } as never, { ...W531, id: ASSISTED })).toEqual({ policy: 'wendler', kind: 'off' })
  })
})

describe('reading a training-max session back', () => {
  const target = { ...W531, tm: 100, wk: 0, rowReps: [5, 5, 5], rowWeights: [65, 75, 85] }
  it('holds every row to its own planned weight', () => {
    expect(readSession({ id: LIFT, target, sets: rows([65, 75, 85], [5, 5, 9]) } as never).ok).toBe(true)
    expect(readSession({ id: LIFT, target, sets: rows([65, 75, 80], [5, 5, 9]) } as never).ok).toBe(false)
  })
  it('reads a session with no stamps exactly as before', () => {
    const plain = { ...W531, tm: 100 }
    expect(readSession({ id: LIFT, target: plain, sets: rows([60, 50, 40], [5, 5, 5]) } as never).ok).toBe(true)
  })
})

describe('the plan and the rows', () => {
  it('stamps the TM on the plan only when the slot has one', () => {
    expect(plannedOf(W531)).toEqual({ sets: 3, reps: 5, tm: 100 })
    expect(plannedOf({ ...W531, tmU: 'lb' })).toEqual({ sets: 3, reps: 5, tm: 100, tmU: 'lb' })
    const { tm: _tm, ...none } = W531
    expect(plannedOf(none)).toEqual({ sets: 3, reps: 5 })
  })
  it('puts each row on its own weight, a logged row kept', () => {
    const sets = [{ w: 50, r: 5, done: true }, { w: 50, r: 5 }, { w: 50, r: 5 }]
    const out = applyPrescription(sets as never, { policy: 'wendler', kind: 'hold', weight: 65, reps: 5, rowReps: [5, 5, 5], rowWeights: [65, 75, 85] })
    expect(out.map(s => s.w)).toEqual([50, 75, 85])
    expect(out[0]).toBe(sets[0])
  })
})

describe('units', () => {
  it('runs in lb on the lb step, and puts right a TM an older app left in kg', () => {
    const p = nextPrescription({ unit: 'lb', workouts: [] } as never, { ...W531, inc: 5, tm: 100, tmU: 'kg' })
    expect(p).toMatchObject({ tm: 220.5, rowWeights: [145, 165, 185] })
  })

  it('an exercise in its own unit builds on that unit’s grid and stores back in the profile’s', () => {
    const BENCH = '0025'
    const tm = 102.0582   // 225 lb, stored in kg
    const routine = { id: 'A', name: 'A', ex: [{ id: BENCH, sets: 3, reps: 5, inc: 2.5, prog: 'wendler', tm, tmU: 'kg' }] }
    const S = { unit: 'kg', exUnit: { [BENCH]: { unit: 'lb', _ts: 1 } }, exWeights: {}, routines: [routine], workouts: [] }
    const [e] = buildSessionEntries(S, routine)
    const work = e.sets.filter((x: { phase?: string; warmup?: boolean }) => !isWarmupRow(x as never))
    // 65, 75 and 85 % of 225 lb on the 5 lb step: 145, 170, 190 lb, kept in kg to four places.
    expect(work.map((x: { w: number }) => Math.round(x.w / 0.45359237))).toEqual([145, 170, 190])
    expect(e.target.tm).toBe(tm)
    expect(e.target.tmU).toBe('kg')
    expect(e.target.rowWeights.map((w: number) => Math.round(w / 0.45359237))).toEqual([145, 170, 190])
  })
})
