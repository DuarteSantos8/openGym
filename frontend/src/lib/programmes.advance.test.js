// Programme weeks that move on by sessions done, and "repeat this week" (R7). The calendar stays
// the default: a programme without `advance` runs exactly as programmes.test.js pins it.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import {
  normalizeProgramme, saveProgramme, programmeStatus, startProgramme, pauseProgramme, resumeProgramme,
  repeatProgramme, programmeSlot, programmeChip, advanceOf, sessionsPerWeek, repeatableWeek, repeatWeek,
  setProgrammeAdvance, importedProgramme, bundleProgramme,
} from './programmes.js'
import { applyChangeSet, markStale } from './coach.js'
import { mergeStates, stampEdits } from './sync-merge.js'
import { stampPut } from '../../../api/sync-stamps.js'

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 9, 21, 12, 0)) })
afterAll(() => { vi.useRealTimers() })

const BENCH = '0025'
const routines = () => [
  { id: 'A', name: 'Day A', ex: [{ id: BENCH, sets: 3, reps: 5, weight: 60 }] },
  { id: 'B', name: 'Day B', ex: [{ id: BENCH, sets: 3, reps: 8, weight: 50 }] },
  { id: 'C', name: 'Other', ex: [{ id: BENCH, sets: 3, reps: 10, weight: 40 }] },
]
const state = (extra = {}) => ({ unit: 'kg', weekStart: 1, exWeights: {}, routines: routines(), workouts: [], week: { 1: ['C'] }, dayPlan: {}, programmes: {}, programme: null, ...extra })
const block = (extra = {}) => ({
  id: 'P', name: 'Block', at: 1, advance: 'sessions',
  days: { 1: ['A'], 4: ['B'] },
  weeks: [{ t: { [BENCH]: { pct: 70 } } }, { t: { [BENCH]: { pct: 75 } } }, { t: { [BENCH]: { pct: 80 } } }],
  ...extra,
})
// A finished workout of routines `rids` on `d`, started at `hh` local time.
let seq = 0
const did = (s, d, rids, hh = 10) => {
  const w = { id: 'w' + (++seq), d, start: new Date(d + 'T' + String(hh).padStart(2, '0') + ':00:00').getTime(), routineIds: [].concat(rids), name: 'x', entries: [] }
  s.workouts.push(w)
  return w
}
const at = (d, hh = 12) => new Date(d + 'T' + String(hh).padStart(2, '0') + ':00:00').getTime()
// 2026-10-19 is a Monday.
const running = (extra = {}, startOn = '2026-10-19', startAt = at('2026-10-19', 8)) => {
  const s = state()
  saveProgramme(s, block(extra))
  startProgramme(s, 'P', startOn, startAt)
  return s
}

describe('how a programme moves on', () => {
  it('the calendar unless it says sessions, and a value a newer app wrote is kept as it is', () => {
    expect(advanceOf(normalizeProgramme({ id: 'x', weeks: [{}] }))).toBe('calendar')
    expect(advanceOf(normalizeProgramme({ id: 'x', weeks: [{}], advance: 'sessions' }))).toBe('sessions')
    const future = normalizeProgramme({ id: 'x', weeks: [{}], advance: 'moon' })
    expect(future.advance).toBe('moon')
    expect(advanceOf(future)).toBe('calendar')
  })

  it('a week asks for each routine its schedule holds: a weekday\'s routines, a loop\'s sessions', () => {
    const s = state()
    expect(sessionsPerWeek(s, block())).toBe(2)
    expect(sessionsPerWeek(s, block({ days: { 1: ['A', 'B'], 4: ['B'], 6: ['Z'] } }))).toBe(3)
    expect(sessionsPerWeek(s, normalizeProgramme(block({ days: undefined, sequence: ['A', 'rest', 'B', 'Z', 'rest'] })))).toBe(2)
  })

  it('a calendar programme reads as before: no session count, no mark', () => {
    const s = state()
    saveProgramme(s, block({ advance: undefined }))
    startProgramme(s, 'P', '2026-10-19', at('2026-10-19'))
    expect(s.programme.from).toBeUndefined()
    const st = programmeStatus(s, '2026-10-27')
    expect(st).toMatchObject({ week: 2, advance: 'calendar' })
    expect(st.sessions).toBeUndefined()
    expect(st.again).toBeUndefined()
  })
})

describe('weeks by sessions done', () => {
  it('a week ends when its sessions are done, however many calendar weeks that takes', () => {
    const s = running()
    expect(s.programme.from).toEqual({ week: 1, n: 0, d: '2026-10-19', ts: at('2026-10-19', 8) })
    expect(programmeStatus(s, '2026-10-19')).toMatchObject({ week: 1, sessions: { done: 0, of: 2 } })
    did(s, '2026-10-19', 'A')
    // Three calendar weeks later nothing has moved on: the missed session waits.
    expect(programmeStatus(s, '2026-11-09')).toMatchObject({ week: 1, sessions: { done: 1, of: 2 }, done: false })
    expect(programmeSlot(s, 'B', BENCH, '2026-11-09').pct).toBe(70)
    did(s, '2026-11-09', 'B')
    expect(programmeStatus(s, '2026-11-09')).toMatchObject({ week: 2, sessions: { done: 0, of: 2 } })
    expect(programmeSlot(s, 'A', BENCH, '2026-11-10').pct).toBe(75)
    expect(programmeChip(s, '2026-11-10')).toBe('Week 2 of 3')
  })

  it('two weeks in one calendar week when you train that much, and done after the last', () => {
    const s = running()
    for (const d of ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22']) did(s, d, d < '2026-10-21' ? 'A' : 'B')
    expect(programmeStatus(s, '2026-10-22')).toMatchObject({ week: 3, sessions: { done: 0, of: 2 } })
    did(s, '2026-10-23', 'A'); did(s, '2026-10-24', 'B')
    const st = programmeStatus(s, '2026-10-24')
    expect(st).toMatchObject({ done: true, week: 3, current: null })
    expect(st.sessions).toBeUndefined()
    expect(programmeChip(s, '2026-10-24')).toBe('Programme done')
  })

  it('what counts: a finished session of one of its routines, once per routine in it', () => {
    const s = running()
    did(s, '2026-10-20', 'C')                    // another routine: not the programme's
    expect(programmeStatus(s, '2026-10-20').sessions.done).toBe(0)
    did(s, '2026-10-20', ['A', 'C'])             // merged with another routine: its own routine counts
    expect(programmeStatus(s, '2026-10-20').sessions.done).toBe(1)
    did(s, '2026-10-21', ['A', 'B'])             // two of its routines in one session: two
    expect(programmeStatus(s, '2026-10-21')).toMatchObject({ week: 2, sessions: { done: 1 } })
    // In progress is not finished: S.active is not a workout yet.
    s.active = { id: 'now', d: '2026-10-21', start: at('2026-10-21'), routineIds: ['B'] }
    expect(programmeStatus(s, '2026-10-21').sessions.done).toBe(1)
  })

  it('a session from before the start does not count, even on the same day', () => {
    const s = state()
    saveProgramme(s, block())
    did(s, '2026-10-18', 'A')
    did(s, '2026-10-19', 'A', 7)                 // this morning, before it started at 8
    startProgramme(s, 'P', '2026-10-19', at('2026-10-19', 8))
    expect(programmeStatus(s, '2026-10-19').sessions.done).toBe(0)
    did(s, '2026-10-19', 'B', 18)
    expect(programmeStatus(s, '2026-10-19').sessions.done).toBe(1)
  })

  it('a workout logged after the fact counts by the day it happened; a deleted one stops counting', () => {
    const s = running()
    did(s, '2026-10-21', 'A')
    // Logged on the 24th for the 20th: inside the run, so it counts and moves the week on.
    const late = did(s, '2026-10-20', 'B', 9)
    expect(programmeStatus(s, '2026-10-24')).toMatchObject({ week: 2, sessions: { done: 0 } })
    // A day ahead of `today` has not happened yet.
    did(s, '2026-10-30', 'A')
    expect(programmeStatus(s, '2026-10-24').sessions.done).toBe(0)
    // Deleted (gone from the log, as sync keeps it gone): the week is the one the log says.
    s.workouts = s.workouts.filter(w => w !== late)
    expect(programmeStatus(s, '2026-10-24')).toMatchObject({ week: 1, sessions: { done: 1 } })
  })

  it('a loop programme counts its sessions the same way', () => {
    const s = running({ days: undefined, sequence: ['A', 'rest', 'B', 'rest'] })
    expect(programmeStatus(s, '2026-10-19').sessions.of).toBe(2)
    did(s, '2026-10-19', 'A'); did(s, '2026-10-21', 'B')
    expect(programmeStatus(s, '2026-10-21').week).toBe(2)
  })

  it('a run without a mark (another app wrote it) counts from its start date', () => {
    const s = state()
    saveProgramme(s, block())
    s.programme = { id: 'P', startedOn: '2026-10-19', cycle: 1, bump: 0 }
    did(s, '2026-10-19', 'A', 7); did(s, '2026-10-20', 'B')
    expect(programmeStatus(s, '2026-10-20')).toMatchObject({ week: 2, sessions: { done: 0, of: 2 } })
  })

  it('a pause holds the count: sessions while paused do not count, the ones before still do', () => {
    const s = running()
    did(s, '2026-10-20', 'A')
    pauseProgramme(s, '2026-10-21', at('2026-10-21'))
    did(s, '2026-10-22', 'B')
    expect(programmeStatus(s, '2026-10-30')).toMatchObject({ week: 1, paused: true, current: null, sessions: { done: 1 } })
    resumeProgramme(s, '2026-11-02', at('2026-11-02', 9))
    expect(programmeStatus(s, '2026-11-02')).toMatchObject({ week: 1, paused: false, sessions: { done: 1 } })
    did(s, '2026-11-02', 'B', 18)
    expect(programmeStatus(s, '2026-11-02')).toMatchObject({ week: 2, sessions: { done: 0 } })
  })

  it('running it again starts the count over at week 1', () => {
    const s = running()
    for (const d of ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24']) did(s, d, 'A')
    expect(programmeStatus(s, '2026-10-25').done).toBe(true)
    repeatProgramme(s, '2026-10-26', 0, at('2026-10-26', 8))
    expect(programmeStatus(s, '2026-10-26')).toMatchObject({ week: 1, done: false, cycle: 2, sessions: { done: 0 } })
  })
})

describe('repeat this week', () => {
  it('by sessions: the week you are in starts over', () => {
    const s = running()
    did(s, '2026-10-19', 'A'); did(s, '2026-10-20', 'B'); did(s, '2026-10-22', 'A')
    expect(programmeStatus(s, '2026-10-22')).toMatchObject({ week: 2, sessions: { done: 1 } })
    expect(repeatableWeek(s, '2026-10-22')).toBe(2)
    expect(repeatWeek(s, '2026-10-22', at('2026-10-22', 20))).toBe(2)
    expect(programmeStatus(s, '2026-10-22')).toMatchObject({ week: 2, sessions: { done: 0 } })
    did(s, '2026-10-23', 'B'); did(s, '2026-10-24', 'A')
    expect(programmeStatus(s, '2026-10-24').week).toBe(3)
  })

  it('by sessions: right after a week ends, it is the week just finished that runs again', () => {
    const s = running()
    did(s, '2026-10-19', 'A'); did(s, '2026-10-20', 'B')
    expect(programmeStatus(s, '2026-10-20')).toMatchObject({ week: 2, sessions: { done: 0 } })
    expect(repeatableWeek(s, '2026-10-20')).toBe(1)
    repeatWeek(s, '2026-10-20', at('2026-10-20', 20))
    expect(programmeStatus(s, '2026-10-21')).toMatchObject({ week: 1, sessions: { done: 0 } })
    expect(programmeSlot(s, 'A', BENCH, '2026-10-21').pct).toBe(70)
  })

  it('by sessions: nothing to repeat before the first session, the last week once it is done', () => {
    const s = running()
    expect(repeatableWeek(s, '2026-10-19')).toBeNull()
    expect(repeatWeek(s, '2026-10-19')).toBe(false)
    for (const d of ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24']) did(s, d, 'A')
    expect(repeatableWeek(s, '2026-10-24')).toBe(3)
    repeatWeek(s, '2026-10-24', at('2026-10-24', 20))
    expect(programmeStatus(s, '2026-10-25')).toMatchObject({ week: 3, done: false, sessions: { done: 0 } })
  })

  it('by the calendar: trained this week, next week is this week again', () => {
    const s = running({ advance: undefined })
    did(s, '2026-10-27', 'A')                    // week 2 (Tue)
    expect(repeatableWeek(s, '2026-10-28')).toBe(2)
    expect(repeatWeek(s, '2026-10-28', at('2026-10-28'))).toBe(2)
    expect(s.programme.from).toEqual({ week: 2, d: '2026-11-02' })
    expect(programmeStatus(s, '2026-10-28')).toMatchObject({ week: 2, again: true })
    expect(programmeStatus(s, '2026-11-02').week).toBe(2)
    expect(programmeStatus(s, '2026-11-02').again).toBeUndefined()
    expect(programmeStatus(s, '2026-11-09').week).toBe(3)
    expect(programmeStatus(s, '2026-11-16').done).toBe(true)
    // Pressed again the same week, it stays the same repeat.
    repeatWeek(s, '2026-10-29', at('2026-10-29'))
    expect(s.programme.from).toEqual({ week: 2, d: '2026-11-02' })
  })

  it('by the calendar: not trained yet this week, the week before runs again from today', () => {
    const s = running({ advance: undefined })
    did(s, '2026-10-21', 'A')
    expect(repeatableWeek(s, '2026-10-27')).toBe(1)
    repeatWeek(s, '2026-10-27', at('2026-10-27'))
    expect(programmeStatus(s, '2026-10-27').week).toBe(1)
    expect(programmeStatus(s, '2026-11-02').week).toBe(2)
  })

  it('by the calendar: a pause after a repeat moves the repeat on with it', () => {
    const s = running({ advance: undefined })
    did(s, '2026-10-27', 'A')
    repeatWeek(s, '2026-10-28', at('2026-10-28'))
    pauseProgramme(s, '2026-10-29')
    expect(repeatableWeek(s, '2026-10-30')).toBeNull()
    resumeProgramme(s, '2026-11-12')
    expect(s.programme.from.d).toBe('2026-11-16')
    expect(programmeStatus(s, '2026-11-12').week).toBe(2)
    expect(programmeStatus(s, '2026-11-16').week).toBe(2)
    expect(programmeStatus(s, '2026-11-23').week).toBe(3)
  })

  it('nothing to repeat with no programme running', () => {
    expect(repeatableWeek(state(), '2026-10-21')).toBeNull()
    expect(repeatWeek(state(), '2026-10-21')).toBe(false)
  })
})

describe('changing how a programme moves on', () => {
  it('a running programme stays on the week it is in, either way', () => {
    const s = running({ advance: undefined })
    expect(programmeStatus(s, '2026-10-28').week).toBe(2)
    setProgrammeAdvance(s, 'P', 'sessions', '2026-10-28', at('2026-10-28'))
    expect(s.programmes.P.advance).toBe('sessions')
    expect(programmeStatus(s, '2026-11-20')).toMatchObject({ week: 2, sessions: { done: 0, of: 2 } })
    did(s, '2026-11-20', 'A'); did(s, '2026-11-21', 'B')
    expect(programmeStatus(s, '2026-11-21').week).toBe(3)
    setProgrammeAdvance(s, 'P', 'calendar', '2026-11-21', at('2026-11-21', 13))
    expect(s.programmes.P.advance).toBeUndefined()
    expect(programmeStatus(s, '2026-11-22').week).toBe(3)
    expect(programmeStatus(s, '2026-11-23').done).toBe(true)
  })

  it('a paused one switched to the calendar picks up where the pause left it', () => {
    const s = running()
    did(s, '2026-10-19', 'A'); did(s, '2026-10-20', 'B')
    pauseProgramme(s, '2026-10-21', at('2026-10-21'))
    setProgrammeAdvance(s, 'P', 'calendar', '2026-11-04', at('2026-11-04'))
    expect(programmeStatus(s, '2026-11-04')).toMatchObject({ week: 2, paused: true })
    resumeProgramme(s, '2026-11-04')
    expect(programmeStatus(s, '2026-11-04').week).toBe(2)
    expect(programmeStatus(s, '2026-11-09').week).toBe(3)
  })

  it('one that is not running just changes', () => {
    const s = state()
    saveProgramme(s, block({ advance: undefined }))
    setProgrammeAdvance(s, 'P', 'sessions')
    expect(s.programmes.P.advance).toBe('sessions')
    expect(s.programme).toBeNull()
  })
})

describe('in a plan file', () => {
  it('travels with the programme, and only as the value this app knows', () => {
    const file = bundleProgramme(block())
    expect(file.advance).toBe('sessions')
    expect(importedProgramme(file, { A: 'a1', B: 'b1' }).advance).toBe('sessions')
    expect(importedProgramme({ ...file, advance: 'moon' }, { A: 'a1' }).advance).toBeUndefined()
    expect(importedProgramme({ ...file, advance: undefined }, { A: 'a1' }).advance).toBeUndefined()
  })
})

// No sync change: the new field is part of one programme, merged per programme, and the mark is
// part of the running programme, one setting (sync-merge.js PER_KEY, api/sync-stamps.js).
describe('in the sync', () => {
  const T = 1_800_000_000_000
  const edit = (prev, ts, mut) => { const n = structuredClone(prev); mut(n); n._ts = ts; return stampEdits(prev, n, ts) }
  const s0 = () => stampEdits(null, { _ts: T, ...state(), programmes: { P: normalizeProgramme(block({ advance: undefined })), Q: normalizeProgramme(block({ id: 'Q', advance: undefined })) } }, T)

  it('how one programme moves on and an edit of another on the other device both hold', () => {
    const base = s0()
    const phone = edit(base, T + 10, s => { setProgrammeAdvance(s, 'P', 'sessions') })
    const desk = edit(base, T + 20, s => { s.programmes.Q = { ...s.programmes.Q, name: 'Q desk' } })
    for (const m of [mergeStates(phone, desk), mergeStates(desk, phone)]) {
      expect(m.programmes.P.advance).toBe('sessions')
      expect(m.programmes.Q.name).toBe('Q desk')
    }
  })

  it('the running programme with its mark is one setting: the later write wins whole', () => {
    const base = s0()
    const phone = edit(base, T + 10, s => { startProgramme(s, 'P', '2026-10-19', T + 10); s.programme.from = { week: 2, d: '2026-10-26' } })
    const desk = edit(base, T + 20, s => { startProgramme(s, 'P', '2026-10-19', T + 20) })
    expect(mergeStates(phone, desk).programme.from).toBeUndefined()
    expect(mergeStates(desk, phone).programme.from).toBeUndefined()
  })

  it('an older app that sends the programme without the field does not strip it on the server', () => {
    const cur = edit(s0(), T + 10, s => { setProgrammeAdvance(s, 'P', 'sessions') })
    const old = structuredClone(cur)
    delete old.programmes
    expect(stampPut(structuredClone(cur), old, { overRead: true, stamped: false, now: T + 100 }).programmes.P.advance).toBe('sessions')
  })
})

// The Coach writes and revises a programme's weeks (lib/coach.js, api/coach/core/validate-output.js);
// how its weeks move on stays the lifter's choice, like starting it.
describe('a programme the Coach revises', () => {
  it('keeps moving on by sessions, and a running one stays where it was', () => {
    const s = { ...running(), coach: { consent: { agreedAt: 1, version: 2 }, log: [], snapshots: [] } }
    did(s, '2026-10-19', 'A')
    const review = { id: 'r1', kind: 'review', summary: 's', changes: [{ id: 'c0', why: 'w', type: 'programme', target: { programmeId: 'P' }, before: { name: 'Block', weeks: 3 }, after: { name: 'Block', weeks: [{ t: { [BENCH]: { pct: 72.5 } } }, {}, { deload: true }] } }] }
    applyChangeSet(s, markStale(review, s), ['c0'])
    expect(s.programmes.P.advance).toBe('sessions')
    expect(s.programmes.P.weeks[0]).toEqual({ t: { [BENCH]: { pct: 72.5 } } })
    expect(programmeStatus(s, '2026-10-21')).toMatchObject({ week: 1, sessions: { done: 1, of: 2 } })
  })
})
