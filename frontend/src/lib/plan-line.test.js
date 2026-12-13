// QA 1.4.7: a training-max rule's plan line reads the rule's own numbers ("3 × 5+ · TM 100 kg"),
// not the slot's leftover sets × reps, and the workout's plan line carries the TM and the failure
// mark the routine row has. Every other rule's line stays byte for byte what it was.
import { describe, it, expect } from 'vitest'
import { exLine, setsRepsOf, entryPlan } from './history.ts'
import { tmWeekFor, tmAtFor } from './progression.ts'
import { planPrintHTML } from './plan-share.js'
import { wendlerWeekNext } from './training-max.ts'
import { backoffPctAt, backoffWeights } from './backoff.js'

// Slots under every rule but the training-max ones: their lines must not move.
const base = { id: '0025', sets: 3, reps: 8, weight: 60 }
const FIXTURES = [
  base,
  { ...base, prog: 'linear' },
  { ...base, prog: 'greyskull', lastToFailure: true },
  { ...base, prog: 'double', repsMin: 8, reps: 12 },
  { ...base, prog: 'steady', repsMin: 6, reps: 10, failureSets: 'all' },
  { ...base, prog: 'triple', setsMax: 5, repsMin: 8, reps: 12 },
  { ...base, prog: 'undulating' },
  { ...base, prog: 'density', failureSets: [1, 3] },
  { ...base, prog: 'ladder' },
  { ...base, prog: 'off', weight: 0 },
  { ...base, backoff: true, backoffPct: 85, backoffReps: 10 },
  { ...base, pyramid: [12, 8, 6, 'max', 12], pyramidWeight: [40, 50, 60, 0, 40] },
  { ...base, side: true, reps: 16 },
  { ...base, prog: 'wendler' },
  { ...base, prog: 'accumulation', tm: 0 },
  { ...base, prog: 'linear', tm: 100 },
  { id: '0463', mode: 'time', sets: 3, sec: 45, failureSets: [3] },
  { id: '0463', mode: 'time', sets: 3, sec: 45, prog: 'time', side: true },
  { id: '0025', mode: 'distance', sets: 2, m: 40, weight: 32 },
  { id: '0025', mode: 'cardio', sets: 1, min: 20, speed: 8 },
]

// The % back-off fixture's back-off weight, as the workout builds it (lib/backoff.js).
const PCT85 = backoffPctAt(60, 85, 2.5)
// What exLine and setsRepsOf said for FIXTURES before the TM rules read their own numbers.
const BEFORE = [
  ['3 × 8 · 60 kg', '3 × 8'], ['3 × 8 · 60 kg', '3 × 8'], ['3 × 8(+) · 60 kg', '3 × 8'], ['3 × 8–12 · 60 kg', '3 × 8–12'],
  ['3 × 6–10+ · 60 kg', '3 × 6–10'], ['3–5 × 8–12 · 60 kg', '3–5 × 8–12'], ['3 × 8 · 60 kg', '3 × 8'], ['3 × 8(+) · 60 kg', '3 × 8'],
  ['3 × 8 · 60 kg', '3 × 8'], ['3 × 8', '3 × 8'], [`1 × 8 + 2 × 10 · 60 → ${PCT85} → ${PCT85} kg`, '3 × 8'],
  ['12 · 8 · 6 · Max · 12 · 40 → 50 → 60 → – → 40 kg', '12 · 8 · 6 · Max · 12'], ['3 × 16 · 60 kg · 8/side', '3 × 16'],
  ['3 × 8 · 60 kg', '3 × 8'], ['3 × 8 · 60 kg', '3 × 8'], ['3 × 8 · 60 kg', '3 × 8'], ['3 × 0:45(+)', '3 × 0:45'],
  ['3 × 0:45 · per side', '3 × 0:45'], ['2 × 40 m · 32 kg', '2 × 40 m'], ['1 × 20 min @ 8 km/h', '1 × 20 min'],
]

describe('every other rule keeps its line', () => {
  it('reads the routine row and the plan exactly as before', () => {
    expect(FIXTURES.map(c => [exLine(c, 'kg', 'km/h'), setsRepsOf(c)])).toEqual(BEFORE)
    // A week passed in changes nothing for them either.
    expect(FIXTURES.map(c => exLine(c, 'kg', 'km/h', { wk: 2, ph: 'int' }))).toEqual(BEFORE.map(b => b[0]))
  })
  it('gives the workout the plan line setsRepsOf gave it when there is no failure plan or TM', () => {
    for (const c of FIXTURES) {
      const mode = c.mode || 'reps'
      if (mode === 'cardio' || c.failureSets || c.lastToFailure || c.pyramid) continue
      const planned = { sets: c.sets, reps: c.reps, repsMin: c.repsMin, setsMax: c.setsMax, sec: c.sec, m: c.m, weight: c.weight }
      expect(entryPlan(planned, c, mode, 'kg').text).toBe(setsRepsOf({ ...planned, mode }))
    }
  })
})

describe('the routine row of a training-max rule', () => {
  const slot = { id: '0025', sets: 4, reps: 8, weight: 60, prog: 'wendler', tm: 100, tmU: 'kg' }
  it('5/3/1 reads the week of the cycle, the first one when it is not known', () => {
    expect(exLine(slot, 'kg')).toBe('3 × 5+ · TM 100 kg')
    expect(exLine(slot, 'kg', null, { wk: 1 })).toBe('3 × 3+ · TM 100 kg')
    expect(exLine(slot, 'kg', null, { wk: 2 })).toBe('5 · 3 · 1+ · TM 100 kg')
    expect(exLine(slot, 'kg', null, { wk: 3 })).toBe('3 × 5 · TM 100 kg')
    expect(exLine(slot, 'kg', null, { wk: 9 })).toBe('3 × 5+ · TM 100 kg')
  })
  it('a per-side 5/3/1 splits its own reps', () => {
    expect(exLine({ ...slot, id: '0334', side: true }, 'kg')).toBe('3 × 10+ · TM 100 kg · 5/side')
  })
  it('accumulation reads its sets across the rep range, intensification its heavy sets', () => {
    const acc = { ...slot, prog: 'accumulation', repsMin: 8, reps: 12 }
    expect(exLine(acc, 'kg')).toBe('4 × 8–12 · TM 100 kg')
    expect(exLine({ ...acc, lastToFailure: true }, 'kg')).toBe('4 × 8–12(+) · TM 100 kg')
    expect(exLine(acc, 'kg', null, { ph: 'int' })).toBe('3 × 4 · TM 100 kg')
    expect(exLine({ ...acc, intSets: 5, intReps: 3 }, 'kg', null, { ph: 'int' })).toBe('5 × 3 · TM 100 kg')
  })
})

describe('where 5/3/1 stands next session', () => {
  const cfg = { id: '0025', prog: 'wendler', tm: 100 }
  const stamped = (wk, tm = 100) => ({ mode: 'reps', target: { prog: 'wendler', tm, wk }, planned: { tm } })
  it('is week 1 with nothing stamped, else the week after the last, round to week 1 again', () => {
    expect(wendlerWeekNext(cfg, [])).toBe(0)
    expect(wendlerWeekNext(cfg, [stamped(0)])).toBe(1)
    expect(wendlerWeekNext(cfg, [stamped(0), { mode: 'reps', target: { reps: 5 } }])).toBe(1)
    expect(wendlerWeekNext(cfg, [stamped(3)])).toBe(0)
  })
  it('starts over at week 1 when the TM was edited since', () => {
    expect(wendlerWeekNext({ ...cfg, tm: 110 }, [stamped(1)])).toBe(0)
  })
  it('reads it off the history for the routine row', () => {
    const S = { unit: 'kg', routines: [], workouts: [{ id: 'w1', d: '2026-12-01', start: 1, entries: [{ id: '0025', target: { prog: 'wendler', tm: 100, tmU: 'kg', wk: 0, sets: 3, reps: 5 }, planned: { sets: 3, reps: 5, tm: 100 }, sets: [{ w: 65, r: 5, done: true }, { w: 75, r: 5, done: true }, { w: 85, r: 7, done: true }] }] }] }
    expect(tmWeekFor(S, cfg)).toEqual({ wk: 1 })
    expect(tmWeekFor(S, { ...cfg, prog: 'linear' })).toEqual({})
  })
})

describe('the workout plan line', () => {
  it('carries the failure mark the routine row has', () => {
    const planned = { sets: 3, reps: 12, weight: 40 }
    expect(entryPlan(planned, { sets: 3, reps: 12, lastToFailure: true }, 'reps', 'kg').text).toBe('3 × 12(+)')
    expect(entryPlan(planned, { sets: 3, reps: 12, failureSets: 'all' }, 'reps', 'kg').text).toBe('3 × 12+')
    expect(entryPlan({ sets: 3, sec: 45 }, { mode: 'time', sets: 3, sec: 45, failureSets: [3] }, 'time', 'kg').text).toBe('3 × 0:45(+)')
  })
  it('reads a TM rule as its numbers for the week or phase the session was built on', () => {
    const planned = { sets: 4, reps: 8, weight: 60, tm: 100, tmU: 'kg' }
    const today = { prog: 'wendler', sets: 3, reps: 5, tm: 100, tmU: 'kg', wk: 0 }
    expect(entryPlan(planned, today, 'reps', 'kg')).toEqual({ text: '3 × 5+ · TM 100 kg', sets: 3, tm: true })
    expect(entryPlan(planned, { ...today, wk: 1, tm: 102.5 }, 'reps', 'kg').text).toBe('3 × 3+ · TM 102.5 kg')
    const acc = { prog: 'accumulation', sets: 4, reps: 9, tm: 100, tmU: 'kg', ph: 'acc' }
    expect(entryPlan({ ...planned, reps: 12, repsMin: 8 }, acc, 'reps', 'kg').text).toBe('4 × 8–12 · TM 100 kg')
    expect(entryPlan({ ...planned, reps: 12, repsMin: 8 }, { ...acc, sets: 3, reps: 4, ph: 'int' }, 'reps', 'kg')).toEqual({ text: '3 × 4 · TM 100 kg', sets: 3, tm: true })
  })
  it('a session the rule did not stamp (no TM on it) reads as the plan', () => {
    expect(entryPlan({ sets: 4, reps: 8, tm: 100 }, { prog: 'wendler', sets: 4, reps: 8 }, 'reps', 'kg')).toEqual({ text: '4 × 8', sets: 4, tm: false })
  })
})

describe('the routine row of a % back-off', () => {
  // QA 1.4.7 #1: the row and the printout read the step-down weights instead of the % ones.
  const slot = { id: '0025', sets: 3, reps: 5, weight: 100, inc: 5, backoff: true, backoffPct: 85 }
  it('reads the back-off sets at their share of the top set, as the workout builds them', () => {
    const w = backoffPctAt(100, 85, 5)
    expect(exLine(slot, 'kg')).toBe(`3 × 5 · 100 → ${w} → ${w} kg`)
  })
  it('names back-off reps of their own', () => {
    const w = backoffPctAt(100, 85, 5)
    expect(exLine({ ...slot, backoffReps: 8 }, 'kg')).toBe(`1 × 5 + 2 × 8 · 100 → ${w} → ${w} kg`)
  })
  it('a step-down back-off still steps down by the step', () => {
    const { backoffPct: _p, ...step } = slot
    expect(exLine(step, 'kg')).toBe(`3 × 5 · ${backoffWeights(100, 3, 5).join(' → ')} kg`)
  })
})

describe('a training-max rule with an empty Training max', () => {
  // QA 1.4.7 #2: the row and the printout read the slot's leftover "3 × 12", the workout
  // "3 × 5+ · TM 85 kg" on the TM it derives from the best e1RM.
  const S = {
    unit: 'kg', routines: [{ id: 'r1', name: 'A', ex: [{ id: '0025', sets: 3, reps: 12, prog: 'wendler' }] }],
    workouts: [{ id: 'w1', d: '2026-12-01', start: 1, entries: [{ id: '0025', sets: [{ w: 80, r: 5, done: true }] }] }],
  }
  const slot = S.routines[0].ex[0]
  it('reads the TM the workout builds on', () => {
    const at = tmAtFor(S, slot, S.routines[0])
    expect(at.tm).toBeGreaterThan(0)
    expect(at).toMatchObject({ wk: 0, tmU: 'kg' })
    expect(exLine(slot, 'kg', null, at)).toBe(`3 × 5+ · TM ${at.tm} kg`)
    expect(exLine({ ...slot, prog: 'accumulation', repsMin: 8 }, 'kg', null, tmAtFor(S, { ...slot, prog: 'accumulation', repsMin: 8 }))).toBe(`3 × 8–12 · TM ${at.tm} kg`)
  })
  it('the printout reads the same line', () => {
    const html = planPrintHTML(S, '', { routineId: 'r1' })
    expect(html).toContain(`3 × 5+ · TM ${tmAtFor(S, slot).tm} kg`)
  })
  it('with nothing to derive a TM from, the line is the plan as before', () => {
    const bare = { ...S, workouts: [] }
    expect(tmAtFor(bare, slot)).toEqual({ wk: 0 })
    expect(exLine(slot, 'kg', null, tmAtFor(bare, slot))).toBe('3 × 12')
  })
})
