import { describe, it, expect } from 'vitest'
import {
  PERCENTAGE_TEMPLATES,
  getPercentageTemplate,
  effectiveTrainingMax,
  computeSetTargets,
  applyPercentageWeekToRoutine,
} from './percentage-program.js'

describe('percentage-program engine', () => {
  it('ships 5/3/1 (Wendler) and custom templates', () => {
    const ids = PERCENTAGE_TEMPLATES.map(t => t.id)
    expect(ids).toContain('531')
    expect(ids).toContain('custom')
    const wendler = getPercentageTemplate('531')
    expect(wendler.weeks).toHaveLength(4)
    expect(wendler.weeks[0].sets[2].amrap).toBe(true)
    expect(wendler.weeks[3].sets.every(s => !s.amrap)).toBe(true)
  })

  it('computes effective Training Max from TM or 1RM', () => {
    expect(effectiveTrainingMax(100, 'tm', 90)).toBe(100)
    expect(effectiveTrainingMax(100, '1rm', 90)).toBe(90)
    expect(effectiveTrainingMax(0, '1rm', 90)).toBe(0)
  })

  it('computes rounded set targets for 5/3/1 Week 1', () => {
    const w1 = getPercentageTemplate('531').weeks[0].sets
    const targets = computeSetTargets({
      baseWeight: 100,
      baseType: 'tm',
      weekSets: w1,
      step: 2.5,
    })
    expect(targets).toEqual([
      { pct: 65, weight: 65, reps: 5, amrap: false },
      { pct: 75, weight: 75, reps: 5, amrap: false },
      { pct: 85, weight: 85, reps: 5, amrap: true },
    ])
  })

  it('auto-fills routine exercises with target weights, reps, pyramid, and AMRAP flag', () => {
    const routine = {
      id: 'r1',
      name: '5/3/1 Upper',
      ex: [
        { id: '0025', sets: 3, reps: 8, weight: 60 },
        { id: '0026', sets: 3, reps: 10, weight: 40 },
      ],
    }

    const updated = applyPercentageWeekToRoutine(
      routine,
      {
        templateId: '531',
        weekIndex: 2, // Week 3 (5/3/1): 75%x5, 85%x3, 95%x1+
        baseType: 'tm',
        baseLifts: { '0025': 100, '0026': 80 },
        selectedIds: ['0025'], // only apply to 0025
      },
      'kg'
    )

    expect(updated.prog).toBe('percentage')
    expect(updated.percentageProgram.templateId).toBe('531')
    expect(updated.percentageProgram.weekIndex).toBe(2)

    const bench = updated.ex[0]
    expect(bench.sets).toBe(3)
    expect(bench.weight).toBe(95)
    expect(bench.reps).toBe(1)
    expect(bench.lastToFailure).toBe(true)
    expect(bench.pyramid).toEqual([
      { weight: 75, reps: 5 },
      { weight: 85, reps: 3 },
      { weight: 95, reps: 1, amrap: true },
    ])

    // Unselected exercise remains untouched
    expect(updated.ex[1]).toEqual(routine.ex[1])
  })

  it('supports custom percentage weeks', () => {
    const routine = {
      id: 'r2',
      name: 'Custom Wave',
      ex: [{ id: '0025', sets: 3, reps: 5, weight: 80 }],
    }
    const updated = applyPercentageWeekToRoutine(
      routine,
      {
        templateId: 'custom',
        weekIndex: 0,
        baseType: '1rm',
        tmPercent: 90,
        baseLifts: { '0025': 100 }, // TM = 90
        customWeeks: [
          {
            id: 'cw1',
            label: 'Custom W1',
            sets: [
              { pct: 80, reps: 4, amrap: false },
              { pct: 90, reps: 2, amrap: true },
            ],
          },
        ],
      },
      'kg'
    )

    expect(updated.ex[0].sets).toBe(2)
    expect(updated.ex[0].pyramid).toEqual([
      { weight: 72.5, reps: 4 },
      { weight: 80, reps: 2, amrap: true },
    ])
    expect(updated.ex[0].lastToFailure).toBe(true)
  })
})
