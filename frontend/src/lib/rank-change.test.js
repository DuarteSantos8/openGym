import { describe, it, expect } from 'vitest'
import { rankChange } from './rank-change.js'

const NOW = Date.parse('2026-12-07T12:00:00Z')
const set = (w, r) => ({ w, r, done: true })
const base = () => ({
  sex: 'male', unit: 'kg', bodyweight: [{ d: '2026-12-01', w: 80 }],
  workouts: [{ id: 'a', d: '2026-12-02', entries: [{ id: '0025', sets: [set(60, 1)] }] }], // bench 0.75 x -> 250 bronze
})

describe('rankChange', () => {
  it('compares the ranks without and with the workout, for what it trained', () => {
    const S = base()
    const w = { id: 'b', d: '2026-12-06', entries: [{ id: '0025', sets: [set(80, 1)] }, { id: '0027', sets: [set(40, 1)] }] }
    S.workouts.push(w)
    const c = rankChange(S, w, { now: NOW })
    const bench = c.lifts.find(l => l.key === 'bench')
    expect(bench.before).toEqual({ score: 250, tier: 'bronze' })
    expect(bench.after).toEqual({ score: 400, tier: 'gold' })
    expect(bench.up).toBe(true)
    const row = c.lifts.find(l => l.key === 'row')
    expect(row.before).toEqual({ score: 0, tier: null })
    expect(row.up).toBe(true)
    expect(c.muscles.map(m => m.key)).toContain('chest')
    expect(c.muscles.every(m => m.after.score > 0)).toBe(true)
    expect(c.overall.after.score).toBeGreaterThan(c.overall.before.score)
    expect(c.needsWeighIn).toBe(false)
  })

  it('a weaker session moves nothing, and nothing goes up a tier', () => {
    const S = base()
    const w = { id: 'b', d: '2026-12-06', entries: [{ id: '0025', sets: [set(50, 1)] }] }
    S.workouts.push(w)
    const c = rankChange(S, w, { now: NOW })
    expect(c.lifts[0].before).toEqual(c.lifts[0].after)
    expect(c.lifts[0].up).toBe(false)
    expect(c.overall.up).toBe(false)
  })

  it('no ranked lift: nothing to show; no weigh-in: says so', () => {
    const S = base()
    const w = { id: 'b', d: '2026-12-06', entries: [{ id: '1197', sets: [set(0, 10)] }] }
    expect(rankChange({ ...S, workouts: [...S.workouts, w] }, w, { now: NOW })).toEqual({ overall: null, lifts: [], muscles: [], needsWeighIn: false })
    const w2 = { id: 'c', d: '2026-12-06', entries: [{ id: '0289', sets: [set(12.5, 10)] }] }
    const c = rankChange({ sex: 'male', workouts: [w2] }, w2, { now: NOW })
    expect(c.needsWeighIn).toBe(true)
    expect(c.lifts).toEqual([])
    expect(c.overall).toBe(null)
  })
})
