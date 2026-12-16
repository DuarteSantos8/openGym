import { describe, expect, it } from 'vitest'
import { buildLoggedWorkout, appendLoggedWorkout, resolveExercise, findDuplicate } from './log-workout.ts'
import { setLabel, workoutVolume, setsDone } from './history.ts'
import { best1RM } from './onerm.ts'
import { mergeStates, stampChange } from './sync-merge.ts'
import { supersetUnits } from './history/supersets.ts'

// Pinned to an evening, local time, so "today" and "now" mean the same thing on every machine.
const NOW = new Date('2026-10-20T19:30:00').getTime()
const TODAY = '2026-10-20'
const clone = v => JSON.parse(JSON.stringify(v))
const profile = (over = {}) => ({ unit: 'kg', workouts: [], routines: [], customEx: [], exWeights: {}, deleted: {}, edited: {}, ...over })
const curls = (over = {}) => ({
  date: TODAY,
  exercises: [{ exercise: 'dumbbell curl', sets: [{ reps: 12, weight: 12 }, { reps: 12, weight: 12 }, { reps: 10, weight: 12 }] }],
  ...over,
})
const build = (S, input, now = NOW) => buildLoggedWorkout(S, input, { now })
const bench = (d, w, prs = []) => ({
  id: 'w' + d, d, start: new Date(d + 'T18:00:00').getTime(), end: new Date(d + 'T19:00:00').getTime(),
  routineIds: [], routineId: null, name: 'Bench', prs,
  entries: [{ id: '0025', sets: [{ w, r: 5, done: true }], topW: w, target: null }],
})

describe('what the user said becomes the workout Finish would have saved', () => {
  it('"dumbbell curls, 12 kg, 12/12/10": three rows, the catalogue curl, the volume Finish stores', () => {
    const r = build(profile(), curls())
    expect(r.problems).toBeUndefined()
    const w = r.workout
    expect(w.d).toBe(TODAY)
    expect(w.end).toBe(NOW)
    expect(w.routineId).toBe(null)
    expect(w.routineIds).toEqual([])
    expect(w.entries).toHaveLength(1)
    expect(w.entries[0].id).toBe('0294')
    expect(w.entries[0].sets).toEqual([{ w: 12, r: 12, done: true }, { w: 12, r: 12, done: true }, { w: 12, r: 10, done: true }])
    expect(w.entries[0].topW).toBe(12)
    expect(w.vol).toBe(workoutVolume(w))
    expect(w.vol).toBe(12 * 34)
    expect(setsDone(w)).toBe(3)
    // the Stats screen's (and estimate_1rm's) estimate finds the session
    expect(best1RM(profile({ workouts: [w] }), '0294')).toMatchObject({ w: 12, r: 12, d: TODAY })
  })

  it('a drawing alias id is filed under the exercise it draws, or its history would never find it', () => {
    const r = build(profile(), { date: TODAY, exercises: [{ exercise: '1019', sets: [{ reps: 5, weight: 50 }] }] })
    expect(r.workout.entries[0].id).toBe('3841')
    expect(best1RM(profile({ workouts: [r.workout] }), '3841')).not.toBe(null)
  })

  it('a name the catalogue spells twice is a question with both answers, not the first of them', () => {
    const r = build(profile(), { date: TODAY, exercises: [{ exercise: 'ez barbell spider curl', sets: [{ reps: 10, weight: 40 }] }] })
    expect(r.workout).toBeUndefined()
    expect(r.problems[0].candidates.map(c => c.id)).toEqual(['0454', '1628'])
    expect(r.problems[0].candidates[0]).toMatchObject({ name: 'ez barbell spider curl', equipment: 'ez barbell' })
  })

  it('a name nothing matches offers the closest entries instead of inventing an exercise', () => {
    const r = build(profile(), { date: TODAY, exercises: [{ exercise: 'zercher frobnicate', sets: [{ reps: 5 }] }] })
    expect(r.problems[0].problem).toMatch(/no exercise|more than one/)
  })

  it("the user's own exercise is found by name, and two of the same name ask which", () => {
    const own = { id: 'c1', n: 'Grip Trainer', custom: true, bp: 'lower arms' }
    expect(resolveExercise(profile({ customEx: [own] }), 'grip trainer')).toMatchObject({ id: 'c1', custom: true })
    const twice = profile({ customEx: [own, { ...own, id: 'c2' }] })
    expect(resolveExercise(twice, 'Grip Trainer').candidates.map(c => c.id)).toEqual(['c1', 'c2'])
  })

  it('createCustom makes the exercise, with a body part read off the name or asked for', () => {
    const made = build(profile(), { date: TODAY, exercises: [{ exercise: 'Zottman curl machine x', createCustom: true, sets: [{ reps: 8, weight: 10 }] }] })
    expect(made.customEx).toHaveLength(1)
    expect(made.customEx[0]).toMatchObject({ n: 'Zottman curl machine x', custom: true, bp: 'upper arms' })
    expect(made.workout.entries[0].id).toBe(made.customEx[0].id)
    const vague = build(profile(), { date: TODAY, exercises: [{ exercise: 'Frobnicator', createCustom: true, sets: [{ reps: 8 }] }] })
    expect(vague.problems[0].field).toBe('exercises[0].bodyPart')
    const told = build(profile(), { date: TODAY, exercises: [{ exercise: 'Frobnicator', createCustom: true, bodyPart: 'back', sets: [{ reps: 8 }] }] })
    expect(told.customEx[0].bp).toBe('back')
  })

  it('cardio is refused rather than stored as a rep set at zero speed', () => {
    const r = build(profile(), { date: TODAY, exercises: [{ exercise: 'treadmill running', sets: [{ reps: 1 }] }] })
    expect(r.problems).toBeDefined()
  })
})

describe('the numbers', () => {
  it('pounds into a kilo profile and kilos into a pound one, to the tenth the importer keeps', () => {
    expect(build(profile(), curls({ unit: 'lb', exercises: [{ exercise: '0294', sets: [{ reps: 10, weight: 25 }] }] })).workout.entries[0].sets[0].w).toBe(11.3)
    expect(build(profile({ unit: 'lb' }), curls({ unit: 'kg', exercises: [{ exercise: '0294', sets: [{ reps: 10, weight: 20 }] }] })).workout.entries[0].sets[0].w).toBe(44.1)
    expect(build(profile({ unit: 'lb' }), curls({ exercises: [{ exercise: '0294', sets: [{ reps: 10, weight: 25 }] }] })).workout.entries[0].sets[0].w).toBe(25)
  })

  it('a warm-up is logged as one and stays out of the top weight and the volume', () => {
    const w = build(profile(), { date: TODAY, exercises: [{ exercise: '0025', sets: [{ reps: 5, weight: 120, warmup: true }, { reps: 5, weight: 100 }] }] }).workout
    expect(w.entries[0].sets[0]).toMatchObject({ phase: 'warmup' })
    expect(w.entries[0].topW).toBe(100)
    expect(w.vol).toBe(500)
  })

  it('a timed hold keeps its mode on the entry, so it reads back as 1:00 and not as 0 reps', () => {
    const w = build(profile(), { date: TODAY, exercises: [{ exercise: '0463', sets: [{ seconds: 60 }] }] }).workout
    const e = w.entries[0]
    expect(e.sets[0]).toEqual({ sec: 60, w: 0, done: true })
    expect(e.target.mode).toBe('time')
    // the MCP's get_workout reads every set through a config built from the target
    expect(setLabel(e.id, e.sets[0], { ...e.target, id: e.id })).toBe('1:00')
  })

  it("a dumbbell exercise logged 'each' keeps that meaning, and its volume counts both bells", () => {
    const S = profile({ dbLoad: { '0289': { mode: 'each', _ts: 1 } } })
    const w = build(S, { date: TODAY, exercises: [{ exercise: '0289', sets: [{ reps: 10, weight: 20 }] }] }).workout
    expect(w.entries[0].target.dbLoad).toBe('each')
    expect(w.vol).toBe(400)
    expect(build(profile(), { date: TODAY, exercises: [{ exercise: '0289', sets: [{ reps: 10, weight: 20 }] }] }).workout.vol).toBe(200)
    const total = build(profile({ dbLoad: { '0289': { mode: 'total', _ts: 1 } } }), { date: TODAY, exercises: [{ exercise: '0289', sets: [{ reps: 10, weight: 40 }] }] }).workout
    expect(total.entries[0].target.dbLoad).toBe('total')
    expect(total.vol).toBe(400)
  })

  it('failure, RIR and RPE ride on the row; both scales at once, or effort on a hold, are refused', () => {
    const w = build(profile(), { date: TODAY, exercises: [{ exercise: '0025', sets: [{ reps: 5, weight: 100, rir: 2 }, { reps: 4, weight: 100, failure: true, rpe: 10 }] }] }).workout
    expect(w.entries[0].sets).toEqual([{ w: 100, r: 5, done: true, rir: 2 }, { w: 100, r: 4, done: true, failure: true, rpe: 10 }])
    expect(build(profile(), { date: TODAY, exercises: [{ exercise: '0025', sets: [{ reps: 5, rir: 2, rpe: 8 }] }] }).problems).toBeDefined()
    expect(build(profile(), { date: TODAY, exercises: [{ exercise: '0463', sets: [{ seconds: 30, rpe: 8 }] }] }).problems).toBeDefined()
    expect(build(profile(), { date: TODAY, exercises: [{ exercise: '0025', sets: [{ reps: 5, rpe: 3 }] }] }).problems).toBeDefined()
  })

  it('a set with nothing measured, a mix of reps and seconds, or half a rep is refused, all at once', () => {
    const r = build(profile(), {
      date: TODAY,
      exercises: [
        { exercise: '0025', sets: [{}] },
        { exercise: '0025', sets: [{ reps: 5 }, { seconds: 30 }] },
        { exercise: '0025', sets: [{ reps: 2.5 }] },
        { exercise: '0025', sets: [] },
        { exercise: '0025', sets: [{ reps: 5, weight: -5 }] },
      ],
    })
    expect(r.workout).toBeUndefined()
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].sets[0]', 'exercises[1].sets', 'exercises[2].sets[0]', 'exercises[3].sets', 'exercises[4].sets[0]'])
  })

  it('dates: not tomorrow, not 2026-02-30, not a start later than now', () => {
    expect(build(profile(), curls({ date: '2026-10-21' })).problems[0].field).toBe('date')
    expect(build(profile(), curls({ date: '2026-02-30' })).problems[0].field).toBe('date')
    expect(build(profile(), curls({ start: '21:00' })).problems[0].field).toBe('start')
    expect(build(profile(), curls({ start: '9am' })).problems[0].field).toBe('start')
  })

  it('times: today ends now; a given start and length are kept; the past gets the backfill 18:00 and hour', () => {
    const today = build(profile(), curls({ durationMin: 45 })).workout
    expect([today.start, today.end]).toEqual([NOW - 45 * 60000, NOW])
    // no length given: the backfill's hour, not a zero-minute session
    const untimed = build(profile(), curls()).workout
    expect(untimed.end - untimed.start).toBe(60 * 60000)
    const given = build(profile(), curls({ start: '17:10', durationMin: 50 })).workout
    expect(given.start).toBe(new Date('2026-10-20T17:10:00').getTime())
    expect(given.end - given.start).toBe(50 * 60000)
    const past = build(profile(), curls({ date: '2026-10-18' }))
    expect(past.past).toBe(true)
    expect(past.workout.start).toBe(new Date('2026-10-18T18:00:00').getTime())
    expect(past.workout.end - past.workout.start).toBe(60 * 60000)
  })
})

describe('the same call twice is one workout', () => {
  it('the id comes from the description, not the clock: a retry minutes later names the same workout', () => {
    const a = build(profile(), curls()).workout
    const b = build(profile(), curls(), NOW + 7 * 60000).workout
    expect(a.end).not.toBe(b.end)
    expect(b.id).toBe(a.id)
  })

  it('a retry after the first write landed adds nothing', () => {
    const S = profile()
    expect(appendLoggedWorkout(S, build(S, curls()), { now: NOW }).added).toBe(true)
    const again = appendLoggedWorkout(S, build(S, curls(), NOW + 60000), { now: NOW + 60000 })
    expect(again).toMatchObject({ added: false, reason: 'duplicate' })
    expect(S.workouts).toHaveLength(1)
  })

  it('the same sets reworded (another note) are a duplicate too, unless the caller says it is a second session', () => {
    const S = profile()
    appendLoggedWorkout(S, build(S, curls()), { now: NOW })
    const reworded = build(S, curls({ note: 'felt strong' }))
    expect(findDuplicate(S, reworded.workout)).not.toBe(null)
    expect(appendLoggedWorkout(S, reworded, { now: NOW }).added).toBe(false)
    expect(appendLoggedWorkout(S, reworded, { now: NOW, allowDuplicate: true }).added).toBe(true)
    expect(new Set(S.workouts.map(w => w.id)).size).toBe(2)
  })
})

describe('filed the way Finish files it', () => {
  it('today: a heavier top set than history is a PR, and becomes the confirmed weight', () => {
    const S = profile({ workouts: [bench('2026-10-13', 100, ['0025'])], exWeights: { '0025': { w: 100, d: '2026-10-13' } } })
    const r = appendLoggedWorkout(S, build(S, { date: TODAY, exercises: [{ exercise: '0025', sets: [{ reps: 3, weight: 105 }] }] }), { now: NOW })
    expect(r.workout.prs).toEqual(['0025'])
    expect(S.exWeights['0025']).toEqual({ w: 105, d: TODAY })
    expect(S._ts).toBeGreaterThanOrEqual(NOW)
  })

  it('today, assisted: less help is the better set, and a warm-up with more help moves nothing', () => {
    const S = profile({ exWeights: { 1432: { w: 25, d: '2026-10-13' } } })
    appendLoggedWorkout(S, build(S, { date: TODAY, exercises: [{ exercise: '1432', sets: [{ reps: 8, weight: 35, warmup: true }, { reps: 8, weight: 20 }, { reps: 8, weight: 22.5 }] }] }), { now: NOW })
    expect(S.exWeights['1432']).toEqual({ w: 20, d: TODAY })
  })

  it('into the past: confirmed weights stay; badges are held against the history around it', () => {
    const later = bench('2026-10-15', 100, ['0025'])
    const S = profile({ workouts: [later], exWeights: { '0025': { w: 100, d: '2026-10-15' } } })
    const r = appendLoggedWorkout(S, build(S, { date: '2026-10-10', exercises: [{ exercise: '0025', sets: [{ reps: 3, weight: 110 }] }] }), { now: NOW })
    expect(S.exWeights['0025']).toEqual({ w: 100, d: '2026-10-15' })
    expect(S.workouts.map(w => w.d)).toEqual(['2026-10-10', '2026-10-15'])
    expect(r.workout.prs).toEqual(['0025'])
    expect(r.workout._ts).toBe(NOW)
    expect(S.workouts[1].prs).toEqual([])
  })

  it('a new custom exercise is filed with the workout, once', () => {
    const S = profile()
    const built = build(S, { date: TODAY, exercises: [{ exercise: 'Frobnicator', createCustom: true, bodyPart: 'back', sets: [{ reps: 8 }] }] })
    appendLoggedWorkout(S, built, { now: NOW })
    expect(S.customEx.map(c => c.n)).toEqual(['Frobnicator'])
  })
})

describe('what a device does with it on its next sync', () => {
  it("a phone with its own unsent change keeps the logged workout, and the phone's change", () => {
    const old = bench('2026-10-13', 100)
    const server0 = profile({ workouts: [old], routines: [{ id: 'r1', name: 'Push', ex: [], _ts: 1 }], _ts: 1 })
    // the MCP's write: the server's document plus the workout
    const server1 = clone(server0)
    appendLoggedWorkout(server1, build(server1, curls()), { now: NOW })
    // the phone, offline since server0: renamed a routine and deleted last week's session
    const phone = clone(server0)
    phone.routines[0].name = 'Push day'
    phone.workouts = []
    phone._ts = stampChange(server0, phone, NOW - 60000)
    const merged = mergeStates(phone, server1)
    expect(merged.routines[0].name).toBe('Push day')
    expect(merged.workouts.map(w => w.entries[0].id)).toEqual(['0294'])
  })
})

describe('found in review', () => {
  it('a description without a unit is read in the unit the caller fixed, and its id does not depend on the profile', () => {
    const input = { date: TODAY, exercises: [{ exercise: '0025', sets: [{ reps: 5, weight: 100 }] }] }
    const kg = buildLoggedWorkout(profile(), input, { now: NOW, unit: 'kg' })
    const nowLb = buildLoggedWorkout(profile({ unit: 'lb' }), input, { now: NOW, unit: 'kg' })
    expect(nowLb.workout.entries[0].sets[0].w).toBe(220.5)
    expect(nowLb.workout.id).toBe(kg.workout.id)
    expect(build(profile({ unit: 'lb' }), input).workout.id).toBe(kg.workout.id)
  })

  it('a second session with the same sets, allowed once, is not logged a third time by a retry', () => {
    const S = profile()
    appendLoggedWorkout(S, build(S, curls({ start: '08:00', durationMin: 30 })), { now: NOW })
    const second = curls({ start: '17:00', durationMin: 30, name: 'Evening' })
    expect(appendLoggedWorkout(S, build(S, second), { now: NOW, allowDuplicate: true }).added).toBe(true)
    const retry = appendLoggedWorkout(S, build(S, second, NOW + 60000), { now: NOW + 60000, allowDuplicate: true })
    expect(retry).toMatchObject({ added: false, reason: 'duplicate' })
    expect(S.workouts).toHaveLength(2)
  })

  it("this morning's session logged after tonight's takes tonight's badge away, as a backfill does", () => {
    const evening = { ...bench(TODAY, 100, ['0025']), start: new Date(`${TODAY}T18:00:00`).getTime(), end: new Date(`${TODAY}T19:00:00`).getTime() }
    const S = profile({ workouts: [evening], exWeights: { '0025': { w: 100, d: TODAY } } })
    const r = appendLoggedWorkout(S, build(S, { date: TODAY, start: '10:00', durationMin: 60, exercises: [{ exercise: '0025', sets: [{ reps: 3, weight: 110 }] }] }), { now: NOW })
    expect(S.workouts.map(w => w.id)).toEqual([r.workout.id, evening.id])
    expect(r.workout.prs).toEqual(['0025'])
    expect(S.workouts[1].prs).toEqual([])
  })

  it('a session that would end later than now is refused, today or from yesterday', () => {
    expect(build(profile(), curls({ start: '19:00', durationMin: 120 })).problems[0].field).toBe('durationMin')
    expect(build(profile(), curls({ date: '2026-10-19', start: '23:00', durationMin: 24 * 60 })).problems[0].field).toBe('durationMin')
  })

  it("a custom exercise's muscles ride on the entry, so a device deleting it unseen leaves the sets their credit", () => {
    const own = { id: 'c1', n: 'Landmine press thing', custom: true, eq: 'custom', bp: 'chest', tg: '', desc: '' }
    const w = build(profile({ customEx: [own] }), { date: TODAY, exercises: [{ exercise: 'c1', sets: [{ reps: 8, weight: 20 }] }] }).workout
    expect(w.entries[0].muscleSnapshot).toBeTruthy()
    expect(build(profile(), { date: TODAY, exercises: [{ exercise: '0025', sets: [{ reps: 5 }] }] }).workout.entries[0].muscleSnapshot).toBeUndefined()
  })

  it('a new custom exercise filed under cardio is refused like built-in cardio', () => {
    const r = build(profile(), { date: TODAY, exercises: [{ exercise: 'Frobnicator', createCustom: true, bodyPart: 'cardio', sets: [{ reps: 8 }] }] })
    expect(r.problems[0].problem).toMatch(/cardio/)
  })
})

describe('found in review, round 2', () => {
  it("today with a start and no length is the backfill's hour, not start-until-now", () => {
    const w = build(profile(), curls({ start: '09:00' })).workout
    expect(w.end - w.start).toBe(60 * 60000)
    // and an hour that would run past now ends now
    const late = build(profile(), curls({ start: '19:00' })).workout
    expect(late.end).toBe(NOW)
  })

  it('"just did" after a session logged in the app this past hour is filed after it, as a live finish', () => {
    const app = { ...bench(TODAY, 100), id: 'w-app', start: new Date(`${TODAY}T18:00:00`).getTime(), end: new Date(`${TODAY}T19:10:00`).getTime(), entries: [{ id: '0025', sets: [{ w: 100, r: 5, done: true }], topW: 100, target: null }] }
    const S = profile({ workouts: [app], exWeights: { '0294': { w: 10, d: '2026-10-13' } } })
    const built = build(S, curls())
    expect(built.workout.start).toBeGreaterThanOrEqual(app.end)
    const r = appendLoggedWorkout(S, built, { now: NOW })
    expect(S.workouts.map(w => w.id)).toEqual(['w-app', r.workout.id])
    expect(S.exWeights['0294']).toEqual({ w: 12, d: TODAY })
    expect(r.workout._ts).toBeUndefined()
  })

  it('just after midnight, the default hour does not start yesterday', () => {
    const at = new Date(`${TODAY}T00:30:00`).getTime()
    const w = buildLoggedWorkout(profile(), curls(), { now: at }).workout
    expect(w.start).toBe(new Date(`${TODAY}T00:00:00`).getTime())
    expect(w.d).toBe(TODAY)
  })

  it('a key every object has is no exercise', () => {
    for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      const r = build(profile(), { date: TODAY, exercises: [{ exercise: name, sets: [{ reps: 8, weight: 20 }] }] })
      expect(r.workout, name).toBeUndefined()
    }
  })

  it('a name nothing is close to says so, even with suggestions', () => {
    const r = build(profile(), { date: TODAY, exercises: [{ exercise: 'zercher frobnicate', sets: [{ reps: 5 }] }] })
    expect(r.problems[0].problem).toMatch(/^no exercise in the library matches/)
  })

  it('the meaning fixed for a request wins over a default changed since', () => {
    const S = profile({ dbLoad: { '0289': { mode: 'total', _ts: 2 } } })
    const w = buildLoggedWorkout(S, { date: TODAY, exercises: [{ exercise: '0289', sets: [{ reps: 10, weight: 20 }] }] }, { now: NOW, meanings: { '0289': 'each' } }).workout
    expect(w.entries[0].target.dbLoad).toBe('each')
    expect(w.vol).toBe(400)
    const asIs = buildLoggedWorkout(S, { date: TODAY, exercises: [{ exercise: '0289', sets: [{ reps: 10, weight: 20 }] }] }, { now: NOW, meanings: { '0289': 'as' } }).workout
    expect(asIs.entries[0].target.dbLoad).toBeUndefined()
  })
})

describe('found in review, round 3', () => {
  const appSession = (start, end, w = 100, prs = []) => ({
    ...bench(TODAY, w, prs), id: 'w-app', start: new Date(`${TODAY}T${start}`).getTime(), end: new Date(`${TODAY}T${end}`).getTime(),
  })

  it('a length the caller gave is kept, even when it reaches back past the session just logged', () => {
    const S = profile({ workouts: [appSession('18:00:00', '19:10:00')] })
    const r = build(S, curls({ durationMin: 60 }))
    expect(r.problems).toBeUndefined()
    expect(r.workout.end - r.workout.start).toBe(60 * 60000)
  })

  it('a given length that would start yesterday is a question, not a shorter session', () => {
    const r = buildLoggedWorkout(profile(), curls({ durationMin: 90 }), { now: new Date(`${TODAY}T00:30:00`).getTime() })
    expect(r.problems[0].field).toBe('durationMin')
  })

  it('a "just did" seconds after the app session lasts the five-minute floor and is filed after it, as a live finish', () => {
    for (const [from, to] of [['18:00:00', '19:29:55'], ['18:50:00', '19:27:00']]) {
      const S = profile({ workouts: [appSession(from, to)] })
      const built = build(S, curls())
      expect(built.workout.end - built.workout.start, from).toBe(5 * 60000)
      const r = appendLoggedWorkout(S, built, { now: NOW })
      expect(S.workouts.map(w => w.id), from).toEqual(['w-app', r.workout.id])
      expect(r.workout._ts, from).toBeUndefined()
      expect(S.exWeights['0294'], from).toEqual({ w: 12, d: TODAY })
    }
  })

  it("a session on file newer than now (another device's clock ahead) is not jumped: badges are rebuilt", () => {
    const ahead = appSession('19:32:00', '19:35:00', 100, ['0025'])
    const S = profile({ workouts: [ahead] })
    const built = build(S, { date: TODAY, exercises: [{ exercise: '0025', sets: [{ reps: 3, weight: 110 }] }] })
    expect(built.workout.end - built.workout.start).toBe(5 * 60000)
    const r = appendLoggedWorkout(S, built, { now: NOW })
    expect(S.workouts.map(w => w.id)).toEqual([r.workout.id, 'w-app'])
    expect(r.workout.prs).toEqual(['0025'])
    expect(S.workouts[1].prs).toEqual([])
  })
})

describe('cardio (#942): minutes at a speed, as a cardio set finished on the phone', () => {
  it('"20 min treadmill walk, 3.5 mph, incline 7": km/h stored, the grade on the half percent, no badge, no volume', () => {
    const S = profile({ unit: 'lb' })
    const r = build(S, { date: TODAY, exercises: [{ exercise: 'treadmill', sets: [{ minutes: 20, speed: 3.5, incline: 7.2, rpe: 7 }] }] })
    expect(r.problems).toBeUndefined()
    const e = r.workout.entries[0]
    expect(e.id).toBe('3666')
    expect(e.target).toEqual({ id: '3666', mode: 'cardio' })
    expect(e.sets).toEqual([{ min: 20, speed: 5.63, incline: 7, rpe: 7, done: true }])
    expect(r.workout.vol).toBe(0)
    expect(setLabel(e.id, e.sets[0], e.target, 'mph')).toMatch(/^20 min @ 3\.5 mph/)
    const added = appendLoggedWorkout(S, r, { now: NOW })
    expect(added.workout.prs).toEqual([])
    expect(S.exWeights).toEqual({})
  })
  it('a distance stands in for the speed; km/h is the default for a kg profile; no speed reads as 0', () => {
    const r = build(profile(), { date: TODAY, exercises: [{ exercise: 'treadmill', sets: [{ minutes: 30, distance: 5 }, { minutes: 10 }] }] })
    expect(r.workout.entries[0].sets).toEqual([{ min: 30, speed: 10, km: 5, done: true }, { min: 10, speed: 0, done: true }])
  })
  it('refuses what a cardio set is not, and minutes on a lift', () => {
    const p = (sets, ex = 'treadmill') => build(profile(), { date: TODAY, exercises: [{ exercise: ex, sets }] }).problems?.[0]?.problem || ''
    expect(p([{ minutes: 20, weight: 10 }])).toMatch(/not weight/)
    expect(p([{ minutes: 20, reps: 10 }])).toMatch(/not reps/)
    expect(p([{ minutes: 2.5 }])).toMatch(/whole minutes/)
    expect(p([{ minutes: 20, speed: 8, distance: 3 }])).toMatch(/not both/)
    expect(p([{ minutes: 20, speed: 80 }])).toMatch(/km\/h/)
    expect(p([{ minutes: 20, failure: true }])).toMatch(/failure/)
    expect(p([{ minutes: 20 }], 'bench press')).toMatch(/cardio exercises/)
  })
  it('the session holds its timed minutes, and a length too short for them is a question', () => {
    const long = build(profile(), { date: '2026-10-18', exercises: [{ exercise: 'treadmill', sets: [{ minutes: 120, speed: 5 }] }] })
    expect(long.workout.end - long.workout.start).toBe(120 * 60000)
    const short = build(profile(), { date: '2026-10-18', durationMin: 30, exercises: [{ exercise: 'treadmill', sets: [{ minutes: 45 }] }] })
    expect(short.problems[0].field).toBe('durationMin')
  })
  it('a lifting description keeps the id it always had', () => {
    expect(build(profile(), curls()).workout.id).toBe(build(profile(), curls()).workout.id)
    const a = build(profile(), { date: TODAY, exercises: [{ exercise: 'treadmill', sets: [{ minutes: 20 }] }] }).workout.id
    const b = build(profile(), { date: TODAY, exercises: [{ exercise: 'treadmill', sets: [{ minutes: 21 }] }] }).workout.id
    expect(a).not.toBe(b)
  })
})

describe('the user\'s own exercises (#1595, #1596)', () => {
  it('newCustomExercise: one id per name, the body part given or read off the name', async () => {
    const { newCustomExercise } = await import('./log-workout.ts')
    const a = newCustomExercise('  Tindeq half crimp pull ', 'lower arms').custom
    expect(a).toMatchObject({ n: 'Tindeq half crimp pull', bp: 'lower arms', custom: true, eq: 'custom' })
    expect(newCustomExercise('tindeq  HALF crimp pull', 'back').custom.id).toBe(a.id)
    expect(newCustomExercise('Frobnicator').problem).toMatch(/needed for a new exercise/)
    expect(newCustomExercise('x'.repeat(100), 'back').custom.n).toHaveLength(80)
  })
  it('a long name finds the exercise it made again instead of making it twice', () => {
    const long = 'Tindeq 20 mm half crimp max pull on the left hand then the right hand, ten seconds each'
    const S = profile()
    const first = build(S, { date: TODAY, exercises: [{ exercise: long, createCustom: true, bodyPart: 'lower arms', sets: [{ reps: 1 }] }] })
    appendLoggedWorkout(S, first, { now: NOW })
    expect(resolveExercise(S, long)).toMatchObject({ id: first.customEx[0].id, custom: true })
  })
  it('create_custom never makes an exercise of a name the library spells twice', () => {
    const r = build(profile(), { date: TODAY, exercises: [{ exercise: 'ez barbell spider curl', createCustom: true, sets: [{ reps: 8 }] }] })
    expect(r.problems[0].field).toBe('exercises[0].exercise')
    expect(r.problems[0].candidates.length).toBeGreaterThan(1)
  })
  it('createCustomExercise: made with its details, nothing else touched', async () => {
    const { createCustomExercise } = await import('./log-workout.ts')
    const S = profile()
    const r = createCustomExercise(S, { name: 'Tindeq half crimp pull', body_part: 'lower arms', equipment: 'body weight', description: 'Pull for 10 s.', primary_muscles: ['forearm'], secondary_muscles: ['forearm', 'biceps'] })
    expect(r.problems).toBeUndefined()
    expect(r.exercise).toMatchObject({ n: 'Tindeq half crimp pull', bp: 'lower arms', eq: 'body weight', desc: 'Pull for 10 s.', tg: 'forearm', primaries: ['forearm'], secondaries: ['biceps'], mv: 2 })
    expect(S.customEx).toHaveLength(1)
    expect(S.workouts).toHaveLength(0)
    // The same name again, in another case: refused with the id.
    const again = createCustomExercise(S, { name: 'TINDEQ half crimp pull' })
    expect(again.problems[0].candidates[0].id).toBe(r.exercise.id)
  })
  it('refuses what the library has, what means several, junk details, and a name over 80', async () => {
    const { createCustomExercise } = await import('./log-workout.ts')
    const { EXIDX } = await import('./exercises.ts')
    const S = profile()
    const before = JSON.stringify(S)
    const fields = input => createCustomExercise(S, input).problems?.map(p => p.field)
    expect(fields({ name: EXIDX['0043'].n })).toEqual(['name'])
    expect(fields({ name: 'ez barbell spider curl' })).toEqual(['name'])
    expect(fields({ name: 'Frobnicator' })).toEqual(['body_part'])
    expect(fields({ name: 'Frobnicator', body_part: 'back', equipment: 'spaceship' })).toEqual(['equipment'])
    expect(fields({ name: 'Frobnicator', body_part: 'back', primary_muscles: ['wings'] })).toEqual(['muscles'])
    expect(fields({ name: 'x'.repeat(81), body_part: 'back' })).toEqual(['name'])
    expect(fields({ name: '   ' })).toEqual(['name'])
    expect(JSON.stringify(S)).toBe(before)
  })
  it('a name whose exercise was renamed since still holds its id', async () => {
    const { createCustomExercise, newCustomExercise } = await import('./log-workout.ts')
    const { custom } = newCustomExercise('Frobnicator', 'back')
    const S = profile({ customEx: [{ ...custom, n: 'Frob row' }] })
    const r = createCustomExercise(S, { name: 'Frobnicator', body_part: 'back' })
    expect(r.problems[0].candidates[0]).toEqual({ id: custom.id, name: 'Frob row' })
  })
})

describe('supersets (#2082)', () => {
  // Bench (0025) and row (0027) as a superset, then curls (0294) on their own.
  const paired = (bench = 'A', row = 'A') => ({
    date: TODAY,
    exercises: [
      { exercise: '0025', superset: bench, sets: [{ reps: 8, weight: 60 }, { reps: 8, weight: 60 }] },
      { exercise: '0027', superset: row, sets: [{ reps: 10, weight: 50 }, { reps: 10, weight: 50 }] },
      { exercise: '0294', sets: [{ reps: 12, weight: 12 }] },
    ],
  })

  it('neighbours with the same label are saved as one superset, which the history shows as a pair', () => {
    const { entries } = build(profile(), paired()).workout
    expect(entries[0].sg).toBeTruthy()
    expect(entries[1].sg).toBe(entries[0].sg)
    expect(entries[2].sg).toBeUndefined()
    expect(supersetUnits(entries)).toEqual([[0, 1], [2]])
  })

  it('two labels are two supersets, and three neighbours with one label are a tri-set', () => {
    const input = paired('A', 'A')
    input.exercises.push({ exercise: '3841', superset: 'B', sets: [{ reps: 15 }] })
    input.exercises[2].superset = 'B'
    input.exercises.push({ exercise: '0025', superset: 'B', sets: [{ reps: 5, weight: 40 }] })
    const { entries } = build(profile(), input).workout
    expect(entries[0].sg).not.toBe(entries[2].sg)
    expect(entries[3].sg).toBe(entries[2].sg)
    expect(entries[4].sg).toBe(entries[2].sg)
    expect(supersetUnits(entries)).toEqual([[0, 1], [2, 3, 4]])
  })

  it('the saved group is named by its place in the workout, never by the label, and the same on every build', () => {
    // A label can say anything ("Rehab knee"); the workout goes to a trainer without its notes.
    const input = paired('Rehab knee', 'Rehab knee')
    input.exercises[2].superset = 'Finisher'
    input.exercises.push({ exercise: '3841', superset: 'Finisher', sets: [{ reps: 15 }] })
    const { workout } = build(profile(), input)
    expect(JSON.stringify(workout)).not.toMatch(/rehab|finisher/i)
    expect(workout.entries.map(e => e.sg)).toEqual(['sg-0', 'sg-0', 'sg-2', 'sg-2'])
    expect(build(profile(), input).workout.entries.map(e => e.sg)).toEqual(['sg-0', 'sg-0', 'sg-2', 'sg-2'])
  })

  it('a cardio exercise joins a superset as a lift does: a run between the bench sets', () => {
    const { entries } = build(profile(), { date: TODAY, exercises: [
      { exercise: 'treadmill', superset: 'A', sets: [{ minutes: 5, speed: 10 }] },
      { exercise: '0025', superset: 'A', sets: [{ reps: 8, weight: 60 }] },
    ] }).workout
    expect(entries[0].target.mode).toBe('cardio')
    expect(entries[0].sg).toBeTruthy()
    expect(entries[1].sg).toBe(entries[0].sg)
  })

  it('one label on exercises that are not next to each other is a question, not two supersets', () => {
    // bench A, row A, side bend, curls a: the curls are not next to the pair they name.
    const input = paired()
    input.exercises.splice(2, 0, { exercise: '3841', sets: [{ reps: 15 }] })
    input.exercises[3].superset = 'a'
    const r = build(profile(), input)
    expect(r.workout).toBeUndefined()
    expect(r.problems).toEqual([{ field: 'exercises[3].superset', input: 'a', problem: 'the exercises of one superset go next to each other' }])
  })

  it('every exercise past the split is named, as create_routine names them', () => {
    // bench A, row A, side bend, curls A, bench A: the last two are both away from the pair.
    const input = paired()
    input.exercises.splice(2, 0, { exercise: '3841', sets: [{ reps: 15 }] })
    input.exercises[3].superset = 'A'
    input.exercises.push({ exercise: '0025', superset: 'A', sets: [{ reps: 5, weight: 40 }] })
    expect(build(profile(), input).problems.map(p => p.field)).toEqual(['exercises[3].superset', 'exercises[4].superset'])
  })

  it('a label on one exercise alone is no superset, as in create_routine', () => {
    const { entries } = build(profile(), paired('A', 'B')).workout
    expect(entries.map(e => e.sg)).toEqual([undefined, undefined, undefined])
    expect(supersetUnits(entries)).toEqual([[0], [1], [2]])
  })

  it('a label is cleaned as create_routine cleans it: no control characters, 20 characters at most', () => {
    const tidy = build(profile(), paired('A\u0001', 'a')).workout.entries
    expect(tidy[0].sg).toBe(tidy[1].sg)
    expect(tidy[0].sg).not.toMatch(/[\u0000-\u001f\u007f]/)
    const long = build(profile(), paired('x'.repeat(25), 'x'.repeat(20))).workout.entries
    expect(long[0].sg).toBeTruthy()
    expect(long[1].sg).toBe(long[0].sg)
  })

  it('a call without labels keeps the id it had before supersets, so a retry across versions finds its workout', () => {
    // The ids these descriptions got before log_workout took labels (1.4.7).
    expect(build(profile(), curls()).workout.id).toBe('mwe0qrmj72ea')
    expect(build(profile(), paired(null, null)).workout.id).toBe('mwozla7dax8u')
  })

  it('labels are not in the request id: the same sets are the same request, grouped or not', () => {
    // A retry keeps its id across an MCP that reads labels and one that does not.
    const plain = build(profile(), paired(null, null)).workout.id
    expect(build(profile(), paired('A', 'A')).workout.id).toBe(plain)
    expect(build(profile(), paired('A', 'B')).workout.id).toBe(plain)
  })

  it('the same sets sent again as a superset are the session already logged, not a second one', () => {
    const S = profile()
    appendLoggedWorkout(S, build(S, paired(null, null)), { now: NOW })
    const r = appendLoggedWorkout(S, build(S, paired('A', 'A'), NOW + 60000), { now: NOW + 60000 })
    expect(r).toMatchObject({ added: false, reason: 'duplicate' })
    expect(S.workouts).toHaveLength(1)
    expect(S.workouts[0].entries.map(e => e.sg)).toEqual([undefined, undefined, undefined])
  })
})
