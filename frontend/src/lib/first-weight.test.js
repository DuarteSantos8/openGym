// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { DEF } from '../store/useStore.js'
import { firstBar, needsFirstWeight, tickedWithoutWeight } from './first-weight.ts'

const S = (over = {}) => ({ ...JSON.parse(JSON.stringify(DEF)), unit: 'kg', ...over })
const entry = (id = '0025', target = {}, plan) => ({ id, target: { sets: 3, reps: 8, weight: 0, mode: 'reps', ...target }, plan, sets: [] })
const done = (id, set) => [{ id: 'w', d: '2026-12-01', entries: [{ id, sets: [set] }] }]

describe('needsFirstWeight', () => {
  it('a weighted exercise nobody has done and no plan has a weight for', () => {
    expect(needsFirstWeight(S(), entry())).toBe(true)
    expect(needsFirstWeight(S(), entry('0025', {}, { kind: 'first' }))).toBe(true)
  })
  it('not with a weight in the plan, a computed one, or a remembered one', () => {
    expect(needsFirstWeight(S(), entry('0025', { weight: 40 }))).toBe(false)
    expect(needsFirstWeight(S(), entry('0025', {}, { kind: 'deload' }))).toBe(false)
    expect(needsFirstWeight(S({ exWeights: { '0025': { w: 60 } } }), entry())).toBe(false)
  })
  it('not once a set of it is logged, even one without a weight', () => {
    expect(needsFirstWeight(S({ workouts: done('0025', { w: 0, r: 8, done: true }) }), entry())).toBe(false)
    expect(needsFirstWeight(S({ workouts: done('0025', { w: 60, r: 8, done: false }) }), entry())).toBe(true)
    expect(needsFirstWeight(S({ workouts: done('0047', { w: 60, r: 8, done: true }) }), entry())).toBe(true)
  })
  it('not for body weight, holds or cardio', () => {
    expect(needsFirstWeight(S(), entry('0025', { bodyweight: true }))).toBe(false)
    expect(needsFirstWeight(S(), entry('0025', { mode: 'time', sec: 30 }))).toBe(false)
    expect(needsFirstWeight(S(), entry('3666', { mode: 'cardio', min: 10 }))).toBe(false)
  })
})

it('the bar is the person\'s own', () => {
  expect(firstBar(S(), '0025')).toBe(20)
  expect(firstBar(S({ barWeights: { '0025': 15 } }), '0025')).toBe(15)
})

describe('tickedWithoutWeight', () => {
  it('the first ticked work set at 0, never a warm-up or an open one', () => {
    expect(tickedWithoutWeight([{ w: 0, r: 8, done: true, phase: 'warmup', warmup: true }, { w: 0, r: 8 }])).toBeNull()
    expect(tickedWithoutWeight([{ w: 20, r: 8, done: true }, { w: 0, r: 8, done: true }])).toEqual({ i: 1, side: null })
    expect(tickedWithoutWeight([{ w: 20, r: 8, done: true }])).toBeNull()
  })
  it('names the side of a per-side set', () => {
    const sides = (l, r) => [{ sides: { L: l, R: r } }]
    expect(tickedWithoutWeight(sides({ w: 10, r: 8, done: true }, { w: 0, r: 8, done: true }))).toEqual({ i: 0, side: 'R' })
    expect(tickedWithoutWeight(sides({ w: 0, r: 8 }, { w: 0, r: 8 }))).toBeNull()
  })
})
