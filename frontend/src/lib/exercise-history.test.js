import { describe, it, expect, vi } from 'vitest'
import { exerciseHistory, HISTORY_SESSIONS, bestSetFor } from './exercise-history.js'
import { EXDB } from './exercises-data.js'
import { estimate1RM, e1rmSeries } from './onerm.ts'
import { lastEntryFor } from './history.ts'
import { nextPrescription } from './progression.ts'

const DAY = 86400000
const T0 = Date.UTC(2026, 0, 5, 10)
const iso = i => new Date(T0 + i * DAY).toISOString().slice(0, 10)

// One workout on day `i` with a single bench entry made of the given rows.
const session = (i, rows, extra = {}) => ({
  id: 'w' + i, d: iso(i), start: T0 + i * DAY, entries: [{ id: 'bench', target: { mode: 'reps' }, sets: rows, ...extra }],
})
const work = (w, r, done = true) => ({ w, r, done })
const warm = (w, r) => ({ w, r, done: true, phase: 'warmup' })

describe('exerciseHistory', () => {
  // After a break of 26 weeks (#78) the best is the comeback's, and the all-time best stays in view.
  it('after a comeback the best is the phase best, and the all-time best is the reference', () => {
    const dated = (d, w) => ({ id: 'w' + d, d, start: Date.parse(d + 'T10:00:00'), entries: [{ id: 'bench', target: { mode: 'reps' }, sets: [work(w, 5)] }] })
    const S = { workouts: [dated('2024-12-01', 12), dated('2025-01-10', 14), dated('2025-12-18', 12), dated('2026-01-08', 13)] }
    const h = exerciseHistory(S, 'bench')
    expect(h.best).toBe(13)
    expect(h.comeback).toEqual({ since: '2025-12-18', value: 14, pct: 93 })
    // Without a break there is no line, and the history sheet's all-time view is off where the records are not per gym.
    expect(exerciseHistory({ workouts: [dated('2025-01-10', 14), dated('2025-02-01', 13)] }, 'bench').comeback).toBeNull()
    expect(exerciseHistory(S, 'bench', { perGym: false }).comeback).toBeNull()
  })
  it('puts Best and PR on the least help on an assistance machine', () => {
    const id = EXDB.find(e => e.eq === 'leverage machine' && /assist/i.test(e.n)).id
    const S = { workouts: [60, 50, 40].map((w, i) => ({ id: 'a' + i, d: iso(i), start: T0 + i * DAY,
      entries: [{ id, target: { mode: 'reps' }, sets: [work(w, 8)] }] })) }
    const h = exerciseHistory(S, id)
    expect(h.best).toBe(40)
    expect(h.prId).toBe('a2')
  })

  it('is empty when the exercise was never logged', () => {
    const S = { workouts: [session(0, [work(60, 5)])] }
    expect(exerciseHistory(S, 'squat')).toMatchObject({ total: 0, best: 0, prId: null, sessions: [], points: [] })
    expect(exerciseHistory({ workouts: [] }, 'bench').total).toBe(0)
    expect(exerciseHistory({}, 'bench').total).toBe(0)
  })

  it('lists sessions newest first with their work sets, value and volume', () => {
    const S = { workouts: [session(0, [work(60, 5), work(60, 5)]), session(2, [work(65, 5), work(65, 4)])] }
    const h = exerciseHistory(S, 'bench')
    expect(h.mode).toBe('reps')
    expect(h.metric).toBe('weight')
    expect(h.total).toBe(2)
    expect(h.sessions.map(s => s.d)).toEqual([iso(2), iso(0)])
    expect(h.sessions[0]).toMatchObject({ value: 65, volume: 65 * 9, target: { mode: 'reps' } })
    expect(h.sessions[0].sets).toHaveLength(2)
    expect(h.sessions[1]).toMatchObject({ value: 60, volume: 600 })
    // the chart stays chronological
    expect(h.points.map(p => [p.d, p.y])).toEqual([[iso(0), 60], [iso(2), 65]])
  })

  it('leaves warm-ups and unfinished rows out of every number', () => {
    const S = { workouts: [session(0, [warm(40, 8), work(60, 5), work(100, 5, false)])] }
    const h = exerciseHistory(S, 'bench')
    expect(h.best).toBe(60)
    expect(h.sessions[0].sets).toEqual([work(60, 5)])
    expect(h.sessions[0].volume).toBe(300)
    expect(h.sessions[0].e1rm).toBe(estimate1RM(60, 5))
  })

  it('marks the PR on the session that first reached the best weight, once', () => {
    const S = { workouts: [
      session(0, [work(60, 5)]), session(1, [work(70, 5)]), session(2, [work(65, 5)]), session(3, [work(70, 3)]),
    ] }
    const h = exerciseHistory(S, 'bench')
    expect(h.best).toBe(70)
    expect(h.prId).toBe('w1')
    expect(h.sessions.filter(s => s.pr).map(s => s.id)).toEqual(['w1'])
  })

  it('keeps the last ten sessions in the list but every session on the chart', () => {
    const S = { workouts: Array.from({ length: 14 }, (_, i) => session(i, [work(50 + i, 5)])) }
    const h = exerciseHistory(S, 'bench')
    expect(h.total).toBe(14)
    expect(h.sessions).toHaveLength(HISTORY_SESSIONS)
    expect(h.sessions[0].d).toBe(iso(13))
    expect(h.sessions.at(-1).d).toBe(iso(4))
    expect(h.points).toHaveLength(14)
    expect(h.e1rmPoints).toHaveLength(14)
    // the record lives outside the listed window, so no listed session carries the marker
    expect(h.prId).toBe('w13')
    expect(exerciseHistory(S, 'bench', { limit: 3 }).sessions).toHaveLength(3)
  })

  it('orders backfilled sessions by date, not by position in the log', () => {
    const S = { workouts: [session(5, [work(60, 5)]), { ...session(1, [work(80, 5)]), start: undefined }] }
    const h = exerciseHistory(S, 'bench')
    expect(h.points.map(p => p.d)).toEqual([iso(1), iso(5)])
    expect(h.sessions.map(s => s.d)).toEqual([iso(5), iso(1)])
    expect(h.prId).toBe('w1')
  })

  it('plots reps for an exercise that was never loaded', () => {
    const S = { workouts: [session(0, [work(0, 8)]), session(1, [work(0, 10), work(0, 9)])] }
    const h = exerciseHistory(S, 'bench')
    expect(h.metric).toBe('reps')
    expect(h.points.map(p => p.y)).toEqual([8, 10])
    expect(h.best).toBe(10)
    expect(h.prId).toBe('w1')
  })

  it('plots the longest hold for timed work and the minutes for cardio', () => {
    const hold = i => ({ id: 'h' + i, d: iso(i), start: T0 + i * DAY, entries: [{ id: 'plank', target: { mode: 'time' }, sets: [{ sec: 40 + i * 10, done: true }, { sec: 30, done: true }] }] })
    const run = i => ({ id: 'r' + i, d: iso(i), start: T0 + i * DAY, entries: [{ id: 'run', target: { mode: 'cardio' }, sets: [{ min: 20, speed: 10, done: true }, { min: 5, speed: 12, done: true }] }] })
    const S = { workouts: [hold(0), hold(1), run(0)] }
    const plank = exerciseHistory(S, 'plank')
    expect(plank).toMatchObject({ mode: 'time', metric: 'sec', best: 50, prId: 'h1' })
    expect(plank.points.map(p => p.y)).toEqual([40, 50])
    expect(plank.sessions[0].volume).toBeNull()
    expect(plank.e1rmPoints).toEqual([])
    const cardio = exerciseHistory(S, 'run')
    expect(cardio).toMatchObject({ mode: 'cardio', metric: 'min', best: 25 })
    expect(cardio.points[0].y).toBe(25)
  })

  it('gives a session logged in another mode no point, but keeps it in the list', () => {
    const S = { workouts: [
      { id: 'a', d: iso(0), start: T0, entries: [{ id: 'x', target: { mode: 'time' }, sets: [{ sec: 30, done: true }] }] },
      { id: 'b', d: iso(1), start: T0 + DAY, entries: [{ id: 'x', target: { mode: 'reps' }, sets: [work(20, 10)] }] },
    ] }
    const h = exerciseHistory(S, 'x')
    expect(h.mode).toBe('reps')
    expect(h.points).toHaveLength(1)
    expect(h.sessions.map(s => [s.id, s.value])).toEqual([['b', 20], ['a', null]])
  })

  it('aggregates duplicate occurrences into one dated snapshot and keeps only completed work', () => {
    const first = { id: 'bench', target: { mode: 'reps' }, sets: [warm(120, 5), work(60, 5)] }
    const later = { id: 'bench', target: { mode: 'reps' }, sets: [work(80, 5), work(200, 5, false)] }
    const S = { workouts: [{ id: 'combined', d: iso(4), start: T0 + 4 * DAY, entries: [first, later] }] }
    const before = structuredClone(S)
    const h = exerciseHistory(S, 'bench')
    expect(h).toMatchObject({ total: 1, best: 80, prId: 'combined' })
    expect(h.sessions[0]).toMatchObject({ id: 'combined', d: iso(4), value: 80, volume: 700 })
    expect(h.sessions[0].sets).toEqual([work(60, 5), work(80, 5)])
    expect(h.sessions[0].e1rm).toBe(estimate1RM(80, 5))
    expect(S).toEqual(before)
  })

  it('uses completed per-side limbs from duplicate occurrences without combining modes', () => {
    const partialSide = {
      id: 'bench', target: { mode: 'reps', side: true }, sets: [{ phase: 'work', w: 100, r: 10, done: false,
        sides: { L: { w: 100, r: 5, done: true }, R: { w: 200, r: 5, done: false } } }],
    }
    const timed = { id: 'bench', target: { mode: 'time' }, sets: [{ sec: 60, done: true }] }
    const S = { workouts: [{ id: 'sides', d: iso(5), start: T0 + 5 * DAY, entries: [timed, partialSide] }] }
    const h = exerciseHistory(S, 'bench')
    expect(h).toMatchObject({ total: 1, mode: 'reps', metric: 'weight', best: 100 })
    expect(h.sessions[0]).toMatchObject({ value: 100, volume: 500, e1rm: estimate1RM(100, 5) })
    expect(h.sessions[0].sets).toHaveLength(1)
    expect(h.sessions[0].sets[0]).toBe(partialSide.sets[0])
  })

  it('aggregates timed and cardio duplicates by their own metric', () => {
    const hold = { id: 'hold', d: iso(6), start: T0 + 6 * DAY, entries: [
      { id: 'plank', target: { mode: 'time' }, sets: [{ sec: 30, done: true }] },
      { id: 'plank', target: { mode: 'time' }, sets: [{ sec: 45, done: true }] },
    ] }
    const run = { id: 'run', d: iso(7), start: T0 + 7 * DAY, entries: [
      { id: 'run', target: { mode: 'cardio' }, sets: [{ min: 20, speed: 9, done: true }] },
      { id: 'run', target: { mode: 'cardio' }, sets: [{ min: 5, speed: 10, done: true }] },
    ] }
    expect(exerciseHistory({ workouts: [hold] }, 'plank').sessions[0]).toMatchObject({ value: 45, volume: null })
    expect(exerciseHistory({ workouts: [run] }, 'run').sessions[0]).toMatchObject({ value: 25, volume: null })
  })

  // The history sheet and Stats speak for the exercise, so a combined day that trains it in two
  // routines is one session with both occurrences. What the next session opens at is per routine
  // slot (#216): each routine reads its own occurrence of that day, never the other one's or the
  // two folded together.
  it('reads both routines\' occurrences of a combined day, while each routine progresses from its own', () => {
    const heavy = { id: 'bench', rid: 'A', target: { mode: 'reps', sets: 2, reps: 5 }, planned: { sets: 2, reps: 5 }, sets: [work(100, 5), work(100, 5)] }
    const light = { id: 'bench', rid: 'B', target: { mode: 'reps', sets: 2, reps: 12 }, planned: { sets: 2, reps: 12 }, sets: [work(60, 12), work(60, 12)] }
    const S = {
      unit: 'kg', exWeights: {},
      routines: [{ id: 'A', ex: [{ id: 'bench', sets: 2, reps: 5 }] }, { id: 'B', ex: [{ id: 'bench', sets: 2, reps: 12 }] }],
      workouts: [{ id: 'ab', d: iso(3), start: T0 + 3 * DAY, routineIds: ['A', 'B'], entries: [heavy, light] }],
    }
    const h = exerciseHistory(S, 'bench')
    expect(h).toMatchObject({ total: 1, best: 100 })
    expect(h.sessions[0].sets).toEqual([...heavy.sets, ...light.sets])
    expect(e1rmSeries(S, 'bench')).toHaveLength(1)

    expect(lastEntryFor(S, 'bench', 'A').sets).toEqual(heavy.sets)
    expect(lastEntryFor(S, 'bench', 'B').sets).toEqual(light.sets)
    expect(nextPrescription(S, S.routines[0].ex[0], S.routines[0]).weight).toBe(102.5)
    expect(nextPrescription(S, S.routines[1].ex[0], S.routines[1]).weight).toBe(62.5)
  })
})

// #173: the workout card can hold today's rows against your best set instead of last time.
describe('bestSetFor', () => {
  it('is the heaviest work set, the most reps of equally heavy ones, first time reached', () => {
    const S = { workouts: [
      session(0, [warm(120, 1), work(100, 5), work(100, 6)]),
      session(2, [work(100, 6), work(90, 12)]),
      session(4, [work(95, 8), work(110, 3, false)]),
    ] }
    const best = bestSetFor(S, 'bench', 'reps')
    expect(best).toMatchObject({ d: iso(0), set: { w: 100, r: 6 }, target: { mode: 'reps' } })
  })

  it('looks across every routine and ignores the order workouts are stored in', () => {
    const later = { ...session(3, [work(80, 5)]), entries: [{ id: 'bench', rid: 'b', target: { mode: 'reps' }, sets: [work(80, 5)] }] }
    const earlier = { ...session(1, [work(80, 5)]), entries: [{ id: 'bench', rid: 'a', target: { mode: 'reps' }, sets: [work(80, 5)] }] }
    expect(bestSetFor({ workouts: [later, earlier] }, 'bench', 'reps').d).toBe(iso(1))
  })

  it('compares holds by their length and cardio by its minutes, never across modes', () => {
    const hold = (i, sec, w = 0) => ({ id: 'h' + i, d: iso(i), start: T0 + i * DAY, entries: [{ id: 'plank', target: { mode: 'time' }, sets: [{ sec, w, done: true }] }] })
    const S = { workouts: [hold(0, 60), hold(1, 90), hold(2, 90, 10), session(3, [work(20, 5)])] }
    expect(bestSetFor(S, 'plank', 'time')).toMatchObject({ d: iso(2), set: { sec: 90, w: 10 } })
    // the rep sets of another exercise, and a mode the exercise was never logged in, give nothing
    expect(bestSetFor(S, 'plank', 'reps')).toBeNull()
    const run = (i, min, speed) => ({ id: 'r' + i, d: iso(i), start: T0 + i * DAY, entries: [{ id: 'run', target: { mode: 'cardio' }, sets: [{ min, speed, done: true }] }] })
    expect(bestSetFor({ workouts: [run(0, 30, 9), run(1, 30, 10), run(2, 25, 12)] }, 'run', 'cardio').set).toMatchObject({ min: 30, speed: 10 })
  })

  // Asked on every render of every card while the line shows the best set, and each stepper tap
  // re-renders them all: copying and sorting a long history each time was the cost of a tap.
  it('settles a tie by start time in one pass, without sorting the history', () => {
    const at = (i, rid) => ({ ...session(i, [work(80, 5)]), entries: [{ id: 'bench', rid, target: { mode: 'reps' }, sets: [work(80, 5)] }] })
    const workouts = [at(5, 'c'), at(3, 'b'), at(1, 'a'), session(4, [work(70, 10)])]
    const sort = vi.spyOn(Array.prototype, 'sort')
    try {
      expect(bestSetFor({ workouts }, 'bench', 'reps')).toMatchObject({ d: iso(1), target: { mode: 'reps' } })
      // The history itself is never sorted. The record phase (#78) sorts one exercise's session
      // times, a list of numbers, once per history; that is not the history.
      expect(sort.mock.contexts).not.toContain(workouts)
    } finally { sort.mockRestore() }
    // a heavier set later on still beats an earlier tie
    expect(bestSetFor({ workouts: [...workouts, session(6, [work(85, 1)])] }, 'bench', 'reps')).toMatchObject({ d: iso(6), set: { w: 85, r: 1 } })
  })

  it('takes the least help on an assistance machine, and nothing when nothing was logged', () => {
    const id = EXDB.find(e => e.eq === 'leverage machine' && /assist/i.test(e.n)).id
    const S = { workouts: [0, 1, 2].map(i => ({ id: 'a' + i, d: iso(i), start: T0 + i * DAY,
      entries: [{ id, target: { mode: 'reps' }, sets: [work([30, 20, 0][i], 8)] }] })) }
    expect(bestSetFor(S, id, 'reps').set).toMatchObject({ w: 20, r: 8 })
    expect(bestSetFor({ workouts: [] }, 'bench', 'reps')).toBeNull()
    expect(bestSetFor({}, 'bench')).toBeNull()
  })
})

// The best and PR markers of a split exercise are per the gym it is done at now (#68); the chart
// keeps every session. perGym false is the history sheet's chosen place: that choice is the group.
describe('exercise history records follow the gym split (#68)', () => {
  const EX = '0160'
  const at = (id, d, gym, w) => ({
    id, d, start: Date.parse(d + 'T10:00:00Z'), end: Date.parse(d + 'T11:00:00Z'), gym: { id: gym, name: gym },
    entries: [{ id: EX, sets: [{ w, r: 10, done: true }], target: { id: EX, sets: 1, reps: 10, weight: w } }],
  })
  const workouts = [at('a', '2026-10-05', 'a', 100), at('b', '2026-10-07', 'b', 80)]
  const split = { workouts, activeEquipId: 'b', exGym: { [EX]: { split: true, _ts: 1 } } }
  const whole = { ...split, exGym: {} }

  it('the best and its PR marker are the current gym\'s, not the best of all gyms', () => {
    const h = exerciseHistory(split, EX)
    expect(h.best).toBe(80)
    expect(h.prId).toBe('b')
    expect(h.points.map(p => p.y)).toEqual([100, 80])
    expect(exerciseHistory(whole, EX).best).toBe(100)
    expect(exerciseHistory(whole, EX).prId).toBe('a')
  })

  it('the estimated 1RM best follows the same place', () => {
    const h = exerciseHistory(split, EX)
    expect(h.e1rmBest).toBe(h.e1rmPoints.find(p => p.d === '2026-10-07').y)
    expect(h.e1rmBest).toBeLessThan(exerciseHistory(whole, EX).e1rmBest)
  })

  it('perGym false counts every session the sheet shows', () => {
    const h = exerciseHistory(split, EX, { perGym: false })
    expect(h.best).toBe(100)
    expect(h.prId).toBe('a')
  })

  it('bestSetFor (the Best set line) reads the current gym', () => {
    expect(bestSetFor(split, EX, 'reps').set.w).toBe(80)
    expect(bestSetFor(whole, EX, 'reps').set.w).toBe(100)
  })
})
