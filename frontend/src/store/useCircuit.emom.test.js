// @vitest-environment happy-dom
// An EMOM whose intervals do not share out evenly, session after session: the workout is built from
// the routine, run on the clock, saved, and the next one is built from it.
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { useStore } from './useStore.js'
import { useCircuit } from './useCircuit.js'
import { buildPlannedEntry, buildSessionEntries } from '../lib/session-start.js'
import { buildCompletedWorkout } from '../lib/finish-workout.ts'
import { readSession } from '../lib/progression.ts'
import { modeOf } from '../lib/history.ts'
import { emomSets, PREP_SEC } from '../lib/circuit.js'

const original = useStore.getState()
const DAY = 86_400_000
const cfg = { mode: 'emom', every: 60, count: 10 }
const lift = (id, more = {}) => ({ id, sg: 'g', sgCircuit: cfg, sets: 4, reps: 10, weight: 40, inc: 2.5, prog: 'linear', ...more })
const routineOf = ex => ({ id: 'r1', name: 'EMOM', ex })

// One session of `r`: every interval left to run out, but the ones in `skip`, stopped after `until`.
function session(r, workouts, n, { skip = [], until = cfg.count } = {}) {
  const start = Date.UTC(2026, 10, 2, 9) + n * 2 * DAY
  vi.setSystemTime(start)
  const d = new Date(start).toISOString().slice(0, 10)
  const S = { ...original.S, unit: 'kg', sound: false, spokenCues: false, routines: [r], workouts, active: null }
  const entries = buildSessionEntries(S, r)
  useStore.setState({ S: { ...S, active: { id: `w${n}`, name: 'EMOM', routineId: r.id, start, d, cur: 0, entries } } })
  const asked = entries.map(e => ({ sets: e.target.sets, w: e.sets[0].w }))
  const clock = () => useCircuit.getState()
  clock().openAt(0); clock().start()
  vi.setSystemTime(Date.now() + PREP_SEC * 1000); clock().tick()
  for (let i = 0; i < until; i++) {
    if (skip.includes(i)) { clock().skip(); continue }
    vi.setSystemTime(Date.now() + 60_000); clock().tick()
  }
  if (until < cfg.count) { clock().stop(); clock().finish(0) }
  const active = useStore.getState().S.active
  const ok = active.entries.map(e => readSession(e).ok)
  clock().reset()
  return { asked, ok, done: { ...buildCompletedWorkout(active, { end: Date.now() }), d } }
}
function weeks(r, n, from = []) {
  let workouts = from
  const out = []
  for (let i = 0; i < n; i++) {
    const s = session(r, workouts, from.length + i)
    workouts = [...workouts, s.done]
    out.push(s)
  }
  return out
}

describe('an EMOM with uneven intervals', () => {
  beforeEach(() => { vi.useFakeTimers(); useCircuit.getState().reset() })
  afterEach(() => { useCircuit.getState().reset(); vi.useRealTimers(); useStore.setState({ S: original.S }) })
  // Saved with the first one's four sets on every exercise.
  const old = more => routineOf(['0025', '0027', '0043'].map(id => lift(id, more)))

  it('asks each exercise for the sets it gets, and all of them go up', () => {
    const run = weeks(old(), 4)
    expect(run[0].asked.map(a => a.sets)).toEqual([4, 3, 3])
    expect(run.every(s => s.ok.every(Boolean))).toBe(true)
    expect(run[3].asked.every(a => a.w > 40)).toBe(true)
  })

  it('keeps triple progression moving', () => {
    const run = weeks(old({ prog: 'triple', reps: 10, repsMin: 10, setsMax: 6 }), 5)
    expect(run.every(s => s.asked.map(a => a.sets).join() === '4,3,3')).toBe(true)
    expect(run[4].asked.every(a => a.w > 40)).toBe(true)
  })

  it('an exercise taken out for one day leaves the plan of the others as saved', () => {
    const r = routineOf(['0025', '0027', '0043'].map(id => lift(id)))
    const day = { ...r, ex: r.ex.slice(1) }
    const built = buildPlannedEntry({ ...original.S, unit: 'kg', routines: [r], workouts: [] }, day.ex[0], day, { own: r.ex[1] })
    expect(built.target.sets).toBe(5)
    expect(built.planned.sets).toBe(3)
  })

  it('sets a day without one of the exercises apart, so its extra sets are not asked for again', () => {
    const r = routineOf(['0025', '0027', '0043'].map(id => lift(id, { prog: 'triple', sets: 3, reps: 10, repsMin: 8, setsMax: 6 })))
    const d = '2026-11-02'
    const S = { ...original.S, unit: 'kg', routines: [r], workouts: [], dayEdits: { [d]: { r1: { ex: r.ex.slice(1), at: 1 } } } }
    const entries = buildSessionEntries(S, r, { day: d })
    expect(entries.map(e => e.target.sets)).toEqual([5, 5])
    expect(entries.every(e => e.dayEdit.apart && e.dayEdit.plan.sets === 5)).toBe(true)
    const start = Date.UTC(2026, 10, 2, 9)
    vi.setSystemTime(start + 3_600_000)
    entries.forEach(e => { e.sets = e.sets.map(s => ({ ...s, r: 8, done: true })) })
    const done = { ...buildCompletedWorkout({ id: 'w', name: 'EMOM', routineId: 'r1', start, d, entries }, { end: Date.now() }), d }
    expect(done.entries[0].dayEdit).toMatchObject({ apart: true })
    const after = buildSessionEntries({ ...S, dayEdits: {}, workouts: [done] }, r)
    expect(after.map(e => e.sets.length)).toEqual([4, 3, 3])
    expect(after[1].target.rowReps?.length ?? 3).toBe(3)
  })

  it('counts from the order the exercises are in now', () => {
    const r = routineOf([lift('0027', { sets: 3 }), lift('0025', { sets: 4 }), lift('0043', { sets: 3 })])
    expect(session(r, [], 0).asked.map(a => a.sets)).toEqual([4, 3, 3])
  })

  it('misses that never were, from before this, do not take weight off', () => {
    const before = weeks(old(), 1)[0].done
    const missed = [0, 1, 2].map(i => ({
      ...before, id: `old${i}`, start: before.start + i * DAY, d: `2026-11-0${2 + i}`,
      entries: before.entries.map(e => ({ ...e, target: { ...e.target, sets: 4 }, planned: { ...e.planned, sets: 4 } })),
    }))
    expect(missed[0].entries.map(e => readSession(e).ok)).toEqual([true, false, false])
    const run = weeks(old(), 3, missed)
    expect(run[0].asked.every(a => a.w >= 40)).toBe(true)
    expect(run[2].asked.every(a => a.w > 40)).toBe(true)
  })

  it('a skipped interval, or one never reached, is still a set short', () => {
    expect(session(old(), [], 0, { skip: [4] }).ok).toEqual([true, false, true])
    expect(session(old(), [], 0, { until: 9 }).ok).toEqual([false, true, true])
  })

  it('a per-side hold takes two intervals a set', () => {
    const ex = [{ id: '0715', sg: 'g', sgCircuit: { ...cfg, count: 9 }, mode: 'time', side: true }, lift('0025', { sgCircuit: { ...cfg, count: 9 } })]
    expect(ex.map(e => emomSets(ex, e, modeOf))).toEqual([3, 3])
    const five = ex.map(e => ({ ...e, sgCircuit: { ...cfg, count: 5 } }))
    expect(five.map(e => emomSets(five, e, modeOf))).toEqual([2, 1])
  })

  it('leaves every other group alone', () => {
    const ex = [lift('0025', { sgCircuit: { mode: 'circuit', rounds: 3 } }), { id: '0027', sg: 'h' }, { id: '0043' }]
    expect(ex.map(e => emomSets(ex, e, modeOf))).toEqual([null, null, null])
  })
})
