import { describe, test, expect } from 'vitest'
import { createRoutine, updateRoutine, removeRoutine, weekdaysOf, routineWeekdays } from './routine-write.ts'

const base = () => ({
  unit: 'kg',
  routines: [{ id: 'r1', name: 'Push', emoji: 'figureStrength', ex: [
    { id: '0025', sets: 4, reps: 6, weight: 80, mode: 'reps', restSec: 180, prog: 'double', warmups: [{ pct: 50, r: 8 }] },
    { id: '0025', sets: 2, reps: 12, weight: 60, mode: 'reps', note: 'back-off' },
  ] }],
  week: { 1: 'r1', 4: ['r1', 'x2'] },
  dayPlan: { '2026-11-10': 'r1', '2026-11-11': 'x2' },
})

describe('createRoutine', () => {
  test('what the editor would build, plus what was said', () => {
    const S = base()
    const r = createRoutine(S, { name: 'Legs', exercises: [{ exercise: 'squat', sets: 5, reps: 5, weight: 100, rest_sec: 150 }, { exercise: 'plank', seconds: 60 }], weekdays: ['tuesday', 5] }, { id: 'n1' })
    expect(r.problems).toBeUndefined()
    expect(r.routine).toEqual({ id: 'n1', name: 'Legs', emoji: 'figureStrength', ex: [
      { id: '0043', sets: 5, reps: 5, weight: 100, mode: 'reps', restSec: 150 },
      { id: '0463', sets: 3, sec: 60, weight: 0, mode: 'time', bodyweight: true },
    ] })
    expect(S.routines).toHaveLength(2)
    expect(S.week).toEqual({ 1: 'r1', 2: ['n1'], 4: ['r1', 'x2'], 5: ['n1'] })
  })
  test('weights in the other unit are stored in the profile\'s', () => {
    const S = { ...base(), unit: 'kg' }
    const r = createRoutine(S, { name: 'X', unit: 'lb', exercises: [{ exercise: 'squat', weight: 225 }] })
    expect(r.routine.ex[0].weight).toBe(102.1)
  })
  test('every problem at once, and nothing changed', () => {
    const S = base()
    const before = JSON.stringify(S)
    const r = createRoutine(S, { name: 'Push', exercises: [{ exercise: 'ez barbell spider curl' }, { exercise: 'squat', reps: 5, seconds: 30 }, { exercise: 'squat', sets: 99 }], weekdays: ['someday'] })
    expect(r.routine).toBeUndefined()
    expect(r.problems.map(p => p.field)).toEqual(['name', 'exercises[0].exercise', 'exercises[1]', 'exercises[2].sets', 'weekdays'])
    expect(r.problems[1].candidates.length).toBeGreaterThan(1)
    expect(JSON.stringify(S)).toBe(before)
  })
  test('cardio takes no reps or seconds', () => {
    expect(createRoutine(base(), { name: 'C', exercises: [{ exercise: 'treadmill', reps: 10 }] }).problems[0].problem).toMatch(/minutes/)
    expect(createRoutine(base(), { name: 'C', exercises: [{ exercise: 'treadmill' }] }).routine.ex[0]).toMatchObject({ id: '3666', min: 20 })
  })
  test('sets explicit cardio minutes, speed in the requested unit, and incline', () => {
    const r = createRoutine(base(), { name: 'Warm-up', speed_unit: 'mph', exercises: [{ exercise: 'treadmill', minutes: 10, speed: 3.5, incline: 7 }] })
    expect(r.problems).toBeUndefined()
    expect(r.routine.ex[0]).toMatchObject({ id: '3666', min: 10, speed: 5.63, incline: 7 })
  })
  test('edits cardio targets while preserving omitted values and accepts zero incline as clear', () => {
    const S = base()
    S.routines[0].ex.push({ id: '3666', mode: 'cardio', sets: 1, min: 20, speed: 8, incline: 5 })
    const r = updateRoutine(S, 'r1', { speed_unit: 'mph', exercises: [
      { exercise: '0025' }, { exercise: '0025' },
      { exercise: '3666', minutes: 10, speed: 4, incline: 0 },
    ] })
    expect(r.problems).toBeUndefined()
    expect(r.routine.ex[2]).toMatchObject({ id: '3666', min: 10, speed: 6.44 })
    // Cleared as a value, not as a missing key: a push without `stamped: true` gets missing keys
    // put back from the stored copy (#1746). Every reader takes 0 as "no incline".
    expect(r.routine.ex[2].incline).toBe(0)
  })
  test('rejects cardio targets on non-cardio and incline on flat cardio', () => {
    expect(createRoutine(base(), { name: 'Bad', exercises: [{ exercise: 'squat', minutes: 10 }] }).problems.map(p => p.field)).toContain('exercises[0].minutes')
    expect(createRoutine(base(), { name: 'Bad', exercises: [{ exercise: 'stationary bike', incline: 5 }] }).problems.map(p => p.field)).toContain('exercises[0].incline')
  })
  test('rejects cardio targets on distance-mode slots without changing the distance plan', () => {
    const S = base()
    S.routines[0].ex.push({ id: '3666', mode: 'distance', distance: 5000 })
    const before = JSON.stringify(S)
    const r = updateRoutine(S, 'r1', { exercises: [
      { exercise: '0025' }, { exercise: '0025' },
      { exercise: '3666', minutes: 10, speed: 5 },
    ] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[2]'])
    expect(JSON.stringify(S)).toBe(before)
  })
  test('rejects zero speed because the app treats it as its default speed', () => {
    const r = createRoutine(base(), { name: 'Zero speed', exercises: [{ exercise: 'treadmill', minutes: 10, speed: 0 }] })
    expect(r.problems.map(p => p.field)).toContain('exercises[0].speed')
  })
})

describe('updateRoutine', () => {
  test('keeps what a slot had that the edit does not mention, slot by slot', () => {
    const S = base()
    const r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', sets: 5 }, { exercise: 'bench press', reps: 15 }, { exercise: 'dumbbell curl' }] })
    expect(r.problems).toBeUndefined()
    expect(r.routine.ex[0]).toEqual({ id: '0025', sets: 5, reps: 6, weight: 80, mode: 'reps', restSec: 180, prog: 'double', warmups: [{ pct: 50, r: 8 }] })
    expect(r.routine.ex[1]).toEqual({ id: '0025', sets: 2, reps: 15, weight: 60, mode: 'reps', note: 'back-off' })
    expect(r.routine.ex[2]).toMatchObject({ id: '0294', sets: 3, reps: 10 })
    expect(r.routine.emoji).toBe('figureStrength')
    expect(S.week).toEqual(base().week, 'weekdays untouched without weekdays')
  })
  test('rename, append, and move to other weekdays', () => {
    const S = base()
    const r = updateRoutine(S, 'r1', { name: 'Push heavy', add_exercises: [{ exercise: 'plank' }], weekdays: ['wednesday'] })
    expect(r.routine.name).toBe('Push heavy')
    expect(r.routine.ex.map(e => e.id)).toEqual(['0025', '0025', '0463'])
    expect(S.week).toEqual({ 3: ['r1'], 4: ['x2'] })
    expect(routineWeekdays(S, 'r1')).toEqual(['wednesday'])
  })
  test('an unknown routine, a taken name', () => {
    expect(updateRoutine(base(), 'nope', { name: 'A' }).problems[0].field).toBe('routine_id')
    const S = base(); S.routines.push({ id: 'r2', name: 'Pull', ex: [] })
    expect(updateRoutine(S, 'r1', { name: 'pull' }).problems[0].problem).toMatch(/another routine/)
  })
})

describe('removeRoutine', () => {
  test('off every weekday and date, the other routines stay', () => {
    const S = base()
    const r = removeRoutine(S, 'r1')
    expect(r.routine.name).toBe('Push')
    expect(S.routines).toEqual([])
    expect(S.week).toEqual({ 4: ['x2'] })
    expect(S.dayPlan).toEqual({ '2026-11-11': 'x2' })
    expect(removeRoutine(S, 'r1').problems).toBeTruthy()
  })
})

test('weekdaysOf', () => {
  expect(weekdaysOf(['Monday', 0, 'monday'])).toEqual({ days: [0, 1] })
  expect(weekdaysOf([7]).problem).toBeTruthy()
  expect(weekdaysOf('monday').problem).toBeTruthy()
})

describe('rep range and progression rule (#1258)', () => {
  test('a routine rule and a slot rule, with the editor\'s range shape', () => {
    const S = base()
    const r = createRoutine(S, { name: 'Bands', policy: 'double', exercises: [
      { exercise: 'bench press', reps: 12, reps_min: 8 },
      { exercise: 'squat', reps: 5, policy: 'linear' },
      { exercise: 'plank', seconds: 30, policy: 'time' },
    ] }, { id: 'n2' })
    expect(r.problems).toBeUndefined()
    expect(r.routine.prog).toBe('double')
    expect(r.routine.ex[0]).toMatchObject({ reps: 12, repsMin: 8 })
    expect(r.routine.ex[0].prog).toBeUndefined()
    expect(r.routine.ex[1]).toMatchObject({ reps: 5, prog: 'linear' })
    expect(r.routine.ex[1].repsMin).toBeUndefined()
    expect(r.routine.ex[2].prog).toBe('time')
  })
  test('a range needs a rule that climbs one, and has to sit below reps', () => {
    const S = base()
    let r = createRoutine(S, { name: 'X', exercises: [{ exercise: 'squat', reps: 12, reps_min: 8 }] })
    expect(r.problems[0]).toMatchObject({ field: 'exercises[0].reps_min' })
    expect(r.problems[0].problem).toMatch(/follows linear/)
    r = createRoutine(S, { name: 'X', exercises: [{ exercise: 'squat', reps: 8, reps_min: 8, policy: 'triple' }] })
    expect(r.problems[0].problem).toMatch(/below reps/)
    r = createRoutine(S, { name: 'X', exercises: [{ exercise: 'plank', seconds: 30, policy: 'double' }] })
    expect(r.problems[0]).toMatchObject({ field: 'exercises[0].policy' })
    expect(createRoutine(S, { name: 'X', policy: 'sometimes', exercises: [{ exercise: 'squat' }] }).problems[0].field).toBe('policy')
  })
  test('update: the routine rule changes or goes back to the profile\'s, a slot rule goes with default', () => {
    const S = base()
    let r = updateRoutine(S, 'r1', { policy: 'steady', exercises: [{ exercise: '0025', reps: 10, reps_min: 6 }, { exercise: '0025', policy: 'off' }] })
    expect(r.problems).toBeUndefined()
    expect(r.routine.prog).toBe('steady')
    // The first slot carried double on its own; its range is written under that rule.
    expect(r.routine.ex[0]).toMatchObject({ reps: 10, repsMin: 6, prog: 'double', restSec: 180 })
    expect(r.routine.ex[1]).toMatchObject({ prog: 'off', note: 'back-off' })
    r = updateRoutine(S, 'r1', { policy: 'default', exercises: [{ exercise: '0025', policy: 'default' }, { exercise: '0025' }] })
    expect(r.routine.prog).toBe('')
    expect(r.routine.ex[0].prog).toBe('')
    expect(r.routine.ex[1].prog).toBe('off')
  })
})

describe('superset groups (#1257)', () => {
  const ids = r => r.routine.ex.map(e => e.sg || null)
  test('consecutive labels are one group: a pair, a tri-set, and a loner outside', () => {
    const S = base()
    const r = createRoutine(S, { name: 'Circuit', exercises: [
      { exercise: 'squat', superset: 'A' }, { exercise: 'bench press', superset: 'a' },
      { exercise: 'plank', superset: 'B' }, { exercise: 'dumbbell curl', superset: 'B' }, { exercise: '0025', superset: 'B' },
      { exercise: 'squat' },
    ] })
    expect(r.problems).toBeUndefined()
    const g = ids(r)
    expect(g[0]).toBeTruthy()
    expect(g[1]).toBe(g[0])
    expect(g[2]).toBeTruthy()
    expect(g[3]).toBe(g[2]); expect(g[4]).toBe(g[2])
    expect(g[2]).not.toBe(g[0])
    expect(g[5]).toBeNull()
  })
  test('a label alone is no superset, and one split by another exercise is a problem', () => {
    const S = base()
    expect(ids(createRoutine(S, { name: 'Solo', exercises: [{ exercise: 'squat', superset: 'A' }, { exercise: 'plank' }] }))).toEqual([null, null])
    const r = createRoutine(S, { name: 'Split', exercises: [{ exercise: 'squat', superset: 'A' }, { exercise: 'plank' }, { exercise: 'bench press', superset: 'A' }] })
    expect(r.problems[0]).toMatchObject({ field: 'exercises[2].superset' })
  })
  test('update keeps a group it is not told about, keeps its name when relabelled as it was, and "" leaves it', () => {
    const S = base()
    S.routines[0].ex[0].sg = 'g1'; S.routines[0].ex[0].sgName = 'Press pair'
    S.routines[0].ex[1].sg = 'g1'; S.routines[0].ex[1].sgName = 'Press pair'
    let r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', sets: 5 }, { exercise: '0025' }] })
    expect(ids(r)).toEqual(['g1', 'g1'])
    r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', superset: 'A' }, { exercise: '0025', superset: 'A' }] })
    expect(ids(r)).toEqual(['g1', 'g1'])
    expect(r.routine.ex[1].sgName).toBe('Press pair')
    r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025' }, { exercise: '0025', superset: '' }, { exercise: 'plank', superset: 'B' }, { exercise: 'squat', superset: 'B' }] })
    expect(r.problems).toBeUndefined()
    expect(r.routine.ex[0].sg).toBeUndefined()
    expect(r.routine.ex[0].sgName).toBe('')
    expect(r.routine.ex[2].sg).toBeTruthy()
    expect(r.routine.ex[3].sg).toBe(r.routine.ex[2].sg)
    expect(r.routine.ex[2].sg).not.toBe('g1')
  })
})

describe('bands on a slot (#1371)', () => {
  const banded = () => ({ ...base(), bands: [{ id: 'b-red', name: 'Red', color: '#eb5757', kg: 10 }, { id: 'b-green', name: 'Green', color: '#27ae60', kg: 15 }] })
  test('bands by name or id on a band exercise, each once', () => {
    const S = banded()
    const r = createRoutine(S, { name: 'Home', exercises: [{ exercise: '0784', reps: 15, reps_min: 10, policy: 'double', bands: ['red', 'b-green', 'Red'] }] })
    expect(r.problems).toBeUndefined()
    expect(r.routine.ex[0]).toMatchObject({ id: '0784', bands: ['b-red', 'b-green'], reps: 15, repsMin: 10, prog: 'double' })
  })
  test('an unknown band, a profile without bands', () => {
    let r = createRoutine(banded(), { name: 'Home', exercises: [{ exercise: '0784', bands: ['purple'] }] })
    expect(r.problems[0]).toMatchObject({ field: 'exercises[0].bands[0]', input: 'purple' })
    expect(r.problems[0].candidates.map(c => c.name)).toEqual(['Red', 'Green'])
    r = createRoutine(base(), { name: 'Home', exercises: [{ exercise: '0784', bands: ['red'] }] })
    expect(r.problems[0].problem).toMatch(/no bands yet/)
  })
  test('a weight on a band exercise is refused instead of quietly stopping the band climb', () => {
    const S = banded()
    let r = createRoutine(S, { name: 'Home', exercises: [{ exercise: '0784', weight: 15 }] })
    expect(r.problems[0]).toMatchObject({ field: 'exercises[0].weight' })
    expect(r.problems[0].problem).toMatch(/bands/)
    // Bands named on any exercise make it band-loaded, so the same holds there.
    r = createRoutine(S, { name: 'Home', exercises: [{ exercise: 'squat', bands: ['red'], weight: 40 }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].weight'])
    // 0 is not a load: it is how you say "none".
    expect(createRoutine(S, { name: 'Home', exercises: [{ exercise: '0784', weight: 0, bands: ['red'] }] }).problems).toBeUndefined()
    // A plain barbell squat still takes its weight.
    expect(createRoutine(S, { name: 'Bar', exercises: [{ exercise: 'squat', weight: 100 }] }).routine.ex[0].weight).toBe(100)
  })
  test('update: bands replace the slot\'s, an empty list takes them away', () => {
    const S = banded()
    S.routines[0].ex.push({ id: '0784', sets: 3, reps: 12, mode: 'reps', weight: 0, bands: ['b-red'] })
    let r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025' }, { exercise: '0025' }, { exercise: '0784', bands: ['green'] }] })
    expect(r.routine.ex[2].bands).toEqual(['b-green'])
    r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025' }, { exercise: '0025' }, { exercise: '0784', bands: [] }] })
    expect(r.routine.ex[2].bands).toEqual([])
  })
})

describe('per side, bodyweight and the weight step (#1614)', () => {
  test('per side keeps reps the total, rounded up to even, and a range moves with it', () => {
    const S = base()
    const r = createRoutine(S, { name: 'Legs', policy: 'double', exercises: [{ exercise: 'squat', side: true, reps: 15 }, { exercise: 'squat', side: true, reps_min: 16, reps: 24 }] })
    expect(r.problems).toBeUndefined()
    expect(r.routine.ex[0]).toMatchObject({ side: true, reps: 16 })
    expect(r.routine.ex[1]).toMatchObject({ side: true, reps: 24, repsMin: 16 })
    // Off takes the key away (an app without it reads the slot the same way).
    const u = updateRoutine(S, r.routine.id, { exercises: [{ exercise: 'squat', side: false }, { exercise: 'squat' }] })
    expect('side' in u.routine.ex[0]).toBe(false)
    expect(u.routine.ex[1].side).toBe(true)
  })
  test('a hold per side keeps its seconds', () => {
    const r = createRoutine(base(), { name: 'Core', exercises: [{ exercise: 'plank', seconds: 45, side: true }] })
    expect(r.routine.ex[0]).toMatchObject({ mode: 'time', sec: 45, side: true })
  })
  test('bodyweight: stored only where it differs from the library, weight then the load added', () => {
    let r = createRoutine(base(), { name: 'A', exercises: [{ exercise: 'squat', weight: 60, bodyweight: true }, { exercise: 'plank', bodyweight: true }] })
    expect(r.routine.ex[0]).toMatchObject({ bodyweight: true, weight: 60 })
    expect('bodyweight' in r.routine.ex[1]).toBe(false)
    const S = base()
    r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', bodyweight: true }, { exercise: '0025' }] })
    expect(r.routine.ex[0]).toMatchObject({ bodyweight: true, weight: 0 })
    r = createRoutine(base(), { name: 'B', exercises: [{ exercise: 'plank', bodyweight: false }] })
    expect(r.routine.ex[0].bodyweight).toBe(false)
  })
  test('increment: the slot\'s step in the profile\'s unit, seconds on a hold', () => {
    let r = createRoutine(base(), { name: 'A', exercises: [{ exercise: 'squat', increment: 2.5 }, { exercise: 'plank', increment: 10 }] })
    expect(r.routine.ex[0].inc).toBe(2.5)
    expect(r.routine.ex[1].inc).toBe(10)
    r = createRoutine(base(), { name: 'A', unit: 'lb', exercises: [{ exercise: 'squat', increment: 5 }] })
    expect(r.routine.ex[0].inc).toBe(2.27)
    r = createRoutine(base(), { name: 'A', exercises: [{ exercise: 'squat', increment: 0 }, { exercise: 'plank', increment: 2.5 }, { exercise: 'treadmill', increment: 1 }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].increment', 'exercises[1].increment', 'exercises[2].increment'])
  })
  test('not on cardio', () => {
    const r = createRoutine(base(), { name: 'A', exercises: [{ exercise: 'treadmill', side: true, bodyweight: true }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].side', 'exercises[0].bodyweight'])
  })
})

describe('routine folders (#1740)', () => {
  const foldered = () => ({ ...base(), routines: [...base().routines, { id: 'r2', name: 'Pull', folder: 'ABF Block', ex: [] }] })
  test('create files it, joining a folder in use in its spelling', () => {
    const S = foldered()
    let r = createRoutine(S, { name: 'Legs', folder: '  abf   block ', exercises: [{ exercise: 'squat' }] })
    expect(r.routine.folder).toBe('ABF Block')
    r = createRoutine(S, { name: 'Arms', folder: 'Summer', exercises: [{ exercise: 'squat' }] })
    expect(r.routine.folder).toBe('Summer')
    r = createRoutine(S, { name: 'Core', exercises: [{ exercise: 'plank' }] })
    expect('folder' in r.routine).toBe(false)
    r = createRoutine(S, { name: 'Core 2', folder: '', exercises: [{ exercise: 'plank' }] })
    expect('folder' in r.routine).toBe(false)
  })
  test('a name longer than Plan takes is said, not cut', () => {
    const S = foldered()
    const before = JSON.stringify(S)
    const r = createRoutine(S, { name: 'Legs', folder: 'x'.repeat(41), exercises: [{ exercise: 'squat' }] })
    expect(r.problems.map(p => p.field)).toEqual(['folder'])
    expect(JSON.stringify(S)).toBe(before)
  })
  test('update moves it, and out of a folder is folder "" (a removed key would come back from the server)', () => {
    const S = foldered()
    let r = updateRoutine(S, 'r1', { folder: 'abf block' })
    expect(r.routine.folder).toBe('ABF Block')
    r = updateRoutine(S, 'r2', { folder: '' })
    expect(r.routine.folder).toBe('')
    expect('folder' in r.routine).toBe(true)
    // A routine never in a folder stays without the key.
    const T = base()
    r = updateRoutine(T, 'r1', { folder: '' })
    expect('folder' in r.routine).toBe(false)
  })
  test('its own folder can be spelled anew', () => {
    const S = foldered()
    expect(updateRoutine(S, 'r2', { folder: 'abf block' }).routine.folder).toBe('abf block')
  })
})

describe('create_custom on a routine\'s exercise (#1595)', () => {
  test('made once per name, only when the whole call holds', () => {
    const S = base()
    const r = createRoutine(S, { name: 'Climb', exercises: [
      { exercise: 'Tindeq half crimp pull', create_custom: true, body_part: 'lower arms', seconds: 10 },
      { exercise: 'tindeq half crimp pull', create_custom: true, seconds: 7 },
      { exercise: 'squat', create_custom: true },
    ] })
    expect(r.problems).toBeUndefined()
    expect(r.created).toHaveLength(1)
    expect(S.customEx.map(c => c.n)).toEqual(['Tindeq half crimp pull'])
    expect(r.routine.ex.map(s => s.id)).toEqual([r.created[0].id, r.created[0].id, '0043'])
    expect(r.routine.ex[0]).toMatchObject({ mode: 'time', sec: 10 })
  })
  test('nothing made when anything in the call is a problem, and no cardio made here', () => {
    const S = base()
    const before = JSON.stringify(S)
    let r = createRoutine(S, { name: 'Climb', exercises: [{ exercise: 'Tindeq pull', create_custom: true, body_part: 'lower arms' }, { exercise: 'squat', sets: 99 }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[1].sets'])
    r = createRoutine(S, { name: 'Run', exercises: [{ exercise: 'Hill blaster', create_custom: true, body_part: 'cardio' }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].body_part'])
    r = createRoutine(S, { name: 'Run', exercises: [{ exercise: 'Frobnicator', create_custom: true }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].body_part'])
    expect(JSON.stringify(S)).toBe(before)
  })
  test('update: add_exercises makes it, and a second call finds it', () => {
    const S = base()
    let r = updateRoutine(S, 'r1', { add_exercises: [{ exercise: 'Frob row', create_custom: true, body_part: 'back' }] })
    expect(r.created).toHaveLength(1)
    r = updateRoutine(S, 'r1', { add_exercises: [{ exercise: 'frob row', create_custom: true }] })
    expect(r.created).toHaveLength(0)
    expect(S.customEx).toHaveLength(1)
  })
})

describe('warm-up sets on a slot (#1631, #1652)', () => {
  test('a block of its own, stored as "Keep these warm-ups" stores it', () => {
    const r = createRoutine(base(), { name: 'Legs', exercises: [{ exercise: 'squat', weight: 100, warmups: [{ bar: true, reps: 10 }, { weight: 50, reps: 5 }, { percent: 75, reps: 3 }] }] })
    expect(r.problems).toBeUndefined()
    expect(r.routine.ex[0]).toMatchObject({ warmup: 'own', warmupRows: [{ wb: true, r: 10 }, { wp: 50, r: 5 }, { wp: 75, r: 3 }] })
  })
  test('a load in the other unit is measured against the weight as typed', () => {
    const r = createRoutine(base(), { name: 'Legs', unit: 'lb', exercises: [{ exercise: 'squat', weight: 225, warmups: [{ weight: 135, reps: 5 }] }] })
    expect(r.routine.ex[0].warmupRows).toEqual([{ wp: 60, r: 5 }])
  })
  test('an edit measures a load against the planned weight, and auto / none clear the rows by value', () => {
    const S = base()
    S.routines[0].ex[0].warmupSets = 2
    let r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', warmups: [{ weight: 40, reps: 8 }] }, { exercise: '0025' }] })
    expect(r.routine.ex[0]).toMatchObject({ warmup: 'own', warmupRows: [{ wp: 50, r: 8 }] })
    expect('warmupSets' in r.routine.ex[0]).toBe(false)
    r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', warmups: 'none' }, { exercise: '0025', warmups: 'auto' }] })
    expect(r.routine.ex[0]).toMatchObject({ warmup: 'none', warmupRows: [] })
    expect(r.routine.ex[1].warmup).toBe('auto')
    expect('warmupRows' in r.routine.ex[1]).toBe(false)
    r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', warmups: [] }, { exercise: '0025' }] })
    expect(r.routine.ex[0].warmup).toBe('none')
    // Named without warmups, a slot keeps its block.
    r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', sets: 5 }, { exercise: '0025' }] })
    expect(r.routine.ex[0].warmup).toBe('none')
  })
  test('every bad row is said, and nothing is changed', () => {
    const S = base()
    const before = JSON.stringify(S)
    const r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', warmups: [{ reps: 5 }, { percent: 120, reps: 3 }, { percent: 50, weight: 20, reps: 3 }, { percent: 50, reps: 0 }] }, { exercise: '0025' }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].warmups[0]', 'exercises[0].warmups[1]', 'exercises[0].warmups[2]', 'exercises[0].warmups[3].reps'])
    expect(JSON.stringify(S)).toBe(before)
  })
  test('not on a hold, not without a weight to measure a load against, at most five', () => {
    let r = createRoutine(base(), { name: 'A', exercises: [{ exercise: 'plank', warmups: 'auto' }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].warmups'])
    r = createRoutine(base(), { name: 'A', exercises: [{ exercise: 'squat', warmups: [{ weight: 20, reps: 5 }] }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].warmups[0].weight'])
    r = createRoutine(base(), { name: 'A', exercises: [{ exercise: 'squat', warmups: Array.from({ length: 6 }, () => ({ percent: 50, reps: 5 })) }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].warmups'])
  })
})

describe('training max, % back-off and sets to failure (#823-#825)', () => {
  const tmBase = () => ({ unit: 'kg', routines: [{ id: 'r1', name: 'Push', ex: [{ id: '0025', sets: 3, reps: 5, weight: 80, mode: 'reps' }] }] })
  test('5/3/1 takes a TM and its step in the profile unit, with tmU', () => {
    const r = createRoutine(tmBase(), { name: 'Legs', exercises: [{ exercise: 'squat', policy: 'wendler', training_max: 140, training_max_increment: 5 }] })
    expect(r.problems).toBeUndefined()
    expect(r.routine.ex[0]).toMatchObject({ prog: 'wendler', tm: 140, tmU: 'kg', tmInc: 5 })
  })
  test('a TM given in lb is stored in kg', () => {
    const r = createRoutine(tmBase(), { name: 'Legs', unit: 'lb', exercises: [{ exercise: 'squat', policy: 'wendler', training_max: 315 }] })
    expect(r.routine.ex[0]).toMatchObject({ tm: 142.9, tmU: 'kg' })
  })
  test('accumulation takes its numbers and a rep range', () => {
    const r = createRoutine(tmBase(), { name: 'Legs', exercises: [{ exercise: 'squat', policy: 'accumulation', reps_min: 6, reps: 10, training_max: 120, accumulation_percent: 70, intensification_sets: 4, intensification_reps: 3, intensification_percent: 85, intensification_sessions: 3 }] })
    expect(r.problems).toBeUndefined()
    expect(r.routine.ex[0]).toMatchObject({ prog: 'accumulation', repsMin: 6, reps: 10, tm: 120, accPct: 70, intSets: 4, intReps: 3, intPct: 85, intWins: 3 })
  })
  test('the TM numbers are refused under another rule, and never on the routine', () => {
    let r = createRoutine(tmBase(), { name: 'Legs', exercises: [{ exercise: 'squat', training_max: 140, intensification_sets: 3 }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].training_max', 'exercises[0].intensification_sets'])
    r = createRoutine(tmBase(), { name: 'Legs', exercises: [{ exercise: 'squat', policy: 'wendler', intensification_sets: 3 }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].intensification_sets'])
    r = createRoutine(tmBase(), { name: 'Legs', policy: 'wendler', exercises: [{ exercise: 'squat' }] })
    expect(r.problems.map(p => p.field)).toEqual(['policy'])
    r = createRoutine(tmBase(), { name: 'Legs', exercises: [{ exercise: 'squat', policy: 'accumulation', intensification_sets: 2.5 }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].intensification_sets'])
  })
  test('an edit keeps the TM fields the call does not mention', () => {
    const S = tmBase()
    S.routines[0].ex[0] = { ...S.routines[0].ex[0], prog: 'wendler', tm: 100, tmU: 'kg', tmInc: 2.5 }
    const r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', training_max: 105 }] })
    expect(r.routine.ex[0]).toMatchObject({ prog: 'wendler', tm: 105, tmU: 'kg', tmInc: 2.5 })
  })
  test('a TM left in lb by an older app moves its step along to the profile unit', () => {
    const S = tmBase()
    S.routines[0].ex[0] = { ...S.routines[0].ex[0], prog: 'wendler', tm: 225, tmU: 'lb', tmInc: 10 }
    const r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', training_max: 100 }] })
    expect(r.routine.ex[0].tmU).toBe('kg')
    expect(r.routine.ex[0].tm).toBe(100)
    expect(r.routine.ex[0].tmInc).toBe(5) // units.js STEP_PAIRS: 10 lb is the 5 kg step
  })
  test('back-off at a percent of the top set, with its own reps, and 0 back to the step by value', () => {
    const S = tmBase()
    let r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', back_off_percent: 90, back_off_reps: 8 }] })
    expect(r.problems).toBeUndefined()
    expect(r.routine.ex[0]).toMatchObject({ backoff: true, backoffPct: 90, backoffReps: 8 })
    r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', back_off_percent: 0 }] })
    expect(r.routine.ex[0]).toMatchObject({ backoff: true, backoffPct: 0, backoffReps: 0 })
  })
  test('back-off is refused out of range, on a hold, and reps without a percent', () => {
    let r = createRoutine(tmBase(), { name: 'X', exercises: [{ exercise: 'squat', back_off_percent: 20 }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].back_off_percent'])
    r = createRoutine(tmBase(), { name: 'X', exercises: [{ exercise: 'plank', seconds: 30, back_off_percent: 90 }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].back_off_percent'])
    r = createRoutine(tmBase(), { name: 'X', exercises: [{ exercise: 'squat', back_off_reps: 8 }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].back_off_reps'])
  })
  test('sets to failure: last is the flag, all and a list are failureSets, the other one emptied by value', () => {
    const S = tmBase()
    let r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', sets_to_failure: 'last' }] })
    expect(r.routine.ex[0].lastToFailure).toBe(true)
    expect('failureSets' in r.routine.ex[0]).toBe(false)
    r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', sets_to_failure: 'all' }] })
    expect(r.routine.ex[0]).toMatchObject({ lastToFailure: false, failureSets: 'all' })
    r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', sets_to_failure: [3, 2, 2] }] })
    expect(r.routine.ex[0].failureSets).toEqual([2, 3])
    r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', sets_to_failure: 'last' }] })
    expect(r.routine.ex[0]).toMatchObject({ lastToFailure: true, failureSets: null })
    r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', sets_to_failure: [] }] })
    expect(r.routine.ex[0]).toMatchObject({ lastToFailure: false, failureSets: null })
  })
  test('a set number past the sets, or cardio, is refused', () => {
    let r = createRoutine(tmBase(), { name: 'X', exercises: [{ exercise: 'squat', sets: 3, sets_to_failure: [4] }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].sets_to_failure'])
    r = createRoutine(tmBase(), { name: 'X', exercises: [{ exercise: 'treadmill', sets_to_failure: 'all' }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].sets_to_failure'])
  })
})

describe('the routine note (#1742)', () => {
  test('create stores it cleaned, and an empty one is no key', () => {
    let r = createRoutine(base(), { name: 'Legs', note: '  Keep rests strict.\r\n\r\n\r\nShort day: drop the last set.  ', exercises: [{ exercise: 'squat' }] })
    expect(r.routine.note).toBe('Keep rests strict.\n\nShort day: drop the last set.')
    r = createRoutine(base(), { name: 'Legs 2', note: '', exercises: [{ exercise: 'squat' }] })
    expect('note' in r.routine).toBe(false)
  })
  test('update replaces it, and clears it as note "" (a removed key would come back from the server)', () => {
    const S = base()
    let r = updateRoutine(S, 'r1', { note: 'Heavy day' })
    expect(r.routine.note).toBe('Heavy day')
    r = updateRoutine(S, 'r1', { note: '' })
    expect(r.routine.note).toBe('')
    expect('note' in r.routine).toBe(true)
    // A routine that never had one stays without the key.
    r = updateRoutine(base(), 'r1', { note: '' })
    expect('note' in r.routine).toBe(false)
  })
  test('a note longer than the editor takes is said, not cut', () => {
    const r = createRoutine(base(), { name: 'Legs', note: 'x'.repeat(1001), exercises: [{ exercise: 'squat' }] })
    expect(r.problems.map(p => p.field)).toEqual(['note'])
  })
})

describe('planned backup exercises (subs)', () => {
  test('create resolves names, ids, and {id, name} objects, deduplicates, and leaves empty [] without a key', () => {
    let r = createRoutine(base(), {
      name: 'Chest',
      exercises: [{ exercise: '0025', backups: ['0289', { id: '0047', name: 'barbell incline bench press' }, '0289'] }],
    })
    expect(r.problems).toBeUndefined()
    expect(r.routine.ex[0].subs).toEqual(['0289', '0047'])

    r = createRoutine(base(), { name: 'Chest 2', exercises: [{ exercise: '0025', backups: [] }] })
    expect(r.problems).toBeUndefined()
    expect('subs' in r.routine.ex[0]).toBe(false)

    r = createRoutine(base(), { name: 'Chest 3', exercises: [{ exercise: '0025', backups: [{}] }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].backups[0]'])
  })

  test('update keeps backups when omitted, prunes subCfg when narrowed, and clears by value with []', () => {
    const S = base()
    S.routines[0].ex[0] = {
      ...S.routines[0].ex[0],
      subs: ['0289', '0047'],
      subCfg: { '0289': { sets: 4, reps: 10 }, '0047': { sets: 3, reps: 8 } },
    }
    // Omitted: stays untouched
    let r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', sets: 4 }] })
    expect(r.problems).toBeUndefined()
    expect(r.routine.ex[0].subs).toEqual(['0289', '0047'])
    expect(r.routine.ex[0].subCfg).toEqual({ '0289': { sets: 4, reps: 10 }, '0047': { sets: 3, reps: 8 } })

    // Narrowed: drops removed backup's subCfg, keeps remaining
    r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', backups: ['0289'] }] })
    expect(r.problems).toBeUndefined()
    expect(r.routine.ex[0].subs).toEqual(['0289'])
    expect(r.routine.ex[0].subCfg).toEqual({ '0289': { sets: 4, reps: 10 } })

    // Cleared: written as empty values so sync keepKeys does not put them back
    r = updateRoutine(S, 'r1', { exercises: [{ exercise: '0025', backups: [] }] })
    expect(r.problems).toBeUndefined()
    expect(r.routine.ex[0].subs).toEqual([])
    expect(r.routine.ex[0].subCfg).toEqual({})
  })

  test('refuses self, unknown exercise, non-list, and more than 5 backups', () => {
    let r = createRoutine(base(), { name: 'A', exercises: [{ exercise: '0025', backups: ['0025'] }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].backups[0]'])

    r = createRoutine(base(), { name: 'B', exercises: [{ exercise: '0025', backups: ['totally nonexistent lift xyz'] }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].backups[0]'])

    r = createRoutine(base(), { name: 'C', exercises: [{ exercise: '0025', backups: '0289' }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].backups'])

    r = createRoutine(base(), { name: 'D', exercises: [{ exercise: '0025', backups: ['0289', '0047', '0308', '0009', '0198', '0861'] }] })
    expect(r.problems.map(p => p.field)).toEqual(['exercises[0].backups'])
  })

  test('resolves a custom exercise from the profile or made earlier in the same call', () => {
    const S = { ...base(), customEx: [{ id: 'c-press', n: 'Floor Press Custom', custom: true, bp: 'chest' }] }
    const r = createRoutine(S, {
      name: 'Custom',
      exercises: [
        { exercise: 'Special Machine Press', create_custom: true, body_part: 'chest' },
        { exercise: '0025', backups: ['c-press', 'Special Machine Press'] },
      ],
    })
    expect(r.problems).toBeUndefined()
    expect(r.routine.ex[1].subs).toEqual(['c-press', r.created[0].id])
  })
})
