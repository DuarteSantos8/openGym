// @vitest-environment happy-dom
// Which cards a new profile's Home has a reason for (lib/calm-home.ts), and that a profile without
// the mark, or one it meets in a sync, keeps every card.
import { describe, expect, it } from 'vitest'
import { beforeFirstWorkout, homeCardDue, streakRuleDue } from './calm-home.ts'
import { applyPreset, setModule } from './modules.js'
import { mergeStates } from './sync-merge.ts'
import { DEF, freshState } from '../store/useStore.js'

const CARDS = ['recap', 'recovery', 'deload', 'challenges', 'checkin', 'bodyweight', 'measurements', 'streak']
const due = S => CARDS.filter(id => homeCardDue(S, id))
const w = n => Array.from({ length: n }, (_, i) => ({ id: 'w' + i, d: '2026-12-01' }))

describe('the cards of a new profile', () => {
  it('only a profile started from nothing has the mark', () => {
    expect(freshState().calmHome).toBe(true)
    expect(DEF.calmHome).toBeUndefined()
  })
  it('a profile without it keeps every card, workouts or not', () => {
    expect(due({ workouts: [] })).toEqual(CARDS)
    expect(due({ workouts: w(400) })).toEqual(CARDS)
    expect(beforeFirstWorkout({ workouts: [] })).toBe(false)
  })
  it('nothing before the first workout, then all but the check-in', () => {
    expect(due(freshState())).toEqual([])
    expect(due({ ...freshState(), workouts: w(1) })).toEqual(CARDS.filter(id => id !== 'checkin'))
  })
  it('a card already in use shows at once', () => {
    expect(due({ ...freshState(), bodyweight: [{ d: '2026-12-01', w: 80 }] })).toEqual(['bodyweight'])
    expect(due({ ...freshState(), targetW: 75 })).toEqual(['bodyweight'])
    expect(due({ ...freshState(), measurements: [{ d: '2026-12-01', waist: 80 }] })).toEqual(['measurements'])
    expect(due({ ...freshState(), gymCards: [{ id: 'c' }] })).toEqual(['checkin'])
    for (const k of ['activityStreak', 'recoveryStreak', 'homeMuscleSets']) expect(due({ ...freshState(), [k]: true }), k).toEqual(['streak'])
  })
  it('the check-in comes with its module switched on by hand, not with the Everything preset', () => {
    const S = freshState()
    applyPreset(S, 'training'); applyPreset(S, 'all')
    expect(homeCardDue(S, 'checkin')).toBe(false)
    const T = freshState()
    setModule(T, 'checkin', false); setModule(T, 'checkin', true)
    expect(homeCardDue(T, 'checkin')).toBe(true)
    applyPreset(T, 'training'); setModule(T, 'checkin', true)
    expect(homeCardDue(T, 'checkin')).toBe(true)
  })
})

describe('the streak question', () => {
  it('waits for the third workout and is asked once', () => {
    expect(streakRuleDue({ ...freshState(), workouts: w(2) })).toBe(false)
    expect(streakRuleDue({ ...freshState(), workouts: w(3) })).toBe(true)
    expect(streakRuleDue({ ...freshState(), workouts: w(3), streakRule: { rule: 'off' } })).toBe(false)
    expect(streakRuleDue({ workouts: w(3) })).toBe(false)
  })
})

describe('sync', () => {
  it('two devices of a new profile keep the mark', () => {
    const a = { ...freshState(), _ts: 10 }, b = { ...freshState(), _ts: 20, workouts: w(1) }
    expect(mergeStates(a, b).calmHome).toBe(true)
    expect(mergeStates(b, a).calmHome).toBe(true)
  })
  it('a fresh device signing in to an older account does not bring the mark along', () => {
    const account = { ...DEF, _ts: 10, workouts: w(30) }
    expect(mergeStates(account, { ...freshState(), _ts: 20 }, { prefer: 'a' }).calmHome).toBeUndefined()
  })
})
