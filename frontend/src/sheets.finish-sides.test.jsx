// @vitest-environment happy-dom
// The finish summary's lines for per-side lifts, added sets and deload weeks (#2065, #2098, #2099).
import { describe, expect, it } from 'vitest'
import { setsLine, nextLine } from './sheets.jsx'

const s = (w, l, r) => ({ w, r: l + (r || 0), sides: { L: { w, r: l, done: true }, R: r == null ? { w: 0, r: 0, done: false } : { w, r, done: true } } })
const at = (w, r) => ({ w, r, done: true })

describe('the sets of a per-side lift', () => {
  it('even sides read once, uneven ones side by side', () => {
    expect(setsLine([s(20, 10, 10), s(20, 9, 9)], 'kg')).toBe('20 kg × 10, 9 · per side')
    expect(setsLine([s(20, 10, 9), s(20, 8, 8)], 'kg')).toBe('L 20 kg × 10, 8  ·  R 20 kg × 9, 8')
    expect(setsLine([s(20, 10)], 'kg')).toBe('L 20 kg × 10')
    expect(setsLine([{ w: 20, r: 12 }, s(20, 10, 10)], 'kg')).toBe('20 kg × 12  ·  20 kg × 10 · per side')
  })
})

describe('what comes next', () => {
  it('reads as before without sides or sets to tell', () => {
    expect(nextLine({ w: 62.5, r: 5, sets: 3 }, 'kg')).toBe('62.5 kg × 5')
    expect(nextLine({ w: 95, r: 1, amrap: true }, 'kg')).toBe('95 kg × 1+')
    expect(nextLine({ w: null, r: 12 }, 'kg')).toBe('12')
  })
  it('says reps per side, both sides where they differ', () => {
    expect(nextLine({ w: 10, r: 20, sides: { L: at(10, 10), R: at(10, 10) } }, 'kg')).toBe('10 kg × 10 · per side')
    expect(nextLine({ w: 12, r: 20, sides: { L: at(12, 10), R: at(10, 10) } }, 'kg')).toBe('L 12 kg × 10  ·  R 10 kg × 10')
    expect(nextLine({ w: null, r: 15, sides: { L: at(0, 8), R: at(0, 7) } }, 'kg')).toBe('L 8  ·  R 7')
  })
  it('names the sets when they are the news', () => {
    expect(nextLine({ w: null, r: 8, sets: 3, showSets: true }, 'kg')).toBe('3 × 8')
    expect(nextLine({ w: 60, r: 5, sets: 2, showSets: true }, 'kg')).toBe('60 kg × 5 · 2 sets')
  })
  it('writes the exercise’s own unit', () => {
    expect(nextLine({ w: 10, r: 5 }, 'lb', v => v * 2)).toBe('20 lb × 5')
  })
})
