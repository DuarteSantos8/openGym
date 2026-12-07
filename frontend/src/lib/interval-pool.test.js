import { describe, it, expect } from 'vitest'
import { EXIDX } from './exercises.js'
import { ACC_V } from './equipment.js'
import { INTERVAL_BUILTIN, INTERVAL_KINDS, intervalKind, intervalPool } from './interval-pool.js'

describe('the built-in moves', () => {
  it('are catalogue exercises with nothing but body weight, and of the kind they are listed under', () => {
    for (const kind of INTERVAL_KINDS) {
      for (const id of INTERVAL_BUILTIN[kind]) {
        const ex = EXIDX[id]
        expect(ex, id).toBeTruthy()
        expect(ex.eq, id).toBe('body weight')
        expect(ex.nd, id).toBeUndefined()
        expect(ex.ds, id).toBeUndefined()
      }
    }
  })

  it('give every kind enough to fill a session without repeating', () => {
    for (const kind of INTERVAL_KINDS) expect(INTERVAL_BUILTIN[kind].length, kind).toBeGreaterThanOrEqual(6)
  })
})

describe('intervalKind', () => {
  it('reads the movement pattern, then the body part', () => {
    expect(intervalKind(EXIDX['0336'])).toBe('legs')     // dumbbell lunge
    expect(intervalKind(EXIDX['0549'])).toBe('legs')     // kettlebell swing, a hinge
    expect(intervalKind(EXIDX['0662'])).toBe('upper')    // push-up
    expect(intervalKind(EXIDX['6211'])).toBe('core')     // bicycle crunch
    expect(intervalKind(EXIDX['1160'])).toBe('cardio')   // burpee
  })

  it('leaves out a barbell or a machine, a stretch, and a distance', () => {
    expect(intervalKind(EXIDX['0043'])).toBeNull()       // barbell full squat
    expect(intervalKind(EXIDX['4930'])).toBeNull()       // lunge stretch
    expect(intervalKind({ id: 'x', eq: 'body weight', bp: 'cardio', cat: 'cardio', ds: 1 })).toBeNull()
    expect(intervalKind(null)).toBeNull()
  })
})

describe('intervalPool', () => {
  const S = { routines: [{ id: 'r', ex: [{ id: '0336' }, { id: '0043' }] }], workouts: [{ entries: [{ id: '0549' }, { id: '0662' }] }] }

  it('gives the kinds asked for, the built-in moves first and then yours', () => {
    const pool = intervalPool(S, ['legs', 'core'])
    expect(Object.keys(pool)).toEqual(['legs', 'core'])
    expect(pool.legs.slice(0, INTERVAL_BUILTIN.legs.length)).toEqual(INTERVAL_BUILTIN.legs)
    expect(pool.legs).toEqual(expect.arrayContaining(['0336', '0549']))
    expect(pool.legs).not.toContain('0043')
    expect(pool.core).toEqual(INTERVAL_BUILTIN.core)
  })

  it('lists an exercise once, even one that is built in and yours', () => {
    const pool = intervalPool(S, ['upper'])
    expect(pool.upper.filter(id => id === '0662')).toHaveLength(1)
  })

  it('keeps to what the active gym has', () => {
    const home = { ...S, equipFilterOn: true, activeEquipId: 'home', equipProfiles: [{ id: 'home', name: 'Home', equipment: ['kettlebell'], accV: ACC_V }] }
    const pool = intervalPool(home, ['legs'])
    expect(pool.legs).toContain('0549')
    expect(pool.legs).not.toContain('0336')
    expect(pool.legs).toEqual(expect.arrayContaining(INTERVAL_BUILTIN.legs))
  })

  it('leaves out an exercise you merged into another, built in or yours', () => {
    const merged = { ...S, exMerged: { '3948': { into: '0612', _ts: 1 }, '0336': { into: '0549', _ts: 1 }, '0612': { into: null, _ts: 2 } } }
    const pool = intervalPool(merged, ['legs'])
    expect(pool.legs).not.toContain('3948')
    expect(pool.legs).not.toContain('0336')
    expect(pool.legs).toContain('0612') // an undone merge (into: null) hides nothing
    expect(pool.legs).toContain('0549')
  })

  it('keeps a built-in move to the kind it is listed under, even when you train it too', () => {
    // A mountain climber is listed under core and reads as cardio: in both pools it could come twice running.
    const pool = intervalPool({ routines: [{ id: 'r', ex: [{ id: '0630' }] }] })
    expect(pool.core).toContain('0630')
    expect(pool.cardio).not.toContain('0630')
    const all = Object.values(pool).flat()
    expect(all.length).toBe(new Set(all).size)
  })

  it('ignores a kind it does not know, and copes with an empty state', () => {
    expect(intervalPool({}, ['legs', 'arms'])).toEqual({ legs: INTERVAL_BUILTIN.legs })
    expect(Object.keys(intervalPool(undefined))).toEqual(INTERVAL_KINDS)
    expect(intervalPool(null, ['core'])).toEqual({ core: INTERVAL_BUILTIN.core })
  })
})
