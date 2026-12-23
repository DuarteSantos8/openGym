import { describe, expect, test } from 'vitest'
import { workoutsLeft, weekTargetOf } from './week-left.js'

// 2026-10-28 is a Wednesday; the week (Monday start) runs 26 Oct to 1 Nov.
const TODAY = '2026-10-28'
const routines = [{ id: 'A', name: 'Push', ex: [] }, { id: 'B', name: 'Pull', ex: [] }, { id: 'C', name: 'Legs', ex: [] }]
const wk = (d, rid = 'A') => ({ id: 'w' + d + rid, d, start: new Date(d + 'T10:00:00').getTime(), name: 'x', routineIds: [rid], entries: [] })
const base = extra => ({ weekStart: 1, routines, workouts: [], week: {}, ...extra })

describe('workouts left this week (#753)', () => {
  test('a fixed week counts its planned days down', () => {
    const S = base({ week: { 1: ['A'], 3: ['B'], 5: ['C'], 6: ['A'] }, workouts: [wk('2026-10-26')] })
    expect(workoutsLeft(S, TODAY)).toEqual({ left: 3, of: 4, done: 1 })
  })
  test('more workouts than planned is zero left, never negative', () => {
    const S = base({ week: { 1: ['A'] }, workouts: [wk('2026-10-26'), wk('2026-10-27', 'B')] })
    expect(workoutsLeft(S, TODAY)).toEqual({ left: 0, of: 1, done: 2 })
  })
  test('today’s planned routine still open is never "all done", however many came before (QA2 1.4.5)', () => {
    // Mon A, Tue B and Wed C planned; Mon, Tue and an extra on Mon already reach the count of 3.
    const S = base({ week: { 1: ['A'], 2: ['B'], 3: ['C'] }, workouts: [wk('2026-10-26'), wk('2026-10-26', 'B'), wk('2026-10-27', 'B')] })
    expect(workoutsLeft(S, TODAY)).toEqual({ left: 1, of: 3, done: 3 })
    // Today's Legs logged: done for real.
    expect(workoutsLeft({ ...S, workouts: [...S.workouts, wk(TODAY, 'C')] }, TODAY).left).toBe(0)
    // Today moved to rest: nothing open.
    expect(workoutsLeft({ ...S, dayPlan: { [TODAY]: 'rest' } }, TODAY).left).toBe(0)
  })
  test('extra sessions cannot clear the upcoming scheduled days (#2205)', () => {
    const week = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [i, ['A']]))
    const workouts = ['14', '15', '16', '17', '18'].map(d => wk('2026-12-' + d))
    workouts.push(wk('2026-12-14', 'B'), wk('2026-12-16', 'B'))
    const S = base({ week, workouts })
    expect(workoutsLeft(S, '2026-12-18')).toEqual({ left: 2, of: 7, done: 7 })
    expect(workoutsLeft(S, '2026-12-19')).toEqual({ left: 2, of: 7, done: 7 })
    S.workouts = [...workouts, wk('2026-12-19')]
    expect(workoutsLeft(S, '2026-12-19')).toEqual({ left: 1, of: 7, done: 8 })
    expect(workoutsLeft(S, '2026-12-20').left).toBe(1)
    expect(workoutsLeft({ ...S, workouts: [...S.workouts, wk('2026-12-20')] }, '2026-12-20').left).toBe(0)
  })
  test('upcoming days respect the configured week boundary and day overrides', () => {
    const S = base({
      week: { 1: ['A'], 5: ['B'], 6: ['C'], 0: ['A'] },
      workouts: [wk('2026-12-14'), wk('2026-12-14', 'B'), wk('2026-12-15', 'C'), wk('2026-12-18', 'B')],
      dayPlan: { '2026-12-19': 'rest' },
    })
    // Saturday was excused, but Sunday still belongs to this Monday-start week.
    expect(workoutsLeft(S, '2026-12-18').left).toBe(1)
    // With a Sunday start, Sunday instead belongs to the following week.
    expect(workoutsLeft({ ...S, weekStart: 0 }, '2026-12-18').left).toBe(0)
    // A removed routine isn't a planned day; an override to a real routine is.
    const gone = { ...S, week: { ...S.week, 0: ['gone'] } }
    expect(workoutsLeft(gone, '2026-12-18').left).toBe(0)
    expect(workoutsLeft({ ...gone, dayPlan: { ...gone.dayPlan, '2026-12-20': 'C' } }, '2026-12-18').left).toBe(1)
  })
  test('a combined upcoming day counts once and a coach queue keeps its session count', () => {
    const workouts = [wk('2026-10-26'), wk('2026-10-26', 'B'), wk('2026-10-27')]
    const S = base({ week: { 1: ['A'], 5: ['B', 'C'] }, workouts })
    expect(workoutsLeft(S, TODAY)).toEqual({ left: 1, of: 2, done: 3 })
    const queue = { ids: ['B', 'C'], since: 0, startsOn: '2026-10-26', label: '' }
    const coach = base({ queue, workouts: [] })
    expect(workoutsLeft(coach, TODAY)).toEqual({ left: 2, of: 2, done: 0 })
  })
  test('a waiting coach queue does not replace or double-count this fixed week', () => {
    // The queue starts on a rest day and includes today's routine. It must not add a fourth
    // planned day or reopen Monday when that routine was logged before the coach week.
    const queue = { ids: ['A', 'B'], since: Date.parse('2026-10-26T18:00:00'), startsOn: '2026-10-27', label: '' }
    const S = base({
      week: { 1: ['A'], 3: ['B'], 5: ['C'] }, queue,
      workouts: [wk('2026-10-26'), wk('2026-10-26', 'B'), wk('2026-10-26', 'C')],
    })
    expect(workoutsLeft(S, '2026-10-26')).toEqual({ left: 2, of: 3, done: 3 })
    // A stale local rotation selection must not hide those weekdays under the waiting coach.
    expect(workoutsLeft({ ...S, scheduleMode: 'rotation', rotation: { id: 'old', sequence: ['A', 'B', 'C'] } }, '2026-10-26')).toEqual({ left: 2, of: 3, done: 3 })
    // Once the coach queue actually starts, its sessions count normally.
    expect(workoutsLeft(S, '2026-10-27')).toEqual({ left: 1, of: 3, done: 3 })
  })
  test('a waiting queue repeating the last fixed routine does not reopen a completed week', () => {
    const queue = { ids: ['A'], since: Date.parse('2026-10-30T18:00:00'), startsOn: '2026-11-02', label: '' }
    const S = base({ week: { 5: ['A'] }, queue, workouts: [wk('2026-10-30')] })
    expect(workoutsLeft(S, '2026-10-30')).toEqual({ left: 0, of: 1, done: 1 })
  })
  test('a fulfilled future pin stays closed while the coach queue is waiting', () => {
    const queue = { ids: ['B'], since: Date.parse('2026-10-27T09:00:00'), startsOn: '2026-10-29', label: '' }
    const S = base({
      week: { 1: ['A'] }, queue,
      workouts: [wk('2026-10-26'), wk('2026-10-27', 'B')],
      dayPlan: { '2026-10-30': 'B' },
    })
    const before = JSON.stringify(S)
    expect(workoutsLeft(S, TODAY)).toEqual({ left: 0, of: 1, done: 2 })
    expect(JSON.stringify(S)).toBe(before)
    // Removing a fulfilled override exposes the ordinary weekday, not an artificial rest day.
    expect(workoutsLeft({ ...S, week: { ...S.week, 5: ['C'] } }, TODAY)).toEqual({ left: 1, of: 2, done: 2 })
    // A pin dated in next week's own calendar week is not fulfilled by this week's early log.
    const nextWeek = { ...S, queue: { ...queue, startsOn: '2026-11-02' }, dayPlan: { '2026-11-02': 'B' } }
    expect(workoutsLeft(nextWeek, TODAY)).toEqual({ left: 0, of: 1, done: 2 })
    expect(workoutsLeft({ ...nextWeek, week: {} }, '2026-11-02')).toEqual({ left: 1, of: 1, done: 1 })

  })
  test('a combined future pick of fulfilled pins stays closed while waiting', () => {
    const queue = { ids: ['B', 'C'], since: Date.parse('2026-10-27T09:00:00'), startsOn: '2026-10-29', label: '' }
    const S = base({
      week: { 1: ['A'] }, queue,
      workouts: [wk('2026-10-26'), wk('2026-10-27', 'B'), wk('2026-10-27', 'C')],
      dayPlan: { '2026-10-30': 'B' }, dayPlanIds: { '2026-10-30': ['B', 'C'] },
    })
    const before = JSON.stringify(S)
    expect(workoutsLeft(S, TODAY)).toEqual({ left: 0, of: 1, done: 3 })
    expect(JSON.stringify(S)).toBe(before)
    // An outstanding routine in the same combined pick must still count.
    expect(workoutsLeft({ ...S, workouts: S.workouts.slice(0, 2) }, TODAY)).toEqual({ left: 1, of: 1, done: 2 })
  })
  test('a combined pick of a fulfilled pin and an already logged own routine stays closed', () => {
    const queue = { ids: ['B'], since: Date.parse('2026-10-27T09:00:00'), startsOn: '2026-10-29', label: '' }
    const S = base({
      week: { 1: ['A'] }, queue,
      workouts: [wk('2026-10-26'), wk('2026-10-27', 'B'), wk(TODAY)],
      dayPlan: { [TODAY]: 'B' }, dayPlanIds: { [TODAY]: ['B', 'A'] },
    })
    expect(workoutsLeft(S, TODAY)).toEqual({ left: 0, of: 1, done: 3 })
    expect(workoutsLeft({ ...S, workouts: S.workouts.slice(0, 2) }, TODAY)).toEqual({ left: 1, of: 1, done: 2 })
    // The completed pin can be the second pick too.
    expect(workoutsLeft({ ...S, dayPlan: { [TODAY]: 'A' }, dayPlanIds: { [TODAY]: ['A', 'B'] } }, TODAY)).toEqual({ left: 0, of: 1, done: 3 })
  })
  test('day overrides do not change the recurring weekday plan count', () => {
    const S = base({ week: { 1: ['A'] }, dayPlan: { '2026-10-28': 'B', '2026-10-30': 'C' } })
    expect(workoutsLeft(S, '2026-10-26')).toEqual({ left: 1, of: 1, done: 0 })
    expect(workoutsLeft({ ...S, week: {} }, '2026-10-26')).toBeNull()
  })
  test('last week does not count', () => {
    const S = base({ week: { 1: ['A'], 3: ['B'] }, workouts: [wk('2026-10-20')] })
    expect(workoutsLeft(S, TODAY).left).toBe(2)
  })
  test('nothing planned, nothing said', () => {
    expect(workoutsLeft(base(), TODAY)).toBe(null)
    expect(workoutsLeft(null, TODAY)).toBe(null)
  })
  test('a rotation counts down its weekly target, and says nothing without one', () => {
    const rotation = { id: 'rot', sequence: ['A', 'B', 'C'], label: '' }
    const queue = { ids: ['A', 'B', 'C'], since: 0, startsOn: '2026-10-01', label: '', rotationId: 'rot' }
    const S = base({ rotation, queue, workouts: [wk('2026-10-26'), wk('2026-10-27', 'B')] })
    expect(workoutsLeft(S, TODAY)).toBe(null)
    expect(workoutsLeft({ ...S, weekTarget: 4 }, TODAY)).toEqual({ left: 2, of: 4, done: 2 })
  })
  test('the target is 1 to 7, anything else is none', () => {
    expect(weekTargetOf({ weekTarget: 3 })).toBe(3)
    expect(weekTargetOf({ weekTarget: 0 })).toBe(null)
    expect(weekTargetOf({ weekTarget: 9 })).toBe(null)
    expect(weekTargetOf({})).toBe(null)
  })
})
