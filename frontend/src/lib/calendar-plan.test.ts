import { describe, it, expect } from 'vitest'
import { words, nameKey, matchRoutine, applyCalendarPlan, clearCalendarPlan, linkName, planRows, unmatchedNames, type PlanBag } from './calendar-plan.ts'
import { effectiveRoutineIds } from './history.ts'
import type { State } from '../types/model.ts'

const ROUTINES = [
  { id: 'u1', name: 'Upper Body #1 (Strength #1)' },
  { id: 'l1', name: 'Lower Body #1 (Strength #2)' },
  { id: 'l2', name: 'Lower Body #2 (Strength #3) (Skipped for now)' },
  { id: 'u2', name: 'Upper Body #2 (Strength #4)' },
  { id: 'core', name: 'Core finisher' },
]
const TODAY = '2026-02-10'
const plan = (events: { date: string; name: string }[], from = TODAY, to = '2026-02-23') => ({ on: true, from, to, events })
const bag = (extra: Partial<PlanBag> = {}): PlanBag => ({ routines: ROUTINES, dayPlan: {}, ...extra })

describe('calendar names', () => {
  it('reads a name as its words, whatever the punctuation, accents and case', () => {
    expect(words('Haut du Corps #1 (Séance légère)')).toEqual(['haut', 'corp', '1', 'seance', 'legere'])
    expect(nameKey('Lower Body 1 (Strength #2)')).toBe(nameKey('lower body #1 - strength 2'))
    expect(words('Legs2 day')).toEqual(['leg', '2', 'day'])
    expect(words('Upper 01')).toEqual(['upper', '1'])
    expect(nameKey('  ')).toBe('')
  })

  it('takes the routine of the same name', () => {
    expect(matchRoutine('Lower Body 1 (Strength #2)', ROUTINES)).toEqual({ id: 'l1', how: 'name' })
    expect(matchRoutine('upper body 2 - strength 4', ROUTINES)).toEqual({ id: 'u2', how: 'name' })
  })

  it('takes the one routine with the same numbers that shares most of the words', () => {
    expect(matchRoutine('Upper Body 1 Light (Strength #1)', ROUTINES)).toEqual({ id: 'u1', how: 'words' })
    expect(matchRoutine('Lower Body 2 (Strength #3)', ROUTINES)).toEqual({ id: 'l2', how: 'words' })
    expect(matchRoutine('Core', ROUTINES)).toEqual({ id: 'core', how: 'words' })
  })

  it('never guesses: other numbers, a tie or too few shared words plan nothing', () => {
    expect(matchRoutine('Upper Body 3 (Strength #5)', ROUTINES), 'no routine has these numbers').toBeNull()
    expect(matchRoutine('Strength #2', ROUTINES), 'Lower Body #1 has a 1 as well').toBeNull()
    expect(matchRoutine('Upper Body', ROUTINES), 'which one?').toBeNull()
    expect(matchRoutine('Heavy pull day', ROUTINES)).toBeNull()
    expect(matchRoutine('Core and mobility circuit flow', ROUTINES), 'one word of four').toBeNull()
    expect(matchRoutine('Same', [{ id: 'a', name: 'Same' }, { id: 'b', name: 'same!' }]), 'two routines of that name').toBeNull()
    expect(matchRoutine('', ROUTINES)).toBeNull()
  })

  it('a name matched by hand wins, and can be marked as not a gym session', () => {
    const s = bag()
    linkName(s, 'Strength #2', 'l1')
    expect(matchRoutine('strength 2', s.routines, s.calLinks)).toEqual({ id: 'l1', how: 'link' })
    linkName(s, 'Mobility', 'none')
    expect(matchRoutine('Mobility', s.routines, s.calLinks)).toEqual({ id: null, how: 'none' })
    linkName(s, 'Gone routine', 'zz')
    expect(matchRoutine('Gone routine', s.routines, s.calLinks), 'a routine deleted since is no link').toBeNull()
    linkName(s, 'Strength #2', null)
    linkName(s, 'Mobility', null)
    linkName(s, 'Gone routine', null)
    expect(s.calLinks).toBeUndefined()
  })
})

describe('the day plan from the calendar', () => {
  it('plans each matched session on its day, two on one day as a combined day', () => {
    const s = bag()
    expect(applyCalendarPlan(s, plan([
      { date: '2026-02-10', name: 'Upper Body 1 Light (Strength #1)' },
      { date: '2026-02-12', name: 'Lower Body 1 (Strength #2)' },
      { date: '2026-02-12', name: 'Core' },
      { date: '2026-02-13', name: 'Mystery session' },
    ]), TODAY)).toBe(true)
    expect(s.dayPlan).toEqual({ '2026-02-10': 'u1', '2026-02-12': 'l1' })
    expect(s.dayPlanIds).toEqual({ '2026-02-12': ['l1', 'core'] })
    expect(s.calPins).toEqual({ '2026-02-10': ['u1'], '2026-02-12': ['l1', 'core'] })
    expect(effectiveRoutineIds(s as unknown as State, '2026-02-12', TODAY)).toEqual(['l1', 'core'])
    expect(applyCalendarPlan(s, plan([
      { date: '2026-02-10', name: 'Upper Body 1 Light (Strength #1)' },
      { date: '2026-02-12', name: 'Lower Body 1 (Strength #2)' },
      { date: '2026-02-12', name: 'Core' },
    ]), TODAY), 'nothing new, nothing written').toBe(false)
  })

  it('a session moved on the calendar moves here, and one taken off goes', () => {
    const s = bag()
    applyCalendarPlan(s, plan([{ date: '2026-02-12', name: 'Lower Body 1 (Strength #2)' }, { date: '2026-02-14', name: 'Upper Body 2 (Strength #4)' }]), TODAY)
    applyCalendarPlan(s, plan([{ date: '2026-02-15', name: 'Lower Body 1 (Strength #2)' }]), TODAY)
    expect(s.dayPlan).toEqual({ '2026-02-15': 'l1' })
    expect(s.calPins).toEqual({ '2026-02-15': ['l1'] })
    applyCalendarPlan(s, plan([]), TODAY)
    expect(s.dayPlan).toEqual({})
    expect(s.calPins).toBeUndefined()
  })

  it('a day the person set here stays theirs', () => {
    const s = bag({ dayPlan: { '2026-02-11': 'rest', '2026-02-12': 'core' } })
    applyCalendarPlan(s, plan([
      { date: '2026-02-11', name: 'Upper Body #1 (Strength #1)' },
      { date: '2026-02-12', name: 'Lower Body 1 (Strength #2)' },
      { date: '2026-02-13', name: 'Upper Body 2 (Strength #4)' },
    ]), TODAY)
    expect(s.dayPlan).toEqual({ '2026-02-11': 'rest', '2026-02-12': 'core', '2026-02-13': 'u2' })
    // Then they move the 13th's session by hand: from now on it is theirs too.
    s.dayPlan!['2026-02-13'] = 'u1'
    applyCalendarPlan(s, plan([{ date: '2026-02-13', name: 'Upper Body 2 (Strength #4)' }]), TODAY)
    expect(s.dayPlan!['2026-02-13']).toBe('u1')
    expect(s.calPins).toBeUndefined()
    applyCalendarPlan(s, plan([]), TODAY)
    expect(s.dayPlan).toEqual({ '2026-02-11': 'rest', '2026-02-12': 'core', '2026-02-13': 'u1' })
  })

  it('leaves the past and the days the calendar did not cover alone, and an error changes nothing', () => {
    const s = bag()
    applyCalendarPlan(s, plan([{ date: '2026-02-09', name: 'Core' }, { date: '2026-02-11', name: 'Core' }, { date: '2026-02-25', name: 'Core' }]), TODAY)
    expect(s.dayPlan).toEqual({ '2026-02-11': 'core' })
    // A day later the 11th is in the past: its pick stays, only the note of it goes.
    applyCalendarPlan(s, plan([], '2026-02-12', '2026-02-25'), '2026-02-12')
    expect(s.dayPlan).toEqual({ '2026-02-11': 'core' })
    expect(s.calPins).toBeUndefined()
    applyCalendarPlan(s, plan([{ date: '2026-02-14', name: 'Core' }], TODAY, '2026-02-23'), TODAY)
    expect(applyCalendarPlan(s, { on: true, error: 'Could not reach Intervals.icu.' }, TODAY)).toBe(false)
    expect(applyCalendarPlan(s, null, TODAY)).toBe(false)
    expect(s.dayPlan!['2026-02-14']).toBe('core')
    // Only the 10th to the 13th read this time: the 14th is not in it, so it stays.
    applyCalendarPlan(s, plan([], TODAY, '2026-02-13'), TODAY)
    expect(s.dayPlan!['2026-02-14']).toBe('core')
  })

  it('switched off, what it planned from today goes and the person\'s own days stay', () => {
    const s = bag({ dayPlan: { '2026-02-11': 'u2' } })
    applyCalendarPlan(s, plan([{ date: '2026-02-12', name: 'Core' }, { date: '2026-02-13', name: 'Core' }]), TODAY)
    s.dayPlan!['2026-02-13'] = 'rest'
    expect(clearCalendarPlan(s, TODAY)).toBe(true)
    expect(s.dayPlan).toEqual({ '2026-02-11': 'u2', '2026-02-13': 'rest' })
    expect(s.calPins).toBeUndefined()
    expect(clearCalendarPlan(s, TODAY)).toBe(false)
  })

  it('lists the calendar\'s sessions with their routine, and what needs a pick', () => {
    const s = bag({ dayPlan: { '2026-02-13': 'core' } })
    const p = plan([
      { date: '2026-02-09', name: 'Core' },
      { date: '2026-02-12', name: 'Lower Body 1 (Strength #2)' },
      { date: '2026-02-13', name: 'Upper Body 2 (Strength #4)' },
      { date: '2026-02-14', name: 'Mystery session' },
      { date: '2026-02-16', name: 'Mystery session' },
    ])
    applyCalendarPlan(s, p, TODAY)
    expect(planRows(s, p, TODAY).map(r => [r.date, r.routine, r.yours])).toEqual([
      ['2026-02-12', 'Lower Body #1 (Strength #2)', false],
      ['2026-02-13', 'Upper Body #2 (Strength #4)', true],
      ['2026-02-14', null, false],
      ['2026-02-16', null, false],
    ])
    expect(unmatchedNames(s, p, TODAY)).toEqual(['Mystery session'])
    linkName(s, 'Mystery session', 'u1')
    expect(unmatchedNames(s, p, TODAY)).toEqual([])
    applyCalendarPlan(s, p, TODAY)
    expect(s.dayPlan!['2026-02-14']).toBe('u1')
  })
})
