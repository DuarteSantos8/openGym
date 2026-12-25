// #976: a paused workout's clock stands still, the pause is not counted in its length, it
// survives a reload (it lives in S.active), and finishing while paused ends it at the pause.
import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { isPaused, canPause, pauseWorkout, resumeWorkout, elapsedMs, stopAt, pauseSpans, pausedBetween, liveStartAt, firstTickAt, latestStart, setLiveStart, anyTicked, noteTick, wallSec, wallToMs, wallMax, wallMissing, dayOf } from './workout-pause.js'
import { buildCompletedWorkout, sessionEnd } from './finish-workout.ts'

const live = () => ({ id: 'a', d: '2026-11-03', start: 1_000_000, cur: 0, entries: [] })

describe('pausing a workout (#976)', () => {
  it('stands the clock still, and resuming moves the start on by the pause', () => {
    const A = live()
    pauseWorkout(A, 1_600_000)
    expect(isPaused(A)).toBe(true)
    expect(elapsedMs(A, 9_999_999)).toBe(600_000)
    pauseWorkout(A, 2_000_000)                    // pausing twice keeps the first pause
    expect(A.pausedAt).toBe(1_600_000)
    resumeWorkout(A, 1_900_000)
    expect(isPaused(A)).toBe(false)
    expect(A.start).toBe(1_300_000)
    expect(A.pausedMs).toBe(300_000)
    expect(elapsedMs(A, 2_000_000)).toBe(700_000)
    expect(JSON.parse(JSON.stringify(A))).toEqual(A)   // a reload reads the same thing back
  })
  it('keeps each pause for the session end, so a long pause between sets is no forgotten workout (#1021)', () => {
    const MIN = 60_000
    const T0 = 1_000_000_000_000
    const A = { ...live(), start: T0, entries: [{ id: 'x', sets: [0, 5].map(m => ({ done: true, w: 50, r: 8, at: T0 + m * MIN })) }] }
    pauseWorkout(A, T0 + 10 * MIN)
    expect(pauseSpans(A, T0 + 30 * MIN)).toEqual([{ from: T0 + 10 * MIN, to: T0 + 30 * MIN }])
    resumeWorkout(A, T0 + 50 * MIN)
    expect(A.pauses).toEqual([{ from: T0 + 10 * MIN, to: T0 + 50 * MIN }])
    expect(pausedBetween(A.pauses, T0, T0 + 60 * MIN)).toBe(40 * MIN)
    A.entries[0].sets.push({ done: true, w: 50, r: 8, at: T0 + 55 * MIN })
    const end = sessionEnd(A, T0 + 60 * MIN)
    expect(end).toBe(T0 + 60 * MIN)
    const w = buildCompletedWorkout(A, { end })
    expect((w.end - w.start) / MIN).toBe(20)   // 60 on the clock, 40 of it paused
    expect(w.pauses).toBeUndefined()           // live bookkeeping, not part of the saved workout
  })
  it('accounts for a long pause after the last set when finished late without new sets', () => {
    const MIN = 60_000
    const T0 = 1_000_000_000_000
    const A = { ...live(), start: T0, entries: [{ id: 'x', sets: [{ done: true, w: 50, r: 8, at: T0 + 10 * MIN }] }] }
    pauseWorkout(A, T0 + 15 * MIN)
    resumeWorkout(A, T0 + 45 * MIN)
    const end = sessionEnd(A, T0 + 90 * MIN)
    expect(end).toBe(T0 + 40 * MIN)
    const w = buildCompletedWorkout(A, { end })
    expect(w.start).toBe(T0 + 30 * MIN)
    expect(w.end).toBe(T0 + 40 * MIN)
    expect((w.end - w.start) / MIN).toBe(10)
  })
  it('only pauses a live workout', () => {
    expect(canPause({ ...live(), backfill: { durationMin: 60 } })).toBe(false)
    expect(canPause({ ...live(), editingWorkoutId: 'w1' })).toBe(false)
    const B = { ...live(), backfill: { durationMin: 60 } }
    pauseWorkout(B, 2_000_000)
    expect(isPaused(B)).toBe(false)
  })
  it('a workout finished while paused ends at the pause', () => {
    const A = pauseWorkout(live(), 1_600_000)
    expect(stopAt(A, 5_000_000)).toBe(1_600_000)
    expect(stopAt(live(), 5_000_000)).toBe(5_000_000)
    const w = buildCompletedWorkout(A, { end: 5_000_000 })
    expect(w.end).toBe(1_600_000)
    expect(w.start).toBe(1_000_000)
  })
})

describe('moving the start of a running workout', () => {
  const MIN = 60_000
  const T0 = 1_000_000_000_000
  const at = m => T0 + m * MIN
  const running = (sets = []) => ({ ...live(), start: T0, entries: [{ id: 'x', sets }] })
  const tick = m => ({ done: true, w: 50, r: 8, at: at(m) })

  it('started on the way in, then a 15-minute wait: the clock counts from when training began', () => {
    const A = running()
    expect(setLiveStart(A, at(15), at(20))).toBeNull()
    expect(A.start).toBe(at(15))
    expect(elapsedMs(A, at(20))).toBe(5 * MIN)
    expect(liveStartAt(A)).toBe(at(15))
    A.entries[0].sets.push(tick(25))
    const end = sessionEnd(A, at(26))
    const w = buildCompletedWorkout(A, { end })
    expect(w.start).toBe(at(15))
    expect((w.end - w.start) / MIN).toBe(11)
  })
  it('"Start now" sets the clock back to 0:00', () => {
    const A = running()
    expect(setLiveStart(A, at(12), at(12))).toBeNull()
    expect(elapsedMs(A, at(12))).toBe(0)
  })
  it('can move the start earlier too, for a workout started late', () => {
    const A = running([tick(3)])
    expect(setLiveStart(A, at(-10), at(5))).toBeNull()
    expect(elapsedMs(A, at(5))).toBe(15 * MIN)
  })
  it('refuses a start in the future, after the running pause or after the first set', () => {
    const A = running([tick(10)])
    expect(setLiveStart(A, at(30), at(20))).toBe('future')
    expect(setLiveStart(A, at(12), at(20))).toBe('afterSet')
    expect(A.start).toBe(T0)                      // a refused move leaves the workout alone
    const B = running()
    pauseWorkout(B, at(8))
    expect(setLiveStart(B, at(9), at(20))).toBe('future')
    expect(latestStart(B, at(20))).toBe(at(8))
    expect(latestStart(A, at(20))).toBe(at(10))
    expect(firstTickAt(A)).toBe(at(10))
    expect(firstTickAt(running([{ done: false, w: 50, r: 8, at: at(1) }]))).toBeNull()
  })
  it('only moves a live workout', () => {
    expect(setLiveStart({ ...live(), backfill: { durationMin: 60 } }, 900_000, 2_000_000)).toBe('notLive')
    expect(setLiveStart({ ...live(), editingWorkoutId: 'w1' }, 900_000, 2_000_000)).toBe('notLive')
  })
  it('keeps the pauses after the new start, cuts one that spans it and drops the ones before', () => {
    const A = running()
    pauseWorkout(A, at(5)); resumeWorkout(A, at(10))     // before the new start: dropped
    pauseWorkout(A, at(18)); resumeWorkout(A, at(25))    // spans it: 22–25 kept
    pauseWorkout(A, at(30)); resumeWorkout(A, at(32))    // after it: kept
    expect(liveStartAt(A)).toBe(T0)
    expect(setLiveStart(A, at(22), at(40))).toBeNull()
    expect(A.pauses).toEqual([{ from: at(22), to: at(25) }, { from: at(30), to: at(32) }])
    expect(A.pausedMs).toBe(5 * MIN)
    expect(liveStartAt(A)).toBe(at(22))
    expect(elapsedMs(A, at(40))).toBe(13 * MIN)          // 18 on the clock, 5 of it paused
    expect(JSON.parse(JSON.stringify(A))).toEqual(A)
  })
  it('a pause still running stays, and the clock still stands at it', () => {
    const A = running()
    pauseWorkout(A, at(5)); resumeWorkout(A, at(10))
    pauseWorkout(A, at(30))
    expect(setLiveStart(A, at(12), at(40))).toBeNull()
    expect(A.pauses).toBeUndefined()
    expect(A.pausedMs).toBeUndefined()
    expect(isPaused(A)).toBe(true)
    expect(elapsedMs(A, at(40))).toBe(18 * MIN)
    resumeWorkout(A, at(45))
    expect(elapsedMs(A, at(50))).toBe(23 * MIN)
  })
})

describe('the first tick, whichever way it was ticked (PR #2117 review)', () => {
  const MIN = 60_000
  const T0 = 1_000_000_000_000
  const at = m => T0 + m * MIN
  const side = (L, R, rowAt) => ({ w: 20, r: 10, done: L && R, ...(rowAt ? { at: rowAt } : {}), sides: { L: { w: 20, r: 10, done: L }, R: { w: 20, r: 10, done: R } } })
  const running = sets => ({ id: 'w', d: '2026-12-17', start: T0, entries: [{ id: 'x', sets }] })

  it('one side of a unilateral set counts, though the row is not done yet', () => {
    const A = running([side(true, false, at(10))])
    expect(anyTicked(A)).toBe(true)
    expect(firstTickAt(A)).toBe(at(10))
    expect(setLiveStart(A, at(12), at(20))).toBe('afterSet')
  })
  it('the second side moves the row on, the workout keeps the first', () => {
    const A = running([side(true, false, at(10))])
    noteTick(A, at(10))
    A.entries[0].sets[0] = side(true, true, at(15))          // the right side, five minutes later
    noteTick(A, at(15))
    expect(A.tickedAt).toBe(at(10))
    expect(firstTickAt(A)).toBe(at(10))
  })
  it('"Mark all sets done" stamps no row: the workout notes when, and anything ticked counts', () => {
    const A = running([{ w: 60, r: 8, done: true }])
    expect(anyTicked(A)).toBe(true)
    expect(firstTickAt(A)).toBeNull()
    noteTick(A, at(30))
    expect(setLiveStart(A, at(31), at(40))).toBe('afterSet')
    expect(setLiveStart(A, at(25), at(40))).toBeNull()
  })
  it('a tick from the watch keeps the time at the wrist, whatever a later correction stamps', () => {
    const A = running([{ w: 60, r: 8, done: true, at: at(12) }])
    noteTick(A, at(12))                                        // heard on the phone at 12
    noteTick(A, at(10))                                        // the watch says it was ticked at 10
    A.entries[0].sets[0].at = at(16)                           // a Wear OS correction moves the row on
    expect(firstTickAt(A)).toBe(at(10))
    expect(setLiveStart(A, at(11), at(20))).toBe('afterSet')
  })
  it('a past workout being logged or edited notes nothing', () => {
    const B = { ...running([]), backfill: { durationMin: 60 } }
    noteTick(B, at(5))
    expect(B.tickedAt).toBeUndefined()
    expect(anyTicked(running([{ w: 1, r: 1 }]))).toBe(false)
  })
})

describe('a time of day on the wheels, where the clocks go back (PR #2117 review)', () => {
  const tz = process.env.TZ
  beforeEach(() => { process.env.TZ = 'America/New_York' })
  afterEach(() => { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz })
  // 1 November 2026: 02:00 EDT becomes 01:00 EST, so 01:00 to 01:59 happens twice.
  const EDT = (h, m) => Date.UTC(2026, 10, 1, h + 4, m)
  const EST = (h, m) => Date.UTC(2026, 10, 1, h + 5, m)
  const sec = (h, m, s = 0) => h * 3600 + m * 60 + s

  it('a workout begun at 01:50 EDT, the sheet opened at 01:10 EST', () => {
    const began = EDT(1, 50), now = EST(1, 10)
    expect(wallSec(began)).toBe(sec(1, 50))
    // The hour before the change still counts, though the clock now reads 01:10.
    expect(wallMax(began, now)).toBe(sec(1, 59, 59))
    // An untouched start is the start; 01:55 is 01:55 EDT; 01:05 is five minutes ago, in EST.
    expect(wallToMs(began, sec(1, 50), now)).toBe(began)
    expect(wallToMs(began, sec(1, 55), now)).toBe(EDT(1, 55))
    expect(wallToMs(began, sec(1, 5), now)).toBe(EST(1, 5))
    const A = { id: 'w', d: '2026-11-01', start: began, entries: [] }
    expect(setLiveStart(A, wallToMs(began, sec(1, 55), now), now)).toBeNull()
    expect(elapsedMs(A, now)).toBe(15 * 60_000)
  })
  it('elsewhere in the day there is one moment, and the latest is the clock', () => {
    const began = EST(9, 0), now = EST(9, 40)
    expect(wallMax(began, now)).toBe(sec(9, 40))
    expect(wallToMs(began, sec(9, 20), now)).toBe(EST(9, 20))
    expect(wallMax(began, now + 24 * 3600e3)).toBe(86399)
  })
})

describe('the last two edge cases (PR #2117 review)', () => {
  const tz = process.env.TZ
  afterEach(() => { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz })

  it('begun at 23:50, Start now at 00:10: the workout moves to the new day with its start', () => {
    process.env.TZ = 'Asia/Singapore'
    const began = new Date(2026, 11, 16, 23, 50).getTime()
    const now = new Date(2026, 11, 17, 0, 10).getTime()
    const A = { id: 'w', d: '2026-12-16', start: began, entries: [] }
    expect(setLiveStart(A, now, now)).toBeNull()
    expect(A.d).toBe('2026-12-17')
    expect(dayOf(now)).toBe('2026-12-17')
    // and back again, the day follows
    expect(setLiveStart(A, began, now)).toBeNull()
    expect(A.d).toBe('2026-12-16')
  })
  it('where the clocks go forward, the skipped hour is no time of that day', () => {
    process.env.TZ = 'America/New_York'
    // 8 March 2026: 02:00 EST becomes 03:00 EDT.
    const day = Date.UTC(2026, 2, 8, 17)                        // that afternoon
    const sec = (h, m, s = 0) => h * 3600 + m * 60 + s
    expect(wallMissing(day, sec(2, 30))).toBe(true)
    expect(wallMissing(day, sec(2, 0))).toBe(true)
    expect(wallMissing(day, sec(2, 59, 59))).toBe(true)
    expect(wallMissing(day, sec(1, 59, 59))).toBe(false)
    expect(wallMissing(day, sec(3, 0))).toBe(false)
    process.env.TZ = 'Asia/Singapore'                          // no change of clocks: none skipped
    expect(wallMissing(Date.UTC(2026, 2, 8, 4), sec(2, 30))).toBe(false)
  })
})
