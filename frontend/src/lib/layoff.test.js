import { describe, it, expect } from 'vitest'
import { layoffGapOf, layoffFactor, daysBetween, LAYOFF_GAP_DEFAULT, LAYOFF_GAP_MIN, LAYOFF_GAP_MAX } from './layoff.js'
import { nextPrescription, readSession } from './progression.js'
import { buildSessionEntries } from './session-start.js'
import { isWarmupRow } from './workout-model.js'
import { entryAs } from './dumbbells.js'
import { EXDB, isAssisted } from './exercises.js'

describe('layoffGapOf', () => {
  it('is off when the option is absent or not an object', () => {
    expect(layoffGapOf({})).toBe(null)
    expect(layoffGapOf(null)).toBe(null)
    expect(layoffGapOf({ layoff: true })).toBe(null)
    expect(layoffGapOf({ layoff: null })).toBe(null)
  })
  it('reads the gap, with the default when it is missing or not a number', () => {
    expect(layoffGapOf({ layoff: { gapDays: 14 } })).toBe(14)
    expect(layoffGapOf({ layoff: {} })).toBe(LAYOFF_GAP_DEFAULT)
    expect(layoffGapOf({ layoff: { gapDays: 'x' } })).toBe(LAYOFF_GAP_DEFAULT)
  })
  it('keeps the gap inside its range', () => {
    expect(layoffGapOf({ layoff: { gapDays: 1 } })).toBe(LAYOFF_GAP_MIN)
    expect(layoffGapOf({ layoff: { gapDays: 999 } })).toBe(LAYOFF_GAP_MAX)
    expect(layoffGapOf({ layoff: { gapDays: 12.6 } })).toBe(13)
  })
})

describe('daysBetween', () => {
  it('counts calendar days, across months and a DST change', () => {
    expect(daysBetween('2026-01-01', '2026-01-11')).toBe(10)
    expect(daysBetween('2026-02-25', '2026-03-05')).toBe(8)
    expect(daysBetween('2026-03-20', '2026-04-10')).toBe(21)
    expect(daysBetween('2026-10-20', '2026-11-03')).toBe(14)
  })
  it('is null for a date it cannot read', () => {
    expect(daysBetween(undefined, '2026-01-01')).toBe(null)
    expect(daysBetween('2026-01-01', 'soon')).toBe(null)
  })
})

describe('layoffFactor (gap of 10 days)', () => {
  it.each([[0, 1], [10, 1], [11, 0.95], [20, 0.95], [21, 0.9], [40, 0.9], [41, 0.8], [400, 0.8]])('%i days gives %f', (days, f) => {
    expect(layoffFactor(days, 10)).toBe(f)
  })
  it('scales with the gap', () => {
    expect(layoffFactor(14, 14)).toBe(1)
    expect(layoffFactor(15, 14)).toBe(0.95)
    expect(layoffFactor(57, 14)).toBe(0.8)
  })
  it('never reduces for a negative or unknown gap', () => {
    expect(layoffFactor(-5, 10)).toBe(1)
    expect(layoffFactor(null, 10)).toBe(1)
  })
})

// A plainly loaded barbell lift, the way progression.test.js picks one.
const LIFT = EXDB.find(e => e.eq === 'barbell' && e.bp !== 'cardio' && !isAssisted(e.id)).id
const DB = EXDB.find(e => e.eq === 'dumbbell' && e.bp !== 'cardio').id
const BW = EXDB.find(e => e.eq === 'body weight' && e.bp !== 'cardio' && !isAssisted(e.id)).id

const state = (id, w, d, extra = {}) => ({
  unit: 'kg',
  workouts: [{ d, entries: [{ id, target: { sets: 3, reps: 5, weight: w }, sets: [5, 5, 5].map(r => ({ w, r, done: true })) }] }],
  ...extra
})
const cfg = (id, extra = {}) => ({ id, sets: 3, reps: 5, weight: 100, prog: 'linear', ...extra })

describe('nextPrescription with a layoff', () => {
  it('is unchanged when the option is absent, whatever the gap', () => {
    const S = state(LIFT, 100, '2026-01-01')
    const a = nextPrescription(S, cfg(LIFT), null, { today: '2026-06-01' })
    const b = nextPrescription(S, cfg(LIFT), null)
    expect(a).toEqual(b)
    expect(a.kind).toBe('up')
    expect(a.layoff).toBeUndefined()
  })

  it('is unchanged inside the gap', () => {
    const S = state(LIFT, 100, '2026-01-01')
    const p = nextPrescription(S, cfg(LIFT, { layoff: { gapDays: 10 } }), null, { today: '2026-01-11' })
    expect(p.kind).toBe('up')
    expect(p.weight).toBe(102.5)
    expect(p.layoff).toBeUndefined()
  })

  it('takes the weight from the last session, scaled and snapped, and holds instead of raising', () => {
    const S = state(LIFT, 100, '2026-01-01')
    const p = nextPrescription(S, cfg(LIFT, { layoff: { gapDays: 10 } }), null, { today: '2026-01-22' })
    expect(p.kind).toBe('hold')
    expect(p.weight).toBe(90)
    expect(p.layoff).toEqual({ days: 21, factor: 0.9 })
    expect(p.why[0]).toBe('{0} days since you last did this, so {1}% of last time: {2} {3}.')
    expect(p.why.slice(1)).toEqual([21, 90, 90, 'kg'])
  })

  it('snaps to the exercise increment', () => {
    const S = state(LIFT, 62.5, '2026-01-01')
    const p = nextPrescription(S, cfg(LIFT, { layoff: { gapDays: 10 } }), null, { today: '2026-01-15' })
    // 62.5 × 0.95 = 59.375, on a 2.5 kg grid 60
    expect(p.weight).toBe(60)
  })

  it('leaves a deload that is already lighter alone', () => {
    // Greyskull deloads on the first miss: 100 → 90 already, and 95% of 100 would be heavier.
    const S = { unit: 'kg', workouts: [{ d: '2026-01-01', entries: [{ id: LIFT, target: { sets: 3, reps: 5, weight: 100 }, sets: [5, 5, 3].map(r => ({ w: 100, r, done: true })) }] }] }
    const p = nextPrescription(S, cfg(LIFT, { prog: 'greyskull', layoff: { gapDays: 10 } }), null, { today: '2026-01-15' })
    expect(p.kind).toBe('deload')
    expect(p.layoff).toBeUndefined()
    expect(p.weight).toBeLessThanOrEqual(95)
  })

  it('does not go below the empty bar', () => {
    // 80% of 22.5 is 18, under the 20 kg bar: the bar it is.
    const S = state(LIFT, 22.5, '2026-01-01')
    const p = nextPrescription(S, cfg(LIFT, { weight: 22.5, layoff: { gapDays: 10 } }), null, { today: '2026-03-01' })
    expect(p.weight).toBe(20)
  })

  it('walks the owned dumbbells instead of the grid', () => {
    const S = state(DB, 20, '2026-01-01', { dumbbells: { kg: { weights: [10, 12, 16, 18, 20, 24] } } })
    const p = nextPrescription(S, cfg(DB, { weight: 20, layoff: { gapDays: 10 } }), null, { today: '2026-02-20' })
    // 80% of 20 is 16
    expect(p.weight).toBe(16)
  })

  it('leaves bodyweight work and timed holds untouched', () => {
    const S = { unit: 'kg', workouts: [{ d: '2026-01-01', entries: [{ id: BW, target: { sets: 3, reps: 10 }, sets: [10, 10, 10].map(r => ({ w: 0, r, done: true })) }] }] }
    const c = { id: BW, sets: 3, reps: 10, weight: 0, prog: 'linear', layoff: { gapDays: 10 } }
    expect(nextPrescription(S, c, null, { today: '2026-06-01' })).toEqual(nextPrescription(S, { ...c, layoff: undefined }, null, { today: '2026-06-01' }))
  })

  it('reads today from the workout in progress when no day is given', () => {
    const S = state(LIFT, 100, '2026-01-01', { active: { d: '2026-01-22' } })
    expect(nextPrescription(S, cfg(LIFT, { layoff: { gapDays: 10 } }), null).weight).toBe(90)
  })
})

// A break is time away from the lift, not from one routine's copy of it (review on #210): with
// history kept per routine (the default), a press trained yesterday in another routine is no
// layoff for this one, while the routine's own last session still sets the weight.
describe('a layoff is measured across routines', () => {
  const two = (lastHere, lastElsewhere, extra = {}) => ({
    unit: 'kg',
    workouts: [
      { d: lastHere, routineIds: ['rA'], entries: [{ id: LIFT, target: { sets: 3, reps: 5, weight: 100 }, sets: [5, 5, 5].map(r => ({ w: 100, r, done: true })) }] },
      ...(lastElsewhere ? [{ d: lastElsewhere, routineIds: ['rB'], entries: [{ id: LIFT, target: { sets: 3, reps: 5, weight: 80 }, sets: [5, 5, 5].map(r => ({ w: 80, r, done: true })) }] }] : [])
    ],
    ...extra
  })
  const c = cfg(LIFT, { layoff: { gapDays: 10 } })

  it('no reduction when another routine trained the lift inside the gap', () => {
    const p = nextPrescription(two('2026-01-01', '2026-01-30'), c, { id: 'rA' }, { today: '2026-01-31' })
    expect(p.layoff).toBeUndefined()
    expect(p.weight).toBe(102.5)
  })

  it('still reduces from the routine\'s own weight when nothing trained it inside the gap', () => {
    const p = nextPrescription(two('2026-01-01', '2026-01-05'), c, { id: 'rA' }, { today: '2026-01-31' })
    expect(p.layoff).toEqual({ days: 26, factor: 0.9 })
    expect(p.weight).toBe(90)
  })

  it('a warm-up alone elsewhere does not count as training it', () => {
    const S = two('2026-01-01', null)
    S.workouts.push({ d: '2026-01-30', routineIds: ['rB'], entries: [{ id: LIFT, sets: [{ w: 40, r: 5, done: true, warmup: true }] }] })
    const p = nextPrescription(S, c, { id: 'rA' }, { today: '2026-01-31' })
    expect(p.layoff?.days).toBe(30)
  })
})

// A session kept out of progression ("Don't count for progression", whole workout or one exercise)
// is not the baseline, so it does not end the break either (review on #210): otherwise a light
// excluded session would cancel the reduction while the old weight stays the starting point.
describe('excluded sessions do not end a break', () => {
  const S = excl => ({
    unit: 'kg',
    workouts: [
      { d: '2026-01-01', entries: [{ id: LIFT, target: { sets: 3, reps: 5, weight: 100 }, sets: [5, 5, 5].map(r => ({ w: 100, r, done: true })) }] },
      { d: '2026-01-30', ...(excl === 'workout' ? { excludeFromProgression: true } : {}), entries: [{ id: LIFT, ...(excl === 'entry' ? { noProg: true } : {}), sets: [5, 5, 5].map(r => ({ w: 40, r, done: true })) }] }
    ]
  })
  it.each(['workout', 'entry'])('excluded as a %s', excl => {
    const p = nextPrescription(S(excl), cfg(LIFT, { layoff: { gapDays: 10 } }), null, { today: '2026-01-31' })
    expect(p.layoff).toEqual({ days: 30, factor: 0.9 })
    expect(p.weight).toBe(90)
  })
})

describe('layoff snaps to owned plates when a plate inventory is saved', () => {
  const SLED = EXDB.find(e => e.eq === 'sled machine').id
  const routineFor = (id, extra = {}) => ({ id: 'r', prog: 'linear', ex: [cfg(id, { layoff: { gapDays: 10 }, ...extra })] })

  it('opens barbell work rows on a load the sparse plate inventory can make', () => {
    // 20 kg bar + 10 kg pairs only -> loadable weights are 20, 40, 60...
    const S = state(LIFT, 60, '2026-01-01', { plates: { kg: { 10: 2, _ts: 1 } } })
    const r = routineFor(LIFT, { weight: 60 })
    const entry = buildSessionEntries(S, r, { day: '2026-01-15' })[0]
    expect(entry.plan.kind).toBe('hold')
    expect(entry.plan.weight).toBe(40)
    expect(entry.sets.filter(s => !isWarmupRow(s)).map(s => s.w)).toEqual([40, 40, 40])
  })

  it('picks the nearest lighter loadable plate weight (matching increment rounding)', () => {
    // 20 kg bar + {20:1, 10:1, 5:1, 2.5:1, 1.25:1}: 62.5 * 0.95 = 59.375 -> 60 kg (not 57.5)
    const S = state(LIFT, 62.5, '2026-01-01', { plates: { kg: { 20: 1, 10: 1, 5: 1, 2.5: 1, 1.25: 1, _ts: 1 } } })
    const p = nextPrescription(S, cfg(LIFT, { weight: 62.5, layoff: { gapDays: 10 } }), null, { today: '2026-01-15' })
    expect(p.weight).toBe(60)
  })

  it('handles single-stack plate-loaded equipment and holds when no lighter positive plate load exists', () => {
    const S = state(SLED, 40, '2026-01-01', { plates: { kg: { 10: 2, _ts: 1 } }, barWeights: { [SLED]: 0 } })
    // 40 * 0.8 = 32 -> nearest loadable < 40 with 10 kg plates (single stack uses pairs) is 30
    const p = nextPrescription(S, cfg(SLED, { weight: 40, layoff: { gapDays: 10 } }), null, { today: '2026-03-01' })
    expect(p.weight).toBe(30)

    // With 10 kg already on a 0-base sled and only 10 kg plates, nothing positive is lighter -> holds at 10
    const atMin = state(SLED, 10, '2026-01-01', { plates: { kg: { 10: 1, _ts: 1 } }, barWeights: { [SLED]: 0 } })
    const pMin = nextPrescription(atMin, cfg(SLED, { weight: 10, layoff: { gapDays: 10 } }), null, { today: '2026-03-01' })
    expect(pMin.kind).toBe('hold')
    expect(pMin.weight).toBe(10)
  })
})

describe('layoff back-off sets respect the bar floor', () => {
  it('never drops back-off sets below the bar and judges the reduced session consistently', () => {
    const c = cfg(LIFT, { weight: 25, inc: 2.5, backoff: true, layoff: { gapDays: 10 } })
    const r = { id: 'r', prog: 'linear', ex: [c] }
    const S = {
      unit: 'kg',
      workouts: [{
        d: '2026-01-01',
        routineIds: ['r'],
        entries: [{ id: LIFT, target: { ...c, backoffStep: 2.5, backoffFloor: 20 }, sets: [25, 22.5, 20].map(w => ({ w, r: 5, done: true })) }]
      }]
    }
    // 45 days away -> 80% of 25 = 20 (the bare bar): all back-off sets stay at 20, not 17.5/15.
    const entry = buildSessionEntries(S, r, { day: '2026-02-15' })[0]
    expect(entry.sets.filter(s => !isWarmupRow(s)).map(s => s.w)).toEqual([20, 20, 20])
    expect(entry.target.backoffFloor).toBe(20)
    expect(readSession({ ...entry, sets: entry.sets.map(s => ({ ...s, done: true })) }).ok).toBe(true)
    expect(readSession({ ...entry, sets: [20, 17.5, 15].map(w => ({ w, r: 5, done: true })) }).ok).toBe(false)

    // 25 days away -> 90% of 25 = 22.5: [22.5, 20, 20]
    const entry2 = buildSessionEntries(S, r, { day: '2026-01-26' })[0]
    expect(entry2.sets.filter(s => !isWarmupRow(s)).map(s => s.w)).toEqual([22.5, 20, 20])
  })

  it('snaps layoff back-off sets to the saved plate inventory and grades consistently', () => {
    const c = cfg(LIFT, { weight: 60, inc: 2.5, backoff: true, layoff: { gapDays: 10 } })
    const r = { id: 'r', prog: 'linear', ex: [c] }
    const S = {
      unit: 'kg',
      plates: { kg: { 10: 2, _ts: 1 } },
      workouts: [{
        d: '2026-01-01',
        routineIds: ['r'],
        entries: [{ id: LIFT, target: { ...c, backoffStep: 2.5, backoffFloor: 20 }, sets: [60, 57.5, 55].map(w => ({ w, r: 5, done: true })) }]
      }]
    }
    const entry = buildSessionEntries(S, r, { day: '2026-01-15' })[0]
    expect(entry.sets.filter(s => !isWarmupRow(s)).map(s => s.w)).toEqual([40, 20, 20])
    expect(entry.target.backoffWeights).toEqual([40, 20, 20])
    expect(readSession({ ...entry, sets: entry.sets.map(s => ({ ...s, done: true })) }).ok).toBe(true)
    expect(readSession({ ...entry, sets: [40, 15, 15].map(w => ({ w, r: 5, done: true })) }).ok).toBe(false)
  })

  it('uses the smallest reachable plate load even when it is below the progression step', () => {
    const sled = EXDB.find(e => e.eq === 'sled machine').id
    const c = cfg(sled, { weight: 4, inc: 2.5, backoff: true, layoff: { gapDays: 10 } })
    const r = { id: 'r', prog: 'linear', ex: [c] }
    const S = {
      unit: 'kg',
      plates: { kg: { 1: 2, _ts: 1 } },
      barWeights: { [sled]: 0 },
      workouts: [{
        d: '2026-01-01',
        routineIds: ['r'],
        entries: [{ id: sled, target: { ...c, backoffStep: 2.5, backoffWeights: [4, 1, 1] }, sets: [4, 1, 1].map(w => ({ w, r: 5, done: true })) }]
      }]
    }
    const entry = buildSessionEntries(S, r, { day: '2026-02-15' })[0]
    expect(entry.sets.filter(s => !isWarmupRow(s)).map(s => s.w)).toEqual([3, 1, 1])
    expect(entry.target.backoffWeights).toEqual([3, 1, 1])
    expect(readSession({ ...entry, sets: entry.sets.map(s => ({ ...s, done: true })) }).ok).toBe(true)
  })

  it('keeps snapped back-off grading consistent across dumbbell Both -> Each conversion', () => {
    const c = cfg(DB, { weight: 40, inc: 5, backoff: true, layoff: { gapDays: 10 } })
    const entry = {
      id: DB,
      target: { ...c, dbLoad: 'total', backoffStep: 5, backoffWeights: [40, 20, 20] },
      sets: [40, 20, 20].map(w => ({ w, r: 5, done: true }))
    }
    expect(readSession(entry).ok).toBe(true)
    const each = entryAs(entry, 'each')
    expect(each.target.backoffWeights).toEqual([20, 10, 10])
    expect(readSession(each).ok).toBe(true)
    const missed = { ...each, sets: [20, 5, 10].map(w => ({ w, r: 5, done: true })) }
    expect(readSession(missed).ok).toBe(false)
  })
})
