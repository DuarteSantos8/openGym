// The api cannot import the app, so the Coach payload reads a running programme's week through a
// hand copy of programmeStatus (api/coach/core/programme-week.js). Both are run here over the
// same profiles and days, by the calendar and by sessions (R7), so the week the Coach is told is
// the week the app shows.
import { describe, it, expect } from 'vitest'
import { programmeStatus, saveProgramme, startProgramme, pauseProgramme, resumeProgramme, repeatWeek, setProgrammeAdvance } from './programmes.js'
import { programmeWeek } from '../../../api/coach/core/programme-week.js'

const ms = (d, hh = 12) => new Date(d + 'T' + String(hh).padStart(2, '0') + ':00:00').getTime()
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const days = (from, n) => Array.from({ length: n }, (_, i) => addDays(from, i))

const routines = [{ id: 'A', name: 'A', ex: [] }, { id: 'B', name: 'B', ex: [] }, { id: 'C', name: 'C', ex: [] }]
const profile = (programme, extra = {}) => {
  const s = { weekStart: 1, routines: structuredClone(routines), week: {}, workouts: [], programmes: {}, programme: null, ...extra }
  saveProgramme(s, programme)
  return s
}
const W = (d, rids, hh = 10) => ({ id: d + rids, d, start: ms(d, hh), routineIds: [].concat(rids) })
const weeks = n => Array.from({ length: n }, () => ({}))

// The app's answer, cut to what the copy gives.
const app = (S, d) => {
  const st = programmeStatus(S, d)
  if (!st) return null
  return {
    week: st.week, weeks: st.weeks, done: st.done, paused: st.paused, advance: st.advance,
    ...(st.sessions ? { sessions: st.sessions } : {}), ...(st.again ? { again: true } : {}),
  }
}
const agree = (S, from = '2026-10-12', n = 70) => {
  for (const d of days(from, n)) expect(programmeWeek(S, d), `${d}`).toEqual(app(S, d))
}

const log = ['2026-10-19', '2026-10-20', '2026-10-23', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-20', '2026-12-01']
  .flatMap((d, i) => [W(d, i % 3 === 2 ? ['A', 'B'] : i % 2 ? 'B' : 'A')]).concat([W('2026-10-21', 'C'), W('2026-10-19', 'A', 6)])

describe('the week the Coach is told is the week the app shows', () => {
  it('by the calendar, Monday and Sunday weeks, paused and resumed', () => {
    for (const weekStart of [1, 0]) {
      const S = profile({ id: 'P', at: 1, days: { 1: ['A'], 4: ['B'] }, weeks: weeks(4) }, { weekStart, workouts: structuredClone(log) })
      startProgramme(S, 'P', '2026-10-22', ms('2026-10-22'))
      agree(S)
      pauseProgramme(S, '2026-10-29')
      agree(S)
      resumeProgramme(S, '2026-11-12')
      agree(S)
    }
  })

  it('by the calendar after a repeated week', () => {
    const S = profile({ id: 'P', at: 1, days: { 1: ['A'], 4: ['B'] }, weeks: weeks(5) }, { workouts: structuredClone(log) })
    startProgramme(S, 'P', '2026-10-19', ms('2026-10-19', 8))
    repeatWeek(S, '2026-11-03', ms('2026-11-03'))
    agree(S)
    repeatWeek(S, '2026-11-16', ms('2026-11-16'))
    agree(S)
  })

  it('by sessions: weekdays, a loop, merged sessions, other routines, a session before the start', () => {
    for (const schedule of [{ days: { 1: ['A', 'B'], 4: ['B'], 5: ['Z'] } }, { sequence: ['A', 'rest', 'B', 'rest'] }]) {
      const S = profile({ id: 'P', at: 1, advance: 'sessions', ...schedule, weeks: weeks(3) }, { workouts: structuredClone(log) })
      startProgramme(S, 'P', '2026-10-19', ms('2026-10-19', 8))
      agree(S)
      pauseProgramme(S, '2026-10-24', ms('2026-10-24'))
      agree(S)
      resumeProgramme(S, '2026-11-02', ms('2026-11-02', 9))
      agree(S)
      repeatWeek(S, '2026-11-04', ms('2026-11-04', 20))
      agree(S)
    }
  })

  it('by each scheduled routine (B10): what is credited, what is owed, and the week', () => {
    const S = profile({ id: 'P', at: 1, advance: 'sessions_each', days: { 1: ['A'], 3: ['A'], 4: ['B'], 5: ['C'] }, weeks: weeks(3) }, { workouts: structuredClone(log) })
    startProgramme(S, 'P', '2026-10-19', ms('2026-10-19', 8))
    agree(S)
    pauseProgramme(S, '2026-10-24', ms('2026-10-24'))
    agree(S)
    resumeProgramme(S, '2026-11-02', ms('2026-11-02', 9))
    agree(S)
    repeatWeek(S, '2026-11-04', ms('2026-11-04', 20))
    agree(S)
    setProgrammeAdvance(S, 'P', 'sessions', '2026-11-10', ms('2026-11-10'))
    agree(S)
  })

  it('by sessions without a mark, and after switching either way while running', () => {
    const S = profile({ id: 'P', at: 1, advance: 'sessions', days: { 1: ['A'], 4: ['B'] }, weeks: weeks(6) }, { workouts: structuredClone(log) })
    S.programme = { id: 'P', startedOn: '2026-10-19', cycle: 1, bump: 0 }
    agree(S)
    setProgrammeAdvance(S, 'P', 'calendar', '2026-11-03', ms('2026-11-03'))
    agree(S)
    setProgrammeAdvance(S, 'P', 'sessions', '2026-11-10', ms('2026-11-10'))
    agree(S)
  })

  it('nothing running, or its programme gone', () => {
    const S = profile({ id: 'P', at: 1, days: { 1: ['A'] }, weeks: weeks(2) })
    expect(programmeWeek(S, '2026-10-20')).toBeNull()
    S.programme = { id: 'gone', startedOn: '2026-10-19' }
    expect(programmeWeek(S, '2026-10-20')).toBeNull()
    expect(app(S, '2026-10-20')).toBeNull()
  })
})
