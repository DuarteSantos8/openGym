// The opt-in server copy of the vitals (lib/vitals.js, S.vitals): a phone keeps its days there while
// a laptop edits something else, and a phone that clears them is not undone by a stale copy.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { stampChange, mergeStates, settleVitals, mergeVitalsDay, STAMPED_MAPS } from './sync-merge.ts'
import { STAMPED_MAPS as API_STAMPED_MAPS, VITALS_FIELDS as API_VITALS_FIELDS, settleVitals as apiSettleVitals, mergeVitalsDay as apiMergeVitalsDay, stampPut } from '../../../api/sync-stamps.js'
import { VITALS_FIELDS } from './sync-merge.ts'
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
  // The removal marker's stamp is the cutoff it was chosen at: a change that puts an earlier removal
  // in again keeps it, so a day another phone wrote after that removal stays.
  it('a change keeps the removal marker\'s own stamp', () => {
    const S = edit(base(), s => { s.vitals = { '2026-12-14': { steps: 700, _ts: 6000 } } }, 6000)
    const again = edit(S, s => { s.vitals = { ...s.vitals, _clear: { _ts: 5000 } } }, 7000)
    expect(again.vitals._clear).toEqual({ _ts: 5000 })
    expect(serverVitalsDays(again.vitals).map(x => x.d)).toEqual(['2026-12-14'])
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
      { '2026-12-01': { sleepMin: 400, steps: 1500, hrv: 40, hrvKind: 'sdnn', _f: { sleepMin: 2, steps: 8, hrv: 3 }, _ts: 8 }, '2026-12-02': { steps: 2, _f: { steps: 4 }, _ts: 4 }, _clear: { _ts: 5 } },
      { '2026-12-01': { sleepMin: 400, _f: { sleepMin: 9 }, _ts: 9 }, _clear: { _ts: 5 } },
    ]
    for (const m of maps) for (const d of ['2026-12-15', '2027-01-01', 'bad']) expect(apiSettleVitals(clone(m), d)).toEqual(settleVitals(clone(m), d))
    expect(Object.keys(settleVitals(maps[3], '2026-12-15'))).toEqual(['2026-08-17', '2026-12-15'])
    expect(API_VITALS_FIELDS).toEqual(VITALS_FIELDS)
    // The numbers stamped up to the marker go, hrvKind with its hrv; the day keeps the later ones.
    expect(settleVitals(clone(maps[6]), '2026-12-15')).toEqual({ '2026-12-01': { steps: 1500, _f: { steps: 8 }, _ts: 8 }, _clear: { _ts: 5 } })
    expect(settleVitals(maps[7], '2026-12-15')).toBe(maps[7])
  })
  it('mergeVitalsDay is the same on both sides', () => {
    const days = [
      null, { steps: 1, _ts: 5 }, { steps: 2, _ts: 5 },
      { sleepMin: 420, steps: 1500, _f: { sleepMin: 30, steps: 40 }, _ts: 40 },
      { sleepMin: 400, steps: 1500, _f: { sleepMin: 20, steps: 40 }, _ts: 40 },
      { hrv: 40, hrvKind: 'sdnn', _f: { hrv: 9 }, _ts: 9 }, { hrv: 40, hrvKind: 'rmssd', _f: { hrv: 9 }, _ts: 9 },
    ]
    for (const a of days) for (const b of days) expect(apiMergeVitalsDay(clone(a), clone(b))).toEqual(mergeVitalsDay(clone(a), clone(b)))
  })

  // Two phones read the same day: A tracks the sleep, B counts the steps. Each puts in only what
  // moved (vitalsForServer, `sent`), and a merge keeps both, in either order and either timing.
  const day = '2026-12-14'
  const both = { days: { [day]: { sleepMin: 400, steps: 1000 } } }
  const shared = () => {
    const r = vitalsForServer({}, both, { now: 2000, today })
    return { S: edit(base(), s => { s.vitals = r.map }, 2000), sent: r.sent }
  }
  for (const [ta, tb] of [[3000, 4000], [4000, 3000]]) {
    it(`two phones' changes to different numbers of one day both stay (A at ${ta}, B at ${tb})`, () => {
      const { S, sent } = shared()
      const A = edit(S, s => { s.vitals = vitalsForServer(s.vitals, { days: { [day]: { sleepMin: 420, steps: 1000 } } }, { now: ta, today, sent }).map }, ta)
      const B = edit(S, s => { s.vitals = vitalsForServer(s.vitals, { days: { [day]: { sleepMin: 400, steps: 1500 } } }, { now: tb, today, sent }).map }, tb)
      // The number a phone did not change keeps the stamp it had, not the new one.
      expect(A.vitals[day]._f).toEqual({ sleepMin: ta, steps: 2000 })
      expect(B.vitals[day]._f).toEqual({ sleepMin: 2000, steps: tb })
      for (const [a, b] of [[A, B], [B, A]]) {
        const m = mergeStates(a, b)
        expect(serverVitalsDays(m.vitals)).toEqual([{ d: day, sleepMin: 420, steps: 1500 }])
        expect(m.vitals[day]._ts).toBe(Math.max(ta, tb))
        // What the merge sends is what the server keeps.
        const stored = stampPut(clone(S), clone(m), { stamped: true, now: Date.parse('2026-12-15T12:00:00Z') })
        expect(serverVitalsDays(stored.vitals)).toEqual([{ d: day, sleepMin: 420, steps: 1500 }])
      }
    })
  }
  it('the same number changed on both phones: the later one wins, hrvKind with its hrv', () => {
    const a = { hrv: 40, hrvKind: 'rmssd', steps: 10, _f: { hrv: 5, steps: 1 }, _ts: 5 }
    const b = { hrv: 60, steps: 20, _f: { hrv: 3, steps: 7 }, _ts: 7 }
    for (const [x, y] of [[a, b], [b, a]]) expect(mergeVitalsDay(x, y)).toEqual({ hrv: 40, hrvKind: 'rmssd', steps: 20, _f: { hrv: 5, steps: 7 }, _ts: 7 })
    // A day written before the numbers had their own stamps: every number at the day's.
    expect(mergeVitalsDay({ sleepMin: 1, steps: 1, _ts: 4 }, { steps: 2, _f: { steps: 6 }, _ts: 6 })).toEqual({ sleepMin: 1, steps: 2, _f: { sleepMin: 4, steps: 6 }, _ts: 6 })
  })
  it('two different numbers with the same stamp: the same one wins in either order', () => {
    const a = { steps: 1500, hrv: 40, hrvKind: 'rmssd', _f: { steps: 5, hrv: 5 }, _ts: 5 }
    const b = { steps: 1200, hrv: 40, hrvKind: 'sdnn', _f: { steps: 5, hrv: 5 }, _ts: 5 }
    const want = { steps: 1500, hrv: 40, hrvKind: 'sdnn', _f: { steps: 5, hrv: 5 }, _ts: 5 }
    expect(mergeVitalsDay(a, b)).toEqual(want)
    expect(mergeVitalsDay(b, a)).toEqual(want)
    // Through a whole merge whose documents tie as well.
    const S = { ...base(), _ts: 9 }
    const x = { ...S, vitals: { [day]: a } }, y = { ...S, vitals: { [day]: b } }
    expect(mergeStates(x, y).vitals).toEqual(mergeStates(y, x).vitals)
  })
  // A phone whose clock runs behind a removal it has already received: the numbers it puts in take
  // the change's time (stampChange), after the marker, so the marker does not take them back off.
  it('a number put in after a removal seen from a clock ahead stays', () => {
    const { S } = shared()
    const cleared = edit(S, s => { s.vitals = vitalsCleared(s.vitals, 5000) }, 5000)
    const B = edit(cleared, s => { s.vitals = vitalsForServer(s.vitals, { days: { [day]: { steps: 1500 } } }, { now: 4000, today }).map }, 4000)
    expect(B.vitals[day]).toEqual({ steps: 1500, _f: { steps: 5001 }, _ts: 5001 })
    expect(serverVitalsDays(settleVitals(clone(B.vitals), today))).toEqual([{ d: day, steps: 1500 }])
    // Only what the change wrote moves; a number it left alone keeps its own stamp.
    const C = edit(B, s => { s.vitals = vitalsForServer(s.vitals, { days: { [day]: { sleepMin: 410, steps: 1500 } } }, { now: 4100, today, sent: { [day]: { steps: 1500 } } }).map }, 4100)
    expect(C.vitals[day]._f).toEqual({ steps: 5001, sleepMin: 5002 })
    expect(serverVitalsDays(mergeStates(C, cleared).vitals)).toEqual([{ d: day, sleepMin: 410, steps: 1500 }])
  })
  it('an offline phone that changes one number after a removal does not bring the others back', () => {
    const { S, sent } = shared()
    const A = edit(S, s => { s.vitals = vitalsCleared(s.vitals, 3000) }, 3000)
    const B = edit(S, s => { s.vitals = vitalsForServer(s.vitals, { days: { [day]: { sleepMin: 400, steps: 1500 } } }, { now: 4000, today, sent }).map }, 4000)
    for (const [a, b] of [[A, B], [B, A]]) expect(serverVitalsDays(mergeStates(a, b).vitals)).toEqual([{ d: day, steps: 1500 }])
  })
})
