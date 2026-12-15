// "Add time, then weight" (timeDouble): rep double progression on seconds. A loaded hold climbs
// its seconds range (secMin..sec) at one weight; the top in every set raises the weight and starts
// the range again at the bottom. Short holds repeat their goal, a run of them deloads the weight
// and keeps the seconds, and an unloaded hold keeps the plain timed rule.
import { describe, it, expect } from 'vitest'
import {
  nextPrescription, readSession, stallCount, plannedOf, planChanged, policyFor,
  normalizeSecRange, defaultIncrement, DELOAD_AFTER, POLICIES, POLICIES_FOR, POLICY_NAME, POLICY_DESC
} from './progression.ts'
import { setsRepsOf } from './history.ts'
import { EXDB, isAssisted } from './exercises.ts'

// A plainly loaded timed hold: more weight is harder, no assistance machine.
const LIFT = EXDB.find(e => e.bp !== 'cardio' && !['body weight', 'band', 'resistance band'].includes(e.eq) && !isAssisted(e.id)).id
const STEP = defaultIncrement(LIFT, 'kg')
const BELL = '0294'      // dumbbell biceps curl: owned bells apply (see dumbbells.test.js)

// One logged session of a timed range: `rows` are [seconds, weight] per set, `goal` the seconds the
// session was held to, `w` the weight it was built at (the plan's, when the rows open there).
const sess = (i, { goal, rows, w = 20, id = LIFT, side = false, sets = rows.length, target = {} }) => ({
  d: `2026-05-${String(i + 1).padStart(2, '0')}`,
  entries: [{
    id,
    target: { mode: 'time', sets, sec: goal, weight: w, ...(side ? { side: true } : {}), ...target },
    sets: rows.map(([sec, wt = w]) => ({ sec, w: wt, done: true }))
  }]
})
const hist = (...sessions) => ({ unit: 'kg', workouts: sessions.map((s, i) => sess(i, s)) })
const cfg = { id: LIFT, mode: 'time', sets: 2, sec: 40, secMin: 30, weight: 20, prog: 'timeDouble' }

describe('timeDouble is a timed policy with its own range', () => {
  it('is offered for timed exercises and only there', () => {
    expect(POLICIES).toContain('timeDouble')
    expect(POLICIES_FOR.time).toEqual(['off', 'time', 'timeDouble'])
    expect(POLICIES_FOR.reps).not.toContain('timeDouble')
    expect(POLICY_NAME.timeDouble).toBe('Add time, then weight')
    expect(POLICY_DESC.timeDouble).toMatch(/weight goes up/)
    expect(policyFor({ id: LIFT, mode: 'time', prog: 'timeDouble' }, null, 'time')).toBe('timeDouble')
    expect(policyFor({ id: LIFT, mode: 'reps', prog: 'timeDouble' }, null, 'reps')).toBe('off')
  })

  it('reads a range: the bottom defaults two steps under the top, and a bottom at the top moves the top up', () => {
    expect(normalizeSecRange(40, 30, 5)).toEqual({ sec: 40, secMin: 30 })
    expect(normalizeSecRange(45, undefined, 5)).toEqual({ sec: 45, secMin: 35 })
    expect(normalizeSecRange(30, 30, 5)).toEqual({ sec: 35, secMin: 30 })
    expect(normalizeSecRange(30, 50, 5)).toEqual({ sec: 55, secMin: 50 })
  })

  it('keeps the range in the plan, so editing it restarts progression like editing reps does', () => {
    expect(plannedOf(cfg)).toMatchObject({ sec: 40, secMin: 30 })
    expect(plannedOf({ ...cfg, prog: 'time', secMin: undefined })).not.toHaveProperty('secMin')
    const planned = plannedOf(cfg)
    expect(planChanged(planned, { ...cfg, secMin: 25 })).toBe(true)
    expect(planChanged(planned, cfg)).toBe(false)
  })

  it('reads a range as one in the plan line', () => {
    expect(setsRepsOf({ mode: 'time', sets: 3, sec: 40, secMin: 30 })).toBe('3 × 0:30–0:40')
    expect(setsRepsOf({ mode: 'time', sets: 3, sec: 40 })).toBe('3 × 0:40')
  })
})

describe('timeDouble: seconds first', () => {
  it('starts the baseline at the routine\'s own hold, with nothing logged', () => {
    expect(nextPrescription({ unit: 'kg', workouts: [] }, cfg).kind).toBe('first')
  })

  it('adds the step to the seconds when every set held the goal, below the top', () => {
    const p = nextPrescription(hist({ goal: 30, rows: [[30], [30]] }), cfg)
    expect(p).toMatchObject({ kind: 'hold', weight: 20, sec: 35 })
    expect(p.why[0]).toMatch(/^Every set held/)
  })

  it('caps the seconds at the top of the range and does not go past it', () => {
    const p = nextPrescription(hist({ goal: 35, rows: [[35], [35]] }), cfg)
    expect(p).toMatchObject({ kind: 'hold', weight: 20, sec: 40 })
  })

  it('holds the same goal when a set came up short', () => {
    const p = nextPrescription(hist({ goal: 35, rows: [[35], [31]] }), cfg)
    expect(p).toMatchObject({ kind: 'hold', weight: 20, sec: 35 })
    expect(p.why[0]).toMatch(/^Came up short/)
  })

  it('reads a set that was not checked off as a miss', () => {
    const S = { unit: 'kg', workouts: [{ d: '2026-05-01', entries: [{ id: LIFT, target: { mode: 'time', sets: 2, sec: 35, weight: 20 }, sets: [{ sec: 35, w: 20, done: true }, { sec: 35, w: 20, done: false }] }] }] }
    expect(nextPrescription(S, cfg)).toMatchObject({ kind: 'hold', sec: 35 })
  })
})

describe('timeDouble: the top raises the weight and starts the range again', () => {
  it('goes up a step in weight and back to the bottom of the seconds when every set held the top', () => {
    const p = nextPrescription(hist({ goal: 40, rows: [[40], [40]] }), cfg)
    expect(p.kind).toBe('up')
    expect(p.weight).toBe(20 + STEP)
    expect(p.sec).toBe(30)
    expect(p.why[0]).toMatch(/^Held the top of the range/)
  })

  it('reads a set past the goal as the top, and the weight is the load that was lifted', () => {
    const p = nextPrescription(hist({ goal: 40, rows: [[44], [41]] }), cfg)
    expect(p).toMatchObject({ kind: 'up', sec: 30 })
    expect(p.weight).toBe(20 + STEP)
  })

  it('moves to the next owned bell when the lifter owns dumbbells', () => {
    const S = { unit: 'kg', dumbbells: { kg: { weights: [10, 12, 14] } }, workouts: [] }
    const curl = { id: BELL, mode: 'time', sets: 2, sec: 40, secMin: 30, weight: 12, prog: 'timeDouble' }
    const log = (rows, goal) => ({ ...S, workouts: [{ d: '2026-05-01', entries: [{ id: BELL, target: { mode: 'time', sets: 2, sec: goal, weight: 12 }, sets: rows.map(sec => ({ sec, w: 12, done: true })) }] }] })
    const p = nextPrescription(log([40, 40], 40), curl)
    expect(p).toMatchObject({ kind: 'up', weight: 14, sec: 30 })
    expect(p.why[0]).toMatch(/^Held the top of the range/)
  })

  it('holds the weight at the heaviest owned bell, and says so', () => {
    const S = { unit: 'kg', dumbbells: { kg: { weights: [10, 12, 14] } }, workouts: [{ d: '2026-05-01', entries: [{ id: BELL, target: { mode: 'time', sets: 2, sec: 40, weight: 14 }, sets: [{ sec: 40, w: 14, done: true }, { sec: 40, w: 14, done: true }] }] }] }
    const p = nextPrescription(S, { id: BELL, mode: 'time', sets: 2, sec: 40, secMin: 30, weight: 14, prog: 'timeDouble' })
    expect(p).toMatchObject({ kind: 'hold', weight: 14, sec: 40 })
    expect(p.why[0]).toMatch(/^You’ve outgrown the rack/)
  })
})

describe('timeDouble: stalls deload the weight and keep the seconds', () => {
  it('backs the weight off once the hold has fallen short for the deload run, and keeps the goal', () => {
    // Each session's shortest set is no better than the last one's, so none of them counts as progress.
    const short = [{ goal: 35, rows: [[35], [30]] }, { goal: 35, rows: [[34], [30]] }, { goal: 35, rows: [[33], [30]] }]
    expect(stallCount(short.map((s, i) => readSession(sess(i, s).entries[0], null)), 'timeDouble')).toBe(3)
    const p = nextPrescription(hist(...short), cfg)
    expect(p.kind).toBe('deload')
    expect(p.weight).toBeLessThan(20)
    expect(p.sec).toBe(35)
    expect(p.why).toEqual(['Stuck for {0} sessions. Deload to {1} {2}, holding {3}s.', 3, p.weight, 'kg', 35])
  })

  it('does not deload before the run is long enough', () => {
    const p = nextPrescription(hist({ goal: 35, rows: [[35], [30]] }, { goal: 35, rows: [[34], [30]] }), cfg)
    expect(p.kind).toBe('hold')
    expect(p.weight).toBe(20)
    expect(p.sec).toBe(35)
  })

  it('counts a session that beat its best at this weight as progress, as double progression does', () => {
    const S = [{ goal: 35, rows: [[33], [33]] }, { goal: 35, rows: [[34], [32]] }]
    const sessions = S.map((s, i) => readSession(sess(i, s).entries[0], null))
    // The second session's shortest set (32) is below the first's (33): a plain miss.
    expect(stallCount(sessions, 'timeDouble')).toBe(2)
    // A session whose shortest set beat the best at this weight is progress, so the run is broken.
    const beats = [{ goal: 35, rows: [[33], [33]] }, { goal: 35, rows: [[34], [34]] }]
    const b = beats.map((s, i) => readSession(sess(i, s).entries[0], null))
    expect(stallCount(b, 'timeDouble')).toBe(0)
    expect(DELOAD_AFTER.timeDouble).toBe(3)
  })
})

describe('timeDouble: per-side holds', () => {
  // One set a side is two rows (L and R); the target counts sets, the read counts rows.
  it('climbs when every row of both sides held the goal', () => {
    const p = nextPrescription(hist({ goal: 30, side: true, sets: 1, rows: [[30], [30]] }), { ...cfg, sets: 1, side: true })
    expect(p).toMatchObject({ kind: 'hold', weight: 20, sec: 35 })
  })

  it('reads a short side as a miss on the whole hold', () => {
    const p = nextPrescription(hist({ goal: 35, side: true, sets: 1, rows: [[35], [33]] }), { ...cfg, sets: 1, side: true })
    expect(p).toMatchObject({ kind: 'hold', sec: 35 })
    expect(p.why[0]).toMatch(/^Came up short/)
  })

  it('raises the weight once both sides held the top', () => {
    const p = nextPrescription(hist({ goal: 40, side: true, sets: 1, rows: [[40], [40]] }), { ...cfg, sets: 1, side: true })
    expect(p).toMatchObject({ kind: 'up', sec: 30 })
    expect(p.weight).toBe(20 + STEP)
  })

  it('reads only the rows the plan asked for', () => {
    const S = hist({ goal: 30, side: true, sets: 1, rows: [[30], [30], [30]] })
    expect(readSession(S.workouts[0].entries[0], null).ok).toBe(true)
  })
})

describe('timeDouble: an assistance machine is not climbed by weight', () => {
  it('keeps the plain timed rule, since its help goes the other way', () => {
    const ASSISTED = EXDB.find(e => isAssisted(e.id)).id
    const S = { unit: 'kg', workouts: [{ d: '2026-05-01', entries: [{ id: ASSISTED, target: { mode: 'time', sets: 2, sec: 40, weight: 20 }, sets: [{ sec: 40, w: 20, done: true }, { sec: 40, w: 20, done: true }] }] }] }
    const p = nextPrescription(S, { id: ASSISTED, mode: 'time', sets: 2, sec: 40, secMin: 30, weight: 20, prog: 'timeDouble' })
    expect(p.kind).toBe('up')
    expect(p.sec).toBe(45)
    expect(p.weight).toBeUndefined()
  })
})

describe('timeDouble: an unloaded hold keeps the plain timed rule', () => {
  it('climbs the seconds without a range or a weight when no weight is logged', () => {
    const plank = { ...cfg, weight: 0 }
    const p = nextPrescription(hist({ goal: 40, w: 0, rows: [[40], [40]] }), plank)
    expect(p.kind).toBe('up')
    expect(p.sec).toBe(45)
    expect(p.weight).toBeUndefined()
  })
})

describe('timeDouble: review follow-ups', () => {
  it('counts an unloaded hold\'s misses the plain way, so three short holds deload', () => {
    const plank = { ...cfg, weight: 0 }
    const p = nextPrescription(hist(
      { goal: 40, w: 0, rows: [[30], [30]] },
      { goal: 40, w: 0, rows: [[31], [31]] },
      { goal: 40, w: 0, rows: [[32], [32]] }
    ), plank)
    expect(p.kind).toBe('deload')
    expect(p.sec).toBe(35)
  })

  it('never deloads a load already under one step upward', () => {
    const p = nextPrescription(hist(
      { goal: 30, w: 1, rows: [[22], [22]] },
      { goal: 30, w: 1, rows: [[21], [21]] },
      { goal: 30, w: 1, rows: [[20], [20]] }
    ), { ...cfg, weight: 1 })
    expect(p.kind).toBe('deload')
    expect(p.weight).toBeLessThanOrEqual(1)
  })

  it('raises the weight when every set held the top, even if the goal was lower', () => {
    const p = nextPrescription(hist({ goal: 30, rows: [[40], [40]] }), cfg)
    expect(p.kind).toBe('up')
    expect(p.sec).toBe(30)
    expect(p.weight).toBeGreaterThan(20)
  })

  it('does not raise the weight when a set dropped to a lighter load', () => {
    const atTop = nextPrescription(hist({ goal: 40, rows: [[40, 20], [40, 10]] }), cfg)
    expect(atTop).toMatchObject({ kind: 'hold', weight: 20, sec: 40 })
    const beatGoal = nextPrescription(hist({ goal: 30, rows: [[40, 20], [40, 10]] }), cfg)
    expect(beatGoal).toMatchObject({ kind: 'hold', weight: 20, sec: 30 })
  })
})
