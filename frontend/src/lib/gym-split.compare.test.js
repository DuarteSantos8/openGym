// Every number held against the history, for an exercise kept per gym (#2014): the light machine at
// one gym is never beaten by, or blamed for, the stiff one at the other.
import { describe, expect, it } from 'vitest'
import { bestWeightFor, bestWeights, lastEntryFor } from './history.ts'
import { best1RM, e1rmSeries } from './onerm.ts'
import { recordBaseline, recordExercises, repRecordTable, savedEntryRecords } from './set-records.js'
import { sessionPrs } from './finish-workout.ts'
import { moveWorkout, rebuildPrHistory } from './workout-date.ts'
import { bestSetFor, exerciseHistory } from './exercise-history.js'
import { exerciseCurrents } from './exercise-current.ts'
import { liftRecords } from './lift-records.ts'
import { relativeSeries } from './relative-strength.js'
import { needsFirstWeight } from './first-weight.ts'
import { insightsFor, sessionInsights } from './coach-insights.js'
import { reportData } from './report.js'
import { monthStats } from './month-story.js'
import { biggestPr } from './wrapped.js'
import { workoutPerformance } from './form-insights.js'
import { performanceTrend } from './deload-cycle.js'
import { anchorsByWorkout } from './recovery.ts'
import { exView } from './ex-unit.js'
import { appendLoggedWorkout } from './log-workout.ts'
import { placedWorkouts } from '../../../api/coach/core/places.js'
import { strengthLevel } from './strength-level.js'
import { strengthExerciseRows } from './strength-exercises.js'
import { computeBalance } from './structuralBalance.js'
import { TEMPLATES } from './structuralBalanceTemplates.js'
import { buildSession } from './session-builder.js'
import { buildSnapshot } from './watch-sync.ts'
import { editCompletedSession, saveWorkoutEdit } from './session-edit.js'
import { gymSplitView, gymStandingAll, gymStandingView, onlyPlace } from './gym-split.js'

const EX = '0160', OTHER = '0025'
const set = (w, r = 10) => ({ w, r, done: true })
const wk = (id, d, gym, w, { r = 10, brand, prs } = {}) => ({
  id, d, name: 'Pull', start: Date.parse(d + 'T10:00:00Z'), end: Date.parse(d + 'T11:00:00Z'), bw: 80,
  ...(gym ? { gym: { id: gym, name: 'Gym ' + gym.toUpperCase() } } : {}), ...(prs ? { prs } : {}),
  entries: [{ id: EX, sets: [set(w, r)], target: { sets: 1, reps: 10, weight: w }, ...(brand ? { brand } : {}) },
    { id: OTHER, sets: [set(60, 5)], target: { sets: 1, reps: 5, weight: 60 } }],
})
// The machine at A reads 50 to 55, the one at B 80 to 90 for the same work.
const log = () => [
  wk('b1', '2026-09-01', 'b', 80), wk('a1', '2026-09-03', 'a', 50), wk('b2', '2026-10-02', 'b', 90),
  wk('a2', '2026-10-05', 'a', 55),
]
const state = over => ({
  unit: 'kg', activeEquipId: 'a', equipProfiles: [{ id: 'a', name: 'Gym A' }, { id: 'b', name: 'Gym B' }, { id: 'c', name: 'New' }],
  exGym: { [EX]: { split: true, _ts: 1 } }, workouts: log(), routines: [], bodyweight: [], exWeights: { [EX]: { w: 90, d: '2026-10-02' } }, ...over,
})
const at = (gym, over) => state({ activeEquipId: gym, ...over })
const plain = over => state({ exGym: {}, ...over })

describe('kept per gym: now', () => {
  it('best weight, on the page and in the lists', () => {
    expect(bestWeightFor(at('a'), EX)).toBe(55)
    expect(bestWeightFor(at('b'), EX)).toBe(90)
    expect(bestWeightFor(at('c'), EX)).toBe(0)
    expect(bestWeights(at('a')).get(EX)).toBe(55)
    expect(bestWeights(at('c')).has(EX)).toBe(false)
    expect(bestWeights(at('a')).get(OTHER)).toBe(60)
    expect(bestWeights(plain()).get(EX)).toBe(90)
  })
  it('in the exercise’s own unit too', () => {
    const S = at('a', { exUnit: { [EX]: { unit: 'lb', _ts: 1 } } })
    expect(bestWeightFor(exView(S, EX), EX)).toBeCloseTo(121.254, 2)
  })
  it('estimated 1RM, its series and against body weight', () => {
    expect(e1rmSeries(at('a'), EX).map(p => p.w)).toEqual([50, 55])
    expect(best1RM(at('b'), EX).w).toBe(90)
    expect(best1RM(at('c'), EX)).toBe(null)
    expect(relativeSeries(at('a'), EX, { basis: 'top' }).map(p => p.y)).toEqual([50 / 80, 55 / 80])
  })
  it('the live record, the best set and the rep records', () => {
    expect(recordBaseline(at('a'), EX).weight).toBe(55)
    expect(recordBaseline(at('c'), EX).any).toBe(false)
    expect(bestSetFor(at('a'), EX, 'reps').set.w).toBe(55)
    expect(repRecordTable(at('a'), EX)[0].best.w).toBe(55)
    expect(exerciseHistory(at('b'), EX).total).toBe(2)
  })
  it('a finished session is a record at its own gym', () => {
    expect(sessionPrs(at('a'), [{ id: EX, sets: [set(57)] }]).prs).toEqual([EX])
    expect(sessionPrs(at('b'), [{ id: EX, sets: [set(57)] }]).prs).toEqual([])
    expect(sessionPrs(plain(), [{ id: EX, sets: [set(57)] }]).prs).toEqual([])
  })
  it('the first time at a gym sets a baseline, not a record', () => {
    const entry = { id: EX, sets: [set(70)] }
    expect(sessionPrs(at('c'), [entry], { formula: 'epley' })).toEqual({ prs: [], e1prs: [] })
    expect(sessionPrs(at('c', { workouts: [] }), [entry]).prs).toEqual([EX])
    const c = wk('c1', '2026-10-09', 'c', 70, { prs: [] })
    expect(rebuildPrHistory([...log(), c], [EX], c, state().exGym)[4].prs).toEqual([])
  })
  it('the first time at a gym asks for a first weight, whatever was kept elsewhere', () => {
    const entry = { id: EX, target: { sets: 1, reps: 10 }, sets: [{ w: 0, r: 10 }] }
    expect(needsFirstWeight(at('c'), entry)).toBe(true)
    expect(needsFirstWeight(at('a'), entry)).toBe(false)
  })
})

describe('kept per gym: one saved session', () => {
  it('its trophies hold it against its own gym, wherever you are now', () => {
    const S = at('b')
    const a2 = S.workouts[3]
    expect(savedEntryRecords(S, a2, a2.entries[0])[0]).toContain('weight')
    expect(recordExercises(S, a2)).toContain(EX)
    const p = plain()
    expect(savedEntryRecords(p, p.workouts[3], p.workouts[3].entries[0])[0]).toEqual([])
    expect(recordExercises(p, p.workouts[3])).not.toContain(EX)
  })
  it('the list and the session agree for every place, a brand and sessions without a gym', () => {
    const S = at('a', { workouts: [wk('n1', '2026-08-01', null, 40), wk('n2', '2026-08-03', null, 42), ...log(),
      wk('m1', '2026-10-07', 'a', 60, { brand: 'Matrix' }), wk('m2', '2026-10-08', 'b', 62, { brand: 'matrix' }), wk('c1', '2026-10-09', 'c', 45)] })
    for (const w of S.workouts) {
      const own = savedEntryRecords(S, w, w.entries[0]).some(k => k.length)
      expect([w.id, recordExercises(S, w).includes(EX)]).toEqual([w.id, own])
    }
  })
  it('switching the split on is read at once', () => {
    const p = plain()
    expect(recordExercises(p, p.workouts[3])).not.toContain(EX)
    expect(recordExercises({ ...p, exGym: state().exGym }, p.workouts[3])).toContain(EX)
  })
  it('an edited, moved or late logged one gains and loses badges at its own gym', () => {
    const S = state()
    const a2 = S.workouts[3]
    expect(rebuildPrHistory(S.workouts, [EX], a2, S.exGym)[3].prs).toEqual([EX])
    expect(rebuildPrHistory(S.workouts, [EX], a2)[3].prs || []).toEqual([])
    const moved = moveWorkout(S.workouts, a2, '2026-10-06', '10:00', 1, null, S.exGym)
    expect(moved.find(w => w.id === 'a2').prs).toEqual([EX])
    // A badge at A outlives a heavier day at B, and goes with a heavier one at A.
    const badge = wk('a3', '2026-10-09', 'a', 57, { prs: [EX] })
    expect(rebuildPrHistory([...S.workouts, badge], [EX], null, S.exGym)[4].prs).toEqual([EX])
    expect(rebuildPrHistory([...S.workouts, wk('a0', '2026-10-06', 'a', 58), badge], [EX], null, S.exGym)[5].prs).toEqual([])
  })
  it('Save in the editor and a workout sent in for a past day do the same', () => {
    const S = state({ workouts: [...log(), wk('a3', '2026-10-09', 'a', 50)] })
    editCompletedSession(S, 'a3'); S.active.entries[0].sets[0].w = 57
    expect(saveWorkoutEdit(S).prs).toEqual([EX])
    const T = state()
    expect(appendLoggedWorkout(T, { workout: wk('x', '2026-10-04', 'a', 53), past: true }).workout.prs).toEqual([EX])
  })
  it('badges agree with the finish for every place and brand, and a long log takes no longer per workout', () => {
    // Every workout logged as it happened, then filed again: the same badges come out.
    const gyms = [null, 'a', 'b', 'c'], brands = [undefined, 'Matrix', 'matrix', 'Hoist']
    const all = Array.from({ length: 80 }, (_, i) => wk('r' + i, new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), i < 5 ? null : gyms[i * 7 % 4], 40 + i * 13 % 37 + i / 4, { brand: brands[i * 5 % 4] }))
    const exGym = state().exGym
    all.forEach((w, i) => { w.prs = sessionPrs(state({ workouts: all.slice(0, i) }), w.entries, { of: w }).prs })
    expect(all.filter(w => w.prs.includes(EX)).length).toBeGreaterThan(5)
    const every = all.map(w => ({ ...w, prs: [EX, OTHER] }))
    expect(rebuildPrHistory(every, [EX], null, exGym).map(w => w.prs.includes(EX))).toEqual(all.map(w => w.prs.includes(EX)))
    const long = Array.from({ length: 3000 }, (_, i) => wk('l' + i, '2026-01-01', i % 2 ? 'a' : 'b', 40 + i / 50))
    const t = performance.now(); rebuildPrHistory(long, [EX], null, exGym)
    expect(performance.now() - t).toBeLessThan(3000)   // read again for every session, 1,500 workouts of six such exercises took 8 s
  })
  it('a workout sent in without a gym is held against none', () => {
    const S = state()
    const { workout } = appendLoggedWorkout(S, { workout: { ...wk('x', '2026-10-20', null, 57) }, past: false })
    expect(workout.prs).toEqual([])
  })
})

describe('kept per gym: the pages', () => {
  it('stand at the gym you are at, else where it was last done', () => {
    expect(bestWeightFor(gymStandingView(at('b'), EX), EX)).toBe(90)
    expect(bestWeightFor(gymStandingView(at('c'), EX), EX)).toBe(55)
    expect(liftRecords(at('b')).find(r => r.id === EX)).toMatchObject({ weight: 90, sessions: 2 })
    expect(liftRecords(at('c')).find(r => r.id === EX).weight).toBe(55)
    expect(exerciseCurrents(at('b'), 'kmh').current.get(EX).mx).toBe(90)
  })
  it('all gyms on purpose stays all gyms', () => {
    const all = onlyPlace(at('a'), EX, '')
    expect(bestWeightFor(all, EX)).toBe(90)
    expect(exerciseHistory(all, EX).total).toBe(4)
    expect(bestWeightFor(exView(onlyPlace(at('a'), EX, 'g:b'), EX), EX)).toBe(90)
    // But a session's trophy in that list is still its own gym's.
    expect(savedEntryRecords(all, all.workouts[3], all.workouts[3].entries[0])[0]).toContain('weight')
  })
  it('the report, the month, the year and the Coach’s card', () => {
    const S = at('a')
    const lift = reportData(S, { range: 'custom', from: '2026-09-01', to: '2026-10-31', today: '2026-10-31' }).lifts.find(l => l.id === EX)
    expect(lift.points.map(p => p.w)).toEqual([50, 55])
    expect(insightsFor(S).strength.find(s => s.id === EX).points).toHaveLength(2)
    expect(sessionInsights(S, S.workouts[3]).lifts[0].prev).toBe(null)
    const badged = at('a', { workouts: log().map(w => (w.id === 'a2' ? { ...w, prs: [EX] } : { ...w, prs: [] })) })
    expect(monthStats(badged, '2026-10').records[0]).toMatchObject({ id: EX, w: 55, gain: 5 })
    // A month without saved badges works them out by the same rule.
    expect(monthStats(S, '2026-10').records.map(r => r.gain)).toEqual([10])
    expect(monthStats(at('c'), '2026-10').records).toEqual(monthStats(S, '2026-10').records)
    const year = at('a', { workouts: [wk('y1', '2025-05-01', 'b', 80), wk('y2', '2025-05-03', 'a', 50), wk('y3', '2026-05-03', 'a', 55, { prs: [EX] })] })
    expect(biggestPr(year, 2026)).toMatchObject({ gain: 5, prev: 50 })
  })
  it('at a gym where it was never done, the strength pages stand where it was last done', () => {
    // The bench at A 60, at B 100; now at C.
    const BENCH = '0025', day = (d, gym, w) => ({ ...wk(d, d, gym, 1), entries: [{ id: BENCH, sets: [set(w, 1)] }, { id: '0043', sets: [set(100, 1)] }] })
    const S = at('c', { exGym: { [BENCH]: { split: true } }, workouts: [day('2026-10-01', 'b', 100), day('2026-10-03', 'a', 60)], bodyweight: [{ d: '2026-10-01', w: 80 }] })
    const now = Date.parse('2026-10-04T10:00:00Z')
    expect(strengthLevel(S, BENCH, { now }).e1rm).toBeCloseTo(60, 0)
    expect(strengthExerciseRows(S, now).find(r => r.id === BENCH)).toEqual(strengthExerciseRows({ ...S, activeEquipId: 'a' }, now).find(r => r.id === BENCH))
    expect(computeBalance(S, TEMPLATES.thibaudeauPowerlifting).find(r => r.roleId === 'bench').actualPct).toBeCloseTo(60)
    const lift = reportData(S, { range: 'custom', from: '2026-10-01', to: '2026-10-04', today: '2026-10-04' }).lifts.find(l => l.id === BENCH)
    expect(lift.points.map(p => p.w)).toEqual([60])
  })
  it('the watch is told the best of the gym you are at, also after a switch', () => {
    const S = at('a'), best = gym => buildSnapshot({ ...S, activeEquipId: gym,
      active: { id: 'w', name: 'x', cur: 0, d: '2026-10-20', start: 1, gym: { id: gym }, entries: [{ id: EX, target: { sets: 1, reps: 10 }, sets: [{ w: 50, r: 10, done: false }] }] } }).active.entries[0].best
    expect([best('a')?.w, best('b')?.w, best('c')?.w]).toEqual([55, 90, undefined])
  })
  it('a session built for you reads the same tiredness as the muscle map', () => {
    // Against the 90 at B, 50 at A would pass for a warm-up.
    const day = (n, gym, w) => ({ ...wk('d' + n, '2026-10-0' + n, gym, w), entries: [{ id: '0025', sets: Array(4).fill(set(w, 10)) }] })
    const S = at('a', { exGym: { '0025': { split: true } }, workouts: [day(1, 'b', 200), day(5, 'a', 50)] })
    const built = exGym => buildSession({ ...S, exGym }, { terms: ['chest'], now: Date.parse('2026-10-05T14:00:00Z') })
    expect([built(S.exGym), built({})].map(s => s.allTired || s.tired.includes('chest'))).toEqual([true, false])
  })
  it('form, deload hint and estimated effort do not read a machine as a bad day', () => {
    const S = at('a', { workouts: [wk('1', '2026-10-01', 'b', 90), wk('2', '2026-10-03', 'b', 90), wk('3', '2026-10-05', 'a', 50), wk('4', '2026-10-07', 'a', 50), wk('5', '2026-10-09', 'a', 50)] })
    expect(workoutPerformance(S).at(-1).strength).toBeCloseTo(1)
    expect(workoutPerformance({ ...S, exGym: {} }).at(-1).strength).toBeLessThan(1)
    expect(performanceTrend(at('a', { workouts: [wk('1', '2026-10-01', 'b', 90), wk('2', '2026-10-20', 'a', 50)] }), '2026-10-22').compared).toBe(1)
    const anchors = anchorsByWorkout(S.workouts, { unit: 'kg', exGym: S.exGym })
    expect(anchors.get(S.workouts[4]).get(EX)).toBeLessThan(90)
    expect(anchorsByWorkout(S.workouts, { unit: 'kg' }).get(S.workouts[4]).get(EX)).toBeGreaterThan(90)
  })
  it('the API’s copy for the Coach and trainers reads the same sessions', () => {
    const extra = [wk('n1', '2026-08-01', null, 40), wk('m1', '2026-10-07', 'b', 60, { brand: 'Life Fitness' })]
    for (const brands of [undefined, { a: 'life  fitness' }]) for (const gym of ['a', 'b', 'c', null]) for (const workouts of [log(), [...log(), extra[1]], [extra[0], ...log()], [extra[0]], []]) {
      const S = at(gym, { workouts, exGym: { [EX]: { split: true, ...(brands ? { brands } : {}) }, [OTHER]: { split: false } } })
      expect(placedWorkouts(S)).toEqual(gymStandingAll(S).workouts)
    }
  })
  it('last time stays with the place asked for', () => {
    expect(lastEntryFor(at('a'), EX, null, { gym: 'b', brand: '' }).sets[0].w).toBe(90)
    expect(gymSplitView(plain(), EX).workouts).toHaveLength(4)
  })
})
