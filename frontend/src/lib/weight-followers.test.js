// Later sets follow a weight only when they held it before the first tap (#2156).
import { beforeEach, describe, expect, it } from 'vitest'
import { weightFollowers, endWeightRun } from './weight-followers.ts'

const rows = (...w) => w.map(x => ({ w: x, r: 8, done: false }))
// The taps of one edit: each hands over the weight the last one left.
const tap = (key, sets, i, values) => {
  let last = null
  for (const v of values) {
    last = weightFollowers(key, sets, i, v, { prev: sets[i].w })
    sets[i].w = v
    for (const j of last) sets[j].w = v
  }
  return sets.map(s => s.w)
}
beforeEach(() => endWeightRun())

describe('weightFollowers', () => {
  it('steps past a lighter set without taking it along, and back', () => {
    expect(tap('a', rows(100, 95, 85), 0, [97.5, 95, 92.5, 90])).toEqual([90, 95, 85])
    endWeightRun()
    expect(tap('a', rows(100, 95, 100), 0, [95, 100, 105])).toEqual([105, 95, 105])
  })
  it('takes every set of the same weight, typed digit by digit', () => {
    expect(tap('a', rows(75, 75, 75), 0, [9, 90])).toEqual([90, 90, 90])
  })
  it('starts afresh on another set, after a tick, and when the weight changed elsewhere', () => {
    const sets = rows(100, 95, 95)
    expect(tap('a', sets, 0, [95])).toEqual([95, 95, 95])
    expect(tap('a', sets, 1, [90])).toEqual([95, 90, 90])
    const ticked = rows(100, 95)
    tap('a', ticked, 0, [95])
    ticked[0].done = true
    expect(tap('a', ticked, 0, [90])).toEqual([90, 90])
    const far = rows(100, 90)
    tap('a', far, 0, [95])
    far[0].w = 90
    expect(tap('a', far, 0, [85])).toEqual([85, 85])
  })
  it('keeps warm-ups out and each side to itself', () => {
    const warm = [{ w: 60, r: 5, phase: 'warmup' }, { w: 60, r: 5, phase: 'warmup' }, ...rows(60)]
    expect(weightFollowers('w', warm, 0, 65, { prev: 60 })).toEqual([2])
    const side = (l, r) => ({ w: l + r, r: 10, sides: { L: { w: l, r: 5 }, R: { w: r, r: 5 } } })
    expect(weightFollowers('s', [side(20, 22), side(20, 20)], 0, 25, { prev: 22, side: 'R' })).toEqual([])
    expect(weightFollowers('s', [side(20, 22), side(20, 20)], 0, 25, { prev: 20, side: 'L' })).toEqual([1])
  })
})
