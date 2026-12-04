import { describe, it, expect } from 'vitest'
import {
  hypertrophyCredit, hypertrophyZone, hypertrophyLoadOfWorkouts,
  hypertrophySummary, workoutHypertrophy, sessionHypertrophy,
} from './hypertrophy.js'
import { anchorsByWorkout } from './recovery.js'

describe('hypertrophyCredit', () => {
  it('awards full credit at 0–2 RIR, partial at 3–4 RIR, zero at 5+ RIR', () => {
    expect(hypertrophyCredit(0)).toBe(1)
    expect(hypertrophyCredit(1)).toBe(1)
    expect(hypertrophyCredit(2)).toBe(1)
    expect(hypertrophyCredit(2.5)).toBe(0.875)
    expect(hypertrophyCredit(3)).toBe(0.75)
    expect(hypertrophyCredit(4)).toBe(0.5)
    expect(hypertrophyCredit(4.5)).toBe(0.25)
    expect(hypertrophyCredit(5)).toBe(0)
    expect(hypertrophyCredit(7)).toBe(0)
  })

  it('assumes 1.0 when RIR is null or unknowable', () => {
    expect(hypertrophyCredit(null)).toBe(1)
    expect(hypertrophyCredit(undefined)).toBe(1)
  })
})

describe('hypertrophyZone', () => {
  it('classifies RIR into peak, partial, low and assumed zones', () => {
    expect(hypertrophyZone(0)).toBe('peak')
    expect(hypertrophyZone(2)).toBe('peak')
    expect(hypertrophyZone(3)).toBe('partial')
    expect(hypertrophyZone(4)).toBe('partial')
    expect(hypertrophyZone(5)).toBe('low')
    expect(hypertrophyZone(null)).toBe('assumed')
  })
})

describe('hypertrophySummary & hypertrophyLoadOfWorkouts', () => {
  const workout = {
    id: 'w1',
    d: '2026-12-01',
    start: Date.parse('2026-12-01T10:00:00Z'),
    entries: [
      {
        id: 'custom-bench',
        muscleWeights: { chest: 1, triceps: 0.4 },
        sets: [
          { w: 60, r: 8, done: true, phase: 'warmup' },
          { w: 100, r: 8, rir: 1, done: true },       // peak -> 1.0
          { w: 100, r: 8, rpe: 7, done: true },       // RIR 3 -> partial -> 0.75
          { w: 90, r: 8, rir: 4, done: true },        // partial -> 0.5
          { w: 80, r: 8, rir: 5, done: true },        // low -> 0.0
          { w: 100, r: 6, failure: true, done: true }, // RIR 0 -> peak -> 1.0
          { w: 100, r: 8, rir: 1, done: false },      // not done -> ignored
        ],
      },
    ],
  }

  it('sums productive sets, zones and yield while excluding warm-ups and undone sets', () => {
    const sum = workoutHypertrophy(workout)
    expect(sum.totalSets).toBe(5)
    expect(sum.productiveSets).toBe(3.3) // 1 + 0.75 + 0.5 + 0 + 1 = 3.25 -> 3.3
    expect(sum.peak).toBe(2)
    expect(sum.partial).toBe(2)
    expect(sum.low).toBe(1)
    expect(sum.assumed).toBe(0)
    expect(sum.rated).toBe(5)
    expect(sum.estimated).toBe(0)
    expect(sum.yieldPct).toBeCloseTo(3.25 / 5, 5)
  })

  it('weights muscle load by hypertrophy credit and primary/secondary share', () => {
    const load = hypertrophyLoadOfWorkouts([workout])
    expect(load.chest).toBeCloseTo(3.25, 5)
    expect(load.triceps).toBeCloseTo(3.25 * 0.4, 5)
  })

  it('uses Epley-inverse estimated RIR from anchors for unrated sets', () => {
    const wAnchor = {
      id: 'w-a',
      d: '2026-11-28',
      start: Date.parse('2026-11-28T10:00:00Z'),
      entries: [{
        id: 'custom-row',
        muscleWeights: { lats: 1 },
        sets: [{ w: 100, r: 10, done: true }], // 1RM anchor = 133.33 kg
      }],
    }
    const wLight = {
      id: 'w-b',
      d: '2026-12-01',
      start: Date.parse('2026-12-01T10:00:00Z'),
      entries: [{
        id: 'custom-row',
        muscleWeights: { lats: 1 },
        sets: [{ w: 100, r: 5, done: true }], // ~5 RIR estimated -> 0 credit
      }],
    }
    const anchors = anchorsByWorkout([wAnchor, wLight], { unit: 'kg' })
    const sum = hypertrophySummary([wLight], anchors, { unit: 'kg' })
    expect(sum.estimated).toBe(1)
    expect(sum.low).toBe(1)
    expect(sum.productiveSets).toBe(0)
  })
})

describe('sessionHypertrophy', () => {
  it('tallies live logged sets and assumes unrated working sets as productive', () => {
    const entries = [{
      id: 'ex1',
      sets: [
        { w: 40, r: 10, done: true, warmup: true },
        { w: 80, r: 8, rir: 2, done: true },
        { w: 80, r: 8, rir: 3, done: true },
        { w: 80, r: 8, done: true },
        { w: 80, r: 8, done: false },
      ],
    }]
    const s = sessionHypertrophy(entries)
    expect(s.totalSets).toBe(3)
    expect(s.productiveSets).toBe(2.8) // 1 + 0.75 + 1 = 2.75 -> 2.8
    expect(s.peak).toBe(1)
    expect(s.partial).toBe(1)
    expect(s.assumed).toBe(1)
    expect(s.rated).toBe(2)
  })
})
