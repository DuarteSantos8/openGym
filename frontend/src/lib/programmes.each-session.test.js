// B10: a programme whose weeks move on by EACH scheduled routine (advance: 'sessions_each').
// The rule itself lives in api/coach/core/programme-progress.js, which the Coach runs too; this
// pins how the app reads it, and that the legacy 'sessions' mode is untouched.
import { describe, it, expect } from 'vitest'
import {
  normalizeProgramme, saveProgramme, programmeStatus, startProgramme, pauseProgramme, resumeProgramme,
  repeatProgramme, repeatableWeek, repeatWeek, setProgrammeAdvance, advanceOf, sessionsPerWeek,
  importedProgramme, bundleProgramme,
} from './programmes.js'

const BENCH = '0025'
const routines = () => [
  { id: 'A', name: 'Day A', ex: [{ id: BENCH, sets: 3, reps: 5, weight: 60 }] },
  { id: 'B', name: 'Day B', ex: [{ id: BENCH, sets: 3, reps: 8, weight: 50 }] },
  { id: 'C', name: 'Day C', ex: [{ id: BENCH, sets: 3, reps: 10, weight: 40 }] },
]
const state = (extra = {}) => ({ unit: 'kg', weekStart: 1, exWeights: {}, routines: routines(), workouts: [], week: {}, dayPlan: {}, programmes: {}, programme: null, ...extra })
// Routine A twice a week, B once, C once.
const block = (extra = {}) => ({
  id: 'P', name: 'Block', at: 1, advance: 'sessions_each',
  days: { 1: ['A'], 3: ['A'], 4: ['B'], 5: ['C'] },
  weeks: [{ t: { [BENCH]: { pct: 70 } } }, { t: { [BENCH]: { pct: 75 } } }, { t: { [BENCH]: { pct: 80 } } }],
  ...extra,
})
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

describe('how a programme moves on by each scheduled routine', () => {
  it('reads the mode, and a value a newer app wrote is not one of ours', () => {
    expect(advanceOf(normalizeProgramme({ id: 'x', weeks: [{}] }))).toBe('calendar')
    expect(advanceOf(normalizeProgramme({ id: 'x', weeks: [{}], advance: 'sessions' }))).toBe('sessions')
    expect(advanceOf(normalizeProgramme({ id: 'x', weeks: [{}], advance: 'sessions_each' }))).toBe('sessions_each')
    expect(advanceOf(normalizeProgramme({ id: 'x', weeks: [{}], advance: 'moon' }))).toBe('calendar')
  })

  it('a week asks for what the schedule holds: four sessions, three routines', () => {
    const s = state()
    expect(sessionsPerWeek(s, block())).toBe(4)
    expect(sessionsPerWeek(s, block({ days: { 1: ['A', 'A'], 4: ['B'], 6: ['Z'] } }))).toBe(3)
  })

  it('starting it writes a mark with per-routine credit', () => {
    const s = running()
    expect(s.programme.from).toEqual({ week: 1, n: 0, r: {}, d: '2026-10-19', ts: at('2026-10-19', 8) })
    expect(programmeStatus(s, '2026-10-19')).toMatchObject({ week: 1, advance: 'sessions_each', sessions: { done: 0, of: 4, credited: {}, remaining: [{ id: 'A', need: 2 }, { id: 'B', need: 1 }, { id: 'C', need: 1 }] } })
  })

  it('surplus sessions of one routine never end a week that also asks for the others', () => {
    const s = running()
    for (const d of ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22']) did(s, d, 'A')
    expect(programmeStatus(s, '2026-10-22')).toMatchObject({ week: 1, sessions: { done: 2, of: 4, credited: { A: 2 }, remaining: [{ id: 'B', need: 1 }, { id: 'C', need: 1 }] } })
    did(s, '2026-10-23', 'B'); did(s, '2026-10-24', 'C')
    expect(programmeStatus(s, '2026-10-24')).toMatchObject({ week: 2, sessions: { done: 0, of: 4 } })
    expect(programmeStatus(s, '2026-10-24').current).toEqual({ t: { [BENCH]: { pct: 75 } } })
  })

  it('a merged session credits each of its routines once, and a routine is capped at its slots', () => {
    const s = running()
    did(s, '2026-10-19', ['A', 'B'])
    did(s, '2026-10-20', ['A', 'A'])
    expect(programmeStatus(s, '2026-10-20')).toMatchObject({ week: 1, sessions: { done: 3, credited: { A: 2, B: 1 }, remaining: [{ id: 'C', need: 1 }] } })
  })

  it('a deleted workout steps the week back, as it does by any-N', () => {
    const s = running()
    did(s, '2026-10-19', 'A'); did(s, '2026-10-20', 'A'); did(s, '2026-10-21', 'B')
    const last = did(s, '2026-10-22', 'C')
    expect(programmeStatus(s, '2026-10-22').week).toBe(2)
    s.workouts = s.workouts.filter(w => w !== last)
    expect(programmeStatus(s, '2026-10-22')).toMatchObject({ week: 1, sessions: { remaining: [{ id: 'C', need: 1 }] } })
  })

  it('a pause keeps what was credited, and nothing counts until it resumes', () => {
    const s = running()
    did(s, '2026-10-19', 'A'); did(s, '2026-10-20', 'B')
    pauseProgramme(s, '2026-10-21', at('2026-10-21'))
    expect(s.programme.from.r).toEqual({ A: 1, B: 1 })
    did(s, '2026-10-22', 'C')
    expect(programmeStatus(s, '2026-10-30')).toMatchObject({ week: 1, paused: true, sessions: { credited: { A: 1, B: 1 }, remaining: [{ id: 'A', need: 1 }, { id: 'C', need: 1 }] } })
    resumeProgramme(s, '2026-11-02', at('2026-11-02', 9))
    expect(s.programme.from.r).toEqual({ A: 1, B: 1 })
    did(s, '2026-11-02', 'A', 18); did(s, '2026-11-03', 'C')
    expect(programmeStatus(s, '2026-11-03')).toMatchObject({ week: 2, sessions: { done: 0 } })
  })

  it('repeat this week starts the count over, and running it again starts at week 1', () => {
    const s = running()
    did(s, '2026-10-19', 'A'); did(s, '2026-10-20', 'B')
    expect(repeatableWeek(s, '2026-10-20')).toBe(1)
    expect(repeatWeek(s, '2026-10-20', at('2026-10-20', 20))).toBe(1)
    expect(s.programme.from).toEqual({ week: 1, n: 0, r: {}, d: '2026-10-20', ts: at('2026-10-20', 20) })
    expect(programmeStatus(s, '2026-10-20')).toMatchObject({ week: 1, sessions: { done: 0, of: 4, remaining: [{ id: 'A', need: 2 }, { id: 'B', need: 1 }, { id: 'C', need: 1 }] } })
    // Once a week has ended, the one that just ended is the one that runs again.
    did(s, '2026-10-21', 'A'); did(s, '2026-10-22', 'A'); did(s, '2026-10-23', 'B'); did(s, '2026-10-24', 'C')
    expect(programmeStatus(s, '2026-10-24')).toMatchObject({ week: 2, sessions: { done: 0 } })
    expect(repeatableWeek(s, '2026-10-24')).toBe(1)
    repeatProgramme(s, '2026-10-26', 0, at('2026-10-26', 8))
    expect(s.programme.from).toEqual({ week: 1, n: 0, r: {}, d: '2026-10-26', ts: at('2026-10-26', 8) })
    expect(programmeStatus(s, '2026-10-26')).toMatchObject({ week: 1, cycle: 2, sessions: { done: 0 } })
  })

  it('switching a running programme to it keeps the week and starts the requirements from now', () => {
    const s = running({ advance: 'sessions', days: { 1: ['A'], 4: ['B'] } })
    did(s, '2026-10-19', 'A'); did(s, '2026-10-20', 'B')
    expect(programmeStatus(s, '2026-10-20')).toMatchObject({ week: 2, advance: 'sessions', sessions: { done: 0, of: 2 } })
    setProgrammeAdvance(s, 'P', 'sessions_each', '2026-10-20', at('2026-10-20', 20))
    expect(s.programmes.P.advance).toBe('sessions_each')
    expect(s.programme.from).toEqual({ week: 2, n: 0, r: {}, d: '2026-10-20', ts: at('2026-10-20', 20) })
    expect(programmeStatus(s, '2026-10-21')).toMatchObject({ week: 2, advance: 'sessions_each', sessions: { done: 0, of: 2, remaining: [{ id: 'A', need: 1 }, { id: 'B', need: 1 }] } })
  })

  it('a legacy programme keeps any-N: four sessions of A still end a week that asks for four', () => {
    const s = running({ advance: 'sessions' })
    expect(s.programme.from).toEqual({ week: 1, n: 0, d: '2026-10-19', ts: at('2026-10-19', 8) })
    for (const d of ['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22']) did(s, d, 'A')
    expect(programmeStatus(s, '2026-10-22')).toMatchObject({ week: 2, advance: 'sessions', sessions: { done: 0, of: 4 } })
  })

  it('travels in a plan file, and only as a value this app knows', () => {
    const file = bundleProgramme(block())
    expect(file.advance).toBe('sessions_each')
    expect(importedProgramme(file, { A: 'a1', B: 'b1', C: 'c1' }).advance).toBe('sessions_each')
    expect(importedProgramme({ ...file, advance: 'moon' }, { A: 'a1' }).advance).toBeUndefined()
    expect(importedProgramme({ ...file, advance: 'sessions' }, { A: 'a1' }).advance).toBe('sessions')
  })
})
