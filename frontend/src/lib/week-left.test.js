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
