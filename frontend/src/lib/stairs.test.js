// Stair climbers (lib/stairs.ts): a stepmill asked for a speed in km/h or mph and a resistance
// level capped at 30. It now logs the average steps per minute and the climb (floors, steps or the
// height), none of them capped, and everything that reads a cardio set back reads those.
import { describe, it, expect } from 'vitest'
import {
  stairsFits, clampCount, climbByOf, withClimbBy, nextClimbBy, climbCol, climbLogged, climbUnitOf,
  toClimb, fromClimb, isStairsSet, stairsRows, stairsFrom, stairsParts, climbHeading,
} from './stairs.ts'
import { EXIDX } from './exercises.js'
import { setLabel, buildSets, insertWarmupRow, exLine, defaultConfig } from './history.js'
import { buildPlanBundle, parsePlan } from './plan-share.js'
import { workoutRows, workoutsCSV, WORKOUT_COLUMNS } from './export-csv.js'
import { parseWorkoutCSV } from './import-csv.js'
import { setTrend } from './set-trend.js'
import { bestSetFor } from './exercise-history.js'
import { setValues } from './live-tiles.js'

const STEPMILL = '2311'       // walking on stepmill
const STEPMILL_F = '2490'     // the same, drawn on a female figure
const STEPPER = '0938'        // lever stepper
const STAIR_UP = '3009'       // stair up
const TREADMILL = '2259'      // walking on treadmill
const BIKE = '2138'           // stationary bike run v. 3

describe('which exercises are stair climbers', () => {
  it('the stepmill, the stepper and real stairs, on either figure', () => {
    for (const id of [STEPMILL, STEPMILL_F, STEPPER, STAIR_UP]) expect(stairsFits(EXIDX[id]), id).toBe(true)
  })
  it('your own, by its name in any of the big languages', () => {
    for (const n of ['Stairmaster', 'Stair climber', 'Treppensteigen', 'Escalier', 'Step mill']) expect(stairsFits({ n, custom: true }), n).toBe(true)
  })
  it('not a treadmill or a bike, and nothing for nothing', () => {
    expect(stairsFits(EXIDX[TREADMILL])).toBe(false)
    expect(stairsFits(EXIDX[BIKE])).toBe(false)
    expect(stairsFits(null)).toBe(false)
  })
})

describe('the numbers a stairs set keeps', () => {
  it('counts are whole and have no ceiling; nothing or 0 is none', () => {
    expect(clampCount(72.4)).toBe(72)
    expect(clampCount('140')).toBe(140)
    expect(clampCount(250)).toBe(250)
    expect(clampCount(4321)).toBe(4321)
    expect(clampCount(0)).toBeNull()
    expect(clampCount(-5)).toBeNull()
    expect(clampCount('')).toBeNull()
    expect(clampCount(null)).toBeNull()
    expect(clampCount('lots')).toBeNull()
  })
  it('the height is kept in metres and reads back in feet as typed', () => {
    expect(fromClimb(500, 'ft')).toBe(152.4)
    expect(toClimb(152.4, 'ft')).toBe(500)
    expect(toClimb(fromClimb(333, 'ft'), 'ft')).toBe(333)
    expect(fromClimb(120, 'm')).toBe(120)
    expect(toClimb(fromClimb(33.33, 'ft'), 'ft')).toBe(33.33)
    // 0 is a height (the field cleared to 0 stays 0, not blank); nothing or a minus is none.
    expect(fromClimb(0, 'ft')).toBe(0)
    expect(fromClimb(-3, 'm')).toBeNull()
    expect(fromClimb('', 'm')).toBeNull()
  })
  it('in feet with an mph profile, in metres otherwise', () => {
    expect(climbUnitOf({ unit: 'lb' })).toBe('ft')
    expect(climbUnitOf({ unit: 'kg', speedUnit: 'mph' })).toBe('ft')
    expect(climbUnitOf({ unit: 'kg' })).toBe('m')
  })
})

describe('the climb column', () => {
  it('starts on floors, and the heading walks floors, steps, height', () => {
    expect(climbByOf({}, STEPMILL)).toBe('floors')
    expect(nextClimbBy('floors')).toBe('steps')
    expect(nextClimbBy('steps')).toBe('height')
    expect(nextClimbBy('height')).toBe('floors')
    const map = withClimbBy({}, STEPMILL, 'steps')
    expect(climbByOf({ climbBy: map }, STEPMILL)).toBe('steps')
    expect(withClimbBy(map, STEPMILL, 'floors')).toEqual({})
  })
  it('follows what the rows already carry, so a log never changes column under you', () => {
    const S = { climbBy: { [STEPMILL]: 'steps' } }
    expect(climbCol(S, STEPMILL, [{ min: 20 }])).toBe('steps')
    expect(climbCol(S, STEPMILL, [{ min: 20, floors: 40 }])).toBe('floors')
    expect(climbCol({}, STEPMILL, [{ min: 20, climbM: 90 }])).toBe('height')
    expect(climbLogged([{ min: 20 }, { min: 10, spm: 70 }])).toBe(false)
    expect(climbLogged([{ min: 20, steps: 1400 }])).toBe(true)
  })
  it('is headed by what it counts', () => {
    expect(climbHeading('floors', 'ft')).toBe('Floors')
    expect(climbHeading('steps', 'ft')).toBe('Steps')
    expect(climbHeading('height', 'ft')).toBe('Climbed (ft)')
  })
})

describe('which rows log stairs', () => {
  it('fresh rows of a stair climber do, a treadmill\'s never', () => {
    expect(stairsRows(EXIDX[STEPMILL], [{ min: 20, done: false }])).toBe(true)
    expect(stairsRows(EXIDX[TREADMILL], [{ min: 20, done: false }])).toBe(false)
  })
  it('rows logged with a speed or a level before keep their columns', () => {
    expect(stairsRows(EXIDX[STEPMILL], [{ min: 20, speed: 5, level: 8, done: true }])).toBe(false)
    expect(stairsRows(EXIDX[STEPMILL], [{ min: 20, spm: 70 }, { min: 10, speed: 5 }])).toBe(true)
  })
  it('a new row takes the pace, never last time\'s climb', () => {
    expect(isStairsSet({ floors: 3 })).toBe(true)
    expect(isStairsSet({ min: 20, speed: 5 })).toBe(false)
    expect(stairsFrom({ spm: 75, floors: 62 })).toEqual({ spm: 75 })
    expect(stairsFrom({ min: 20 })).toEqual({})
    expect(stairsFrom(null)).toEqual({})
  })
})

describe('reading a stairs set back', () => {
  it('as its minutes, steps per minute and climb, uncapped', () => {
    expect(setLabel(STEPMILL, { min: 20, spm: 75, floors: 62, done: true })).toBe('20 min · 75 steps/min · 62 floors')
    expect(setLabel(STEPMILL, { min: 30, spm: 80, floors: 140, done: true })).toBe('30 min · 80 steps/min · 140 floors')
    expect(setLabel(STEPMILL, { min: 20, steps: 1, done: true })).toBe('20 min · 1 step')
    expect(setLabel(STEPMILL, { min: 20, climbM: 152.4 }, null, 'mph')).toBe('20 min · 500 ft climbed')
    expect(setLabel(STEPMILL, { min: 20, climbM: 152.4 }, null, 'kmh')).toBe('20 min · 152.4 m climbed')
    expect(setLabel(STEPMILL, { min: 20, done: false })).toBe('20 min')
  })
  it('a stepmill set logged with a speed before reads as it was', () => {
    expect(setLabel(STEPMILL, { min: 20, speed: 8.05, level: 8, done: true }, null, 'mph')).toBe('20 min @ 5 mph · Level 8')
    // A level with no speed is still the old log, not a bare stairs label.
    expect(setLabel(STEPMILL, { min: 20, level: 8, done: true })).toContain('Level 8')
  })
  it('the best set goes by steps per minute, and an old speed never counts as one', () => {
    const at = (d, sets) => ({ id: d, d, start: 0, end: 1, entries: [{ id: STEPMILL, sets }] })
    const S = { workouts: [at('2026-11-01', [{ min: 20, speed: 100, done: true }]), at('2026-12-01', [{ min: 20, spm: 70, done: true }])] }
    expect(bestSetFor(S, STEPMILL, 'cardio').set).toMatchObject({ spm: 70 })
    // A history of only speeds still keeps its fastest.
    const old = { workouts: [at('2026-10-01', [{ min: 20, speed: 5, done: true }, { min: 20, speed: 7, done: true }])] }
    expect(bestSetFor(old, STEPMILL, 'cardio').set).toMatchObject({ speed: 7 })
  })
  it('the live tile shows a stairs row\'s steps per minute, an old row its speed', () => {
    const A = { entries: [{ id: STEPMILL, target: { min: 20 }, sets: [{ min: 20, spm: 70, speed: 3, done: false }, { min: 20, speed: 8, done: true }] }] }
    expect(setValues({ unit: 'kg' }, A, 0, 0, ['speed']).speed).toBe('70 steps/min')
    expect(setValues({ unit: 'kg' }, A, 0, 1, ['speed']).speed).toBe('8 km/h')
  })
  it('the routine line: minutes and the planned pace, never an old plan\'s speed', () => {
    expect(exLine({ id: STEPMILL, sets: 1, min: 20, spm: 70 }, 'kg')).toBe('1 × 20 min @ 70 steps/min')
    expect(exLine({ id: STEPMILL, sets: 2, min: 15, speed: 8, level: 6 }, 'kg')).toBe('2 × 15 min')
  })
  it('the trend arrow goes by steps per minute when the minutes are the same', () => {
    expect(setTrend({ min: 20, spm: 80 }, { min: 20, spm: 70 }, { mode: 'cardio' })).toMatchObject({ dir: 1, by: 'speed' })
    expect(setTrend({ min: 20, spm: 60 }, { min: 20, spm: 70 }, { mode: 'cardio' })).toMatchObject({ dir: -1, by: 'speed' })
  })
})

describe('a new stair climber in a workout', () => {
  it('starts with no speed', () => {
    expect(defaultConfig(STEPMILL, 'cardio', { unit: 'lb' })).toEqual({ sets: 1, min: 20 })
    expect(defaultConfig(TREADMILL, 'cardio', { unit: 'kg' })).toHaveProperty('speed')
  })
  it('opens at last time\'s steps per minute, else the plan\'s, and never a speed', () => {
    const cfg = { id: STEPMILL, sets: 2, min: 20, speed: 8, level: 6, spm: 65 }
    const none = { exWeights: {}, workouts: [] }
    expect(buildSets(none, cfg)).toEqual([{ min: 20, spm: 65, done: false }, { min: 20, spm: 65, done: false }])
    const last = { exWeights: {}, workouts: [{ id: 'w1', d: '2026-12-01', start: 0, end: 1, entries: [{ id: STEPMILL, target: cfg, sets: [{ min: 25, spm: 80, floors: 70, done: true }] }] }] }
    expect(buildSets(last, cfg)).toEqual([{ min: 25, spm: 80, done: false }, { min: 25, spm: 80, done: false }])
    // A stepmill last logged with a speed opens on the new columns, without it.
    const old = { exWeights: {}, workouts: [{ id: 'w0', d: '2026-11-01', start: 0, end: 1, entries: [{ id: STEPMILL, target: { min: 20, speed: 8 }, sets: [{ min: 20, speed: 8, level: 9, done: true }] }] }] }
    expect(buildSets(old, { id: STEPMILL, sets: 1, min: 20, speed: 8 })).toEqual([{ min: 20, done: false }])
  })
  it('a warm-up in front of it takes the pace, not a speed', () => {
    const rows = insertWarmupRow([{ min: 20, spm: 75, done: false }], 'cardio', { id: STEPMILL, min: 20 })
    expect(rows[0]).toEqual({ min: 20, spm: 75, done: false, phase: 'warmup', warmup: true })
  })
})

describe('a stairs plan travels in a shared plan file', () => {
  it('with its steps per minute, cleaned', () => {
    const S = { unit: 'kg', customEx: [], routines: [{ id: 'r1', name: 'Stairs', ex: [{ id: STEPMILL, sets: 1, min: 20, spm: 70 }] }] }
    const file = buildPlanBundle(S, 'Stairs')
    expect(file.routines[0].ex[0].spm).toBe(70)
    file.routines[0].ex[0].spm = 72.6
    expect(parsePlan(file, 'kg').routines[0].ex[0].spm).toBe(73)
    file.routines[0].ex[0].spm = -4
    expect(parsePlan(file, 'kg').routines[0].ex[0]).not.toHaveProperty('spm')
  })
})

describe('the CSV export', () => {
  const S = { unit: 'kg', workouts: [{ id: 'w', d: '2026-12-07', start: 0, end: 0, name: 'Stairs', entries: [
    { id: STEPMILL, target: { sets: 2, min: 20 }, sets: [{ min: 20, spm: 75, floors: 62, done: true }, { min: 10, spm: 90, climbM: 152.4, done: true }] },
    { id: BIKE, sets: [{ min: 20, speed: 25, level: 8, done: true }] },
  ] }] }
  const col = name => WORKOUT_COLUMNS.indexOf(name)

  it('has the steps per minute and the climb after the resistance level, blank for other cardio', () => {
    expect(col('steps_per_minute')).toBe(col('resistance_level') + 1)
    expect(['floors', 'steps', 'climb_m'].map(col)).toEqual([2, 3, 4].map(i => col('resistance_level') + i))
    const rows = workoutRows(S)
    expect(rows.map(r => r.length)).toEqual(rows.map(() => WORKOUT_COLUMNS.length))
    expect(rows.map(r => ['steps_per_minute', 'floors', 'steps', 'climb_m'].map(c => r[col(c)]))).toEqual([
      ['75', '62', '', ''],
      ['90', '', '', '152.4'],
      ['', '', '', ''],
    ])
    // A stepmill goes nowhere: no distance from a speed it no longer has.
    expect(rows.map(r => r[col('distance_km')])).toEqual(['0', '0', '8.333'])
  })
  it('comes back from our own file', () => {
    const entries = parseWorkoutCSV(workoutsCSV(S), { unit: 'kg' }).workouts[0].entries
    expect(entries[0].sets).toMatchObject([{ min: 20, spm: 75, floors: 62 }, { min: 10, spm: 90, climbM: 152.4 }])
    expect('floors' in entries[0].sets[1]).toBe(false)
    expect(entries[1].sets[0]).not.toHaveProperty('spm')
    expect(entries[1].sets[0].level).toBe(8)
  })
  it('keeps a stairs set with no minutes, as cardio, both ways', () => {
    const S0 = { unit: 'kg', workouts: [{ id: 'w', d: '2026-12-07', start: 0, end: 0, name: 'Stairs', entries: [
      { id: STEPMILL, sets: [{ min: 0, floors: 12, done: true }] },
    ] }] }
    const rows = workoutRows(S0)
    expect(rows).toHaveLength(1)
    expect(rows[0][col('floors')]).toBe('12')
    expect(parseWorkoutCSV(workoutsCSV(S0), { unit: 'kg' }).workouts[0].entries[0].sets[0]).toMatchObject({ floors: 12 })
  })
  it('never reads another app\'s Steps column onto a walk', () => {
    const head = 'Date,Start Date,Workout,Source,Workout Duration (min),Energy,Exercise,Superset,Set,Set Type,Reps,Weight (kg),Distance (km),Set Duration (sec),Incline,Steps,Effort,Workout Notes'
    const csv = [head, '2026/01/22,2:22 PM,Walk,,30,0,Walking,No,0,Normal,0,0,3,1800,,4000,,'].join('\n')
    const set = parseWorkoutCSV(csv, { unit: 'kg' }).workouts[0].entries[0].sets[0]
    expect(set).toMatchObject({ min: 30, speed: 6 })
    expect(set).not.toHaveProperty('steps')
  })
})

describe('stairsParts', () => {
  it('lists only what the set has', () => {
    expect(stairsParts({ spm: 70 }, 'ft')).toEqual(['70 steps/min'])
    expect(stairsParts({ floors: 1 }, 'ft')).toEqual(['1 floor'])
    expect(stairsParts({ min: 20 }, 'ft')).toEqual([])
  })
})
