// Hold each rep (rehab feedback, 1.4.7): "3 sets of 10, hold each rep 5 s". The model, the lines
// that read it, and every way a plan or a workout leaves the app and comes back with it.
import { describe, it, expect } from 'vitest'
import { cleanRepHold, repHoldOf, repHoldSteps, REP_HOLD_MAX, REP_HOLD_BACK } from './rep-hold.ts'
import { stepAt } from './tempo.js'
import { exLine, setLabel, entryPlan, setsRepsOf } from './history.ts'
import { EDITOR_KEYS, mergeSlotEdit } from './slot-edit.ts'
import { buildPlanBundle, parsePlan } from './plan-share.js'
import { workoutsCSV, WORKOUT_COLUMNS } from './export-csv.js'
import { parseCSV, parseWorkoutCSV } from './import-csv.js'
import { fullWorkoutSets } from './share-full.ts'
import { mergeStates } from './sync-merge.ts'
import { createRoutine, updateRoutine } from './routine-write.ts'

const plain = s => String(s).replace(/[⁦-⁩‎‏]/g, '')
const BRIDGE = '0025'   // any rep exercise does; the catalogue's bench press keeps the ids short

describe('the model', () => {
  it('cleans a hold to whole seconds, 0 for none, capped', () => {
    expect([5, '8', 4.6, 0, -3, null, undefined, '', 'abc', true, 999].map(cleanRepHold)).toEqual([5, 8, 5, 0, 0, 0, 0, 0, 0, 0, REP_HOLD_MAX])
  })
  it('reads the set’s own hold first, else the exercise’s', () => {
    expect(repHoldOf({ repHold: 5 })).toBe(5)
    expect(repHoldOf({ repHold: 5 }, { repHold: 10 })).toBe(10)
    expect(repHoldOf({ repHold: 5 }, {})).toBe(5)
    expect(repHoldOf(null, null)).toBe(0)
  })
  it('scripts the guide: a hold per rep, back to rest between, nothing after the last', () => {
    const steps = repHoldSteps(5, 3)
    expect(steps.map(s => [s.rep, s.phase, s.at, s.sec])).toEqual([
      [1, 'hold', 0, 5], [1, 'back', 5, REP_HOLD_BACK], [2, 'hold', 8, 5], [2, 'back', 13, REP_HOLD_BACK], [3, 'hold', 16, 5],
    ])
    // The tempo guide's clock reads the same steps.
    expect(stepAt(steps, 6)).toMatchObject({ done: false, step: { rep: 1, phase: 'back' } })
    expect(stepAt(steps, 21)).toEqual({ done: true })
    expect(repHoldSteps(0, 10)).toEqual([])
    expect(repHoldSteps(5, 0)).toEqual([])
    expect(repHoldSteps(5, 500).filter(s => s.phase === 'hold')).toHaveLength(50)
  })
})

describe('the lines', () => {
  it('the routine row says it last, and only on a rep exercise', () => {
    expect(exLine({ id: BRIDGE, sets: 3, reps: 10, bodyweight: true, repHold: 5 }, 'kg')).toBe('3 × 10 · hold 5 s')
    expect(exLine({ id: BRIDGE, sets: 3, reps: 10, weight: 20, repHold: 5 }, 'kg')).toBe('3 × 10 · 20 kg · hold 5 s')
    expect(exLine({ id: BRIDGE, sets: 3, reps: 16, side: true, bodyweight: true, repHold: 3 }, 'kg')).toBe('3 × 16 · 8/side · hold 3 s')
    // A hold left over on a timed slot means nothing there.
    expect(exLine({ id: BRIDGE, mode: 'time', sets: 3, sec: 30, repHold: 5 }, 'kg')).toBe('3 × 0:30')
  })
  it('a line without a hold is exactly what it was', () => {
    const slot = { id: BRIDGE, sets: 3, reps: 8, weight: 60 }
    expect(exLine(slot, 'kg')).toBe('3 × 8 · 60 kg')
    expect(exLine({ ...slot, repHold: 0 }, 'kg')).toBe('3 × 8 · 60 kg')
    // The workout's plan line and the sets × reps line do not take it: the workout has its own tag.
    expect(setsRepsOf({ ...slot, repHold: 5 })).toBe('3 × 8')
    expect(entryPlan({ sets: 3, reps: 8 }, { ...slot, repHold: 5 }, 'reps', 'kg').text).toBe('3 × 8')
  })
  it('a logged set says it was held, bodyweight, banded, per side and weighted', () => {
    const cfg = { id: BRIDGE, mode: 'reps', repHold: 5 }
    expect(plain(setLabel(BRIDGE, { r: 10, done: true }, { ...cfg, bodyweight: true }))).toBe('10 · hold 5 s')
    expect(plain(setLabel(BRIDGE, { w: 20, r: 10, done: true }, cfg))).toBe('20×10 · hold 5 s')
    expect(plain(setLabel(BRIDGE, { r: 15, bands: ['r'], done: true }, { ...cfg, bodyweight: true }))).toMatch(/^15 × .+ · hold 5 s$/)
    const side = { w: 0, r: 8, done: true }
    expect(plain(setLabel(BRIDGE, { r: 16, done: true, sides: { L: side, R: side } }, { ...cfg, bodyweight: true, side: true }))).toBe('L 8 · R 8 · hold 5 s')
    // Its own hold wins (a CSV import), a warm-up is not held, and no hold reads as before.
    expect(plain(setLabel(BRIDGE, { w: 20, r: 10, repHold: 8 }, cfg))).toBe('20×10 · hold 8 s')
    expect(plain(setLabel(BRIDGE, { w: 10, r: 10, phase: 'warmup' }, cfg))).toBe('10×10')
    expect(plain(setLabel(BRIDGE, { w: 20, r: 10 }, { id: BRIDGE, mode: 'reps' }))).toBe('20×10')
  })
})

describe('the exercise sheet’s save over an older slot', () => {
  it('is a field the sheet manages, so clearing it there clears it', () => {
    expect(EDITOR_KEYS).toContain('repHold')
    expect(mergeSlotEdit({ id: BRIDGE, sets: 3, reps: 10, repHold: 5 }, { sets: 3, reps: 10 })).toEqual({ id: BRIDGE, sets: 3, reps: 10 })
    expect(mergeSlotEdit({ id: BRIDGE, sets: 3, reps: 10 }, { sets: 3, reps: 10, repHold: 6 })).toMatchObject({ repHold: 6 })
  })
  it('an older sheet that does not know it keeps it (an unknown field rides along)', () => {
    const older = EDITOR_KEYS.filter(k => k !== 'repHold')
    expect(mergeSlotEdit({ id: BRIDGE, sets: 3, reps: 10, repHold: 5 }, { sets: 4, reps: 10 }, older)).toEqual({ id: BRIDGE, sets: 4, reps: 10, repHold: 5 })
  })
})

describe('in a shared plan', () => {
  const plan = ex => ({ unit: 'kg', week: {}, customEx: [], routines: [{ id: 'r1', name: 'Knee rehab', ex: [{ id: BRIDGE, mode: 'reps', sets: 3, reps: 10, bodyweight: true, ...ex }] }] })
  it('travels with the exercise and comes back', () => {
    const bundle = buildPlanBundle(plan({ repHold: 5 }), 'P')
    expect(bundle.routines[0].ex[0].repHold).toBe(5)
    expect(parsePlan(JSON.stringify(bundle)).routines[0].ex[0].repHold).toBe(5)
  })
  it('a plan without one stays without, and junk arrives as nothing', () => {
    expect(buildPlanBundle(plan({}), 'P').routines[0].ex[0]).not.toHaveProperty('repHold')
    const bundle = buildPlanBundle(plan({}), 'P')
    bundle.routines[0].ex[0].repHold = '<script>'
    expect(parsePlan(JSON.stringify(bundle)).routines[0].ex[0]).not.toHaveProperty('repHold')
    bundle.routines[0].ex[0].repHold = 9999
    expect(parsePlan(JSON.stringify(bundle)).routines[0].ex[0].repHold).toBe(REP_HOLD_MAX)
  })
})

describe('in the CSV', () => {
  const workout = {
    id: 'w1', d: '2026-11-02', start: 1, entries: [{
      id: BRIDGE, target: { mode: 'reps', sets: 2, reps: 10, repHold: 5 },
      sets: [{ w: 10, r: 10, done: true, phase: 'warmup' }, { w: 20, r: 10, done: true }, { w: 20, r: 8, done: true, repHold: 8 }],
    }],
  }
  it('writes the hold each set was done with and reads it back onto the set', () => {
    const text = workoutsCSV({ unit: 'kg', workouts: [workout] })
    const rows = parseCSV(text.replace(/^﻿/, ''))
    const col = rows[0].indexOf('rep_hold_sec')
    expect(col).toBe(WORKOUT_COLUMNS.indexOf('rep_hold_sec'))
    expect(rows.slice(1).map(r => r[col])).toEqual(['', '5', '8'])
    const back = parseWorkoutCSV(text, { unit: 'kg' }).workouts[0].entries[0].sets
    expect(back.map(s => s.repHold)).toEqual([undefined, 5, 8])
    expect(plain(setLabel(BRIDGE, back[1], null))).toBe('20×10 · hold 5 s')
  })
})

describe('in the All sets picture and the history', () => {
  it('each held set says so; the history keeps the hold the session was done with', () => {
    const w = { id: 'w', d: '2026-12-03', start: 0, end: 1, entries: [{ id: BRIDGE, target: { mode: 'reps', bodyweight: true, repHold: 5 }, sets: [{ r: 10, done: true }, { r: 10, done: true }] }] }
    const g = fullWorkoutSets(w, { unit: 'kg', nameOf: () => 'Glute bridge' })
    expect(g[0].exercises[0].sets.map(s => plain(s.text))).toEqual(['10 · hold 5 s', '10 · hold 5 s'])
  })
})

describe('in a sync', () => {
  it('a routine’s hold set on one device is kept by the merge', () => {
    const base = { _ts: 1, routines: [{ id: 'r1', name: 'Rehab', ex: [{ id: BRIDGE, sets: 3, reps: 10 }] }], workouts: [] }
    const mine = { ...base, _ts: 3, routines: [{ id: 'r1', name: 'Rehab', _ts: 3, ex: [{ id: BRIDGE, sets: 3, reps: 10, repHold: 5 }] }] }
    const theirs = { ...base, _ts: 2, workouts: [{ id: 'w9', d: '2026-11-01', entries: [] }] }
    expect(mergeStates(mine, theirs).routines[0].ex[0].repHold).toBe(5)
  })
})

describe('written by the MCP routine tools (routine-write)', () => {
  const S = () => ({ unit: 'kg', routines: [{ id: 'r1', name: 'Rehab', ex: [{ id: BRIDGE, mode: 'reps', sets: 3, reps: 10, repHold: 5 }] }], week: {} })
  it('hold_sec sets it, 0 takes it away, and leaving it out keeps it', () => {
    expect(createRoutine(S(), { name: 'New', exercises: [{ exercise: BRIDGE, sets: 3, reps: 10, hold_sec: 6 }] }).routine.ex[0].repHold).toBe(6)
    expect(updateRoutine(S(), 'r1', { exercises: [{ exercise: BRIDGE, hold_sec: 0 }] }).routine.ex[0]).not.toHaveProperty('repHold')
    expect(updateRoutine(S(), 'r1', { exercises: [{ exercise: BRIDGE, reps: 12 }] }).routine.ex[0].repHold).toBe(5)
  })
  it('refuses a hold on a timed exercise or out of range', () => {
    expect(createRoutine(S(), { name: 'X', exercises: [{ exercise: 'plank', seconds: 30, hold_sec: 5 }] }).problems.map(p => p.field)).toContain('exercises[0].hold_sec')
    expect(createRoutine(S(), { name: 'X', exercises: [{ exercise: BRIDGE, hold_sec: 999 }] }).problems.map(p => p.field)).toContain('exercises[0].hold_sec')
  })
})
