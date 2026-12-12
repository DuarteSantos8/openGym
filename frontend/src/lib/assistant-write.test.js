import { describe, expect, it } from 'vitest'
import { logWeighIn, setWeightGoal, setProgression, createProgramme, PROGRESSION_RULES } from './assistant-write.js'
import { policyFor, profileRule } from './progression.js'
import { programmeStatus, programmesOf } from './programmes.js'
import { modeOf } from './history.js'

const TODAY = '2026-12-06'
// A rep exercise and a hold: the first slot the library logs by reps, the second by time.
const REP = { id: 'barbell-bench-press', sets: 3, reps: 8 }
const HOLD = { id: 'plank-hold', sets: 3, sec: 30, mode: 'time' }
const profile = (extra = {}) => ({
  unit: 'kg', bodyweight: [], workouts: [],
  routines: [{ id: 'r1', name: 'Push', ex: [{ ...REP }, { ...HOLD }] }, { id: 'r2', name: 'Pull', ex: [{ id: 'barbell-row', sets: 3, reps: 8 }] }],
  week: { 1: ['r1'], 4: ['r2'] },
  ...extra,
})

describe('the fixture', () => {
  it('has one slot logged by reps and one by time', () => {
    expect(modeOf(REP)).toBe('reps')
    expect(modeOf(HOLD)).toBe('time')
  })
})

describe('logWeighIn', () => {
  it('stores a weigh-in for today at the time given by the clock', () => {
    const S = profile()
    const r = logWeighIn(S, { weight: 81.44 }, { today: TODAY, clock: '07:15', now: 1000 })
    expect(r.weighIn).toMatchObject({ date: TODAY, time: '07:15', weight: 81.4, unit: 'kg', readings: 1 })
    expect(S.bodyweight).toHaveLength(1)
    expect(S.bodyweight[0]).toMatchObject({ d: TODAY, w: 81.4 })
  })
  it('converts to the profile unit, either way', () => {
    const kg = profile()
    expect(logWeighIn(kg, { weight: 180, unit: 'lb' }, { today: TODAY }).weighIn).toMatchObject({ weight: 81.6, unit: 'kg' })
    const lb = profile({ unit: 'lb' })
    expect(logWeighIn(lb, { weight: 80, unit: 'kg' }, { today: TODAY }).weighIn).toMatchObject({ weight: 176.4, unit: 'lb' })
    expect(logWeighIn(lb, { weight: 176.4 }, { today: TODAY }).weighIn.weight).toBe(176.4)
  })
  it('corrects the same weigh-in said twice instead of adding a second', () => {
    const S = profile()
    logWeighIn(S, { weight: 80, time: '07:00' }, { today: TODAY, now: 1 })
    const again = logWeighIn(S, { weight: 80.6, time: '07:00' }, { today: TODAY, now: 2 })
    expect(again.weighIn).toMatchObject({ weight: 80.6, readings: 1 })
    expect(logWeighIn(S, { weight: 81, time: '20:00' }, { today: TODAY, now: 3 }).weighIn.readings).toBe(2)
    expect(S.bodyweight).toHaveLength(1)
  })
  it('takes an earlier day without a time, and keeps days in order', () => {
    const S = profile()
    logWeighIn(S, { weight: 80 }, { today: TODAY, clock: '08:00' })
    const r = logWeighIn(S, { weight: 82, date: '2026-12-01' }, { today: TODAY, clock: '08:00' })
    expect(r.weighIn).toMatchObject({ date: '2026-12-01', time: null })
    expect(S.bodyweight.map(b => b.d)).toEqual(['2026-12-01', TODAY])
  })
  it('refuses what is not a weigh-in and changes nothing', () => {
    for (const [input, field] of [
      [{ weight: 5 }, 'weight'], [{ weight: 900 }, 'weight'], [{ weight: '80' }, 'weight'], [{ weight: NaN }, 'weight'], [{}, 'weight'],
      [{ weight: 80, date: '2026-12-07' }, 'date'], [{ weight: 80, date: '2026-02-30' }, 'date'], [{ weight: 80, date: 'today' }, 'date'],
      [{ weight: 80, time: '25:00' }, 'time'], [{ weight: 80, time: 'morning' }, 'time'],
    ]) {
      const S = profile()
      const r = logWeighIn(S, input, { today: TODAY })
      expect(r.problems?.[0]?.field, JSON.stringify(input)).toBe(field)
      expect(S.bodyweight).toEqual([])
    }
  })
})

describe('logWeighIn, said twice or from a server in another time zone', () => {
  it('stores an untimed weigh-in once, on an earlier day and today alike', () => {
    const S = profile()
    expect(logWeighIn(S, { weight: 80, date: '2026-12-01' }, { today: TODAY }).again).toBe(false)
    const again = logWeighIn(S, { weight: 80, date: '2026-12-01' }, { today: TODAY })
    expect(again).toMatchObject({ again: true, weighIn: { weight: 80, readings: 1 } })
    // Today, a minute later: the clock moved, the weigh-in is still the same one.
    logWeighIn(S, { weight: 81 }, { today: TODAY, clock: '07:00' })
    expect(logWeighIn(S, { weight: 81 }, { today: TODAY, clock: '07:01' })).toMatchObject({ again: true, weighIn: { time: '07:00', readings: 1 } })
    // Another weight without a time is a second reading of the day, which is how two are kept.
    expect(logWeighIn(S, { weight: 81.6 }, { today: TODAY, clock: '20:00' })).toMatchObject({ again: false, weighIn: { readings: 2 } })
    expect(S.bodyweight.map(b => [b.d, b.ins.length])).toEqual([['2026-12-01', 1], [TODAY, 2]])
  })
  it('does not take an imported reading for the same weigh-in', () => {
    const S = profile({ bodyweight: [{ d: TODAY, w: 80, t: 1, ins: [{ id: 'a', at: null, w: 80, t: 1, src: 'hc' }] }] })
    expect(logWeighIn(S, { weight: 80, date: TODAY }, { today: TODAY, exact: false })).toMatchObject({ again: false, weighIn: { readings: 2 } })
  })
  it('without the person\'s time zone guesses no time and takes their tomorrow, but no later day', () => {
    const S = profile()
    // The server says Sunday; in Tokyo it is already Monday morning.
    const r = logWeighIn(S, { weight: 80, date: '2026-12-07' }, { today: TODAY, clock: '22:10', exact: false })
    expect(r.weighIn).toMatchObject({ date: '2026-12-07', time: null })
    // No date and no zone: the server's Sunday is not known to be their day, so it is asked for.
    expect(logWeighIn(S, { weight: 80 }, { today: TODAY, clock: '22:10', exact: false }).problems[0].field).toBe('date')
    expect(logWeighIn(S, { weight: 80, date: TODAY }, { today: TODAY, clock: '22:10', exact: false }).weighIn).toMatchObject({ date: TODAY, time: null })
    expect(logWeighIn(S, { weight: 80, date: '2026-12-08' }, { today: TODAY, exact: false }).problems[0].field).toBe('date')
    // A time the caller passes is the person's own and is kept.
    expect(logWeighIn(S, { weight: 82, date: TODAY, time: '07:05' }, { today: TODAY, clock: '22:10', exact: false }).weighIn.time).toBe('07:05')
  })
})

describe('logWeighIn, two weights in the same minute', () => {
  it('keeps both: the clock\'s time is a guess at when, not the name of a reading', () => {
    const S = profile()
    expect(logWeighIn(S, { weight: 80 }, { today: TODAY, clock: '07:10' }).weighIn).toMatchObject({ time: '07:10', readings: 1 })
    expect(logWeighIn(S, { weight: 81 }, { today: TODAY, clock: '07:10' })).toMatchObject({ again: false, weighIn: { time: '07:11', weight: 81, readings: 2 } })
    expect(logWeighIn(S, { weight: 82 }, { today: TODAY, clock: '07:10' }).weighIn).toMatchObject({ time: '07:12', readings: 3 })
    expect(S.bodyweight[0].ins.map(r => [r.at, r.w])).toEqual([['07:10', 80], ['07:11', 81], ['07:12', 82]])
    // A time the caller names is that reading: saying it again with another weight corrects it.
    expect(logWeighIn(S, { weight: 80.5, time: '07:10' }, { today: TODAY, clock: '09:00' }).weighIn).toMatchObject({ weight: 80.5, readings: 3 })
  })
  it('stores no time at all when the last minute of the day is taken too', () => {
    const S = profile()
    logWeighIn(S, { weight: 80, time: '23:59' }, { today: TODAY })
    expect(logWeighIn(S, { weight: 81 }, { today: TODAY, clock: '23:59' }).weighIn).toMatchObject({ time: null, readings: 2 })
  })
})

describe('logWeighIn with replace', () => {
  it('corrects the one weigh-in of a day, keeping its time, so the day shows the new weight', () => {
    const S = profile()
    logWeighIn(S, { weight: 80, date: '2026-12-01' }, { today: TODAY })
    const r = logWeighIn(S, { weight: 81, date: '2026-12-01', replace: true }, { today: TODAY })
    expect(r).toMatchObject({ again: false, weighIn: { weight: 81, day_weight: 81, readings: 1 } })
    logWeighIn(S, { weight: 82, time: '07:00' }, { today: TODAY, clock: '09:00' })
    expect(logWeighIn(S, { weight: 82.5, replace: true }, { today: TODAY, clock: '09:30' }).weighIn).toMatchObject({ time: '07:00', weight: 82.5, readings: 1 })
  })
  it('adds when there is nothing to correct, and asks which one when there are several', () => {
    const S = profile()
    expect(logWeighIn(S, { weight: 80, replace: true }, { today: TODAY, clock: '07:00' }).weighIn.readings).toBe(1)
    logWeighIn(S, { weight: 81, time: '20:00' }, { today: TODAY })
    expect(logWeighIn(S, { weight: 79, replace: true }, { today: TODAY }).problems[0]).toMatchObject({ field: 'time', candidates: ['07:00', '20:00'] })
    expect(logWeighIn(S, { weight: 79, time: '12:00', replace: true }, { today: TODAY }).problems[0].field).toBe('time')
    expect(logWeighIn(S, { weight: 79, time: '20:00', replace: true }, { today: TODAY }).weighIn).toMatchObject({ weight: 79, readings: 2 })
    expect(logWeighIn(S, { weight: 79, replace: 'yes' }, { today: TODAY }).problems[0].field).toBe('replace')
    expect(S.bodyweight[0].ins.map(r => r.w).sort()).toEqual([79, 80])
  })
})

describe('logWeighIn with replace, where which reading is not certain', () => {
  const two = () => profile({ bodyweight: [{ d: TODAY, w: 81, t: 2, ins: [{ id: 'am', at: '07:00', w: 81, t: 1 }, { id: 'pm', at: '19:00', w: 80, t: 2 }] }] })
  it('asks for the time among several, even when one of them already has that weight', () => {
    const S = two()
    // "One of them was 80, not 81": the evening one is 80 already, the morning one is the mistake.
    expect(logWeighIn(S, { weight: 80, replace: true }, { today: TODAY }).problems[0]).toMatchObject({ field: 'time', candidates: ['07:00', '19:00'] })
    expect(logWeighIn(S, { weight: 80, time: '07:00', replace: true }, { today: TODAY })).toMatchObject({ again: false, corrected: 'am', weighIn: { weight: 80, readings: 2 } })
    // The same correction again stores nothing.
    expect(logWeighIn(S, { weight: 80, time: '07:00', replace: true }, { today: TODAY })).toMatchObject({ again: true, corrected: 'am' })
  })
  it('refuses a time two readings share, as the app\'s editor can leave them', () => {
    const S = profile({ bodyweight: [{ d: TODAY, w: 80, t: 2, ins: [{ id: 'a', at: '07:00', w: 80, t: 1 }, { id: 'b', at: '07:00', w: 82, t: 2 }] }] })
    const before = JSON.stringify(S)
    expect(logWeighIn(S, { weight: 81, time: '07:00', replace: true }, { today: TODAY }).problems[0].field).toBe('time')
    expect(JSON.stringify(S)).toBe(before)
  })
  it('does not turn a correction into a new weigh-in when its reading is gone', () => {
    const S = profile({ bodyweight: [{ d: TODAY, w: 81, t: 1, ins: [{ id: 'x', at: '07:00', w: 81, t: 1 }] }] })
    expect(logWeighIn(S, { weight: 80, replace: true }, { today: TODAY }).corrected).toBe('x')
    const gone = profile()
    expect(logWeighIn(gone, { weight: 80, replace: true }, { today: TODAY, correcting: 'x' }).problems[0].field).toBe('replace')
    expect(gone.bodyweight).toEqual([])
    // Moved to 09:00 on another device, with a new reading now at 08:00: the retry corrects the one
    // it set out for, not the one that took its time.
    const moved = profile({ bodyweight: [{ d: TODAY, w: 82, t: 3, ins: [{ id: 'b', at: '08:00', w: 82, t: 3 }, { id: 'a', at: '09:00', w: 81, t: 1 }] }] })
    expect(logWeighIn(moved, { weight: 80, time: '08:00', replace: true }, { today: TODAY, correcting: 'a' })).toMatchObject({ corrected: 'a', weighIn: { time: '09:00', weight: 80 } })
    expect(moved.bodyweight[0].ins.map(r => [r.id, r.w]).sort()).toEqual([['a', 80], ['b', 82]])
    // Moved onto a minute another reading holds, which comes first in the day: only the one chosen changes.
    const shared = profile({ bodyweight: [{ d: TODAY, w: 82, t: 3, ins: [{ id: 'b', at: '09:00', w: 82, t: 3 }, { id: 'a', at: '09:00', w: 81, t: 1 }] }] })
    expect(logWeighIn(shared, { weight: 80, time: '08:00', replace: true }, { today: TODAY, correcting: 'a', now: 10 })).toMatchObject({ corrected: 'a', weighIn: { time: '09:00', weight: 80, readings: 2 } })
    expect(shared.bodyweight[0].ins.map(r => [r.id, r.w]).sort()).toEqual([['a', 80], ['b', 82]])
    // With nothing to correct on the first read, a replace is an ordinary weigh-in.
    expect(logWeighIn(profile(), { weight: 80, replace: true }, { today: TODAY })).toMatchObject({ again: false, corrected: null })
  })
})

describe('setWeightGoal', () => {
  it('sets, converts and clears the goal, and says what it was', () => {
    const S = profile({ targetW: 85 })
    expect(setWeightGoal(S, { weight: 78 })).toEqual({ goal: 78, unit: 'kg', was: 85 })
    expect(S.targetW).toBe(78)
    expect(setWeightGoal(S, { weight: 165, unit: 'lb' }).goal).toBe(74.8)
    expect(setWeightGoal(S, { clear: true })).toEqual({ goal: null, unit: 'kg', was: 74.8 })
    expect(S.targetW).toBeNull()
  })
  it('refuses a goal that is no body weight, or both at once', () => {
    const S = profile({ targetW: 85 })
    for (const input of [{ weight: 2 }, { weight: 1000 }, {}, { weight: 'x' }, { clear: true, weight: 80 }]) expect(setWeightGoal(S, input).problems, JSON.stringify(input)).toBeTruthy()
    expect(S.targetW).toBe(85)
  })
})

describe('setProgression', () => {
  it('sets a rule on the routine, which its rep exercises then follow', () => {
    const S = profile()
    const r = setProgression(S, 'r1', { rule: 'double' })
    expect(r.routine).toMatchObject({ id: 'r1', rule: 'double' })
    expect(policyFor(S.routines[0].ex[0], S.routines[0], 'reps', profileRule(S))).toBe('double')
    expect(r.exercises[0]).toMatchObject({ exercise_id: REP.id, rule: 'double', set_on: 'routine' })
    // The hold keeps its own kind's rule: a rep rule never drives it.
    expect(r.exercises[1]).toMatchObject({ exercise_id: HOLD.id, mode: 'time', rule: 'off' })
  })
  it('sets a rule on one exercise, and default takes it away again', () => {
    const S = profile()
    setProgression(S, 'r1', { rule: 'double' })
    expect(setProgression(S, 'r1', { rule: 'greyskull', exercise_id: REP.id }).exercises[0]).toMatchObject({ rule: 'greyskull', set_on: 'exercise' })
    expect(S.routines[0].ex[0].prog).toBe('greyskull')
    expect(setProgression(S, 'r1', { rule: 'default', exercise_id: REP.id }).exercises[0]).toMatchObject({ rule: 'double', set_on: 'routine' })
    expect('prog' in S.routines[0].ex[0]).toBe(false)
    expect(setProgression(S, 'r1', { rule: 'default' }).exercises[0]).toMatchObject({ rule: 'linear', set_on: 'profile default' })
    // A stored null, not a missing key: the server puts back a key an unstamped write left out.
    expect(S.routines[0].prog).toBeNull()
  })
  it('lets a hold take the time rule and refuses a rep rule on it', () => {
    const S = profile()
    expect(setProgression(S, 'r1', { rule: 'time', exercise_id: HOLD.id }).exercises[1]).toMatchObject({ rule: 'time', set_on: 'exercise' })
    expect(setProgression(S, 'r1', { rule: 'linear', exercise_id: HOLD.id }).problems[0].field).toBe('rule')
    expect(S.routines[0].ex[1].prog).toBe('time')
  })
  it('changes one slot of an exercise that is in the routine twice, and never both', () => {
    // Heavy bench, then back-off bench with progression off.
    const S = profile({ routines: [{ id: 'r1', name: 'Push', ex: [{ ...REP, prog: 'linear' }, { ...HOLD }, { ...REP, reps: 12, prog: 'off' }] }] })
    const before = JSON.stringify(S)
    expect(setProgression(S, 'r1', { rule: 'double', exercise_id: REP.id }).problems[0]).toMatchObject({ field: 'position', candidates: [1, 3] })
    expect(JSON.stringify(S)).toBe(before)
    const r = setProgression(S, 'r1', { rule: 'double', exercise_id: REP.id, position: 1 })
    expect(r.exercises.map(e => [e.position, e.rule])).toEqual([[1, 'double'], [2, 'off'], [3, 'off']])
    expect(S.routines[0].ex.map(x => x.prog)).toEqual(['double', undefined, 'off'])
    // By position alone, and a position that no longer holds the exercise named.
    expect(setProgression(S, 'r1', { rule: 'greyskull', position: 3 }).exercises[2]).toMatchObject({ position: 3, rule: 'greyskull' })
    expect(setProgression(S, 'r1', { rule: 'linear', exercise_id: REP.id, position: 2 }).problems[0].field).toBe('position')
    for (const position of [0, 4, 1.5]) expect(setProgression(S, 'r1', { rule: 'linear', position }).problems[0].field).toBe('position')
    expect(S.routines[0].ex.map(x => x.prog)).toEqual(['double', undefined, 'greyskull'])
  })
  it('refuses an unknown routine, exercise or rule, and a time rule for a whole routine', () => {
    const S = profile()
    const before = JSON.stringify(S)
    expect(setProgression(S, 'nope', { rule: 'linear' }).problems[0].field).toBe('routine_id')
    expect(setProgression(S, 'r1', { rule: 'linear', exercise_id: 'nope' }).problems[0]).toMatchObject({ field: 'exercise_id', candidates: [REP.id, HOLD.id] })
    expect(setProgression(S, 'r1', { rule: 'faster' }).problems[0].field).toBe('rule')
    expect(setProgression(S, 'r1', {}).problems[0].field).toBe('rule')
    expect(setProgression(S, 'r1', { rule: 'time' }).problems[0].field).toBe('rule')
    expect(JSON.stringify(S)).toBe(before)
    expect(PROGRESSION_RULES).toContain('default')
  })
})

describe('createProgramme', () => {
  it('saves a programme of plain weeks over the plan the profile trains by', () => {
    const S = profile()
    const r = createProgramme(S, { name: ' Winter block ', weeks: 6 }, { today: TODAY, now: 5 })
    expect(r.started).toBe(false)
    expect(r.programme).toMatchObject({ name: 'Winter block', days: { 1: ['r1'], 4: ['r2'] } })
    expect(r.programme.weeks).toHaveLength(6)
    expect(programmesOf(S)).toHaveLength(1)
    expect(S.programme).toBeUndefined()
  })
  it('keeps week targets, per exercise or for one routine only, and starts it when asked', () => {
    const S = profile()
    const r = createProgramme(S, {
      name: 'Peak', start: true,
      weeks: [
        { targets: [{ exercise_id: REP.id, pct_1rm: 70 }, { exercise_id: 'barbell-row', routine_id: 'r2', rpe: 7 }] },
        { rpe: 8, targets: [{ exercise_id: REP.id, pct_1rm: 80, rpe: 8.5 }] },
        { deload: true },
      ],
    }, { today: TODAY, now: 5 })
    expect(r.problems).toBeUndefined()
    expect(r.programme.weeks).toEqual([
      { t: { [REP.id]: { pct: 70 }, ['r2:barbell-row']: { rpe: 7 } } },
      { rpe: 8, t: { [REP.id]: { pct: 80, rpe: 8.5 } } },
      { deload: true },
    ])
    expect(r.started).toBe(true)
    expect(programmeStatus(S, TODAY)).toMatchObject({ week: 1, weeks: 3 })
  })
  it('refuses what a programme cannot hold, and saves nothing', () => {
    const cases = [
      [{ name: '', weeks: 4 }, 'name'],
      [{ name: 'x'.repeat(81), weeks: 4 }, 'name'],
      [{ name: 'A', weeks: 0 }, 'weeks'], [{ name: 'A', weeks: 17 }, 'weeks'], [{ name: 'A', weeks: 2.5 }, 'weeks'], [{ name: 'A' }, 'weeks'], [{ name: 'A', weeks: [] }, 'weeks'],
      [{ name: 'A', weeks: [{ rpe: 3 }] }, 'weeks[0].rpe'],
      [{ name: 'A', weeks: [{ targets: [{ exercise_id: 'not-planned', pct_1rm: 70 }] }] }, 'weeks[0].targets[0].exercise_id'],
      [{ name: 'A', weeks: [{ targets: [{ exercise_id: REP.id, routine_id: 'r2', pct_1rm: 70 }] }] }, 'weeks[0].targets[0].exercise_id'],
      [{ name: 'A', weeks: [{ targets: [{ exercise_id: REP.id, routine_id: 'nope', pct_1rm: 70 }] }] }, 'weeks[0].targets[0].routine_id'],
      [{ name: 'A', weeks: [{ targets: [{ exercise_id: REP.id, pct_1rm: 500 }] }] }, 'weeks[0].targets[0].pct_1rm'],
      [{ name: 'A', weeks: [{ targets: [{ exercise_id: REP.id, rpe: 2 }] }] }, 'weeks[0].targets[0].rpe'],
      [{ name: 'A', weeks: [{ targets: [{ exercise_id: REP.id }] }] }, 'weeks[0].targets[0]'],
      [{ name: 'A', weeks: 4, start: 'yes' }, 'start'],
    ]
    for (const [input, field] of cases) {
      const S = profile()
      const r = createProgramme(S, input, { today: TODAY })
      expect(r.problems?.map(p => p.field), JSON.stringify(input)).toContain(field)
      expect(S.programmes).toBeUndefined()
      expect(S.programme).toBeUndefined()
    }
  })
  it('starts on the date given, the person\'s own, and not on a later day', () => {
    const S = profile()
    const r = createProgramme(S, { name: 'A', weeks: 4, start: true, start_date: '2026-12-07' }, { today: TODAY, exact: false })
    expect(r).toMatchObject({ started: true, startedOn: '2026-12-07' })
    expect(S.programme.startedOn).toBe('2026-12-07')
    expect(programmeStatus(S, '2026-12-07')).toMatchObject({ week: 1 })
    for (const [input, opts] of [
      [{ start: true, start_date: '2026-12-08' }, { exact: false }],
      [{ start: true, start_date: '2026-12-07' }, { exact: true }],
      [{ start: true, start_date: 'monday' }, {}],
      [{ start_date: '2026-12-01' }, {}],
    ]) {
      const T = profile()
      expect(createProgramme(T, { name: 'A', weeks: 4, ...input }, { today: TODAY, ...opts }).problems?.[0]?.field, JSON.stringify(input)).toBe('start_date')
      expect(T.programmes).toBeUndefined()
    }
    expect(createProgramme(profile(), { name: 'A', weeks: 4, start: true }, { today: TODAY })).toMatchObject({ started: true, startedOn: TODAY })
  })
  it('asks for the date of a start when the person\'s zone is not known, and leaves pins alone', () => {
    // A UTC server on Sunday; in Tokyo it is Monday. Starting "now" on the server's Sunday would
    // clear a Sunday pin that a Monday start keeps.
    const S = profile({ dayPlan: { [TODAY]: ['r2'] } })
    const before = JSON.stringify(S)
    expect(createProgramme(S, { name: 'A', weeks: 4, start: true }, { today: TODAY, exact: false }).problems[0].field).toBe('start_date')
    expect(JSON.stringify(S)).toBe(before)
    expect(createProgramme(S, { name: 'A', weeks: 4 }, { today: TODAY, exact: false })).toMatchObject({ started: false })
  })
  it('is never backdated: starting clears what the plan in force pinned from that day on', () => {
    for (const [start_date, opts, ok] of [
      ['2026-12-05', { exact: false }, true],    // the person may be a zone behind the server
      ['2026-12-04', { exact: false }, false],
      ['2026-12-05', { exact: true }, false],
      ['2026-11-23', { exact: true }, false],
    ]) {
      const S = profile({ dayPlan: { '2026-12-02': ['r2'] } })
      const r = createProgramme(S, { name: 'A', weeks: 4, start: true, start_date }, { today: TODAY, ...opts })
      if (ok) expect(r).toMatchObject({ started: true, startedOn: start_date })
      else { expect(r.problems?.[0]?.field, start_date).toBe('start_date'); expect(S.programmes).toBeUndefined() }
      expect(S.dayPlan['2026-12-02']).toEqual(['r2'])
    }
  })
  it('refuses a profile with nothing planned, and one that is full', () => {
    expect(createProgramme(profile({ week: {} }), { name: 'A', weeks: 4 }, { today: TODAY }).problems[0].field).toBe('plan')
    const S = profile()
    for (let i = 0; i < 32; i++) expect(createProgramme(S, { name: 'P' + i, weeks: 1 }, { today: TODAY, now: i }).problems).toBeUndefined()
    expect(createProgramme(S, { name: 'one more', weeks: 1 }, { today: TODAY }).problems[0].field).toBe('programme')
    expect(programmesOf(S)).toHaveLength(32)
  })
  it('moves on by the calendar unless asked to move on by sessions done (R7)', () => {
    const S = profile()
    expect(createProgramme(S, { name: 'Cal', weeks: 2 }, { today: TODAY }).programme.advance).toBeUndefined()
    const r = createProgramme(S, { name: 'Count', weeks: 2, advance: 'sessions', start: true }, { today: TODAY, now: 7 })
    expect(r.programme.advance).toBe('sessions')
    expect(S.programme.from).toEqual({ week: 1, n: 0, d: TODAY, ts: 7 })
    expect(createProgramme(S, { name: 'Same', weeks: 2, advance: 'calendar' }, { today: TODAY }).programme.advance).toBeUndefined()
    const before = JSON.stringify(S)
    expect(createProgramme(S, { name: 'Bad', weeks: 2, advance: 'moon' }, { today: TODAY }).problems[0].field).toBe('advance')
    expect(JSON.stringify(S)).toBe(before)
  })
  it('moves on by each scheduled routine when asked (B10)', () => {
    const S = profile()
    const r = createProgramme(S, { name: 'Each', weeks: 2, advance: 'sessions_each', start: true }, { today: TODAY, now: 9 })
    expect(r.programme.advance).toBe('sessions_each')
    expect(S.programme.from).toEqual({ week: 1, n: 0, r: {}, d: TODAY, ts: 9 })
    expect(createProgramme(S, { name: 'Bad', weeks: 2, advance: 'moon' }, { today: TODAY }).problems[0].field).toBe('advance')
  })
  it('never sets a prototype through a target key', () => {
    const S = profile({ routines: [{ id: 'r1', name: 'Push', ex: [{ id: '__proto__', sets: 3, reps: 8 }] }], week: { 1: ['r1'] } })
    const r = createProgramme(S, { name: 'A', weeks: [{ targets: [{ exercise_id: '__proto__', pct_1rm: 70 }] }] }, { today: TODAY })
    expect(({}).pct).toBeUndefined()
    expect(Object.getPrototypeOf(r.programme?.weeks?.[0]?.t ?? {})).toBe(Object.prototype)
  })
})
