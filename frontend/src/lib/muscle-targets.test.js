import { describe, expect, test } from 'vitest'
import { weeklyMuscleSets, targetOf, statusOf, mostRoom, withTarget, withMuscle, targetMusclesOf, ADDABLE_MUSCLES, TARGET_MUSCLES, DEFAULT_TARGETS } from './muscle-targets.js'

const BENCH = '0025', SQUAT = '0043'
const TODAY = '2026-10-28'   // a Wednesday
const wk = (d, id, n, extra = {}) => ({ id: d + id, d, start: 1, entries: [{ id, sets: Array.from({ length: n }, () => ({ w: 60, r: 8, done: true })), ...extra }] })

describe('weekly sets per muscle', () => {
  test('counts this week’s working sets, primary 1, supporting 0.4, warm-ups and last week left out', () => {
    const S = { weekStart: 1, workouts: [
      wk('2026-10-26', BENCH, 4),
      wk('2026-10-27', SQUAT, 3),
      wk('2026-10-20', BENCH, 10),
      { id: 'warm', d: '2026-10-27', start: 1, entries: [{ id: BENCH, sets: [{ w: 40, r: 5, done: true, phase: 'warmup' }, { w: 60, r: 8, done: false }] }] },
    ] }
    const rows = Object.fromEntries(weeklyMuscleSets(S, TODAY).map(r => [r.slug, r]))
    expect(rows.chest).toMatchObject({ sets: 4, lo: 10, hi: 20, status: 'below' })
    expect(rows.triceps.sets).toBeCloseTo(1.6)
    expect(rows.quadriceps.sets).toBe(3)
    expect(Object.keys(rows)).toEqual(Object.keys(DEFAULT_TARGETS))
  })
  test('in range and above it', () => {
    expect(statusOf(10, [10, 20])).toBe('in')
    expect(statusOf(20, [10, 20])).toBe('in')
    expect(statusOf(21, [10, 20])).toBe('above')
    expect(statusOf(9.6, [10, 20])).toBe('below')
  })
  test('your own range wins, a broken one falls back to the default', () => {
    expect(targetOf({ muscleTargets: { chest: [12, 16] } }, 'chest')).toEqual([12, 16])
    expect(targetOf({ muscleTargets: { chest: [16, 12] } }, 'chest')).toEqual([10, 20])
    expect(targetOf({}, 'nope')).toBe(null)
  })
  test('setting a range: put in order, and the default stored as no override', () => {
    expect(withTarget({}, 'chest', [18, 12])).toEqual({ chest: [12, 18] })
    expect(withTarget({ chest: [12, 18] }, 'chest', [10, 20])).toEqual({})
    expect(withTarget({ chest: [12, 18] }, 'chest', null)).toEqual({})
  })
  test('the most room is the muscle furthest under its low end, by share', () => {
    const rows = [{ slug: 'a', sets: 0, lo: 4, status: 'below' }, { slug: 'b', sets: 5, lo: 10, status: 'below' }, { slug: 'c', sets: 30, lo: 10, status: 'above' }]
    expect(mostRoom(rows).slug).toBe('a')
    expect(mostRoom([{ slug: 'c', status: 'in' }])).toBe(null)
  })
})

describe('choosing the muscles on the list', () => {
  const inline = (d, tg, n) => ({ id: d + tg, d, start: 1, entries: [{ id: 'x' + tg, exercise: { tg }, sets: Array.from({ length: n }, () => ({ w: 20, r: 10, done: true })) }] })
  test('an untouched profile gets the default list itself', () => {
    expect(targetMusclesOf({})).toBe(TARGET_MUSCLES)
    expect(targetMusclesOf({ weeklyMuscles: {} })).toBe(TARGET_MUSCLES)
    expect(ADDABLE_MUSCLES).toEqual(['trapezius', 'serratus', 'forearm', 'obliques', 'lower-back', 'adductors', 'hip-flexors', 'tibialis'])
  })
  test('added muscles follow the defaults in body order, start at 4 to 12 and count their sets', () => {
    const S = { weekStart: 1, weeklyMuscles: { tibialis: true, forearm: true }, workouts: [inline('2026-10-26', 'shins', 5), inline('2026-10-27', 'forearms', 3)] }
    const rows = weeklyMuscleSets(S, TODAY)
    expect(rows.map(r => r.slug)).toEqual([...TARGET_MUSCLES, 'forearm', 'tibialis'])
    expect(rows.find(r => r.slug === 'forearm')).toMatchObject({ sets: 3, lo: 4, hi: 12, status: 'below' })
    expect(rows.find(r => r.slug === 'tibialis')).toMatchObject({ sets: 5, lo: 4, hi: 12, status: 'in' })
  })
  test('a removed muscle is off the list, keeps its saved range and gets it back when added again', () => {
    const S = { muscleTargets: { 'front-delts': [2, 6] }, weeklyMuscles: { 'front-delts': false } }
    expect(targetMusclesOf(S)).not.toContain('front-delts')
    expect(targetOf(S, 'front-delts')).toBe(null)
    expect(S.muscleTargets['front-delts']).toEqual([2, 6])
    const back = { ...S, weeklyMuscles: withMuscle(S.weeklyMuscles, 'front-delts', true) }
    expect(back.weeklyMuscles).toEqual({})
    expect(targetOf(back, 'front-delts')).toEqual([2, 6])
  })
  test('a neck exercise credits the traps once', () => {
    const S = { weekStart: 1, weeklyMuscles: { trapezius: true }, workouts: [inline('2026-10-27', 'levator scapulae', 4)] }
    expect(weeklyMuscleSets(S, TODAY).find(r => r.slug === 'trapezius').sets).toBe(4)
  })
  test('withMuscle keeps only real differences and known muscles', () => {
    expect(withMuscle({ nope: true, deltoids: true, chest: true, 'side-delts': false, forearm: 'yes' })).toEqual({ 'side-delts': false })
    expect(withMuscle({ forearm: true }, 'forearm', false)).toEqual({})
    expect(withMuscle(undefined)).toEqual({})
  })
  test('an added muscle at 4 to 12 is stored as no override', () => {
    expect(withTarget({}, 'forearm', [4, 12])).toEqual({})
    expect(withTarget({}, 'forearm', [6, 14])).toEqual({ forearm: [6, 14] })
  })
  test('most room never names a muscle that is off the list', () => {
    const S = { weekStart: 1, weeklyMuscles: { chest: false }, workouts: [] }
    const rows = weeklyMuscleSets(S, TODAY).map(r => r.slug === 'lats' ? { ...r, sets: 10 } : r)
    expect(rows.find(r => r.slug === 'chest')).toBeUndefined()
    expect(mostRoom(rows).slug).not.toBe('chest')
  })
})
