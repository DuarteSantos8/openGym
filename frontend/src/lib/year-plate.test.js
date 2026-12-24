import { describe, expect, it } from 'vitest'
import { yearPlate, tickAt, paintPlate } from './year-plate.js'

const weeks = [{ k: '2025-12-29', n: 0, prs: 0 }, { k: '2026-01-05', n: 3, prs: 1 }, { k: '2026-01-12', n: 2, prs: 0 }, { k: '2026-01-19', n: 0, prs: 0 }]

describe('the year as a plate', () => {
  it('lights the weeks with a workout and notches the ones with a record', () => {
    expect(yearPlate(weeks).ticks).toEqual([
      { on: false, notch: false }, { on: true, notch: true }, { on: true, notch: false }, { on: false, notch: false }])
  })
  it('can light other weeks, without notches', () => {
    const { ticks } = yearPlate(weeks, { lit: w => w.k > '2026-01-05', notches: false })
    expect(ticks.map(t => t.on)).toEqual([false, false, true, true])
    expect(ticks.some(t => t.notch)).toBe(false)
  })
  it('starts at the top, goes round clockwise and stays on the plate', () => {
    const [[x0, y0], [x1, y1]] = tickAt(0, 4).line
    expect([x0, x1]).toEqual([expect.closeTo(50), expect.closeTo(50)])
    expect(y1).toBeLessThan(y0)
    expect(tickAt(1, 4).line[1][0]).toBeGreaterThan(50) // a quarter in is on the right
    for (let i = 0; i < 54; i++) for (const p of [...tickAt(i, 54).line, ...tickAt(i, 54).notch]) {
      expect(Math.hypot(p[0] - 50, p[1] - 50)).toBeLessThanOrEqual(49)
    }
  })
  it('paints one line a week and one notch a record week, inside its box', () => {
    const calls = { lineTo: 0, fill: 0 }, xs = []
    const at = (x, y) => xs.push(x, y)
    const ctx = { save() {}, restore() {}, beginPath() {}, closePath() {}, stroke() {}, arc() {}, moveTo: at,
      lineTo: (x, y) => { calls.lineTo++; at(x, y) }, fill: () => { calls.fill++ } }
    paintPlate(ctx, { x: 100, y: 100, w: 400, ticks: yearPlate(weeks).ticks }, { face: '#111', line: '#222', dim: '#333', lit: '#444' })
    expect(calls).toEqual({ lineTo: 4 + 2, fill: 1 + 1 })
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(100)
    expect(Math.max(...xs)).toBeLessThanOrEqual(500)
  })
})
