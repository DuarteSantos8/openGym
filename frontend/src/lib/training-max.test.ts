import { describe, it, expect } from 'vitest'
import { WENDLER_CYCLE, TM_FACTOR, wendlerPrescription, accumulationPrescription, startTm, lastStamped, isStamped, loadAt, tmIn, tmIncOf, tmParams, isTmPolicy } from './training-max.ts'
import type { TmPlan } from './training-max.ts'

// The golden cases of giulioleuci's engine v2 (#823 to #825, golden.json at 1e5f6c921), replayed
// over v1 sessions: every session is a target stamped the way session-start.js stamps it, and
// the next one is read off it. kg, step 2.5. The engine's `status: completed` rows are left out:
// openGym has no completion.

type Outcome = 'hit' | 'top' | 'miss'
const STEP = 2.5

// One logged session of a plan: `hit` does every row's reps, `top` the top of the range (an AMRAP
// row twice its reps), `miss` the last row one short.
function logged(prog: string, cfg: Record<string, unknown>, plan: TmPlan, outcome: Outcome, top = 0) {
  const reps = plan.rowReps.map((r, k) => (outcome === 'top' ? (plan.rowAmrap?.[k] ? r * 2 : Math.max(r, top)) : outcome === 'miss' && k === plan.rowReps.length - 1 ? r - 1 : r))
  return {
    target: { ...cfg, prog, tm: plan.tm, tmU: 'kg', reps: plan.reps, sets: plan.sets, rowReps: plan.rowReps, rowWeights: plan.rowWeights, ...(plan.wk != null ? { wk: plan.wk } : {}), ...(plan.ph ? { ph: plan.ph } : {}) },
    ok: reps.every((r, k) => r >= plan.rowReps[k]!),
    low: Math.min(...reps),
    planned: { sets: Number(cfg.sets) || 1, ...(cfg.tm != null ? { tm: cfg.tm } : {}) },
  }
}
// "5-5@65" → reps and weight per row, as golden.json writes them.
const rowsOf = (plan: TmPlan) => plan.rowWeights.map((w, k) => `${plan.rowReps[k]}@${w}${plan.rowAmrap?.[k] ? ' amrap' : ''}`)
const golden = (rows: string[]) => rows.map(r => r.replace(/^(\d+)-\d+@/, '$1@'))

function runWendler(cfg: Record<string, unknown>, script: Outcome[], best1RM: number | null = null) {
  const sessions: ReturnType<typeof logged>[] = []
  const out: TmPlan[] = []
  for (const o of script) {
    const plan = wendlerPrescription({ cfg, sessions, best1RM, step: STEP, unit: 'kg' })!
    out.push(plan)
    sessions.push(logged('wendler', cfg, plan, o))
  }
  return out
}
function runAcc(cfg: Record<string, unknown>, script: Outcome[], range: { reps: number; repsMin: number }) {
  const sessions: ReturnType<typeof logged>[] = []
  const out: TmPlan[] = []
  for (const o of script) {
    const plan = accumulationPrescription({ cfg, sessions, best1RM: null, step: STEP, unit: 'kg', range })!
    out.push(plan)
    sessions.push(logged('accumulation', cfg, plan, o, range.reps))
  }
  return out
}

describe('5/3/1 (golden five_three_one)', () => {
  it('walks the four weeks on a TM of 100 and adds a step when the cycle starts again, misses or not', () => {
    const plans = runWendler({ prog: 'wendler', sets: 3, reps: 5, tm: 100 }, ['hit', 'top', 'hit', 'hit', 'hit', 'miss', 'hit', 'hit'])
    expect(plans.map(rowsOf)).toEqual([
      ['5-5@65', '5-5@75', '5-5@85 amrap'],
      ['3-3@70', '3-3@80', '3-3@90 amrap'],
      ['5-5@75', '3-3@85', '1-1@95 amrap'],
      ['5-5@40', '5-5@50', '5-5@60'],
      ['5-5@67.5', '5-5@77.5', '5-5@87.5 amrap'],
      ['3-3@72.5', '3-3@82.5', '3-3@92.5 amrap'],
      ['5-5@77.5', '3-3@87.5', '1-1@97.5 amrap'],
      ['5-5@40', '5-5@52.5', '5-5@62.5'],
    ].map(golden))
    expect(plans.map(p => p.tm)).toEqual([100, 100, 100, 100, 102.5, 102.5, 102.5, 102.5])
    expect(plans.map(p => p.wk)).toEqual([0, 1, 2, 3, 0, 1, 2, 3])
    expect(plans[4]!.kind).toBe('up')
    expect(plans[4]!.why).toEqual(['New 5/3/1 cycle: training max up {0} {1} to {2} {1}.', 2.5, 'kg', 102.5])
  })

  it('starts from 90 % of the best estimated 1RM without a TM of its own (golden five_three_one_1rm)', () => {
    const plans = runWendler({ prog: 'wendler', sets: 3, reps: 5 }, ['hit', 'hit', 'hit', 'hit', 'hit'], 120)
    expect(plans.map(rowsOf)).toEqual([
      ['5-5@70', '5-5@80', '5-5@92.5 amrap'],
      ['3-3@75', '3-3@85', '3-3@97.5 amrap'],
      ['5-5@80', '3-3@92.5', '1-1@102.5 amrap'],
      ['5-5@42.5', '5-5@55', '5-5@65'],
      ['5-5@72.5', '5-5@82.5', '5-5@92.5 amrap'],
    ].map(golden))
    expect(plans.map(p => p.tm)).toEqual([107.5, 107.5, 107.5, 107.5, 110])
    expect(plans[0]!.why[0]).toMatch(/90 % of your best estimated 1RM/)
  })

  it('grows the TM by the slot’s own step when it has one', () => {
    const plans = runWendler({ prog: 'wendler', sets: 3, reps: 5, tm: 100, tmInc: 5 }, ['hit', 'hit', 'hit', 'hit', 'hit'])
    expect(plans[4]!.tm).toBe(105)
  })

  it('keeps per-side reps even', () => {
    const plan = wendlerPrescription({ cfg: { prog: 'wendler', tm: 40 }, sessions: [], step: 2, unit: 'kg', stride: 2 })!
    expect(plan.rowReps).toEqual([10, 10, 10])
  })

  it('has nothing to start from without a TM, a stamped session or a 1RM', () => {
    expect(wendlerPrescription({ cfg: { prog: 'wendler' }, sessions: [], step: STEP, unit: 'kg' })).toBeNull()
  })

  it('copies the engine’s cycle', () => {
    expect(WENDLER_CYCLE).toHaveLength(4)
    expect(WENDLER_CYCLE[2]).toEqual([{ pct: 75, reps: 5 }, { pct: 85, reps: 3 }, { pct: 95, reps: 1, amrap: true }])
    expect(WENDLER_CYCLE[3]!.some(s => s.amrap)).toBe(false)
    expect(TM_FACTOR).toBe(0.9)
  })
})

describe('accumulation / intensification (golden accumulation_intensification)', () => {
  it('climbs the range at 65 %, moves to 3 × 4 at 80 % at the top, and back with a heavier TM after enough good sessions', () => {
    const cfg = { prog: 'accumulation', sets: 3, reps: 12, repsMin: 8, tm: 100, intWins: 2 }
    const plans = runAcc(cfg, ['hit', 'hit', 'miss', 'hit', 'top', 'hit', 'miss', 'hit', 'hit'], { reps: 12, repsMin: 8 })
    expect(plans.map(rowsOf)).toEqual([
      ['8-12@65', '8-12@65', '8-12@65'],
      ['9-12@65', '9-12@65', '9-12@65'],
      ['10-12@65', '10-12@65', '10-12@65'],
      ['10-12@65', '10-12@65', '10-12@65'],
      ['11-12@65', '11-12@65', '11-12@65'],
      ['4-4@80', '4-4@80', '4-4@80'],
      ['4-4@80', '4-4@80', '4-4@80'],
      ['4-4@80', '4-4@80', '4-4@80'],
      ['8-12@67.5', '8-12@67.5', '8-12@67.5'],
    ].map(golden))
    expect(plans.map(p => p.ph)).toEqual(['acc', 'acc', 'acc', 'acc', 'acc', 'int', 'int', 'int', 'acc'])
    expect(plans.map(p => p.tm)).toEqual([100, 100, 100, 100, 100, 100, 100, 100, 102.5])
    // The good sessions are counted in total, not in a row: hit, miss, hit is two.
    expect(plans[7]!.why).toEqual(['Intensification: {0} reps at {1} {2} ({3} of {4} good sessions).', 4, 80, 'kg', 1, 2])
  })

  it('moves to intensification once a clean session sits at the top of the range (golden accumulation_then_complete)', () => {
    const cfg = { prog: 'accumulation', sets: 3, reps: 11, repsMin: 10, tm: 100, intWins: 1 }
    const plans = runAcc(cfg, ['hit', 'hit', 'hit'], { reps: 11, repsMin: 10 })
    expect(plans.map(rowsOf)).toEqual([
      ['10-11@65', '10-11@65', '10-11@65'],
      ['11-11@65', '11-11@65', '11-11@65'],
      ['4-4@80', '4-4@80', '4-4@80'],
    ].map(golden))
  })

  it('takes its own percentages and set counts, and defaults for anything out of range', () => {
    expect(tmParams({ accPct: 70, intSets: 5, intReps: 3, intPct: 85, intWins: 2 })).toEqual({ accPct: 70, intSets: 5, intReps: 3, intPct: 85, intWins: 2 })
    expect(tmParams({ accPct: 500, intSets: 0, intReps: 2.5, intPct: 'x', intWins: -1 })).toEqual({ accPct: 65, intSets: 3, intReps: 4, intPct: 80, intWins: 4 })
  })
})

describe('the training max', () => {
  const stamped = (tm: number, wk = 0, planned: number | undefined = undefined) => ({ target: { prog: 'wendler', tm, tmU: 'kg', wk }, ok: true, planned: { sets: 3, ...(planned != null ? { tm: planned } : {}) } })

  it('comes from the plan when it was edited since the last session, else from the last stamped one', () => {
    expect(startTm({ cfg: { tm: 100 }, last: stamped(102.5, 0, 100), best1RM: null, step: STEP, unit: 'kg' })).toEqual({ tm: 102.5, from: 'last' })
    expect(startTm({ cfg: { tm: 110 }, last: stamped(102.5, 0, 100), best1RM: null, step: STEP, unit: 'kg' })).toEqual({ tm: 110, from: 'plan' })
  })

  it('falls back to the last stamped TM when an older app saved the slot without it', () => {
    expect(startTm({ cfg: {}, last: stamped(102.5, 1, 100), best1RM: 200, step: STEP, unit: 'kg' })).toEqual({ tm: 102.5, from: 'last' })
  })

  it('skips sessions an older app built: they carry no week or phase', () => {
    const old = { target: { prog: 'wendler', tm: 100, reps: 5 }, ok: true }
    expect(isStamped(old, 'wendler')).toBe(false)
    expect(lastStamped([stamped(100, 2), old], 'wendler')).toBe(0)
    expect(lastStamped([{ target: { prog: 'linear', tm: 100, wk: 1 }, ok: true }], 'wendler')).toBe(-1)
  })

  it('puts right a TM an older app left in the old unit', () => {
    expect(tmIn(100, 'kg', 'lb')).toBe(220.5)
    expect(tmIn(100, 'lb', 'lb')).toBe(100)
    expect(tmIn(100, undefined, 'lb')).toBe(100)
    expect(tmIn(0, 'kg', 'kg')).toBeNull()
    expect(tmIncOf({ tmInc: 2.5, tmU: 'kg' }, 5, 'lb')).toBe(5)
    expect(tmIncOf({}, 5, 'lb')).toBe(5)
  })

  it('loads a percentage on the step or the nearest owned weight', () => {
    expect(loadAt(102.5, 50, 2.5)).toBe(52.5)
    expect(loadAt(102.5, 65, 2.5)).toBe(67.5)
    expect(loadAt(30, 65, 2, [10, 12, 14, 16, 18, 20, 22, 24])).toBe(20)
    expect(loadAt(4, 40, 2.5)).toBe(2.5)
  })

  it('names the two rules', () => {
    expect(isTmPolicy('wendler')).toBe(true)
    expect(isTmPolicy('accumulation')).toBe(true)
    expect(isTmPolicy('linear')).toBe(false)
  })
})
