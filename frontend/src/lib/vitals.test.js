// Vitals from the phone's health store (lib/vitals.js): sleep merged as time, never summed; a day
// a read covered is rewritten, older ones kept; the card's summary against your own usual.
import { describe, it, expect } from 'vitest'
import { unionOf, minus, sleepByDay, mergeVitals, vitalsSummary, sleepHoursOn, VITALS_KEEP_DAYS, vitalsForServer, vitalsCleared, vitalsClearAgain, serverVitalsDays } from './vitals.js'
import { mergeStampedMap } from './sync-merge.ts'

const at = (iso, h, m = 0) => new Date(`${iso}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`).getTime()

describe('sleep', () => {
  it('merges overlapping stretches instead of adding them', () => {
    expect(unionOf([[1, 5], [3, 8], [10, 12]])).toEqual([[1, 8], [10, 12]])
    expect(minus([[0, 10]], [[2, 3], [5, 6]])).toEqual([[0, 2], [3, 5], [6, 10]])
  })
  it('counts a night once when the watch and the phone both tracked it, minus the awake bits', () => {
    const sleep = [
      { s: at('2026-11-05', 23), e: at('2026-11-06', 7), a: 0 },          // the watch
      { s: at('2026-11-05', 23, 30), e: at('2026-11-06', 6, 30), a: 0 },  // the phone, inside it
      { s: at('2026-11-06', 3), e: at('2026-11-06', 3, 30), a: 1 },       // awake for half an hour
    ]
    expect(sleepByDay(sleep)).toEqual({ '2026-11-06': 450 })
  })
  it('leaves an afternoon nap out, and takes "in bed" only for a night with nothing better', () => {
    const sleep = [
      { s: at('2026-11-06', 15), e: at('2026-11-06', 16), a: 0 },
      { s: at('2026-11-06', 23), e: at('2026-11-07', 6), a: 2 },
      { s: at('2026-11-07', 22), e: at('2026-11-08', 7), a: 2 },
      { s: at('2026-11-07', 23), e: at('2026-11-08', 6), a: 0 },
    ]
    expect(sleepByDay(sleep)).toEqual({ '2026-11-07': 420, '2026-11-08': 420 })
  })
})

describe('merging a read', () => {
  const raw = {
    sleep: [{ s: at('2026-11-05', 23), e: at('2026-11-06', 7), a: 0 }],
    rhr: [{ t: at('2026-11-06', 6), v: 58 }, { t: at('2026-11-06', 9), v: 55 }, { t: at('2026-11-06', 10), v: 400 }],
    hrv: [{ t: at('2026-11-06', 6), v: 40 }, { t: at('2026-11-06', 7), v: 60 }],
    steps: [{ d: '2026-11-06', n: 8123.4 }, { d: '2026-11-05', n: -3 }],
    hrvKind: 'rmssd',
  }
  it('keeps one value per day: the last resting rate, the mean variability, the store’s step total', () => {
    const v = mergeVitals({}, raw, { from: '2026-11-05', today: '2026-11-06' })
    expect(v.days['2026-11-06']).toEqual({ sleepMin: 480, rhr: 55, hrv: 50, steps: 8123 })
    expect(v.hrvKind).toBe('rmssd')
  })
  it('rewrites only the days the read covered, keeps a kind it did not bring, and forgets old days', () => {
    const before = { days: { '2026-11-04': { steps: 100 }, '2026-11-06': { steps: 50, rhr: 60 }, '2026-01-01': { steps: 5 } }, hrvKind: 'rmssd' }
    const v = mergeVitals(before, { steps: [{ d: '2026-11-06', n: 9000 }, { d: '2026-11-04', n: 1 }] }, { from: '2026-11-05', today: '2026-11-06' })
    expect(v.days['2026-11-04'].steps).toBe(100)
    expect(v.days['2026-11-06']).toEqual({ steps: 9000, rhr: 60 })
    expect(v.days['2026-01-01']).toBeUndefined()
    expect(VITALS_KEEP_DAYS).toBeGreaterThanOrEqual(90)
  })
})

describe('the card’s summary', () => {
  it('shows the latest of each with the usual from a week of readings up', () => {
    const days = {}
    for (let i = 1; i <= 10; i++) days[`2026-10-${String(20 + i).padStart(2, '0')}`] = { sleepMin: 420, rhr: 60 }
    days['2026-11-06'] = { sleepMin: 360, rhr: 52, steps: 4000 }
    const s = vitalsSummary({ days }, '2026-11-06')
    expect(s.sleep).toEqual({ v: 360, d: '2026-11-06', usual: 420 })
    expect(s.rhr.usual).toBe(60)
    expect(s.steps.usual).toBeNull()
    expect(s.hrv).toBeNull()
    expect(sleepHoursOn({ days }, '2026-11-06')).toBe(6)
    expect(sleepHoursOn({ days }, '2026-11-07')).toBeNull()
  })
  it('says nothing about a reading more than a week old', () => {
    expect(vitalsSummary({ days: { '2026-10-01': { steps: 9000 } } }, '2026-11-06').steps).toBeNull()
  })
})

// The opt-in copy on the server (S.vitals): stamped per day, only what changed, bounded, removable.
describe('the server copy (opt-in)', () => {
  const today = '2026-12-15'
  const store = {
    days: {
      '2026-12-14': { sleepMin: 431, rhr: 54, hrv: 48, steps: 9120 },
      '2026-12-15': { steps: 2300.4 },
      '2026-12-16': { steps: 10 },                       // after today: a clock that is off
      '2026-07-01': { steps: 4000 },                     // older than the window
      '2026-12-13': { sleepMin: 0, hrv: null },          // nothing worth keeping
    },
    hrvKind: 'sdnn',
  }
  const first = (cur = undefined, at = 100) => vitalsForServer(cur, store, { now: at, today })
  it('puts each day with numbers in, stamped, with the HRV kind next to an HRV, and says what it sent', () => {
    const out = first()
    expect(out.map).toEqual({
      '2026-12-14': { sleepMin: 431, rhr: 54, hrv: 48, hrvKind: 'sdnn', steps: 9120, _f: { sleepMin: 100, rhr: 100, hrv: 100, steps: 100 }, _ts: 100 },
      '2026-12-15': { steps: 2300, _f: { steps: 100 }, _ts: 100 },
    })
    expect(out.sent).toEqual({
      '2026-12-14': { sleepMin: 431, rhr: 54, hrv: 48, hrvKind: 'sdnn', steps: 9120 },
      '2026-12-15': { steps: 2300 },
    })
  })
  it('changes nothing when a read brought nothing new, and restamps only the day that moved', () => {
    const a = first({})
    expect(vitalsForServer(a.map, store, { now: 200, today, sent: a.sent }).map).toBeNull()
    const later = { ...store, days: { ...store.days, '2026-12-15': { steps: 5400 } } }
    const out = vitalsForServer(a.map, later, { now: 300, today, sent: a.sent })
    expect(out.map['2026-12-14']._ts).toBe(100)
    expect(out.map['2026-12-15']).toEqual({ steps: 5400, _f: { steps: 300 }, _ts: 300 })
    expect(out.sent['2026-12-15']).toEqual({ steps: 5400 })
  })
  it('never puts a phone’s unchanged, older copy of a day back over another phone’s', () => {
    // Phone B sent 1200 steps; phone A later sent the night's sleep and 8000 steps.
    const b = vitalsForServer({}, { days: { '2026-12-15': { steps: 1200 } } }, { now: 100, today })
    const fromA = { '2026-12-15': { sleepMin: 420, steps: 8000, _ts: 200 } }
    // B's read of the day did not move: nothing written, A's day stays whole.
    expect(vitalsForServer(fromA, { days: { '2026-12-15': { steps: 1200 } } }, { now: 300, today, sent: b.sent }).map).toBeNull()
    // B's steps did move: only the steps go in, A's sleep stays.
    const out = vitalsForServer(fromA, { days: { '2026-12-15': { steps: 1500 } } }, { now: 300, today, sent: b.sent })
    // A's sleep keeps A's stamp: only B's steps are B's edit.
    expect(out.map['2026-12-15']).toEqual({ sleepMin: 420, steps: 1500, _f: { sleepMin: 200, steps: 300 }, _ts: 300 })
  })
  it('merges the first copy into a day field by field', () => {
    const held = { '2026-12-14': { sleepMin: 400, hrv: 60, hrvKind: 'rmssd', _ts: 50 } }
    const out = vitalsForServer(held, { days: { '2026-12-14': { steps: 7000 } } }, { now: 100, today })
    expect(out.map['2026-12-14']).toEqual({ sleepMin: 400, hrv: 60, hrvKind: 'rmssd', steps: 7000, _f: { sleepMin: 50, hrv: 50, steps: 100 }, _ts: 100 })
    // An HRV of the other kind replaces it with its own kind, never one number under the other's name.
    const hrv = vitalsForServer(held, { days: { '2026-12-14': { hrv: 40 } }, hrvKind: 'sdnn' }, { now: 100, today })
    expect(hrv.map['2026-12-14']).toMatchObject({ hrv: 40, hrvKind: 'sdnn', _f: { sleepMin: 50, hrv: 100 } })
  })
  it('drops days, removals included, once they are older than the window', () => {
    const old = '2026-08-01'
    const out = vitalsForServer({ [old]: { steps: 1, _ts: 1 }, '2026-12-01': { _ts: 5 } }, { days: {} }, { now: 9, today })
    expect(out.map).toEqual({ '2026-12-01': { _ts: 5 } })
    expect(Object.keys(vitalsForServer({}, { days: { [old]: { steps: 1 } } }, { today }).map || {})).toEqual([])
    expect(VITALS_KEEP_DAYS).toBeGreaterThan(30)
  })
  it('clears with one stamped marker, which wins the merge over the server’s copy either way round', () => {
    const server = first({}).map
    const cleared = vitalsCleared(server, 500)
    expect(cleared).toEqual({ _clear: { _ts: 500 } })
    // Also over a copy that looks empty here, and always later than the marker it had.
    expect(vitalsCleared(undefined, 5)).toEqual({ _clear: { _ts: 5 } })
    expect(vitalsCleared(cleared, 400)).toEqual({ _clear: { _ts: 501 } })
    expect(serverVitalsDays(mergeStampedMap(cleared, server))).toEqual([])
    expect(serverVitalsDays(mergeStampedMap(server, cleared))).toEqual([])
  })
  // A removal the app was stopped in the middle of (lib/health-sync.js vClear) is put in again at the
  // next launch, with the stamp it was chosen at: the days after it stay, and twice changes nothing.
  it('a removal put in again keeps the days written after it and is put in once', () => {
    const today = '2026-12-15'
    const cur = { '2026-12-13': { steps: 3, _ts: 400 }, '2026-12-14': { steps: 4, _ts: 600 } }
    const again = vitalsClearAgain(cur, 500, today)
    expect(again).toEqual({ _clear: { _ts: 500 }, '2026-12-14': { steps: 4, _ts: 600 } })
    expect(vitalsClearAgain(again, 500, today)).toBeNull()
    expect(vitalsClearAgain({ _clear: { _ts: 700 } }, 500, today)).toBeNull()
    expect(vitalsClearAgain(undefined, 500, today)).toEqual({ _clear: { _ts: 500 } })
  })
  it('a removal also takes a day this phone never saw, and a phone turned on again writes after it', () => {
    const mine = first({}).map
    const other = { ...mine, '2026-12-10': { steps: 3000, _ts: 300 } }      // another phone, offline here
    const cleared = vitalsCleared(mine, 500)
    expect(serverVitalsDays(mergeStampedMap(other, cleared))).toEqual([])
    expect(serverVitalsDays(mergeStampedMap(cleared, other))).toEqual([])
    // Turned on again later: the first copy goes in after the marker and is read back.
    const again = vitalsForServer(mergeStampedMap(cleared, other), store, { now: 700, today })
    expect(again.map['2026-12-10']).toBeUndefined()
    expect(again.map._clear).toEqual({ _ts: 500 })
    expect(serverVitalsDays(again.map).map(x => x.d)).toEqual(['2026-12-14', '2026-12-15'])
    // A phone still on, whose read of a day did not move, does not bring it back over the removal.
    const sent = first({}).sent
    expect(vitalsForServer(cleared, store, { now: 800, today, sent }).map).toBeNull()
  })
  it('reads back the days with numbers, oldest first, within a window', () => {
    const map = { ...first({}).map, '2026-12-10': { _ts: 4 }, junk: { steps: 3 } }
    expect(serverVitalsDays(map)).toEqual([
      { d: '2026-12-14', sleepMin: 431, rhr: 54, hrv: 48, hrvKind: 'sdnn', steps: 9120 },
      { d: '2026-12-15', steps: 2300 },
    ])
    expect(serverVitalsDays(map, { from: '2026-12-15' }).map(x => x.d)).toEqual(['2026-12-15'])
    expect(serverVitalsDays(map, { to: '2026-12-14' }).map(x => x.d)).toEqual(['2026-12-14'])
    expect(serverVitalsDays(null)).toEqual([])
  })
  it('with today, never reads back a day older than the window, whatever `from` asks', () => {
    const map = { '2026-08-01': { steps: 1, _ts: 1 }, '2026-12-01': { steps: 2, _ts: 1 } }
    expect(serverVitalsDays(map, { today }).map(x => x.d)).toEqual(['2026-12-01'])
    expect(serverVitalsDays(map, { from: '2026-01-01', today }).map(x => x.d)).toEqual(['2026-12-01'])
    expect(serverVitalsDays(map, { from: '2026-12-02', today })).toEqual([])
  })
})
