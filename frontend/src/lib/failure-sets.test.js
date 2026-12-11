import { describe, it, expect } from 'vitest'
import { isFailureSet, toggleFailure, makeSideSet } from './workout-model.ts'
import { rirOf, effortSummary, effortHistogram, isHardSet, hasEffort } from './effort.ts'
import { resolveSetRir, anchorsByWorkout } from './recovery.ts'
import { setLabel, workoutVolume, applyFailurePlan, applyIntensifierPlan, copyRowAt, makeWarmupAt, exLine } from './history.ts'
import { buildSessionEntries } from './session-start.js'
import { readSession, nextPrescription } from './progression.ts'
import { workoutText } from './workout-text.js'
import { finishCompare } from './finish-compare.js'
import { buildPlanBundle, parsePlan, planPrintHTML } from './plan-share.js'

// Sets to failure (Discord request, roadmap v1.4.2 "a universal AMRAP / to failure flag"): an
// optional `failure: true` on a row, and `lastToFailure: true` on a planned exercise.
const work = rows => rows.filter(s => s.phase !== 'warmup')

describe('the to-failure mark on a row', () => {
  it('is only ever on a work set, and toggles off to the row it was', () => {
    expect(isFailureSet({ w: 60, r: 8, failure: true })).toBe(true)
    expect(isFailureSet({ w: 60, r: 8 })).toBe(false)
    expect(isFailureSet({ w: 40, r: 8, failure: true, phase: 'warmup' })).toBe(false)
    expect(isFailureSet(null)).toBe(false)
    const row = { w: 60, r: 8, done: true }
    const on = toggleFailure(row)
    expect(on).toEqual({ w: 60, r: 8, done: true, failure: true })
    expect(toggleFailure(on)).toEqual(row)
    expect('failure' in toggleFailure(on)).toBe(false)
  })

  it('survives on a per-side row and is copied with the set, but not into a warm-up', () => {
    const side = { ...makeSideSet({ w: 20, r: 16 }), failure: true }
    expect(isFailureSet(side)).toBe(true)
    const copied = copyRowAt([{ w: 60, r: 8, done: true, failure: true }], 0)
    expect(copied[1]).toEqual({ w: 60, r: 8, done: false, failure: true })
    const warm = makeWarmupAt([{ w: 60, r: 8 }, { w: 60, r: 8, failure: true }], 1)
    expect(warm[0].failure).toBeUndefined()
  })
})

describe('effort reads a failure set as RIR 0', () => {
  it('when nothing was rated, and a logged rating still wins', () => {
    expect(rirOf({ w: 60, r: 8, failure: true })).toBe(0)
    expect(rirOf({ w: 60, r: 8, failure: true, rir: 1 })).toBe(1)
    expect(rirOf({ w: 60, r: 8, failure: true, rpe: 9 })).toBe(1)
    expect(rirOf({ w: 60, r: 8 })).toBeNull()
    // A warm-up carrying the key is still not a failure set.
    expect(rirOf({ w: 40, r: 8, failure: true, phase: 'warmup' })).toBeNull()
    expect(isHardSet({ w: 60, r: 8, failure: true })).toBe(true)
  })

  it('counts in the effort summary and histogram as rated sets at 0', () => {
    const sets = [1, 2, 3, 4, 5].map(() => ({ w: 60, r: 8, done: true, failure: true }))
    const S = { workouts: [{ d: '2026-10-01', start: Date.now(), entries: [{ id: '0025', sets: [{ w: 60, r: 8, done: true }, ...sets] }] }] }
    expect(hasEffort(S)).toBe(true)
    const sum = effortSummary(S, 0)
    expect(sum).toMatchObject({ done: 6, rated: 5, est: 0, hard: 5, avg: 0 })
    expect(effortHistogram(S, 0)[0].n).toBe(5)
  })

  it('feeds the fatigue model as a logged RIR 0, ahead of the load estimate', () => {
    const entry = { id: '0025', sets: [{ w: 100, r: 5, done: true }, { w: 60, r: 8, done: true, failure: true }] }
    const workout = { d: '2026-10-01', start: Date.parse('2026-10-01T10:00:00'), entries: [entry] }
    const anchors = anchorsByWorkout([workout]).get(workout)
    const plain = resolveSetRir({ w: 60, r: 8, done: true }, null, entry, workout, anchors)
    expect(plain.source).not.toBe('logged')
    expect(plain.rir).toBeGreaterThan(0)
    const failed = entry.sets[1]
    expect(resolveSetRir(failed, failed, entry, workout, anchors)).toEqual({ rir: 0, source: 'logged' })
    expect(resolveSetRir({ ...failed, rir: 2 }, failed, entry, workout, anchors)).toEqual({ rir: 2, source: 'logged' })
  })
})

describe('a failure set stays a work set', () => {
  it('for volume and for progression', () => {
    const plain = { entries: [{ id: '0025', sets: [{ w: 60, r: 8, done: true }, { w: 60, r: 8, done: true }] }] }
    const failed = { entries: [{ id: '0025', sets: [{ w: 60, r: 8, done: true }, { w: 60, r: 8, done: true, failure: true }] }] }
    expect(workoutVolume(failed)).toBe(workoutVolume(plain))
    const target = { sets: 2, reps: 8, weight: 60 }
    expect(readSession({ id: '0025', target, sets: failed.entries[0].sets }, target))
      .toEqual(readSession({ id: '0025', target, sets: plain.entries[0].sets }, target))
  })

  it('Greyskull still reads the planned last set as its AMRAP', () => {
    const cfg = { id: '0025', sets: 3, reps: 5, weight: 60, prog: 'greyskull', lastToFailure: true }
    const sets = [5, 5, 10].map((r, i) => ({ w: 60, r, done: true, ...(i === 2 ? { failure: true } : {}) }))
    const S = { unit: 'kg', workouts: [{ d: '2026-10-01', entries: [{ id: '0025', target: { ...cfg }, sets }] }] }
    const p = nextPrescription(S, cfg, null)
    expect(p.kind).toBe('up')
    expect(p.weight).toBe(65)
  })
})

describe('"Last set to failure" in a plan', () => {
  const st = { unit: 'kg', workouts: [], exWeights: {}, routines: [] }

  it('marks only the last work set of a freshly built exercise', () => {
    const r = { id: 'r', prog: 'off', ex: [{ id: '0025', sets: 3, reps: 5, weight: 60, warmupSets: 2, lastToFailure: true }] }
    const [entry] = buildSessionEntries(st, r)
    expect(entry.sets.filter(s => s.failure)).toHaveLength(1)
    expect(entry.sets.at(-1).failure).toBe(true)
    expect(entry.sets.filter(s => s.phase === 'warmup' && s.failure)).toHaveLength(0)
    expect(entry.target.lastToFailure).toBe(true)
  })

  it('leaves a plan without it exactly as it built before', () => {
    const r = { id: 'r', prog: 'off', ex: [{ id: '0025', sets: 3, reps: 5, weight: 60 }] }
    const [entry] = buildSessionEntries(st, r)
    expect(entry.sets.some(s => 'failure' in s)).toBe(false)
  })

  it('marks the last set a progression added, not the one it copied (bodyweight sets)', () => {
    const cfg = { id: '0001', sets: 2, reps: 10, repsMax: 10, bodyweight: true, weight: 0, prog: 'linear', lastToFailure: true }
    const done = [10, 10].map(r => ({ w: 0, r, done: true }))
    const S = { ...st, workouts: [{ d: '2026-10-01', entries: [{ id: '0001', target: { ...cfg }, planned: { sets: 2, reps: 10 }, sets: done }] }] }
    const [entry] = buildSessionEntries(S, { id: 'r', ex: [cfg] })
    const rows = work(entry.sets)
    expect(rows).toHaveLength(3)
    expect(rows.map(s => !!s.failure)).toEqual([false, false, true])
  })

  it('takes both halves of a timed per-side hold, never a logged row, never cardio', () => {
    const timed = applyFailurePlan([{ sec: 30, side: 'L' }, { sec: 30, side: 'R' }, { sec: 30, side: 'L' }, { sec: 30, side: 'R' }], { id: '0025', mode: 'time', side: true, lastToFailure: true })
    expect(timed.map(s => !!s.failure)).toEqual([false, false, true, true])
    const logged = applyFailurePlan([{ w: 60, r: 5 }, { w: 60, r: 5, done: true }], { id: '0025', lastToFailure: true })
    expect(logged[1].failure).toBeUndefined()
    const cardio = [{ min: 20, speed: 8 }]
    expect(applyFailurePlan(cardio, { id: '0025', mode: 'cardio', lastToFailure: true })).toBe(cardio)
  })

  it('marks the rest-pause work set of a rest-pause plan', () => {
    const rows = applyIntensifierPlan([{ w: 60, r: 8 }], { id: '0025', reps: 8, intensifier: { type: 'restpause', totalReps: 12, restSec: 15 }, lastToFailure: true })
    // one work row since #1252: the activation set and its bursts
    expect(rows.map(s => !!s.failure)).toEqual([true])
  })

  it('travels with a shared plan and reads on its printout', () => {
    const S = { unit: 'kg', week: {}, customEx: [], routines: [{ id: 'r1', name: 'Push', ex: [{ id: '0025', sets: 3, reps: 5, weight: 100, lastToFailure: true }] }] }
    const bundle = buildPlanBundle(S, 'Plan')
    expect(bundle.routines[0].ex[0].lastToFailure).toBe(true)
    expect(parsePlan(JSON.stringify(bundle)).routines[0].ex[0].lastToFailure).toBe(true)
    const off = buildPlanBundle({ ...S, routines: [{ ...S.routines[0], ex: [{ id: '0025', sets: 3, reps: 5, weight: 100 }] }] }, 'Plan')
    expect('lastToFailure' in off.routines[0].ex[0]).toBe(false)
    expect(planPrintHTML(S, 'Me')).toContain('Last set to failure')
  })
})

describe('where set types show', () => {
  it('the set label carries an F, ahead of the effort tail', () => {
    expect(setLabel('0025', { w: 60, r: 8, done: true, failure: true }, { mode: 'reps' })).toBe('60×8 F')
    expect(setLabel('0025', { w: 60, r: 8, done: true, failure: true, rir: 1 }, { mode: 'reps' })).toBe('60×8 F (RIR 1)')
    expect(setLabel('0025', { sec: 45, done: true, failure: true }, { mode: 'time' })).toBe('0:45 F')
    const side = { ...makeSideSet({ w: 20, r: 16 }), failure: true }
    expect(setLabel('0025', side, { mode: 'reps', side: true })).toMatch(/ F$/)
    expect(setLabel('0025', { w: 60, r: 8, done: true }, { mode: 'reps' })).toBe('60×8')
  })

  it('the text export lists it', () => {
    const w = { d: '2026-10-01', start: 0, end: 0, name: 'Push', entries: [{ id: 'bench', target: { mode: 'reps' }, sets: [{ w: 60, r: 8, done: true }, { w: 60, r: 11, done: true, failure: true }] }] }
    expect(workoutText(w, { unit: 'kg', nameOf: () => 'bench' })).toContain('60 kg × 8, 60 kg × 11 F')
  })

  it('the finish summary keeps the mark on today’s sets', () => {
    const now = { id: 'w1', d: '2026-10-03', start: 1, end: 2, entries: [{ id: 'bench', target: { mode: 'reps' }, sets: [{ w: 60, r: 5, done: true }, { w: 60, r: 9, done: true, failure: true }] }] }
    const [row] = finishCompare({ unit: 'kg', routines: [], workouts: [now] }, now)
    expect(row.today).toEqual([{ w: 60, r: 5 }, { w: 60, r: 9, f: true }])
  })
})

describe('imports keep a failure set', () => {
  it('from a CSV set type and from Hevy', async () => {
    const { parseWorkoutCSV } = await import('./import-csv.js')
    const csv = ['Date,Exercise,Weight,Reps,Set Type', '2026-08-08,Bench Press,80,5,normal', '2026-08-08,Bench Press,80,7,failure'].join('\n')
    const [plain, failed] = parseWorkoutCSV(csv, { unit: 'kg' }).workouts[0].entries[0].sets
    expect('failure' in plain).toBe(false)
    expect(failed.failure).toBe(true)
    const { parseHevyWorkouts } = await import('./import-hevy.js')
    const workout = { id: 'h', title: 'Push', start_time: '2026-08-25T10:00:00+00:00', end_time: '2026-08-25T11:00:00+00:00', exercises: [
      { index: 0, title: 'Bench', exercise_template_id: '79D0BB3A', sets: [
        { index: 0, type: 'normal', weight_kg: 60, reps: 8 },
        { index: 1, type: 'failure', weight_kg: 60, reps: 10 },
      ] },
    ] }
    const sets = parseHevyWorkouts([workout], [], { unit: 'kg' }).workouts[0].entries[0].sets
    expect(sets.map(s => !!s.failure)).toEqual([false, true])
  })
})

// More than the last set (engine v2 port, "Ported from giulioleuci's engine v2 (#823-#825)"):
// `failureSets` is 'all' or the 1-based numbers of the work sets; `lastToFailure` stays "last".
describe('sets to failure: all of them, or the ones you pick', () => {
  const rows3 = () => [{ w: 60, r: 5 }, { w: 60, r: 5 }, { w: 60, r: 5 }]
  const marks = rows => rows.map(s => !!s.failure)
  const st = { unit: 'kg', workouts: [], exWeights: {}, routines: [] }

  it('marks every work set for all, and never a warm-up', () => {
    const rows = [{ w: 20, r: 8, phase: 'warmup' }, ...rows3()]
    expect(marks(applyFailurePlan(rows, { id: '0025', failureSets: 'all' }))).toEqual([false, true, true, true])
  })

  it('marks only the sets on the list, counted among the work sets', () => {
    expect(marks(applyFailurePlan(rows3(), { id: '0025', failureSets: [1, 3] }))).toEqual([true, false, true])
    const rows = [{ w: 20, r: 8, phase: 'warmup' }, { w: 40, r: 5, phase: 'warmup' }, ...rows3()]
    expect(marks(applyFailurePlan(rows, { id: '0025', failureSets: [1] }))).toEqual([false, false, true, false, false])
    // the list wins over a flag left beside it
    expect(marks(applyFailurePlan(rows3(), { id: '0025', failureSets: [2], lastToFailure: true }))).toEqual([false, true, false])
  })

  it('skips the numbers past the sets there are, and leaves a list of only those alone', () => {
    expect(marks(applyFailurePlan(rows3(), { id: '0025', failureSets: [2, 5, 9] }))).toEqual([false, true, false])
    const none = rows3()
    expect(applyFailurePlan(none, { id: '0025', failureSets: [4, 5] })).toBe(none)
    expect(applyFailurePlan(none, { id: '0025', failureSets: [] })).toBe(none)
    expect(applyFailurePlan(none, { id: '0025', failureSets: 'sometimes' })).toBe(none)
  })

  it('takes both halves of a timed per-side hold as one set', () => {
    const hold = () => [1, 2, 3].flatMap(() => [{ sec: 30, side: 'L' }, { sec: 30, side: 'R' }])
    const cfg = { id: '0025', mode: 'time', side: true }
    expect(marks(applyFailurePlan(hold(), { ...cfg, failureSets: [1, 3] }))).toEqual([true, true, false, false, true, true])
    expect(marks(applyFailurePlan(hold(), { ...cfg, failureSets: 'all' }))).toEqual([true, true, true, true, true, true])
    expect(marks(applyFailurePlan(hold(), { ...cfg, failureSets: [4] }))).toEqual([false, false, false, false, false, false])
    // a per-side reps set is one row holding both sides: it is one set
    const side = [1, 2].map(() => makeSideSet({ w: 20, r: 16 }))
    expect(marks(applyFailurePlan(side, { id: '0025', side: true, failureSets: [2] }))).toEqual([false, true])
  })

  it('never marks a logged row, and leaves cardio alone', () => {
    const logged = applyFailurePlan([{ w: 60, r: 5 }, { w: 60, r: 5, done: true }], { id: '0025', failureSets: 'all' })
    expect([logged[0].failure, logged[1].failure]).toEqual([true, undefined])
    const cardio = [{ min: 20, speed: 8 }, { min: 10, speed: 6 }]
    expect(applyFailurePlan(cardio, { id: '0025', mode: 'cardio', failureSets: 'all' })).toBe(cardio)
    expect(applyFailurePlan(cardio, { id: '0025', mode: 'cardio', failureSets: [1] })).toBe(cardio)
  })

  it('runs inside applyIntensifierPlan, so a drop set built on the row keeps the mark', () => {
    const out = applyIntensifierPlan(rows3(), { id: '0025', failureSets: [2], intensifier: { type: 'dropset', count: 1, pct: 20 } })
    expect(marks(out)).toEqual([false, true, false])
    expect(out[1].drops).toHaveLength(1)
  })

  it('builds the chosen sets of a session from the routine', () => {
    const build = fields => buildSessionEntries(st, { id: 'r', prog: 'off', ex: [{ id: '0025', sets: 4, reps: 5, weight: 60, warmupSets: 2, ...fields }] })[0]
    expect(marks(work(build({ failureSets: [2, 4] }).sets))).toEqual([false, true, false, true])
    expect(marks(work(build({ failureSets: 'all' }).sets))).toEqual([true, true, true, true])
    expect(build({ failureSets: 'all' }).sets.filter(s => s.phase === 'warmup' && s.failure)).toHaveLength(0)
    expect(build({ failureSets: [2, 4] }).target.failureSets).toEqual([2, 4])
  })

  it('builds a plan with only the flag exactly the way it always did', () => {
    // The 1.4.6 rule, kept here as the reference: the last work row, and an L row before an R one.
    const before = (sets, cfg) => {
      if (!cfg || cfg.lastToFailure !== true || cfg.mode === 'cardio') return sets
      let last = -1
      sets.forEach((s, i) => { if (s.phase !== 'warmup') last = i })
      const from = last > 0 && sets[last]?.side === 'R' && sets[last - 1]?.side === 'L' ? last - 1 : last
      if (last < 0) return sets
      return sets.map((s, i) => (i >= from && i <= last && !s.done ? { ...s, failure: true } : s))
    }
    const cases = [
      [rows3(), { id: '0025', lastToFailure: true }],
      [[{ w: 20, r: 8, phase: 'warmup' }, ...rows3()], { id: '0025', lastToFailure: true }],
      [[{ w: 20, r: 8, phase: 'warmup' }], { id: '0025', lastToFailure: true }],
      [[{ w: 60, r: 5 }, { w: 60, r: 5, done: true }], { id: '0025', lastToFailure: true }],
      [[1, 2].flatMap(() => [{ sec: 30, side: 'L' }, { sec: 30, side: 'R' }]), { id: '0025', mode: 'time', side: true, lastToFailure: true }],
      [[{ sec: 30, side: 'L' }], { id: '0025', mode: 'time', side: true, lastToFailure: true }],
      [rows3(), { id: '0025', lastToFailure: false }],
      [rows3(), { id: '0025' }],
    ]
    for (const [rows, cfg] of cases) expect(applyFailurePlan(rows, cfg)).toEqual(before(rows, cfg))
    const r = { id: 'r', prog: 'off', ex: [{ id: '0025', sets: 3, reps: 5, weight: 60, warmupSets: 2, lastToFailure: true }] }
    const [entry] = buildSessionEntries(st, r)
    const [plain] = buildSessionEntries(st, { ...r, ex: [{ ...r.ex[0], lastToFailure: undefined }] })
    expect(entry.sets).toEqual(before(plain.sets, r.ex[0]))
  })
})

describe('the plan line', () => {
  it('reads + when every set goes to failure and (+) when some do', () => {
    const cfg = { id: '0025', sets: 3, reps: 5, weight: 60 }
    expect(exLine(cfg, 'kg')).toBe('3 × 5 · 60 kg')
    expect(exLine({ ...cfg, failureSets: 'all' }, 'kg')).toBe('3 × 5+ · 60 kg')
    expect(exLine({ ...cfg, lastToFailure: true }, 'kg')).toBe('3 × 5(+) · 60 kg')
    expect(exLine({ ...cfg, failureSets: [1, 2, 3] }, 'kg')).toBe('3 × 5+ · 60 kg')
    expect(exLine({ ...cfg, failureSets: [9] }, 'kg')).toBe('3 × 5 · 60 kg')
    expect(exLine({ ...cfg, sets: 1, lastToFailure: true }, 'kg')).toBe('1 × 5+ · 60 kg')
    expect(exLine({ ...cfg, repsMin: 8, reps: 12, failureSets: 'all' }, 'kg')).toBe('3 × 8–12+ · 60 kg')
    expect(exLine({ id: '0463', mode: 'time', sets: 3, sec: 45, failureSets: [3] }, 'kg')).toBe('3 × 0:45(+)')
    expect(exLine({ id: '0025', mode: 'cardio', sets: 1, min: 20, speed: 8, failureSets: 'all' }, 'kg')).not.toContain('+')
  })

  it('shows the training max of a TM rule in place of the load, with the rule\'s own sets and reps (QA 1.4.7)', () => {
    const cfg = { id: '0025', sets: 3, reps: 5, weight: 60 }
    expect(exLine({ ...cfg, prog: 'wendler', tm: 100 }, 'kg')).toBe('3 × 5+ · TM 100 kg')
    expect(exLine({ ...cfg, prog: 'accumulation', tm: 225, tmU: 'lb' }, 'kg')).toBe('3 × 3–5 · TM 225 lb')
    expect(exLine({ ...cfg, prog: 'wendler', tm: 102.5, failureSets: [3] }, 'kg')).toBe('3 × 5+ · TM 102.5 kg')
    // no TM yet, or not a TM rule: the plan's own load
    expect(exLine({ ...cfg, prog: 'wendler' }, 'kg')).toBe('3 × 5 · 60 kg')
    expect(exLine({ ...cfg, prog: 'linear', tm: 100 }, 'kg')).toBe('3 × 5 · 60 kg')
  })
})
