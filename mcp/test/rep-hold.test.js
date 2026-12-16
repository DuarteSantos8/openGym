// Hold each rep (rehab feedback, 1.4.7): get_routine reads it as hold_sec and in the summary,
// get_workout's set labels say it, and the routine write tools take it.
import { describe, test, expect, beforeEach } from 'vitest'
import { z } from 'zod'
import { buildDemoState } from '../../frontend/src/lib/demoSeed.js'
import { _seedStateForTests } from '../src/state.js'
import { TOOLS } from '../src/tools.js'
import { createRoutineTool, updateRoutineTool } from '../src/routine-tools.js'

const byName = Object.fromEntries(TOOLS.map(t => [t.name, t.handler]))
const call = (name, params = {}) => byName[name](params)
const plain = s => String(s).replace(/[⁦-⁩‎‏]/g, '')
const PUSHUP = '0662'
let S

beforeEach(() => {
  S = buildDemoState()
  S.unit = 'kg'
  S.routines.push({ id: 'rehab', name: 'Rehab', ex: [
    { id: PUSHUP, mode: 'reps', sets: 3, reps: 10, bodyweight: true, repHold: 5 },
    { id: PUSHUP, mode: 'reps', sets: 2, reps: 8, bodyweight: true },
  ] })
  S.workouts.unshift({ id: 'w-rehab', d: '2026-07-25', name: 'Rehab', start: 1000, end: 2000, vol: 0, prs: [], entries: [
    { id: PUSHUP, target: { mode: 'reps', sets: 2, reps: 10, bodyweight: true, repHold: 5 }, sets: [{ r: 10, done: true }, { r: 9, done: true }] },
  ] })
  _seedStateForTests(S)
})

describe('reading it', () => {
  test('get_routine gives hold_sec and says it in the summary, and nothing on a slot without', () => {
    const r = call('get_routine', { routine_id: 'rehab' })
    expect(r.exercises[0]).toMatchObject({ hold_sec: 5, summary: '3 × 10 · hold 5 s' })
    expect(r.exercises[1].hold_sec).toBeUndefined()
    expect(r.exercises[1].summary).toBe('2 × 8')
  })
  test('get_workout labels each held set', () => {
    const w = call('get_workout', { workout_id: 'w-rehab' })
    expect(w.entries[0].sets.map(s => plain(s.label))).toEqual(['10 · hold 5 s', '9 · hold 5 s'])
  })
})

describe('writing it', () => {
  test('create_routine and update_routine accept hold_sec, in whole seconds within range', () => {
    const exercises = [{ exercise: 'push up', sets: 3, reps: 10, hold_sec: 5 }]
    expect(z.object(createRoutineTool.schema).parse({ name: 'Rehab', exercises })).toMatchObject({ exercises })
    expect(z.object(updateRoutineTool.schema).parse({ routine_id: 'r1', exercises })).toMatchObject({ exercises })
    expect(z.object(createRoutineTool.schema).safeParse({ name: 'X', exercises: [{ exercise: 'push up', hold_sec: 2.5 }] }).success).toBe(false)
    expect(z.object(createRoutineTool.schema).safeParse({ name: 'X', exercises: [{ exercise: 'push up', hold_sec: 500 }] }).success).toBe(false)
  })
})
