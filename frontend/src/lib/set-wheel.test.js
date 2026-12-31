// The number wheel's rows (step-ladder.ts) and the set it stays bound to (set-ref.ts).
import { describe, expect, it } from 'vitest'
import { stepLadder, nearestRow } from './step-ladder.ts'
import { setRefOf, findSetRef } from './set-ref.ts'

const by = n => (v, dir) => Math.max(0, (dir > 0 ? Math.floor(v / n) + 1 : Math.ceil(v / n) - 1) * n)
describe('stepLadder', () => {
  it('walks both ways, keeps an off-grid start as a row and stops at 0', () => {
    expect(stepLadder(11, by(5), { up: 2 })).toEqual([0, 5, 10, 11, 15, 20])
    expect(stepLadder(0, by(1), { up: 3 })).toEqual([0, 1, 2, 3])
  })
  it('ends where the rack ends', () => {
    const rack = [10, 12, 16]
    const step = (v, dir) => (dir > 0 ? rack.find(x => x > v) : rack.filter(x => x < v).at(-1)) ?? v
    expect(stepLadder(12, step)).toEqual(rack)
    expect(nearestRow(rack, 13)).toBe(1)
  })
})

describe('set refs', () => {
  const active = sets => ({ id: 'w', entries: [{ id: 'x', sets }] })
  it('follow a set by its id when rows move, and say when it is gone', () => {
    const a = active([{ sid: 'one', w: 1 }, { sid: 'two', w: 2 }])
    const ref = setRefOf(a, 0, 1)
    expect(findSetRef(active([{ sid: 'two', w: 2 }]), ref)).toBe(0)
    expect(findSetRef(active([{ sid: 'one', w: 1 }]), ref)).toBe(-1)
    expect(findSetRef({ ...a, id: 'other' }, ref)).toBe(-1)
    expect(findSetRef({ id: 'w', entries: [{ id: 'y', sets: a.entries[0].sets }] }, ref)).toBe(-1)
  })
  it('without ids, hold only while nothing around the set changed', () => {
    const ref = setRefOf(active([{ w: 1 }, { w: 2 }]), 0, 1)
    expect(findSetRef(active([{ w: 1 }, { w: 3 }]), ref)).toBe(1)
    expect(findSetRef(active([{ w: 1 }, { w: 2 }, { w: 3 }]), ref)).toBe(-1)
    expect(findSetRef(active([{ w: 1 }, { w: 2, type: 'dropset', drops: [{ w: 1, r: 5 }] }]), ref)).toBe(-1)
  })
})
