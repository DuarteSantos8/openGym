import assert from 'node:assert/strict'
import { test } from 'vitest'
import { appendLoggedWorkout, buildLoggedWorkout } from '../../frontend/src/lib/log-workout.ts'
import { addWeighIn } from '../../frontend/src/lib/weigh-ins.js'
import { upsertRoutine } from '../src/plan-tools.js'
import { todayISO } from '../../frontend/src/lib/format.ts'
import {
  applyProfile, controlProgramme, correctWorkout, deleteBodyweight, deleteBodyweightTool,
  deleteWorkoutTool, logMeasurement, profileView, removeWorkout, saveProgrammeRecord,
  setDayNote, stampRemovedWorkout,
} from '../src/record-tools.js'
import { convertWeight } from '../../frontend/src/lib/units.js'

const NOW = Date.parse('2026-11-08T12:00:00')

function logged() {
  const S = { unit: 'kg', workouts: [], routines: [{ id: 'push', name: 'Push', ex: [] }], customEx: [], week: { 1: ['push'] }, dayPlan: {} }
  const built = buildLoggedWorkout(S, {
    date: '2026-11-01', start: '18:00', durationMin: 40, name: 'Pull',
    exercises: [{ exercise: '0032', sets: [{ reps: 5, weight: 100 }] }],
  }, { now: NOW })
  assert.equal(built.problems, undefined)
  appendLoggedWorkout(S, built, { now: NOW })
  return { S, id: built.workout.id }
}

test('deleteBodyweight removes a weigh-in by reading_id and removes an empty day', () => {
  const S = { unit: 'kg', bodyweight: [] }
  const added = addWeighIn(S, { d: '2026-11-07', at: '07:30', w: 82.2, t: NOW })
  assert.equal(S.bodyweight[0].w, 82.2)
  const gone = deleteBodyweight(S, { date: '2026-11-07', reading_id: added.id }, NOW)
  assert.equal(gone.day_removed, true)
  assert.equal(S.bodyweight.length, 0)
})

test('correct a workout, then delete it so a sync keeps it gone', () => {
  const { S, id } = logged()
  const corrected = correctWorkout(S, {
    workout_id: id,
    exercises: [{ exercise: '0032', sets: [{ reps: 3, weight: 110 }] }],
  }, NOW)
  assert.equal(corrected.saved, true)
  assert.equal(S.workouts[0].entries[0].sets[0].r, 3)
  assert.equal(S.workouts[0].entries[0].sets[0].w, 110)
  const prev = structuredClone(S)
  removeWorkout(S, id)
  assert.equal(S.workouts.length, 0)
  stampRemovedWorkout(prev, S, NOW + 1000)
  assert.ok(S.deleted.workouts[id] > 0)
})

test('a day note and a waist measurement land on that day', () => {
  const S = {}
  const note = setDayNote(S, { date: '2026-11-07', tag: 'sick', text: 'flu' }, NOW)
  assert.equal(note.note.tag, 'sick')
  logMeasurement(S, { date: '2026-11-07', waist: 84 }, NOW)
  logMeasurement(S, { date: '2026-11-07', chest: 100 }, NOW)
  assert.equal(S.measurements[0].waist, 84)
  assert.equal(S.measurements[0].chest, 100)
})

test('a programme can be saved and started', () => {
  const S = { routines: [{ id: 'push', name: 'Push', ex: [] }], week: { 1: ['push'] } }
  const saved = saveProgrammeRecord(S, {
    name: 'Block',
    weeks: 2,
    week_targets: [{ targets: [{ exercise: '0032', pct: 80 }] }, { deload: true }],
  }, NOW)
  assert.equal(saved.saved, true)
  assert.equal(saved.weeks, 2)
  controlProgramme(S, { programme_id: saved.programme_id, action: 'start', date: todayISO() }, NOW)
  assert.equal(S.programme.id, saved.programme_id)
  const view = profileView(S)
  assert.equal(view.running_programme.week, 1)
  assert.equal(view.programmes[0].weeks[0].t['0032'].pct, 80)
})

test('switching the unit converts the goal', () => {
  const S = { unit: 'kg', targetW: 80, workouts: [], routines: [], bodyweight: [] }
  const out = applyProfile(S, { unit: 'lb' }, NOW)
  assert.equal(out.unit, 'lb')
  assert.notEqual(S.targetW, 80)
})

test('adjacent exercises with one group stay a superset in routines', () => {
  const S = { routines: [], customEx: [] }
  const saved = upsertRoutine(S, {
    name: 'Pairs',
    exercises: [
      { exercise: '0032', group: 'a', sets: 3, reps: 5 },
      { exercise: '0032', group: 'a', sets: 3, reps: 8 },
    ],
  })
  assert.equal(saved.saved, true)
  assert.equal(S.routines[0].ex[0].sg, 'a')
  assert.equal(S.routines[0].ex[1].sg, 'a')
})

test('impossible dates are refused for notes, measurements and programme actions', () => {
  assert.throws(() => setDayNote({}, { date: '2026-02-30', tag: 'sick' }, NOW), /not a date the calendar has/)
  assert.throws(() => logMeasurement({}, { date: '2026-02-30', waist: 84 }, NOW), /not a date the calendar has/)
  assert.throws(() => controlProgramme({ programmes: {} }, { action: 'pause', date: '2026-02-30' }, NOW), /not a date the calendar has/)
})

test('a supplied measurement that cannot be stored is refused and leaves the day as it was', () => {
  const S = {}
  logMeasurement(S, { date: '2026-11-07', waist: 84 }, NOW)
  assert.throws(() => logMeasurement(S, { date: '2026-11-07', waist: 0 }, NOW + 1), /waist/)
  assert.equal(S.measurements[0].waist, 84)
  assert.throws(() => logMeasurement(S, { date: '2026-11-07', bodyFat: 200 }, NOW + 2), /bodyFat/)
  assert.equal(S.measurements[0].waist, 84)
  assert.equal(S.measurements[0].bodyFat, null)
})

test('correcting a workout keeps progression exclusion and routine ownership', () => {
  const { S, id } = logged()
  S.workouts[0].excludeFromProgression = true
  S.workouts[0].entries[0].noProg = true
  S.workouts[0].routineIds = ['push', 'pull']
  S.workouts[0].entries.push({
    id: '0025', rid: 'pull', noProg: true,
    sets: [{ r: 8, w: 40, done: true }],
    target: { id: '0025' },
  })
  S.workouts[0].entries[0].rid = 'push'
  const corrected = correctWorkout(S, {
    workout_id: id,
    exercises: [
      { exercise: '0032', sets: [{ reps: 3, weight: 110 }] },
      { exercise: '0025', sets: [{ reps: 8, weight: 42 }] },
    ],
  }, NOW)
  assert.equal(corrected.saved, true)
  assert.equal(S.workouts[0].excludeFromProgression, true)
  assert.equal(S.workouts[0].entries[0].noProg, true)
  assert.equal(S.workouts[0].entries[1].noProg, true)
  assert.equal(S.workouts[0].entries[0].rid, 'push')
  assert.equal(S.workouts[0].entries[1].rid, 'pull')
})

test('correcting a custom one-arm lift logged each counts one bell', () => {
  const own = { id: 'c-oa', n: 'single arm dumbbell press', custom: true, eq: 'dumbbell', bp: 'shoulders', tg: '', desc: '' }
  const S = {
    unit: 'kg', workouts: [], routines: [], customEx: [own],
    dbLoad: { 'c-oa': { mode: 'each', _ts: 1 } },
  }
  const built = buildLoggedWorkout(S, {
    date: '2026-11-01', start: '18:00', durationMin: 20, name: 'Press',
    exercises: [{ exercise: 'c-oa', sets: [{ reps: 10, weight: 20 }] }],
  }, { now: NOW })
  assert.equal(built.problems, undefined)
  appendLoggedWorkout(S, built, { now: NOW })
  const corrected = correctWorkout(S, {
    workout_id: built.workout.id,
    exercises: [{ exercise: 'c-oa', sets: [{ reps: 10, weight: 20 }] }],
  }, NOW)
  assert.equal(corrected.saved, true)
  assert.equal(S.workouts[0].vol, 200)
})

test('pause refuses a programme_id that is not the running one', () => {
  const S = { routines: [{ id: 'push', name: 'Push', ex: [] }], week: { 1: ['push'] } }
  const a = saveProgrammeRecord(S, { name: 'A', weeks: 2 }, NOW)
  const b = saveProgrammeRecord(S, { name: 'B', weeks: 2 }, NOW)
  controlProgramme(S, { programme_id: a.programme_id, action: 'start', date: '2026-11-08' }, NOW)
  assert.throws(
    () => controlProgramme(S, { programme_id: b.programme_id, action: 'pause', date: '2026-11-08' }, NOW),
    /not the one running/,
  )
  assert.equal(S.programme.id, a.programme_id)
  assert.equal(S.programme.pausedOn, undefined)
})

test('delete tools refuse a call without confirm', () => {
  assert.throws(() => deleteWorkoutTool.handler({ workout_id: 'w1' }), /confirm: true/)
  assert.throws(() => deleteBodyweightTool.handler({ date: '2026-11-07', reading_id: 'r1' }), /confirm: true/)
})

test('correct_workout keeps the first-read unit when the caller omitted one', () => {
  const { S, id } = logged()
  S.unit = 'lb'
  const corrected = correctWorkout(S, {
    workout_id: id,
    exercises: [{ exercise: '0032', sets: [{ reps: 5, weight: 100 }] }],
  }, NOW, 'kg')
  assert.equal(corrected.saved, true)
  assert.equal(S.workouts[0].entries[0].sets[0].w, Math.round((100 / 0.45359237) * 10) / 10)
})

test('applyProfile converts a first-read kg goal after the profile switched to lb', () => {
  const S = { unit: 'lb', targetW: convertWeight(75, 'kg', 'lb'), workouts: [], routines: [], bodyweight: [] }
  const out = applyProfile(S, { target_weight: 80 }, NOW, 'kg')
  assert.equal(out.target_weight, Math.round(convertWeight(80, 'kg', 'lb') * 10) / 10)
})
