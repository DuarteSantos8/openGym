import { describe, it, expect } from 'vitest'
import { installPlanIn } from './install-plan.js'
import { nextStop, roadStops, haydenStop, weekTally, stripesOf, shiftPassFree, shiftPassPatch, pushBack, moodOf, bestsOn, musterLine, doneLine, gapLine, joinedOf, firstRun, addDays, stopDay } from './road.js'
import { effectiveRoutineIds } from '../history.js'

// A beginner who joined on Friday 27 Nov 2026, testing on Sunday 20 Dec: the plan starts Monday 30.
const fresh = (opts = {}) => {
  const s = { routines: [], programmes: [], police: {}, workouts: [], dayPlan: {} }
  installPlanIn(s, { level: 'beginner', date: '2026-12-20', today: '2026-11-27', now: Date.parse('2026-11-27T09:00:00Z'), ...opts })
  s.police.joined = opts.joined || '2026-11-27'
  return s
}
let n = 0
const trained = (s, d, routineIds = effectiveRoutineIds(s, d)) => { s.workouts.push({ id: 'w' + ++n, d, start: Date.parse(d + 'T07:00:00Z'), end: Date.parse(d + 'T07:40:00Z'), routineIds, entries: [] }); return s }

describe('roadStops', () => {
  it('never shows days from before you joined, and gives a first-timer a 10 minute first session today', () => {
    const s = fresh()
    const stops = roadStops(s, '2026-11-27')
    expect(stops[0].iso).toBe('2026-11-27')
    expect(stops[0]).toMatchObject({ kind: 'first', state: 'today' })
    expect(stops[0].minutes).toBeGreaterThanOrEqual(9)
    expect(stops[0].run.first).toBe(true)
    // The days till the plan's first Monday are free.
    expect(stops[1]).toMatchObject({ iso: '2026-11-28', kind: 'rest' })
    expect(stops.some(x => x.state === 'missed')).toBe(false)
    // The test is later than this week: one stop for it, then the Academy, locked.
    expect(stops.at(-2)).toMatchObject({ kind: 'test', iso: '2026-12-20', state: 'far' })
    expect(stops.at(-1)).toMatchObject({ kind: 'next', state: 'locked' })
  })
  it('is the plan as it stands once you have trained: done, missed, today and ahead', () => {
    const s = fresh()
    trained(s, '2026-11-27', [])
    trained(s, '2026-11-30')
    const stops = roadStops(s, '2026-12-02')
    const by = Object.fromEntries(stops.map(x => [x.id, x]))
    expect(by['2026-11-30'].state).toBe('done')
    expect(by['2026-12-01'].state).toBe('missed')
    expect(by['2026-12-02'].state).toBe('today')
    expect(by['2026-12-03'].state).toBe('ahead')
    expect(haydenStop(stops, '2026-12-02').iso).toBe('2026-12-02')
  })
  it('in test week the test is a stop of its own on its day, and nothing after it is trained', () => {
    const s = fresh()
    trained(s, '2026-11-27', [])
    const stops = roadStops(s, '2026-12-16')
    expect(stops.at(-2)).toMatchObject({ kind: 'test', iso: '2026-12-20', state: 'test', left: 4 })
    expect(stops.filter(x => x.iso > '2026-12-20')).toHaveLength(0)
  })
  it('asks for a date when there is none', () => {
    const s = fresh({ date: undefined })
    delete s.police.testDate
    expect(roadStops(s, '2026-11-27').find(x => x.kind === 'test').state).toBe('unset')
  })
})

describe('stripes', () => {
  it('a week earns its stripe at four sessions, and stripes are never taken away', () => {
    const s = fresh()
    for (const d of ['2026-11-30', '2026-12-01', '2026-12-02']) trained(s, d)
    expect(weekTally(s, '2026-12-03')).toMatchObject({ done: 3, target: 4, earned: false })
    trained(s, '2026-12-04')
    expect(weekTally(s, '2026-12-04')).toMatchObject({ done: 4, earned: true })
    // A quiet week after it leaves the stripe where it is.
    expect(stripesOf(s, '2026-12-13')).toBe(1)
  })
  it('the free days of the week you joined are not planned', () => {
    const s = fresh()
    expect(weekTally(s, '2026-11-28').target).toBe(0)
  })
  it('one shift pass a month makes a wrecked week count', () => {
    const s = fresh()
    trained(s, '2026-11-30')
    expect(shiftPassFree(s.police, '2026-12-03')).toBe(true)
    s.police = { ...s.police, ...shiftPassPatch(s.police, '2026-12-03') }
    expect(weekTally(s, '2026-12-03')).toMatchObject({ earned: true, pass: true })
    expect(shiftPassFree(s.police, '2026-12-10')).toBe(false)
    expect(shiftPassPatch(s.police, '2026-12-10')).toBeNull()
    expect(shiftPassFree(s.police, '2027-01-05')).toBe(true)
  })
})

describe('pushBack: on shift today', () => {
  it('moves today and the sessions after it a day later, up to the next rest day', () => {
    const s = fresh()
    const before = ['2026-12-03', '2026-12-04', '2026-12-05'].map(d => effectiveRoutineIds(s, d)[0])
    const out = pushBack(s, '2026-12-03')
    expect(out['2026-12-03']).toBe('rest')
    expect(out['2026-12-04']).toBe(before[0])
    expect(out['2026-12-05']).toBe(before[1])
    // Sunday was the rest day: it takes Saturday's session.
    expect(out['2026-12-06']).toBe(before[2])
  })
  it('does nothing on a rest day, and never puts a session on the test day', () => {
    const s = fresh()
    expect(pushBack(s, '2026-12-06')).toBeNull()
    const out = pushBack(s, '2026-12-18')
    expect(out['2026-12-20']).toBeUndefined()
  })
})

describe("Hayden's mood", () => {
  it('ready, sleepy, proud, fired up, focused and cap on, from what is true today', () => {
    const s = fresh()
    expect(moodOf(s, '2026-12-01')).toBe('ready')
    expect(moodOf(s, '2026-12-06')).toBe('sleepy')
    trained(s, '2026-12-01')
    expect(moodOf(s, '2026-12-01')).toBe('proud')
    expect(moodOf(s, '2026-12-01', { cheers: 2 })).toBe('fired')
    expect(moodOf(s, '2026-12-15')).toBe('focused')
    s.police.afterTest = 'passed'
    expect(moodOf(s, '2026-12-22')).toBe('cap')
  })
  it('a personal best is an attempt better than every earlier one, never the first', () => {
    const results = [{ id: 'pushups', v: 18, at: '2026-11-20' }, { id: 'pushups', v: 22, at: '2026-12-01' }, { id: 'beep', v: '6.2', at: '2026-12-01' }]
    expect(bestsOn(results, '2026-12-01').map(r => r.id)).toEqual(['pushups'])
    expect(bestsOn(results, '2026-11-20')).toEqual([])
  })
})

describe("Hayden's lines", () => {
  const short = line => line.split(/\s+/).length <= 12
  it('the muster names today, keeps test week light, and never makes anything up', () => {
    const s = fresh()
    trained(s, '2026-11-27', [])
    const line = musterLine(s, '2026-12-01')
    expect(line).toMatch(/4×4 intervals, 40 min\. Hard means hard\./)
    expect(musterLine(s, '2026-12-06')).toBe('Rest day. Legs up, water in.')
    expect(musterLine(s, '2026-12-16')).toMatch(/Keep it light for Sunday\./)
    expect(musterLine(s, '2026-12-19')).toBe('PCT tomorrow. Easy legs, early night.')
    expect(musterLine(s, '2026-12-20')).toBe('PCT today. Warm up ten minutes, then go.')
    for (const d of ['2026-12-01', '2026-12-06', '2026-12-16', '2026-12-19', '2026-12-20']) expect(short(musterLine(s, d))).toBe(true)
  })
  it('a crewmate who trained today is named, with what they did', () => {
    const s = fresh()
    trained(s, '2026-11-27', [])
    expect(musterLine(s, '2026-12-01', { crew: [{ name: 'Tom', today: true, title: 'Hill repeats' }] })).toBe('Tom did hill repeats. Your turn.')
  })
  it('the gap to the pass mark, in real numbers', () => {
    expect(gapLine({ results: [{ id: 'pushups', v: 22, at: '2026-11-30' }] })).toBe('22 push-ups. Three to go.')
    expect(gapLine({ results: [{ id: 'pushups', v: 30, at: '2026-11-30' }] })).toBe('')
  })
  it('the Done line says what comes next', () => {
    const s = fresh()
    trained(s, '2026-11-30')
    expect(doneLine(s, '2026-11-30')).toBe('One down. 4×4 intervals tomorrow.')
    expect(doneLine(s, '2026-11-27', { first: true })).toBe("First one done. That's how it starts.")
    expect(doneLine(s, '2026-12-19')).toBe('Done. PCT tomorrow. Sleep well.')
    for (const d of ['2026-12-01', '2026-12-02']) trained(s, d)
    trained(s, '2026-12-03')
    expect(doneLine(s, '2026-12-03')).toBe("That's the week. Stripe earned.")
  })
})

describe('helpers', () => {
  it('joined falls back to the first session or the plan start', () => {
    const s = fresh()
    delete s.police.joined
    expect(joinedOf(s)).toBe('2026-11-30')
    trained(s, '2026-11-28', [])
    expect(joinedOf(s)).toBe('2026-11-28')
  })
  it('the first session is ten minutes, jog-walk for a new runner', () => {
    expect(firstRun({}).segments.length).toBeGreaterThan(0)
    expect(firstRun({ runWalk: true }).segments.length).toBeGreaterThan(1)
  })
  it('days read as people say them', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(stopDay('2026-12-01', '2026-12-01')).toBe('Today')
    expect(stopDay('2026-12-02', '2026-12-01')).toBe('Tomorrow')
    expect(stopDay('2026-12-03', '2026-12-01')).toBe('Thu 3')
  })
})

describe('nextStop', () => {
  it('the next session after today, skipping rest days, and the test once it comes first', () => {
    const s = fresh()
    expect(nextStop(s, '2026-11-30')).toMatchObject({ iso: '2026-12-01', test: false })
    expect(nextStop(s, '2026-12-05').iso).toBe('2026-12-07')
    expect(nextStop(s, '2026-12-19')).toMatchObject({ iso: '2026-12-20', test: true, name: 'PCT' })
  })
})
