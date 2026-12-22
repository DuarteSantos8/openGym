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

  it('in a superset a warm-up has its own rest, and a work set the round’s (#2051)', () => {
    const pair = (over = {}) => ({ ...S(null), active: { id: 'w-1', name: 'Push day', cur: 0, d: '2026-12-07', entries: [
      { id: '0025', sg: 'a', target: { sets: 1, reps: 8, warmupRestSec: 45, ...over }, sets: [warm(), warm(), work()] },
      { id: '0043', sg: 'a', target: { sets: 1, reps: 8, restSec: 150 }, sets: [work()] },
    ] } })
    const all = s => buildSnapshot(s).active.entries.map(e => e.sets.map(r => r.rest ?? null))
    // ramp to ramp 45 s; the last ramp set and the round take the longest rest of the two, 150 s
    expect(all(pair())).toEqual([[45, 150, 150], [null]])
    // the superset's own rest (#292) is the round's
    const own = pair()
    own.active.entries.forEach(e => { e.target.sgRest = 60 })
    expect(all(own)).toEqual([[45, 60, 60], [60]])
  })
})
