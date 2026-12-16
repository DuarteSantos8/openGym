// The opt-in server copy of the vitals (lib/vitals.js, S.vitals): a phone keeps its days there while
// a laptop edits something else, and a phone that clears them is not undone by a stale copy.
import { describe, expect, it } from 'vitest'
import { stampChange, mergeStates, STAMPED_MAPS } from './sync-merge.ts'
import { STAMPED_MAPS as API_STAMPED_MAPS } from '../../../api/sync-stamps.js'
import { vitalsForServer, vitalsCleared, serverVitalsDays } from './vitals.js'

const clone = o => JSON.parse(JSON.stringify(o))
function edit(S, fn, wall) {
  const next = clone(S)
  fn(next)
  next._ts = stampChange(S, next, wall)
  return next
}
const today = '2026-12-15'
const store = { days: { '2026-12-14': { sleepMin: 420, rhr: 55, steps: 8000 }, '2026-12-15': { steps: 1200 } }, hrvKind: 'rmssd' }
const base = () => ({ _ts: 1000, unit: 'kg', routines: [], workouts: [], bodyweight: [], measurements: [], restSec: 90 })

describe('S.vitals in the sync', () => {
  it('is a stamped map on both sides', () => {
    expect(STAMPED_MAPS).toContain('vitals')
    expect(API_STAMPED_MAPS).toEqual(STAMPED_MAPS)
  })
  for (const order of ['phone newer', 'laptop newer']) {
    it(`keeps the phone's days and the laptop's change (${order})`, () => {
      const S = base()
      const phone = edit(S, s => { s.vitals = vitalsForServer(s.vitals, store, { now: 2000, today }) }, order === 'phone newer' ? 5000 : 3000)
      const laptop = edit(S, s => { s.restSec = 120 }, order === 'phone newer' ? 3000 : 5000)
      for (const [a, b] of [[phone, laptop], [laptop, phone]]) {
        const m = mergeStates(a, b)
        expect(serverVitalsDays(m.vitals).map(x => x.d)).toEqual(['2026-12-14', '2026-12-15'])
        expect(m.restSec).toBe(120)
      }
    })
  }
  it('a clear on the phone stays cleared against a copy that still has the days', () => {
    const S = edit(base(), s => { s.vitals = vitalsForServer(s.vitals, store, { now: 2000, today }) }, 2000)
    const phone = edit(S, s => { s.vitals = vitalsCleared(s.vitals, 4000) }, 4000)
    const stale = edit(S, s => { s.restSec = 60 }, 6000)
    for (const [a, b] of [[phone, stale], [stale, phone]]) {
      const m = mergeStates(a, b)
      expect(serverVitalsDays(m.vitals)).toEqual([])
      expect(m.restSec).toBe(60)
    }
  })
})
