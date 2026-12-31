// The watches rested the exercise's work rest after every set, warm-ups and a set's own rest
// included (#1839). The snapshot now says the rest after a set where it is not the exercise's.
import { beforeEach, describe, expect, it } from 'vitest'
import { buildSnapshot, _resetWatchSync } from './watch-sync.ts'

const warm = (over = {}) => ({ w: 20, r: 10, done: false, phase: 'warmup', ...over })
const work = (over = {}) => ({ w: 60, r: 8, done: false, ...over })
const S = (entry, over = {}) => ({
  unit: 'kg', restSec: 90, workouts: [], routines: [],
  active: { id: 'w-1', name: 'Push day', cur: 0, d: '2026-12-07', entries: [entry] },
  ...over,
})
const rests = s => buildSnapshot(s).active.entries[0].sets.map(r => r.rest ?? null)
const S2 = (a, b, over = {}) => ({
  unit: 'kg', restSec: 90, workouts: [], routines: [],
  active: { id: 'w-1', name: 'Push day', cur: 0, d: '2026-12-07', entries: [a, b] },
  ...over,
})
const restsOf = (s, i) => buildSnapshot(s).active.entries[i].sets.map(r => r.rest ?? null)

beforeEach(() => _resetWatchSync())

describe('the rest after each set on the watch', () => {
  it('names a warm-up ramp’s own rest and leaves the work sets to the exercise’s', () => {
    const e = { id: '0025', target: { sets: 2, reps: 8, restSec: 150, warmupRestSec: 45 }, sets: [warm(), warm(), work(), work()] }
    // ramp → ramp: its own 45 s; the last ramp → work: the work rest, which the watch knows already
    expect(rests(S(e))).toEqual([45, null, null, null])
  })

  it('takes the profile’s warm-up rest, and 0 for "no timer"', () => {
    const e = { id: '0025', target: { sets: 1, reps: 8 }, sets: [warm(), warm(), work()] }
    expect(rests(S(e, { warmupRestSec: 30 }))).toEqual([30, null, null])
    expect(rests(S(e, { warmupRestSec: 0 }))).toEqual([0, null, null])
  })

  it('carries a set’s own rest from its menu', () => {
    const e = { id: '0025', target: { sets: 2, reps: 8 }, sets: [work({ restSec: 180 }), work()] }
    expect(rests(S(e))).toEqual([180, null])
  })

  it('says nothing for a superset, whose rests are the round’s', () => {
    const e = { id: '0025', sg: 'a', target: { sets: 2, reps: 8, warmupRestSec: 45 }, sets: [warm(), warm(), work()] }
    expect(rests(S(e))).toEqual([null, null, null])
  })

  it('rests the transition into the next exercise on the last set, not the work rest', () => {
    const a = { id: '0025', target: { sets: 2, reps: 8, restSec: 60 }, sets: [work(), work()] }
    const b = { id: '0025', target: { sets: 2, reps: 8, restSec: 60 }, sets: [work(), work()] }
    const s = S2(a, b, { restSec: 60, nextRestSec: 300 })
    expect(restsOf(s, 0)).toEqual([null, 300])
    expect(restsOf(s, 1)).toEqual([null, 300])
  })

  it('takes the exercise’s own next rest before the profile’s', () => {
    const a = { id: '0025', target: { sets: 2, reps: 8, restSec: 60, nextRestSec: 240 }, sets: [work(), work()] }
    const b = { id: '0025', target: { sets: 2, reps: 8, restSec: 60 }, sets: [work(), work()] }
    expect(restsOf(S2(a, b, { restSec: 60, nextRestSec: 300 }), 0)).toEqual([null, 240])
  })

  it('carries "no timer" for the transition', () => {
    const a = { id: '0025', target: { sets: 2, reps: 8, restSec: 60, nextRestOff: true }, sets: [work(), work()] }
    const b = { id: '0025', target: { sets: 2, reps: 8, restSec: 60 }, sets: [work(), work()] }
    expect(restsOf(S2(a, b, { restSec: 60, nextRestSec: 300 }), 0)).toEqual([null, 0])
  })

  it('keeps a set’s own rest on the last set instead of the transition', () => {
    const a = { id: '0025', target: { sets: 2, reps: 8, restSec: 60 }, sets: [work(), work({ restSec: 180 })] }
    const b = { id: '0025', target: { sets: 2, reps: 8, restSec: 60 }, sets: [work(), work()] }
    expect(restsOf(S2(a, b, { restSec: 60, nextRestSec: 300 }), 0)).toEqual([null, 180])
  })

  it('leaves the workout’s last set to the exercise’s rest once nothing follows', () => {
    const a = { id: '0025', target: { sets: 2, reps: 8, restSec: 60 }, sets: [work({ done: true }), work({ done: true })] }
    const b = { id: '0025', target: { sets: 2, reps: 8, restSec: 60 }, sets: [work(), work()] }
    expect(restsOf(S2(a, b, { restSec: 60, nextRestSec: 300 }), 1)).toEqual([null, null])
  })
})
