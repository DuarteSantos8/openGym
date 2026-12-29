import { describe, expect, it } from 'vitest'
import { planDiff } from './plan-diff.ts'

const entry = (target, sets, more = {}) => ({ id: '0025', target: { mode: 'reps', sets: sets.length, ...target }, planned: { sets: sets.length, reps: target.reps, repsMin: target.repsMin }, sets: sets.map(s => ({ done: true, ...s })), ...more })
const by = d => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v.by]))

describe('planDiff', () => {
  it('says nothing for a set on plan, and how far one off it is', () => {
    const e = entry({ reps: 8, weight: 75 }, [{ w: 75, r: 8 }, { w: 80, r: 6 }])
    expect(planDiff(e, 0)).toEqual({})
    expect(planDiff(e, 1)).toEqual({ w: { by: 5, lo: 75, hi: 75 }, r: { by: -2, lo: 8, hi: 8 } })
  })

  it('takes a rep range from end to end, today’s aim included', () => {
    const e = entry({ reps: 9, repsMin: 8, weight: 60 }, [{ w: 60, r: 8 }, { w: 60, r: 12 }, { w: 60, r: 13 }, { w: 60, r: 7 }])
    e.planned.reps = 12
    expect([0, 1, 2, 3].map(i => by(planDiff(e, i)))).toEqual([{}, {}, { r: 1 }, { r: -1 }])
  })

  it('waits for the tick, and leaves warm-ups, added sets and unplanned exercises alone', () => {
    const e = entry({ reps: 8, weight: 60 }, [{ w: 30, r: 5, phase: 'warmup' }, { w: 60, r: 8 }, { w: 70, r: 3, done: false }])
    e.target.sets = 1
    expect(planDiff(e, 0)).toEqual({})
    expect(planDiff(e, 2)).toEqual({})
    e.sets[2].done = true
    expect(planDiff(e, 2)).toEqual({})
    e.target.sets = 2
    expect(by(planDiff(e, 2))).toEqual({ w: 10, r: -5 })
    expect(planDiff({ ...e, planned: undefined }, 2)).toEqual({})
    expect(planDiff({ ...e, sessionTarget: { id: 'x' } }, 2)).toEqual({})
  })

  it('holds each set to its own weight and reps: back-off, per-set lists, a pyramid', () => {
    expect([0, 1, 2].map(i => by(planDiff(entry({ reps: 6, weight: 26, backoffStep: 2 }, [{ w: 26, r: 6 }, { w: 24, r: 6 }, { w: 24, r: 6 }]), i)))).toEqual([{}, {}, { w: 2 }])
    expect(by(planDiff(entry({ reps: 5, weight: 100, rowWeights: [100, 85], rowReps: [5, 8] }, [{ w: 100, r: 5 }, { w: 90, r: 6 }]), 1))).toEqual({ w: 5, r: -2 })
    const p = entry({ reps: 12, weight: 40, pyramid: [12, 8, 'max'], pyramidWeight: [40, 50, 0] }, [{ w: 40, r: 12 }, { w: 50, r: 9 }, { w: 40, r: 20 }])
    expect([0, 1, 2].map(i => by(planDiff(p, i)))).toEqual([{}, { r: 1 }, {}])
  })

  it('has no upper end for a set to failure or Greyskull’s last set', () => {
    expect(planDiff(entry({ reps: 5, weight: 60 }, [{ w: 60, r: 9, failure: true }]), 0)).toEqual({})
    const g = entry({ reps: 5, weight: 60 }, [{ w: 60, r: 9 }, { w: 60, r: 9 }], { plan: { policy: 'greyskull', weight: 60 } })
    expect([0, 1].map(i => by(planDiff(g, i)))).toEqual([{ r: 4 }, {}])
  })

  it('reads the two sides of a set apart, half the reps each', () => {
    const e = entry({ reps: 15, weight: 20, side: true }, [{ sides: { L: { w: 20, r: 8, done: true }, R: { w: 17.5, r: 7, done: true } } }])
    expect(planDiff(e, 0, { side: 'L' })).toEqual({})
    expect(by(planDiff(e, 0, { side: 'R' }))).toEqual({ w: -2.5 })
  })

  it('compares seconds and metres, both rows of a timed pair as one set', () => {
    const e = entry({ mode: 'time', sec: 30, side: true, sets: 1 }, [{ sec: 30, side: 'L' }, { sec: 20, side: 'R' }])
    expect([0, 1].map(i => by(planDiff(e, i)))).toEqual([{}, { sec: -10 }])
    expect(by(planDiff(entry({ mode: 'distance', m: 40 }, [{ m: 50 }]), 0))).toEqual({ m: 10 })
  })

  it('holds rows opened at the last session only to what the progression decided', () => {
    const e = entry({ reps: 8, weight: 60 }, [{ w: 70, r: 10 }])
    expect(planDiff(e, 0, { fromLast: true })).toEqual({})
    expect(by(planDiff({ ...e, plan: { weight: 65 } }, 0, { fromLast: true }))).toEqual({ w: 10 })
  })
})
