// The opt-in server copy of the vitals (lib/vitals.js, S.vitals): a phone keeps its days there while
// a laptop edits something else, and a phone that clears them is not undone by a stale copy.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { stampChange, mergeStates, settleVitals, STAMPED_MAPS } from './sync-merge.ts'
import { STAMPED_MAPS as API_STAMPED_MAPS, settleVitals as apiSettleVitals, stampPut } from '../../../api/sync-stamps.js'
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
  // The merge keeps the last VITALS_KEEP_DAYS of the device's own day: pinned, so the fixtures stay in it.
  beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-15T12:00:00')) })
  afterAll(() => { vi.useRealTimers() })
  it('is a stamped map on both sides', () => {
    expect(STAMPED_MAPS).toContain('vitals')
    expect(API_STAMPED_MAPS).toEqual(STAMPED_MAPS)
  })
  for (const order of ['phone newer', 'laptop newer']) {
    it(`keeps the phone's days and the laptop's change (${order})`, () => {
      const S = base()
      const phone = edit(S, s => { s.vitals = vitalsForServer(s.vitals, store, { now: 2000, today }).map }, order === 'phone newer' ? 5000 : 3000)
      const laptop = edit(S, s => { s.restSec = 120 }, order === 'phone newer' ? 3000 : 5000)
      for (const [a, b] of [[phone, laptop], [laptop, phone]]) {
        const m = mergeStates(a, b)
        expect(serverVitalsDays(m.vitals).map(x => x.d)).toEqual(['2026-12-14', '2026-12-15'])
        expect(m.restSec).toBe(120)
      }
    })
  }
  it('a clear on the phone stays cleared against a copy that still has the days', () => {
    const S = edit(base(), s => { s.vitals = vitalsForServer(s.vitals, store, { now: 2000, today }).map }, 2000)
    const phone = edit(S, s => { s.vitals = vitalsCleared(s.vitals, 4000) }, 4000)
    const stale = edit(S, s => { s.restSec = 60 }, 6000)
    for (const [a, b] of [[phone, stale], [stale, phone]]) {
      const m = mergeStates(a, b)
      expect(serverVitalsDays(m.vitals)).toEqual([])
      expect(m.restSec).toBe(60)
    }
  })
  it('a removal on one phone also takes the day another phone wrote while it was offline', () => {
    const S = edit(base(), s => { s.vitals = vitalsForServer(s.vitals, store, { now: 2000, today }).map }, 2000)
    // Phone B, offline from here on, copies one more day.
    const B = edit(S, s => { s.vitals = { ...s.vitals, '2026-12-10': { steps: 3000, _ts: 1 } } }, 3000)
    // Phone A never saw it, and removes what was written.
    const A = edit(S, s => { s.vitals = vitalsCleared(s.vitals, 4000) }, 4000)
    for (const [a, b] of [[A, B], [B, A]]) expect(serverVitalsDays(mergeStates(a, b).vitals)).toEqual([])
    // Turned on again on A after the removal: what it writes then is kept.
    const merged = mergeStates(A, B)
    const again = edit(merged, s => { s.vitals = vitalsForServer(s.vitals, store, { now: 9000, today }).map }, 9000)
    for (const [a, b] of [[again, B], [B, again]]) expect(serverVitalsDays(mergeStates(a, b).vitals).map(x => x.d)).toEqual(['2026-12-14', '2026-12-15'])
  })
  it('a stale copy cannot bring back a day older than the window', () => {
    const S = base()
    const phone = edit(S, s => { s.vitals = { '2026-12-14': { steps: 1, _ts: 2000 } } }, 2000)
    const stale = edit(S, s => { s.vitals = { '2026-08-01': { steps: 5, _ts: 1500 } } }, 1500)
    for (const [a, b] of [[phone, stale], [stale, phone]]) expect(Object.keys(mergeStates(a, b).vitals)).toEqual(['2026-12-14'])
  })
  it('the server holds the same two rules on every write', () => {
    const next = { _ts: 1, vitals: { '2026-08-01': { steps: 5, _ts: 10 }, '2026-12-10': { steps: 3, _ts: 20 }, '2026-12-14': { steps: 4, _ts: 40 }, _clear: { _ts: 30 } } }
    stampPut(null, next, { stamped: true, now: Date.parse('2026-12-15T12:00:00Z') })
    expect(next.vitals).toEqual({ '2026-12-14': { steps: 4, _ts: 40 }, _clear: { _ts: 30 } })
  })
  it('settleVitals is the same on both sides', () => {
    const maps = [
      null, {}, { junk: { steps: 1 } },
      { '2026-08-17': { steps: 1, _ts: 5 }, '2026-08-16': { steps: 1, _ts: 5 }, '2026-12-15': { _ts: 9 } },
      { '2026-12-01': { steps: 1, _ts: 5 }, '2026-12-02': { steps: 1, _ts: 6 }, _clear: { _ts: 5 } },
      { '2026-12-01': { steps: 1 }, _clear: 'x' },
    ]
    for (const m of maps) for (const d of ['2026-12-15', '2027-01-01', 'bad']) expect(apiSettleVitals(clone(m), d)).toEqual(settleVitals(clone(m), d))
    expect(Object.keys(settleVitals(maps[3], '2026-12-15'))).toEqual(['2026-08-17', '2026-12-15'])
  })
})
