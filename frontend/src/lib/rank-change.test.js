import { describe, it, expect } from 'vitest'
import { rankChange } from './rank-change.js'

const NOW = Date.parse('2026-12-07T12:00:00Z')
const set = (w, r) => ({ w, r, done: true })
const base = () => ({
  sex: 'male', unit: 'kg', bodyweight: [{ d: '2026-12-01', w: 80 }],
  workouts: [{ id: 'a', d: '2026-12-02', entries: [{ id: '0025', sets: [set(60, 1)] }] }], // bench 0.75 x: Iron
})

describe('rankChange', () => {
  it('compares the ranks without and with the workout, for what it trained', () => {
    const S = base()
    const w = { id: 'b', d: '2026-12-06', entries: [{ id: '0025', sets: [set(100, 1)] }, { id: '0027', sets: [set(40, 1)] }] }
    S.workouts.push(w)
    const c = rankChange(S, w, { now: NOW })
    const bench = c.lifts.find(l => l.key === '0025')
    expect(bench.before.tier).toBe('iron')
    expect(bench.after.tier).toBe('gold')
    expect(bench.after.score).toBeGreaterThan(bench.before.score)
    expect(bench.up).toBe(true)
    const row = c.lifts.find(l => l.key === '0027')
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

  it('bodyweight work and holds rank too', () => {
    const S = base()
    const w = { id: 'b', d: '2026-12-06', entries: [{ id: '0652', sets: [set(0, 12)] }, { id: '0463', sets: [{ sec: 90, done: true }] }] }
    S.workouts.push(w)
    const c = rankChange(S, w, { now: NOW })
    expect(c.lifts.map(l => l.key).sort()).toEqual(['0463', '0652'])
    expect(c.lifts.find(l => l.key === '0463').after.tier).toBe('gold') // a 90 s front plank: past the 76 s of Intermediate
    expect(c.lifts.find(l => l.key === '0652').after.tier).toBe('silver') // 12 pull-ups at 80 kg: under the 13 of Intermediate
    expect(c.muscles.map(m => m.key)).toContain('lats')
  })

  it('a run moves the cardio rank, not the muscles, and needs no weigh-in', () => {
    const S = { ...base(), bodyweight: [] }
    const w = { id: 'r', d: '2026-12-06', entries: [{ id: '0685', sets: [{ m: 10000, sec: 45 * 60, done: true }] }] }
    S.workouts.push(w)
    const c = rankChange(S, w, { now: NOW })
    expect(c.cardio.before).toEqual({ score: 0, tier: null })
    expect(c.cardio.after.score).toBeGreaterThan(400)
    expect(c.cardio.up).toBe(true)
    expect(c.muscles).toEqual([])
    expect(c.needsWeighIn).toBe(false)
    // A strength session leaves the cardio row out.
    const b = { id: 'b', d: '2026-12-06', entries: [{ id: '0025', sets: [set(100, 1)] }] }
    expect(rankChange({ ...base(), workouts: [...base().workouts, b] }, b, { now: NOW }).cardio).toBe(null)
  })
  it('no ranked exercise: nothing to show; no weigh-in: says so', () => {
    const S = base()
    const w = { id: 'b', d: '2026-12-06', entries: [{ id: '5887', sets: [set(0, 10)] }] } // a yoga pose
    expect(rankChange({ ...S, workouts: [...S.workouts, w] }, w, { now: NOW })).toEqual({ overall: null, cardio: null, lifts: [], muscles: [], needsWeighIn: false })
    const w2 = { id: 'c', d: '2026-12-06', entries: [{ id: '0289', sets: [set(12.5, 10)] }] }
    const c = rankChange({ sex: 'male', workouts: [w2] }, w2, { now: NOW })
    expect(c.needsWeighIn).toBe(true)
    expect(c.lifts).toEqual([])
    expect(c.overall).toBe(null)
  })
})
