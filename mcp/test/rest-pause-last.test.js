// Rest-pause on the last set only (1.4.8): get_routine says how the sets are done, and
// update_routine keeps the plan, takes warm-ups for it and still refuses them for a whole rest-pause.
import { describe, test, expect, beforeEach } from 'vitest'
import { buildDemoState } from '../../frontend/src/lib/demoSeed.js'
import { _seedStateForTests } from '../src/state.js'
import { TOOLS } from '../src/tools.js'
import { updateRoutine } from '../../frontend/src/lib/routine-write.ts'

const byName = Object.fromEntries(TOOLS.map(t => [t.name, t.handler]))
const call = (name, params = {}) => byName[name](params)
const BENCH = '0025'
let S

beforeEach(() => {
  S = buildDemoState()
  S.unit = 'kg'
  S.routines.push({ id: 'rp', name: 'RP', ex: [
    { id: BENCH, mode: 'reps', sets: 3, reps: 8, weight: 60, intensifier: { type: 'restpause', totalReps: 6, restSec: 15, on: 'last' } },
    { id: BENCH, mode: 'reps', sets: 1, reps: 8, weight: 60, intensifier: { type: 'restpause', totalReps: 6, restSec: 15 } },
    { id: BENCH, mode: 'reps', sets: 3, reps: 8, weight: 60, intensifier: { type: 'dropset', count: 2, pct: 20, on: 'last' } },
    { id: BENCH, mode: 'reps', sets: 3, reps: 8, weight: 60 },
  ] })
  _seedStateForTests(S)
})

describe('get_routine', () => {
  test('set_type names the intensifier and last_set_only', () => {
    const ex = call('get_routine', { routine_id: 'rp' }).exercises
    expect(ex[0].set_type).toEqual({ type: 'rest_pause', extra_reps: 6, rest_sec: 15, last_set_only: true })
    expect(ex[1].set_type).toEqual({ type: 'rest_pause', extra_reps: 6, rest_sec: 15 })
    expect(ex[2].set_type).toEqual({ type: 'drop_set', drops: 2, drop_percent: 20, last_set_only: true })
    expect(ex[3].set_type).toBeUndefined()
  })
})

describe('update_routine', () => {
  test('an edit keeps on: last; warm-ups go on the mixed slot, not on a whole rest-pause', () => {
    const r = updateRoutine(S, 'rp', { exercises: [
      { exercise: BENCH, reps: 10, warmups: 'auto' },
      { exercise: BENCH, warmups: 'auto' },
      { exercise: BENCH },
      { exercise: BENCH },
    ] })
    expect(r.problems?.map(p => p.field)).toEqual(['exercises[1].warmups'])
    const ok = updateRoutine(S, 'rp', { exercises: [{ exercise: BENCH, reps: 10, warmups: 'auto' }, { exercise: BENCH }, { exercise: BENCH }, { exercise: BENCH }] })
    expect(ok.problems).toBeUndefined()
    expect(ok.routine.ex[0]).toMatchObject({ reps: 10, warmup: 'auto', intensifier: { type: 'restpause', on: 'last' } })
  })
})
