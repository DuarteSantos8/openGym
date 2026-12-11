import { describe, expect, it } from 'vitest'
import { opensNext, stakesFor } from './voice-next.js'
import { plannedOf } from './progression.js'

// A made-up lifter: bench (catalogue 0025) in a Push routine, one saved session behind the live workout.
const BENCH = '0025'
const NOW = Date.parse('2026-09-07T18:50:00')
const linear = { id: BENCH, sets: 3, reps: 8, weight: 80, prog: 'linear', restSec: 150 }
const range = { id: BENCH, sets: 3, reps: 12, repsMin: 10, weight: 15, inc: 1, prog: 'double', restSec: 60 }

// The saved session the live one was built from: every set at `w` for `r` reps.
const past = (cfg, w, r) => ({
  d: '2026-08-31', start: NOW - 7 * 864e5, end: NOW - 7 * 864e5 + 3e6, routineIds: ['push'], prs: [],
  entries: [{ id: BENCH, rid: 'push', target: { ...cfg, weight: w }, planned: plannedOf(cfg), sets: Array.from({ length: cfg.sets }, (_, j) => ({ w, r, done: true, at: NOW - 7 * 864e5 + j * 6e4 })) }]
})
// The live workout: today's rows at `w`, the first `reps.length` done at those reps, the rest open.
const live = (cfg, w, reps, extra = {}) => ({
  id: 'a1', d: '2026-09-07', start: NOW - 3e6, routineIds: ['push'],
  entries: [{ id: BENCH, rid: 'push', target: { ...cfg, weight: w }, planned: plannedOf(cfg), ...extra, sets: Array.from({ length: cfg.sets }, (_, j) => ({ w, r: cfg.reps, done: j < reps.length, ...(j < reps.length ? { r: reps[j], at: NOW - 2e6 + j * 6e4 } : {}) })) }]
})
const state = (cfg, last, active) => ({ unit: 'kg', routines: [{ id: 'push', name: 'Push', ex: [cfg] }], workouts: [past(cfg, ...last)], active })

describe('what an exercise opens at next time (voice-next)', () => {
  it('linear: up by the step after every set hit', () => {
    const S = state(linear, [77.5, 8], live(linear, 80, [8, 8, 8]))
    expect(opensNext(S, 0, NOW)).toMatchObject({ kind: 'up', weight: 82.5, up: true })
  })

  it('linear: holds after a short set', () => {
    const S = state(linear, [77.5, 8], live(linear, 80, [8, 8, 6]))
    expect(opensNext(S, 0, NOW)).toMatchObject({ kind: 'hold', weight: 80, up: false })
  })

  it('counts the done work sets only: an open set is not read as done', () => {
    const S = state(linear, [77.5, 8], live(linear, 80, [8, 8]))
    expect(opensNext(S, 0, NOW)?.up).not.toBe(true)
    expect(opensNext(S, 0, NOW, { i: 2, r: 8 })).toMatchObject({ kind: 'up', weight: 82.5 })
  })

  it('double progression: holds inside the range, goes up at the top', () => {
    const inside = state(range, [14, 12], live(range, 15, [11, 11, 11]))
    expect(opensNext(inside, 0, NOW)).toMatchObject({ kind: 'hold', weight: 15, up: false })
    const top = state(range, [14, 12], live(range, 15, [12, 12, 12]))
    expect(opensNext(top, 0, NOW)).toMatchObject({ kind: 'up', weight: 16, up: true })
  })

  it('stakes: the weight only when a hit moves it and one rep fewer does not', () => {
    const S = state(linear, [77.5, 8], live(linear, 80, [8, 8]))
    expect(stakesFor(S, 0, 2, 8, NOW)).toBe(82.5)
    const shortBefore = state(linear, [77.5, 8], live(linear, 80, [8, 6]))
    expect(stakesFor(shortBefore, 0, 2, 8, NOW)).toBe(null) // an earlier short set: the hit does not move it
  })

  it('stakes: none inside a rep range, where the aim moves but the weight holds', () => {
    const S = state(range, [14, 12], live(range, 15, [11, 11]))
    expect(stakesFor(S, 0, 2, 12, NOW)).toBe(null) // 11, 11 and 12 is not the top on every set
  })

  it('null with no routine slot, no routine, or an entry kept out of progression', () => {
    const S = state(linear, [77.5, 8], live(linear, 80, [8, 8, 8]))
    expect(opensNext({ ...S, routines: [] }, 0, NOW)).toBe(null)
    expect(opensNext({ ...S, routines: [{ id: 'push', ex: [] }] }, 0, NOW)).toBe(null)
    const free = state(linear, [77.5, 8], live(linear, 80, [8, 8, 8]))
    delete free.active.entries[0].rid
    expect(opensNext(free, 0, NOW)).toBe(null)
    expect(opensNext(state(linear, [77.5, 8], live(linear, 80, [8, 8, 8], { noProg: true })), 0, NOW)).toBe(null)
    expect(stakesFor({ ...S, routines: [] }, 0, 2, 8, NOW)).toBe(null)
  })

  it('null when the builder throws', () => {
    expect(opensNext({ routines: [{ id: 'push', ex: [linear] }], active: { entries: [{ id: BENCH, rid: 'push', sets: null }] } }, 0, NOW)).toBe(null)
  })
})
