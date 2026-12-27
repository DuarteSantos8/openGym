import { describe, expect, test } from 'vitest'
import { workoutsLeft, weekTargetOf, weekDoneBy } from './week-left.js'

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
    // Mon A, Tue B and Wed C planned; Mon and Tue are done, the extra on Mon is no third day.
    const S = base({ week: { 1: ['A'], 2: ['B'], 3: ['C'] }, workouts: [wk('2026-10-26'), wk('2026-10-26', 'B'), wk('2026-10-27', 'B')] })
    expect(workoutsLeft(S, TODAY)).toEqual({ left: 1, of: 3, done: 2 })
    // Today's Legs logged: done for real.
    expect(workoutsLeft({ ...S, workouts: [...S.workouts, wk(TODAY, 'C')] }, TODAY).left).toBe(0)
    // Today moved to rest: nothing open.
    expect(workoutsLeft({ ...S, dayPlan: { [TODAY]: 'rest' } }, TODAY).left).toBe(0)
  })
  // #2205: every day planned, some with two workouts (light in the morning, the main one later).
  describe('two workouts on one day are one day of the plan', () => {
    const every = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(d => [d, ['A']]))
    // Mon to Fri trained, Mon and Wed twice: 7 workouts, 5 of 7 days.
    const week = ['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30'].map(d => wk(d))
    const S = base({ week: every, workouts: [...week, wk('2026-10-26', 'B'), wk('2026-10-28', 'B')] })
    test('Friday still has the weekend ahead', () => {
      expect(workoutsLeft(S, '2026-10-30')).toEqual({ left: 2, of: 7, done: 5 })
    })
    test('Sunday before training has one left, after it none', () => {
      const sat = { ...S, workouts: [...S.workouts, wk('2026-10-31')] }
      expect(workoutsLeft(sat, '2026-11-01')).toEqual({ left: 1, of: 7, done: 6 })
      expect(workoutsLeft({ ...sat, workouts: [...sat.workouts, wk('2026-11-01')] }, '2026-11-01')).toEqual({ left: 0, of: 7, done: 7 })
    })
    test('an extra that is also a later day’s routine does not tick that day', () => {
      const P = base({ week: { 1: ['A'], 2: ['A'], 3: ['A'], 6: ['B'], 0: ['B'] }, workouts: [wk('2026-10-26'), wk('2026-10-26', 'B'), wk('2026-10-27'), wk('2026-10-27', 'B'), wk(TODAY)] })
      expect(workoutsLeft(P, TODAY)).toEqual({ left: 2, of: 5, done: 3 })
    })
    test('both sessions of a day trained separately are needed today', () => {
      const P = base({ week: { 3: ['A', 'B'], 5: ['C'] }, workouts: [wk(TODAY)] })
      expect(workoutsLeft(P, TODAY).left).toBe(2)
      expect(workoutsLeft({ ...P, workouts: [wk(TODAY), wk(TODAY, 'B')] }, TODAY).left).toBe(1)
    })
    test('the week runs from the profile’s first day', () => {
      // Sunday 25 Oct opens a Sunday week and closes a Monday one.
      const P = base({ week: { 0: ['A'], 1: ['B'], 5: ['C'] }, workouts: [wk('2026-10-25'), wk('2026-10-25', 'B'), wk('2026-10-26', 'B')] })
      expect(workoutsLeft({ ...P, weekStart: 0 }, TODAY)).toEqual({ left: 1, of: 3, done: 2 })
      expect(workoutsLeft(P, TODAY)).toEqual({ left: 2, of: 3, done: 1 })
    })
  })
  // #2241: next week's plan starts with the routine that finished this one.
  test('a coach week that has not started yet does not reopen a day that is done', () => {
    const queue = { ids: ['C', 'A'], since: Date.parse('2026-10-30T18:00:00'), startsOn: '2026-11-02', label: '' }
    const S = base({ week: { 1: ['A'], 5: ['C'] }, queue, workouts: [wk('2026-10-26')] })
    expect(workoutsLeft(S, '2026-10-30')).toEqual({ left: 1, of: 2, done: 1 })
    const done = { ...S, workouts: [...S.workouts, wk('2026-10-30', 'C')] }
    expect(workoutsLeft(done, '2026-10-30')).toEqual({ left: 0, of: 2, done: 2 })
    expect(weekDoneBy(done, done.workouts[1], '2026-10-30')).toBe(2)
  })
  describe('moved days', () => {
    const plan = { 1: ['A'], 3: ['B'], 5: ['C'] }
    test('a missed day made up on a free day counts, with its routine or without', () => {
      const S = base({ week: plan, workouts: [wk('2026-10-27', 'A')] })
      expect(workoutsLeft(S, TODAY)).toEqual({ left: 2, of: 3, done: 1 })
      expect(workoutsLeft({ ...S, workouts: [wk('2026-10-27', 'zz')] }, TODAY).left).toBe(2)
    })
    test('done early on a free day counts, another routine there does not', () => {
      const S = base({ week: plan, workouts: [wk('2026-10-26'), wk(TODAY, 'B'), wk('2026-10-29', 'C')] })
      expect(workoutsLeft(S, '2026-10-29').left).toBe(0)
      expect(workoutsLeft({ ...S, workouts: [wk('2026-10-26'), wk(TODAY, 'B'), wk('2026-10-29', 'A')] }, '2026-10-29').left).toBe(1)
    })
    test('a day rescheduled on the day sheet follows the week strip', () => {
      const S = base({ week: plan, dayPlan: { '2026-10-30': 'rest', '2026-10-31': 'C' }, workouts: [wk('2026-10-26')] })
      expect(workoutsLeft(S, TODAY)).toEqual({ left: 2, of: 3, done: 1 })
      expect(workoutsLeft({ ...S, dayPlan: { '2026-10-30': 'rest' } }, TODAY)).toEqual({ left: 1, of: 2, done: 1 })
    })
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

// 1.4.9: a starter plan picked on a Wednesday has no missed Monday (lib/week-from.ts).
describe('a plan that starts mid-week', () => {
  const week = { 1: ['A'], 3: ['B'], 5: ['C'] }
  const weekFrom = { 1: TODAY, 3: TODAY, 5: TODAY }
  test('counts only the days from its start on', () => {
    expect(workoutsLeft(base({ week, weekFrom }), TODAY)).toEqual({ left: 2, of: 2, done: 0 })
    expect(workoutsLeft(base({ week }), TODAY)).toEqual({ left: 3, of: 3, done: 0 })
  })
  test('the next week is a whole one, and a weekday without a note counts as ever', () => {
    expect(workoutsLeft(base({ week, weekFrom }), '2026-11-02').of).toBe(3)
    expect(workoutsLeft(base({ week, weekFrom: { 1: TODAY } }), TODAY).of).toBe(2)
  })
})

describe('the workout that finished the week (finish screen)', () => {
  const S = base({ week: { 1: ['A'], 2: ['B'], 3: ['C'] }, workouts: [wk('2026-10-26'), wk('2026-10-27', 'B')] })
  const last = wk(TODAY, 'C'), after = { ...S, workouts: [...S.workouts, last] }
  test('says how many days the plan had, whether or not the workout is saved yet', () => {
    expect(weekDoneBy(after, last, TODAY)).toBe(3)
    expect(weekDoneBy(S, last, TODAY)).toBe(3)
  })
  test('not before the last one, not again for an extra, not for a workout logged for another day', () => {
    expect(weekDoneBy({ ...after, week: { ...S.week, 5: ['A'] } }, last, TODAY)).toBe(0)
    const extra = { ...wk(TODAY, 'A'), id: 'extra' }
    expect(weekDoneBy({ ...after, workouts: [...after.workouts, extra] }, extra, TODAY)).toBe(0)
    expect(weekDoneBy(after, last, '2026-10-29')).toBe(0)
  })
  test('a week of one planned day, or no plan at all, is no feat', () => {
    expect(weekDoneBy(base({ week: { 3: ['C'] } }), last, TODAY)).toBe(0)
    expect(weekDoneBy(base(), last, TODAY)).toBe(0)
  })
})
