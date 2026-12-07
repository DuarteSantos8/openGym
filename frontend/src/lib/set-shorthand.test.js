import { describe, expect, it } from 'vitest'
import { parseShorthand, applyShorthand, SHORTHAND_MAX_SETS } from './set-shorthand.js'
import { isSideSet, makeSideSet, syncSideAggregate } from './workout-model.js'

const kg = { unit: 'kg', to: 'kg' }

describe('parseShorthand (O3)', () => {
  it('reads weight x reps, and weight x reps x sets', () => {
    expect(parseShorthand('100x5', kg)).toEqual([{ w: 100, r: 5 }])
    expect(parseShorthand('100x5x3', kg)).toEqual([{ w: 100, r: 5 }, { w: 100, r: 5 }, { w: 100, r: 5 }])
  })
  it('takes x, × and *, any case, with or without spaces', () => {
    for (const s of ['100 x 5 x 3', '100X5X3', '100×5×3', '100*5*3', '  100 *5x 3 ']) {
      expect(parseShorthand(s, kg), s).toHaveLength(3)
    }
  })
  it('reads a decimal point or a decimal comma, like the weight field', () => {
    expect(parseShorthand('102.5x5', kg)).toEqual([{ w: 102.5, r: 5 }])
    expect(parseShorthand('100,5x5', kg)).toEqual([{ w: 100.5, r: 5 }])
  })
  it('reads digits from other scripts', () => {
    expect(parseShorthand('١٠٠x٥', kg)).toEqual([{ w: 100, r: 5 }])
  })
  it('converts a weight typed in the other unit, exactly', () => {
    expect(parseShorthand('225lb x 5', kg)).toEqual([{ w: 102.0583, r: 5 }])
    expect(parseShorthand('225 lbs x5', kg)).toEqual([{ w: 102.0583, r: 5 }])
    expect(parseShorthand('100kg x 5', { unit: 'lb', to: 'lb' })).toEqual([{ w: 220.4623, r: 5 }])
    expect(parseShorthand('100kgx5', kg)).toEqual([{ w: 100, r: 5 }])
  })
  it('reads an exercise shown in its own unit, and stores it in the profile unit', () => {
    // A dumbbell pinned to lb on a kg profile: 45 typed is 45 lb.
    expect(parseShorthand('45x10', { unit: 'lb', to: 'kg' })).toEqual([{ w: 20.4117, r: 10 }])
  })
  it('a bodyweight exercise takes bare reps, and added load with + or a unit', () => {
    const bw = { ...kg, bodyweight: true }
    expect(parseShorthand('12', bw)).toEqual([{ w: 0, r: 12 }])
    expect(parseShorthand('+10x8x2', bw)).toEqual([{ w: 10, r: 8 }, { w: 10, r: 8 }])
    expect(parseShorthand('10kg x 8', bw)).toEqual([{ w: 10, r: 8 }])
  })
  it('does not guess on a bodyweight exercise: 10x3 could be sets or load', () => {
    expect(parseShorthand('10x3', { ...kg, bodyweight: true })).toBeNull()
  })
  it('a bare number is not a set of a loaded exercise, nor is a + load', () => {
    expect(parseShorthand('12', kg)).toBeNull()
    expect(parseShorthand('+10x8', kg)).toBeNull()
  })
  it('refuses what is out of range or not a whole rep', () => {
    expect(parseShorthand('2001x5', kg)).toBeNull()
    // A comma before three digits could group thousands: not read as 1 kg.
    expect(parseShorthand('1,000x5', kg)).toBeNull()
    expect(parseShorthand('20.125x5', kg)).toEqual([{ w: 20.125, r: 5 }])
    expect(parseShorthand('100x0', kg)).toBeNull()
    expect(parseShorthand('100x1000', kg)).toBeNull()
    expect(parseShorthand('100x5.5', kg)).toBeNull()
    expect(parseShorthand(`100x5x${SHORTHAND_MAX_SETS + 1}`, kg)).toBeNull()
    expect(parseShorthand('100x5x0', kg)).toBeNull()
    expect(SHORTHAND_MAX_SETS).toBe(20)
  })
  it('refuses anything else', () => {
    for (const s of ['', '   ', 'abc', '100', '100x', 'x5', '100x5x3x2', '100-5', '100x5 bench', '100 5 3', '20 x 5\n30 x 4', '20 x 5 30 x 4', '1 00 x 5', null, undefined, 42]) {
      expect(parseShorthand(s, kg), String(s)).toBeNull()
    }
    expect(parseShorthand('1 2', { ...kg, bodyweight: true })).toBeNull()
  })
})

describe('applyShorthand', () => {
  const entry = sets => ({ id: '0025', target: { reps: 5, weight: 100 }, sets })
  it('the typed sets take the place of the plan\'s untouched rows, done', () => {
    const e = entry([{ w: 100, r: 5, done: false }, { w: 100, r: 5, done: false }])
    const out = applyShorthand(e, [{ w: 105, r: 4 }, { w: 105, r: 4 }, { w: 105, r: 3 }])
    expect(out.sets).toEqual([{ w: 105, r: 4, done: true }, { w: 105, r: 4, done: true }, { w: 105, r: 3, done: true }])
    expect(e.sets).toHaveLength(2) // the entry itself is left alone
  })
  it('keeps warm-ups and rows already done, and appends after them', () => {
    const warm = { w: 50, r: 5, done: false, phase: 'warmup' }
    const done = { w: 100, r: 5, done: true }
    const out = applyShorthand(entry([warm, done, { w: 100, r: 5, done: false }]), [{ w: 100, r: 4 }])
    expect(out.sets).toEqual([warm, done, { w: 100, r: 4, done: true }])
  })
  it('typing again adds to what was typed', () => {
    const once = applyShorthand(entry([{ w: 100, r: 5, done: false }]), [{ w: 100, r: 5 }])
    const twice = applyShorthand(once, [{ w: 90, r: 8 }])
    expect(twice.sets.map(s => [s.w, s.r, s.done])).toEqual([[100, 5, true], [90, 8, true]])
  })
  it('a per-side exercise logs the reps typed on each side', () => {
    const out = applyShorthand(entry([]), [{ w: 20, r: 10 }], { perSide: true })
    const [row] = out.sets
    expect(isSideSet(row)).toBe(true)
    expect(row.sides.L).toMatchObject({ w: 20, r: 10, done: true })
    expect(row.sides.R).toMatchObject({ w: 20, r: 10, done: true })
    expect(row).toMatchObject({ w: 20, r: 20, done: true })
  })
  it('a per-side row with one side logged is kept', () => {
    const half = syncSideAggregate((() => { const s = makeSideSet({ w: 20, r: 20 }); return { ...s, sides: { L: { ...s.sides.L, r: 10, done: true }, R: { ...s.sides.R, r: 10, done: false } } } })())
    const untouched = makeSideSet({ w: 20, r: 20 })
    const out = applyShorthand(entry([half, untouched]), [{ w: 20, r: 8 }], { perSide: true })
    expect(out.sets).toHaveLength(2)
    expect(out.sets[0]).toBe(half)
    expect(out.sets[0].sides.L.done).toBe(true)
    expect(out.sets[1].sides.L).toMatchObject({ r: 8, done: true })
  })
  it('preserves band selections on replaced work rows and subsequent entries', () => {
    const open = [{ w: 0, r: 12, done: false, bands: ['red'] }, { w: 0, r: 12, done: false, bands: ['red'] }]
    const first = applyShorthand(entry(open), [{ w: 0, r: 10 }, { w: 0, r: 10 }, { w: 0, r: 10 }])
    expect(first.sets.map(s => s.bands)).toEqual([['red'], ['red'], ['red']])
    const second = applyShorthand(first, [{ w: 0, r: 8 }])
    expect(second.sets[3].bands).toEqual(['red'])
  })
  it('does not re-add bands to an open row whose bands were cleared', () => {
    const open = [{ w: 60, r: 5, done: false, bands: ['red'] }, { w: 60, r: 5, done: false }]
    const out = applyShorthand(entry(open), [{ w: 60, r: 5 }, { w: 60, r: 5 }])
    expect(out.sets[0].bands).toEqual(['red'])
    expect(out.sets[1].bands).toBeUndefined()
  })
})
