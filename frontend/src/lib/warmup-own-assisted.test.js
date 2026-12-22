// "My own" warm-ups on an assistance machine (#2028): the share is how hard the set is, so a lower
// one means more help, in the plan, when the work weight moves, and when a session's are kept.
import { describe, expect, it } from 'vitest'
import { warmupBlock, ownRowsFromSession } from './warmup-ramp.js'
import { rerampWarmups, liveReramp } from './history.ts'
import { ownWarmupsChange } from './routines.ts'
import { snapUp, snapHelp } from './warmup-snap.js'

const ASSISTED = '0015'
const slot = (...rows) => ({ id: ASSISTED, sets: 2, reps: 8, warmup: 'own', warmupRows: rows })
const work = w => [{ w, r: 8, done: false }]
const block = (cfg, w, grid = 2.5) => warmupBlock({}, cfg, work(w), { grid })

describe('own warm-up rows with help', () => {
  it('50% before 28 kg of help is about 42 kg, never less than the work set', () => {
    expect(block(slot({ wp: 50, r: 8 }), 28).map(r => r.w)).toEqual([42.5])
    expect(block(slot({ wp: 50, r: 8 }), 28, 1).map(r => r.w)).toEqual([42])
  })
  it('steps down toward the work set and leaves out a rung that lands on another', () => {
    expect(block(slot({ wp: 40, r: 8 }, { wp: 60, r: 5 }, { wp: 80, r: 3 }), 40, 5).map(r => r.w)).toEqual([65, 60, 50])
    expect(block(slot({ wp: 90, r: 5 }, { wp: 95, r: 3 }), 20, 5).map(r => r.w)).toEqual([25])
  })
  it('has no bar to start from', () => {
    expect(block(slot({ wb: true, r: 10 }, { wp: 50, r: 5 }), 20).map(r => r.w)).toEqual([30])
  })
  it('leaves a loaded lift as it was', () => {
    expect(block({ ...slot({ wp: 50, r: 8 }), id: '0025' }, 100).map(r => r.w)).toEqual([50])
  })
  it('follows the work weight mid-session with its own share', () => {
    const rows = [...block(slot({ wp: 50, r: 8 }, { wp: 75, r: 4 }), 40), ...work(20)]
    expect(rerampWarmups(rows, 2.5, 0, true).map(r => r.w)).toEqual([30, 25, 20])
    rows[0] = { ...rows[0], done: true }
    expect(liveReramp(rows, 2.5, 0, true).map(r => r.w)).toEqual([60, 25, 20])
  })
  it('keeping them saves the same shares, in the range every app reads', () => {
    for (const w of [20, 28, 40, 47.5]) {
      const cfg = slot({ wp: 50, r: 8 }, { wp: 75, r: 4 })
      const first = block(cfg, w)
      const own = ownRowsFromSession([...first, ...work(w)], 0, true)
      for (const r of own) { expect(r.wp).toBeGreaterThanOrEqual(5); expect(r.wp).toBeLessThanOrEqual(95) }
      expect(block(slot(...own), w).map(r => r.w)).toEqual(first.map(r => r.w))
    }
    const entry = { id: ASSISTED, target: { sets: 2, reps: 8 }, sets: [{ w: 30, r: 6, phase: 'warmup', warmup: true, edited: true }, ...work(20)] }
    expect(ownWarmupsChange({ id: ASSISTED }, entry, 0, { force: true })).toEqual([{ wp: 50, r: 6 }])
  })
})

describe('rounding help up', () => {
  it('to a step, a list or the plates', () => {
    expect(snapUp(42, 2.5)).toBe(42.5)
    expect(snapUp(42.5, 2.5)).toBe(42.5)
    expect(snapUp(42, [40, 45, 50])).toBe(45)
    expect(snapUp(42, w => Math.floor(w / 5) * 5)).toBe(45)
  })
  it('stops at the most there is', () => {
    expect(snapUp(60, [40, 50])).toBe(null)
    expect(snapHelp(60, [40, 50])).toBe(50)
    expect(snapHelp(60, w => Math.min(50, w))).toBe(50)
  })
})
