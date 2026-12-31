// A timed per-side set reaches the watches as two rows (L, R). In a superset they went to the partner
// after the first side; `half` and `turn` tell them the second one comes first, as on the phone.
import { beforeEach, describe, expect, it } from 'vitest'
import { buildSnapshot, _resetWatchSync } from './watch-sync.ts'
import { garminSnapshot } from './garmin-snapshot.ts'

const hold = (side, over = {}) => ({ sec: 30, w: 0, side, done: false, ...over })
const plank = (target = {}, sets = [hold('L'), hold('R')]) => ({ id: '1001', sg: 'g', target: { mode: 'time', side: true, sets: 1, sec: 30, ...target }, sets })
const squat = () => ({ id: '0043', sg: 'g', target: { mode: 'reps', sets: 1, reps: 5 }, sets: [{ w: 60, r: 5, done: false }] })
const S = (e, over = {}) => ({ unit: 'kg', restSec: 90, workouts: [], routines: [], active: { id: 'w-1', name: 'Core', cur: 0, d: '2026-12-22', entries: [e, squat()] }, ...over })
const turns = s => buildSnapshot(s).active.entries.map(e => e.sets.map(r => (r.half ? [r.half, r.turn] : null)))

beforeEach(() => _resetWatchSync())

describe('the two sides of a timed set on the watch', () => {
  it('name themselves and the pause between them, and nothing else does', () => {
    expect(turns(S(plank()))).toEqual([[['L', 10], ['R', 10]], [null]])
    expect(turns(S(plank({}, [hold('L', { phase: 'warmup', warmup: true }), hold('L'), hold('R')])))).toEqual([[null, ['L', 10], ['R', 10]], [null]])
    expect(turns(S(plank({}, [hold('L')])))).toEqual([[null], [null]])
  })
  it('take the pause the phone takes: its own, none, or none with the rest off', () => {
    expect(turns(S(plank({ sideRestSec: 20 })))[0]).toEqual([['L', 20], ['R', 20]])
    expect(turns(S(plank({ sideRestOff: true })))[0]).toEqual([['L', 0], ['R', 0]])
    expect(turns(S(plank(), { restSec: 0 }))[0]).toEqual([['L', 0], ['R', 0]])
  })
  it('never put the pause where an older watch reads the round’s rest', () => {
    expect(buildSnapshot(S(plank())).active.entries[0].sets.map(r => r.rest)).toEqual([undefined, undefined])
  })
  it('a set’s own rest is due after its second side too', () => {
    expect(buildSnapshot(S(plank({}, [hold('L', { restSec: 180 }), hold('R')]))).active.entries[0].sets.map(r => r.rest)).toEqual([180, 180])
  })
  it('reach a Garmin watch, a pause of 0 included', () => {
    const g = garminSnapshot(buildSnapshot(S(plank({ sideRestOff: true }))))
    expect(g.active.entries[0].sets.map(r => [r.half, r.turn])).toEqual([['L', 0], ['R', 0]])
  })
})
