// The RPE ceiling (issue #120, cfg.maxRpe): a planned increase waits while the last session had a
// work set rated above the cap. It only ever holds; misses, stalls and deloads stay the policy's.
import { describe, it, expect } from 'vitest'
import { nextPrescription, readSession, maxRpeOf } from './progression.js'
import { EXDB, isAssisted } from './exercises.js'

const LIFT = EXDB.find(e => e.eq === 'barbell' && e.bp !== 'cardio' && !isAssisted(e.id)).id
const BW = EXDB.find(e => e.eq === 'body weight' && e.bp !== 'cardio' && !isAssisted(e.id)).id

// One logged session: rows of { w, r, ...effort }, all done.
const one = (id, target, rows, extra = {}) => ({
  unit: 'kg',
  workouts: [{ d: '2026-01-01', entries: [{ id, target, sets: rows.map(s => ({ done: true, ...s })) }] }],
  ...extra
})
const at = (w, r, n, effort = {}) => Array.from({ length: n }, () => ({ w, r, ...effort }))
const capped = (S, cfg) => nextPrescription(S, cfg, null, { today: '2026-01-03' })

describe('maxRpeOf', () => {
  it('is off when absent or out of range, and lands on half steps', () => {
    expect(maxRpeOf({})).toBe(null)
    expect(maxRpeOf({ maxRpe: 5 })).toBe(null)
    expect(maxRpeOf({ maxRpe: 10 })).toBe(null)
    expect(maxRpeOf({ maxRpe: 'x' })).toBe(null)
    expect(maxRpeOf({ maxRpe: 8 })).toBe(8)
    expect(maxRpeOf({ maxRpe: 8.4 })).toBe(8.5)
    expect(maxRpeOf({ maxRpe: 7 })).toBe(7)
    expect(maxRpeOf({ maxRpe: 9.5 })).toBe(9.5)
  })
})

describe('readSession effort', () => {
  it('reads the hardest rated work set, RIR and RPE alike, failure as 10', () => {
    const t = { sets: 3, reps: 5 }
    expect(readSession({ id: LIFT, target: t, sets: [{ w: 60, r: 5, done: true, rpe: 8 }, { w: 60, r: 5, done: true, rir: 1 }, { w: 60, r: 5, done: true }] }).topRpe).toBe(9)
    expect(readSession({ id: LIFT, target: t, sets: [{ w: 60, r: 5, done: true }, { w: 60, r: 5, done: true }, { w: 60, r: 5, done: true, failure: true }] }).topRpe).toBe(10)
    expect('topRpe' in readSession({ id: LIFT, target: t, sets: at(60, 5, 3) })).toBe(false)
  })
  it('ignores warm-ups and sets past the plan', () => {
    const s = readSession({ id: LIFT, target: { sets: 2, reps: 5 }, sets: [{ w: 40, r: 5, done: true, warmup: true, rpe: 10 }, { w: 60, r: 5, done: true, rpe: 7 }, { w: 60, r: 5, done: true, rpe: 7 }, { w: 60, r: 8, done: true, rpe: 10 }] })
    expect(s.topRpe).toBe(7)
  })
})

describe('RPE ceiling', () => {
  const T = { sets: 3, reps: 5, weight: 100 }
  const lin = { id: LIFT, sets: 3, reps: 5, weight: 100, prog: 'linear' }

  it('changes nothing without a cap', () => {
    const S = one(LIFT, T, at(100, 5, 3, { rpe: 10 }))
    expect(capped(S, lin)).toEqual(nextPrescription(S, lin))
    expect(capped(S, lin).kind).toBe('up')
  })

  it('linear: holds the weight when a set went above the cap', () => {
    const p = capped(one(LIFT, T, [...at(100, 5, 2, { rpe: 8 }), { w: 100, r: 5, rpe: 9.5 }]), { ...lin, maxRpe: 9 })
    expect(p).toMatchObject({ kind: 'hold', weight: 100, reps: 5, rpeCap: { rpe: 9.5, cap: 9 } })
    expect(p.why).toEqual(['Last time a set was RPE {0}, above your cap of {1}. Same target again.', 9.5, 9])
  })

  it('a set right at the cap does not block', () => {
    expect(capped(one(LIFT, T, at(100, 5, 3, { rpe: 9 })), { ...lin, maxRpe: 9 }).kind).toBe('up')
  })

  it('unrated sets never block', () => {
    expect(capped(one(LIFT, T, at(100, 5, 3)), { ...lin, maxRpe: 7 }).kind).toBe('up')
  })

  it('a set taken to failure with no rating counts as RPE 10', () => {
    const p = capped(one(LIFT, T, [...at(100, 5, 2), { w: 100, r: 5, failure: true }]), { ...lin, maxRpe: 9.5 })
    expect(p).toMatchObject({ kind: 'hold', weight: 100, rpeCap: { rpe: 10, cap: 9.5 } })
  })

  it('reads RIR logs the same way (RIR 1 is RPE 9)', () => {
    const S = one(LIFT, T, at(100, 5, 3, { rir: 1 }), { effort: 'rir' })
    expect(capped(S, { ...lin, maxRpe: 8.5 })).toMatchObject({ kind: 'hold', why: ['Last time a set was RIR {0}, under your limit of {1}. Same target again.', 1, 1.5] })
    expect(capped(S, { ...lin, maxRpe: 9 }).kind).toBe('up')
  })

  it('never deloads, and leaves a miss to the policy', () => {
    const miss = one(LIFT, T, [...at(100, 5, 2, { rpe: 10 }), { w: 100, r: 3, rpe: 10 }])
    expect(capped(miss, { ...lin, maxRpe: 8 })).toEqual(nextPrescription(miss, lin))
  })

  it('greyskull: holds the jump', () => {
    const p = capped(one(LIFT, T, [...at(100, 5, 2, { rpe: 8 }), { w: 100, r: 10, rpe: 10 }]), { ...lin, prog: 'greyskull', maxRpe: 9 })
    expect(p).toMatchObject({ kind: 'hold', weight: 100 })
  })

  it('double: holds the reps it would have added', () => {
    const cfg = { id: LIFT, sets: 3, reps: 10, repsMin: 6, weight: 60, prog: 'double', maxRpe: 8 }
    const S = one(LIFT, { sets: 3, reps: 8, repsMin: 6, weight: 60 }, at(60, 8, 3, { rpe: 9 }))
    expect(nextPrescription(S, { ...cfg, maxRpe: undefined }).reps).toBe(9)
    expect(capped(S, cfg)).toMatchObject({ kind: 'hold', weight: 60, reps: 8 })
  })

  it('double: holds the weight at the top of the range', () => {
    const cfg = { id: LIFT, sets: 3, reps: 10, repsMin: 6, weight: 60, prog: 'double', maxRpe: 8 }
    const p = capped(one(LIFT, { sets: 3, reps: 10, repsMin: 6, weight: 60 }, at(60, 10, 3, { rpe: 9 })), cfg)
    expect(p).toMatchObject({ kind: 'hold', weight: 60, reps: 10 })
  })

  it('steady: holds the reps', () => {
    const cfg = { id: LIFT, sets: 3, reps: 10, repsMin: 6, weight: 60, prog: 'steady', maxRpe: 8 }
    const p = capped(one(LIFT, { sets: 3, reps: 7, repsMin: 6, weight: 60 }, at(60, 7, 3, { rpe: 9 })), cfg)
    expect(p).toMatchObject({ kind: 'hold', weight: 60, reps: 7 })
  })

  it('triple: holds the per-set aims and the set count', () => {
    const cfg = { id: LIFT, sets: 3, setsMax: 5, reps: 12, repsMin: 8, weight: 50, prog: 'triple', maxRpe: 8 }
    const target = { sets: 3, reps: 8, repsMin: 8, weight: 50, rowReps: [8, 8, 8] }
    const S = one(LIFT, target, at(50, 8, 3, { rpe: 9 }))
    expect(nextPrescription(S, { ...cfg, maxRpe: undefined }).rowReps).toEqual([9, 9, 9])
    expect(capped(S, cfg)).toMatchObject({ kind: 'hold', weight: 50, reps: 8, rowReps: [8, 8, 8], sets: 3 })
  })

  it('density: holds the rest', () => {
    const cfg = { id: LIFT, sets: 3, reps: 5, weight: 60, restSec: 120, prog: 'density', maxRpe: 8 }
    const S = one(LIFT, { sets: 3, reps: 5, weight: 60, restSec: 120 }, at(60, 5, 3, { rpe: 9 }))
    expect(nextPrescription(S, { ...cfg, maxRpe: undefined }).rest).toBe(105)
    expect(capped(S, cfg)).toMatchObject({ kind: 'hold', weight: 60, rest: 120 })
  })

  it('ladder: holds the reps and does not offer the next rung', () => {
    const cfg = { id: BW, sets: 3, reps: 12, repsMin: 5, weight: 0, prog: 'ladder', maxRpe: 8 }
    const S = one(BW, { sets: 3, reps: 8 }, at(0, 8, 3, { rpe: 9 }))
    expect(nextPrescription(S, { ...cfg, maxRpe: undefined })).toMatchObject({ kind: 'up', reps: 9 })
    const p = capped(S, cfg)
    expect(p).toMatchObject({ kind: 'hold', reps: 8 })
    expect(p.next).toBeUndefined()
  })

  it('bodyweight: holds the rep goal', () => {
    const cfg = { id: BW, sets: 3, reps: 10, weight: 0, prog: 'linear', maxRpe: 8 }
    const S = one(BW, { sets: 3, reps: 10 }, at(0, 10, 3, { rpe: 9 }))
    expect(nextPrescription(S, { ...cfg, maxRpe: undefined }).reps).toBe(11)
    expect(capped(S, cfg)).toMatchObject({ kind: 'hold', weight: 0, reps: 10 })
  })

  it('timed holds: keeps the seconds', () => {
    const HOLD = EXDB.find(e => e.eq === 'body weight' && e.bp !== 'cardio' && !isAssisted(e.id)).id
    const cfg = { id: HOLD, mode: 'time', sets: 3, sec: 30, prog: 'time', maxRpe: 8 }
    const S = { unit: 'kg', workouts: [{ d: '2026-01-01', entries: [{ id: HOLD, target: { mode: 'time', sets: 3, sec: 30 }, sets: [30, 30, 30].map(sec => ({ sec, done: true, rpe: 9 })) }] }] }
    expect(nextPrescription(S, { ...cfg, maxRpe: undefined }).sec).toBe(35)
    expect(capped(S, cfg)).toMatchObject({ kind: 'hold', sec: 30 })
  })
})
