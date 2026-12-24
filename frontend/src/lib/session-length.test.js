// "Usually 52 min" and the preset of "Log a past workout" (lib/session-length.ts): only lengths
// somebody timed count, and only this routine's.
import { describe, expect, it } from 'vitest'
import { clockedMinutes, lastClocked, plannedMinutes, usualMinutes, usualSlot } from './session-length.ts'
import { backfillEnd, markAllSetsDone } from './backfill.js'
import { buildCompletedWorkout } from './finish-workout.ts'
import { stampWorkout } from './sync-merge.ts'
import { pauseWorkout, resumeWorkout } from './workout-pause.js'

const MIN = 60000
const at = (day, time) => new Date(`2026-11-${String(day).padStart(2, '0')}T${time}:00`).getTime()
// Ticked while it ran, as a live session is; `ticks` null for one without tick times.
const W = (day, min, { time = '17:00', ids = ['push'], ticks, ...more } = {}) => {
  const start = at(day, time)
  const when = ticks === undefined ? [start + 5 * MIN, start + min * MIN - MIN] : ticks
  return { id: 'w' + day, d: `2026-11-${String(day).padStart(2, '0')}`, start, end: start + min * MIN, routineIds: ids,
    entries: [{ id: '0025', sets: when ? when.map(t => ({ w: 60, r: 8, done: true, at: t })) : [{ w: 60, r: 8, done: true }] }], ...more }
}
const S = (...workouts) => ({ workouts })

describe('usualMinutes', () => {
  it('is the median of the last five of the routine', () => {
    expect(usualMinutes(S(W(1, 200), W(2, 50), W(3, 52), W(4, 90), W(5, 48), W(6, 55)), ['push'])).toBe(52)
    expect(usualMinutes(S(W(1, 50), W(2, 55)), ['push'])).toBe(53)
  })
  it('needs two, of this routine and no other', () => {
    expect(usualMinutes(S(W(1, 50)), ['push'])).toBeNull()
    expect(usualMinutes(S(W(1, 50), W(2, 50, { ids: ['pull'] }), W(3, 80, { ids: ['push', 'core'] })), ['push'])).toBeNull()
    expect(usualMinutes(S(W(1, 80, { ids: ['push', 'core'] }), W(2, 90, { ids: ['core', 'push'] })), ['push', 'core'])).toBe(85)
    expect(usualMinutes(S(W(1, 50), W(2, 60)), [])).toBeNull()
  })
  it('reads the routine of a record from before several per session', () => {
    const old = d => ({ ...W(d, 40), routineIds: undefined, routineId: 'push' })
    expect(usualMinutes(S(old(1), old(2)), ['push'])).toBe(40)
  })
  it('goes by the date, not by the place in the log', () => {
    expect(lastClocked(S(W(9, 50), W(2, 40), W(5, 45)), ['push'], 2).map(w => w.d)).toEqual(['2026-11-09', '2026-11-05'])
  })
})

describe('clockedMinutes leaves out', () => {
  it('forgotten workouts', () => {
    expect(clockedMinutes(W(1, 60, { autoEnded: 'idle' }))).toBeNull()
    expect(clockedMinutes(W(1, 60, { autoEnded: 'left' }))).toBeNull()
    expect(clockedMinutes(W(1, 30 * 60))).toBeNull()
  })
  it('an import without a length, and keeps one with', () => {
    expect(clockedMinutes(W(1, 0, { ticks: null }))).toBeNull()
    expect(clockedMinutes({ ...W(1, 50), end: undefined })).toBeNull()
    expect(clockedMinutes(W(1, 47, { ticks: null }))).toBe(47)
  })
  it('one written down afterwards', () => {
    expect(clockedMinutes(W(1, 60, { ticks: [at(2, '09:00'), at(2, '09:01')] }))).toBeNull()
    // written down ten minutes after it was over
    expect(clockedMinutes(W(1, 60, { ticks: [at(1, '18:10'), at(1, '18:11')] }))).toBeNull()
  })
  it('one written down without a tick: Mark all sets done, or typed as text', () => {
    const base = { d: '2026-11-01', start: at(1, '18:00'), routineIds: ['push'], name: 'Push', cur: 0, backfill: { durationMin: 60, replaceId: null } }
    const A = { ...base, id: 'k3', entries: markAllSetsDone([{ id: '0025', target: { id: '0025' }, sets: [{ w: 60, r: 8, done: false }] }]) }
    const filed = stampWorkout(buildCompletedWorkout(A, { end: backfillEnd(A), prs: [], snapshotFor: () => null }))
    expect(filed.end - filed.start).toBe(60 * MIN)
    expect(clockedMinutes(filed)).toBeNull()
    expect(clockedMinutes({ ...W(1, 60, { ticks: null }), id: 'mw1abc' })).toBeNull()
    // an import with a length stays one, also after an edit
    expect(clockedMinutes({ ...W(1, 47, { ticks: null }), id: 'iw1abc', _ts: 5 })).toBe(47)
  })
  it('the time paused', () => {
    const start = at(1, '17:00'), A = { start, entries: [] }
    pauseWorkout(A, start + 20 * MIN); resumeWorkout(A, start + 50 * MIN)
    expect(clockedMinutes({ ...W(1, 0), start: A.start, end: start + 80 * MIN })).toBe(50)
  })
})

describe('plannedMinutes', () => {
  const sets = (n, row) => Array.from({ length: n }, () => ({ ...row }))
  const E = (rows, target = {}, more = {}) => ({ id: '0025', target, sets: rows, ...more })
  it('adds work, rest and setup, to five minutes', () => {
    // 4 lifts of 3 × 10 at 90 s: (3 × 40 + 2 × 90 + 90) s each
    expect(plannedMinutes(Array.from({ length: 4 }, () => E(sets(3, { r: 10 }))), 90)).toBe(25)
    expect(plannedMinutes([])).toBeNull()
    expect(plannedMinutes([E([])])).toBeNull()
  })
  it('takes the rest of the exercise, none at all and cardio at their word', () => {
    const long = plannedMinutes([E(sets(5, { r: 5 }), { restSec: 300 })], 90)
    expect(long).toBe(25)
    expect(plannedMinutes([E(sets(5, { r: 5 }), { restOff: true })], 90)).toBe(5)
    expect(plannedMinutes([{ id: '3666', target: { mode: 'cardio' }, sets: [{ min: 30, speed: 9 }] }])).toBe(30)
  })
  it('a superset rests once a round', () => {
    const pair = sg => [E(sets(4, { r: 10 }), {}, sg), E(sets(4, { r: 10 }), {}, sg)]
    expect(plannedMinutes(pair({ sg: 'a' }), 180)).toBeLessThan(plannedMinutes(pair({}), 180))
  })
})

describe('usualSlot', () => {
  it('is the middle start and the usual length, to five minutes', () => {
    const log = S(W(1, 48, { time: '06:32' }), W(2, 51, { time: '17:04' }), W(3, 56, { time: '17:11' }))
    expect(usualSlot(log, ['push'])).toEqual({ time: '17:05', min: 50 })
  })
  it('takes the routine’s own, any workout’s without one, and nothing without a log', () => {
    const log = S(W(1, 30, { ids: ['pull'], time: '07:00' }), W(2, 60, { time: '19:00' }))
    expect(usualSlot(log, ['pull'])).toEqual({ time: '07:00', min: 30 })
    expect(usualSlot(log, ['legs'])).toEqual({ time: '19:00', min: 45 })
    expect(usualSlot(S(), ['push'])).toBeNull()
    expect(usualSlot({}, [])).toBeNull()
  })
  it('never says 24:00', () => {
    expect(usualSlot(S(W(1, 60, { time: '23:59' })), []).time).toBe('23:55')
  })
})
