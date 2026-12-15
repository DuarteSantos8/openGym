import { describe, expect, it } from 'vitest'
import { buildPlanBundle, parsePlan, planPrintHTML } from './plan-share.js'

// The engine port's slot fields (training max, accumulation / intensification, % back-off, sets
// to failure) travel in a plan file, cleaned the way the older fields are.
const stateWith = (ex, unit = 'kg') => ({
  unit,
  routines: [{ id: 'r1', name: 'Push', ex: [{ id: '0025', sets: 3, reps: 5, weight: 100, ...ex }] }],
  week: {}, customEx: [],
})
const roundTrip = (ex, { unit = 'kg', to = unit } = {}) => parsePlan(JSON.stringify(buildPlanBundle(stateWith(ex, unit), 'Plan')), to).routines[0].ex[0]

const ALL = {
  prog: 'accumulation', tm: 120, tmU: 'kg', tmInc: 5, accPct: 70, intSets: 4, intReps: 3, intPct: 85, intWins: 5,
  backoff: true, backoffPct: 85, backoffReps: 8, failureSets: [1, 3],
}

describe('plan files carry the engine fields', () => {
  it('round-trips every field', () => {
    expect(roundTrip(ALL)).toMatchObject(ALL)
  })

  it('a bundle writes them cleaned', () => {
    const bundle = buildPlanBundle(stateWith({ ...ALL, accPct: 500, intSets: 'x', backoffPct: 5, failureSets: [3, 1, 3, 0, 99] }), 'Plan')
    const e = bundle.routines[0].ex[0]
    expect(e.accPct).toBeUndefined()
    expect(e.intSets).toBeUndefined()
    expect(e.backoffPct).toBeUndefined()
    expect(e.backoffReps).toBeUndefined()   // no share, no back-off reps
    expect(e.failureSets).toEqual([1, 3])
  })

  it('cleans a hand-edited file on the way in', () => {
    const raw = { opengym_plan: 1, unit: 'kg', week: {}, customEx: [], routines: [{ id: 'r', name: 'R', ex: [
      { id: '0025', sets: 3, reps: 5, prog: 'wendler', tm: -4, tmInc: 'big', intWins: 999, backoffPct: 90, failureSets: 'last', futureField: 1 },
    ] }] }
    const e = parsePlan(raw, 'kg').routines[0].ex[0]
    expect(e.tm).toBeUndefined()
    expect(e.tmInc).toBeUndefined()
    expect(e.intWins).toBeUndefined()
    expect(e.backoffPct).toBeUndefined()   // no back-off sets to share
    expect(e.failureSets).toBeUndefined()
    expect(e.lastToFailure).toBe(true)
    expect(e.futureField).toBe(1)
  })

  it('"all sets" travels, and none of it on cardio', () => {
    expect(roundTrip({ failureSets: 'all' }).failureSets).toBe('all')
    const cardio = roundTrip({ mode: 'cardio', min: 20, speed: 8, failureSets: 'all', tm: 100, tmU: 'kg' })
    expect(cardio.failureSets).toBeUndefined()
    expect(cardio.tm).toBeUndefined()
  })

  it('converts a training max and its step to the importer’s unit', () => {
    const e = roundTrip({ prog: 'wendler', tm: 100, tmU: 'kg', tmInc: 2.5 }, { to: 'lb' })
    expect(e).toMatchObject({ tmU: 'lb', tmInc: 5 })
    expect(Math.abs(e.tm - 220.46)).toBeLessThan(1)   // on the plate grid, as a weight is
  })

  it('writes a TM kept in the other unit in the file’s unit', () => {
    const bundle = buildPlanBundle(stateWith({ prog: 'wendler', tm: 220, tmU: 'lb' }), 'Plan')
    expect(bundle.routines[0].ex[0].tmU).toBe('kg')
    expect(bundle.routines[0].ex[0].tm).toBeCloseTo(99.8, 1)
  })

  it('a 1.4.7 plan file imports unchanged', () => {
    const raw = { opengym_plan: 1, unit: 'kg', week: {}, customEx: [], routines: [{ id: 'r', name: 'R', ex: [
      { id: '0025', sets: 3, reps: 5, weight: 60, prog: 'linear', backoff: true, lastToFailure: true },
    ] }] }
    expect(parsePlan(raw, 'kg').routines[0].ex[0]).toEqual({ id: '0025', sets: 3, reps: 5, weight: 60, prog: 'linear', backoff: true, lastToFailure: true })
  })

  it('the printout names the % back-off and the sets to failure', () => {
    const html = planPrintHTML(stateWith({ backoff: true, backoffPct: 85, backoffReps: 8, failureSets: [1, 3] }), 'Me')
    expect(html).toContain('Back-off sets at 85 % of the top set, 8 reps')
    expect(html).toContain('Sets 1, 3 to failure')
    expect(planPrintHTML(stateWith({ failureSets: 'all' }), 'Me')).toContain('All sets to failure')
    expect(planPrintHTML(stateWith({ lastToFailure: true }), 'Me')).toContain('Last set to failure')
  })
})
