import { beforeEach, describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { _setLangState } from './i18n-core.ts'
import { MAIN_MAX, planWords } from './plan-summary.ts'

beforeEach(() => _setLangState('en', null, null, null))
const row = (w, n, x = {}) => ({ w, n, label: String(n), ...x })
const times = (k, r) => Array.from({ length: k }, () => r)
const main = (rows, o) => planWords(rows, o).main

describe('planWords: the sets first, in one short line', () => {
  it('sets alike', () => {
    expect(main(times(3, row(80, 10)))).toBe('3 × 10 · 80 kg')
    expect(main(times(3, row(80, 8, { label: '8–10' })))).toBe('3 × 8–10 · 80 kg')
  })
  it('one weight is said once, however many sets', () => {
    expect(main([row(87.5, 14), ...times(8, row(87.5, 11))])).toBe('1 × 14, 8 × 11 · 87.5 kg')
  })
  it('a top set and lighter ones', () => {
    expect(main([row(100, 5), ...times(3, row(85, 8))])).toBe('1 × 5 · 100 kg, 3 × 8 · 85 kg')
  })
  it('a weight that steps down becomes its range, not a chain of arrows', () => {
    expect(main([80, 77.5, 75, 72.5].map(w => row(w, 10)))).toBe('4 × 10 · 72.5–80 kg')
  })
  it('a short pyramid lists its reps, a long one counts its sets', () => {
    expect(main([row(60, 12), row(70, 10), row(80, 8), row(85, 6, { label: 'Max' })])).toBe('12-10-8-Max · 60–85 kg')
    expect(main([14, 13, 12, 11, 10, 9, 8].map((n, i) => row(60 + i * 5, n)))).toBe('7 sets · 60–90 kg')
  })
  it('no weight, a belt, help, a hold and cardio', () => {
    expect(main(times(3, row(0, 15)))).toBe('3 × 15')
    expect(main(times(3, row(10, 8)), { sign: '+' })).toBe('3 × 8 · +10 kg')
    expect(main(times(3, row(20, 8)), { sign: '−' })).toBe('3 × 8 · −20 kg')
    expect(main(times(3, row(0, 45, { label: '2×45' })), { unit: 's', side: true })).toBe('3 × 45 s')
    expect(main([row(0, 20)], { unit: 'min', text: '9 km/h' })).toBe('1 × 20 min · 9 km/h')
  })
})

describe('planWords: then at most two more things, by what they change', () => {
  const all = [row(20, 10, { warm: true }), ...times(3, row(14, 10, { label: '2×10', fail: true }))]
  it('per side, the technique, failure, warm-ups, in that order', () => {
    expect(planWords(all, { side: true, technique: { type: 'dropset' } })).toEqual({ main: '3 × 10 · 14 kg', extra: 'per side · Drop-set' })
    expect(planWords(all).extra).toBe('Sets to failure: 3 · Warm-ups: 1')
    expect(planWords(times(3, row(80, 10))).extra).toBe('')
  })
  it('stays short whatever the plan is', () => {
    const any = fc.record({ w: fc.integer({ min: 0, max: 1600 }).map(x => x / 4), n: fc.integer({ min: 1, max: 100 }), to: fc.integer({ min: 0, max: 20 }), fail: fc.boolean(), warm: fc.boolean() })
      .map(({ to, ...r }) => ({ ...r, label: to ? `${r.n}–${r.n + to}` : String(r.n) }))
    fc.assert(fc.property(fc.array(any, { minLength: 1, maxLength: 25 }), fc.boolean(), (rows, side) => {
      const w = planWords(rows, { side, technique: { type: 'restpause' } })
      expect(w.main.length).toBeLessThanOrEqual(MAIN_MAX)
      expect(w.extra.split(' · ').length).toBeLessThanOrEqual(2)
      expect(w.main + w.extra).not.toMatch(/→|undefined|NaN|\n/)
    }), { numRuns: 500 })
  })
})
