// The Garmin watch's cut-down snapshot (lib/garmin-snapshot.js), inert on the web since ADR 0016
// (the watch app and its fixtures are gone); these keep its pure helpers honest until it is trimmed.
import { describe, expect, it } from 'vitest'
import { garminSnapshot, garminWindow, garminTotals, GARMIN_MAX_BYTES } from './garmin-snapshot.js'

const bytes = v => new TextEncoder().encode(JSON.stringify(v)).length

const row = (done, extra = {}) => ({ w: 50, r: 8, sec: null, done, warmup: false, ...extra })
const ex = (id, sets, extra = {}) => ({ id, name: 'Exercise ' + id, mode: 'reps', restSec: null, last: '50×8, 50×8', sets, step: 2.5, ...extra })

describe('the Garmin snapshot', () => {
  it('sends the exercise up now and the one after it, not the whole workout', () => {
    const A = { cur: 1, unit: 'kg', entries: [ex('a', [row(true)]), ex('b', [row(true), row(false)]), ex('c', [row(false)]), ex('d', [row(false)])] }
    expect(garminWindow(A)).toEqual([1, 2])
    // the phone's cur is done with: the next exercise with a set to do comes up
    A.entries[1].sets[1].done = true
    expect(garminWindow(A)).toEqual([2, 3])
    // nothing left after it: round to the first open one
    const B = { cur: 2, unit: 'kg', entries: [ex('a', [row(false)]), ex('b', [row(true)]), ex('c', [row(true)])] }
    expect(garminWindow(B)).toEqual([0, 1])
    expect(garminWindow({ entries: [] })).toEqual([])
  })

  it('sends a superset whole, plus the exercise after it', () => {
    const A = { cur: 1, unit: 'kg', entries: [ex('a', [row(true)]), ex('b', [row(false)], { group: 'g' }), ex('c', [row(false)], { group: 'g' }), ex('d', [row(false)]), ex('e', [row(false)])] }
    expect(garminWindow(A)).toEqual([1, 2, 3])
  })

  it('counts work sets and volume over the whole workout, in the workout unit', () => {
    const A = { unit: 'kg', entries: [
      ex('a', [row(true, { warmup: true }), row(true), row(false)]),
      ex('b', [row(true, { w: 100, r: 1 })], { unit: 'lb' }),
      ex('c', [row(true, { w: null, r: null, sec: 30 })], { mode: 'time' }),
    ] }
    const t = garminTotals(A)
    expect(t.progress).toEqual([3, 4])
    expect(t.volume).toBe(Math.round((400 + 45.359237) * 10) / 10)
  })

  it('stays under the size limit for a big workout and a long plan', () => {
    const many = n => Array.from({ length: n }, () => row(false))
    const long = 'A rather long exercise name, with a variation'
    const snap = {
      v: 1, unit: 'kg', restSec: 90,
      settings: { lang: 'en' },
      streak: { weeks: 3, thisWeekDone: true },
      active: { id: 'w', name: 'Big', cur: 0, unit: 'kg', entries: Array.from({ length: 20 }, (_, k) => ex('e' + k, many(10), { name: long + k, best: { w: 100, r: 5 }, last: '100×5, '.repeat(10) })) },
      ready: {
        today: { routineIds: ['t'], name: 'Today', entries: Array.from({ length: 20 }, (_, k) => ex('t' + k, many(10), { name: long + k })) },
        others: Array.from({ length: 8 }, (_, k) => ({ routineIds: ['o' + k], name: long + k, entries: [] })),
      },
    }
    const out = garminSnapshot(snap)
    expect(bytes(out)).toBeLessThanOrEqual(GARMIN_MAX_BYTES)
    // the exercise up now always stays, with its sets
    expect(out.active.entries[0].i).toBe(0)
    expect(out.active.entries[0].sets).toHaveLength(10)
    // today's routine is still there to start, by name
    expect(out.ready.today.name).toBe('Today')
  })

  it('without a workout or anything ready, says so', () => {
    const out = garminSnapshot({ v: 1, unit: 'lb', restSec: 60, active: null, ready: null })
    expect(out.active).toBeNull()
    expect(out.ready).toBeNull()
    expect(out.unit).toBe('lb')
    expect(out.streak).toBeNull()
  })

})

