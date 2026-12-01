import { describe, it, expect } from 'vitest'
import { crewCard, crewLine, lastTrained, crewDate, crewDateLong, crewAgo, initialOf } from './crew.js'

const S = { workouts: [{ d: '2026-11-20', name: 'Full Body A' }, { d: '2026-11-22', name: 'Arms' }], police: { testDate: '2026-12-06', results: [], runLog: [{ at: '2026-11-23', run: { name: 'Easy run' } }] } }

describe('your crew card', () => {
  it('is the test date, a first name, the ring and the last day trained', () => {
    const c = crewCard(S, { id: 'u1', name: 'Jess Park' }, new Date('2026-11-23T10:00:00+11:00'))
    expect(c.test).toBe('2026-12-06')
    expect(c.name).toBe('Jess')
    expect(c.last).toBe('2026-11-23')
    expect(c.title).toBe('Easy run')
    expect(c.ready).toBeGreaterThanOrEqual(0)
    expect(typeof c.tz).toBe('number')
  })
  it('is nothing without a test date', () => {
    expect(crewCard({ ...S, police: {} }, { name: 'Jess' })).toBe(null)
  })
  it('on the Academy path it is an intake crew of its own', () => {
    expect(crewCard({ ...S, police: { ...S.police, track: 'academy' } }, { name: 'Jess' }).kind).toBe('academy')
    expect(crewCard(S, { name: 'Jess' }).kind).toBe('pct')
  })
  it('picks the later of a workout and a run', () => {
    expect(lastTrained({ workouts: [{ d: '2026-11-24', name: 'Legs' }], police: { runLog: [{ at: '2026-11-23' }] } })).toEqual({ last: '2026-11-24', title: 'Legs' })
    expect(lastTrained({})).toBe(null)
  })
})

describe('the line on Home', () => {
  it('names who trained today, and says so when nobody has', () => {
    expect(crewLine([{ name: 'Jess', today: true }, { name: 'Moke', today: true }, { name: 'Tom' }])).toBe('Jess and Moke trained today')
    expect(crewLine([{ name: 'Jess', today: true }, { name: 'Moke', today: true }, { name: 'Tom', today: true }])).toBe('Jess, Moke and 1 more trained today')
    expect(crewLine([{ name: 'Tom' }, { name: 'Ava' }])).toBe('Nobody has trained yet today')
    expect(crewLine([{ name: 'Tom' }])).toBe('Tom is in your crew')
    expect(crewLine([])).toBe('')
  })
  it('says the date short', () => {
    expect(crewDate('2026-12-06')).toMatch(/6 Dec/)
  })
})

describe('the crew sheet says it short', () => {
  it('the date in full, the last day as yesterday or days ago, a letter each', () => {
    expect(crewDateLong('2026-12-06')).toMatch(/6 December/)
    expect(crewAgo('2026-11-22', '2026-11-23')).toBe('Yesterday')
    expect(crewAgo('2026-11-21', '2026-11-23')).toBe('2 days ago')
    expect(crewAgo('2026-11-10', '2026-11-23')).toMatch(/^Last 10 Nov/)
    expect(crewAgo(null, '2026-11-23')).toBe('Not started yet')
    expect(initialOf('jess')).toBe('J')
    expect(initialOf('')).toBe('?')
  })
})

describe('crewGoal', () => {
  it('adds up this week for everyone, three sessions each as the target, nobody ranked', async () => {
    const { crewGoal } = await import('./crew.js')
    const mine = { mon: '2026-11-30', week: 2 }
    expect(crewGoal([{ mon: '2026-11-30', week: 3 }, { mon: '2026-11-30', week: 1 }], mine)).toEqual({ done: 6, target: 9 })
  })
  it('counts only this week, and shows nothing until a crewmate has a real number', async () => {
    const { crewGoal } = await import('./crew.js')
    expect(crewGoal([{ mon: '2026-11-23', week: 4 }, {}], { mon: '2026-11-30', week: 1 })).toBeNull()
    expect(crewGoal([{ mon: '2026-11-30', week: 4 }, { mon: '2026-11-23', week: 4 }], { mon: '2026-11-30', week: 1 })).toEqual({ done: 5, target: 9 })
  })
})

describe('className and the pledge on the card', () => {
  it('names a crew by its month, a PCT class or an Academy intake', async () => {
    const { className } = await import('./crew.js')
    expect(className('2026-12-06')).toBe('Class of Dec 2026')
    expect(className('2027-02-15', 'academy')).toBe('Intake of Feb 2027')
    expect(className(null)).toBe('')
  })
  it('carries a signed pledge, and nothing when there is none', async () => {
    const { crewCard } = await import('./crew.js')
    const S0 = { workouts: [], police: { testDate: '2026-12-06', results: [] } }
    expect(crewCard(S0, { id: 'u', name: 'Sam' }).pledge).toBeUndefined()
    expect(crewCard({ ...S0, police: { ...S0.police, pledge: { at: '2026-12-01' } } }, { id: 'u', name: 'Sam' }).pledge).toBe(true)
  })
})
