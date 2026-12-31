import { describe, expect, test } from 'vitest'
import { setTrend, setTrendsFor, lastTimeBefore, trendGlyph, trendLabel, setTrendOn } from './set-trend.js'

const set = (w, r, extra = {}) => ({ w, r, done: true, ...extra })

describe('setTrend (#907)', () => {
  test('weight first, then reps', () => {
    expect(setTrend(set(80, 8), set(77.5, 8))).toMatchObject({ dir: 1, by: 'w', delta: 2.5 })
    expect(setTrend(set(80, 7), set(80, 7))).toMatchObject({ dir: 0 })
    expect(setTrend(set(75, 5), set(75, 6))).toMatchObject({ dir: -1, by: 'r', delta: -1 })
    expect(setTrend(set(80, 9), set(77.5, 8))).toMatchObject({ dir: 1, by: 'w' })
    expect(setTrend(set(70, 6), set(75, 6))).toMatchObject({ dir: -1, by: 'w' })
  })
  test('weight and reps pulling apart are settled by the estimated 1RM', () => {
    // 70 × 6 (e1RM 84) beats 60 × 8 (76), the issue's example
    expect(setTrend(set(70, 6), set(60, 8))).toMatchObject({ dir: 1, by: 'e1rm' })
    expect(setTrend(set(60, 12), set(80, 5))).toMatchObject({ dir: -1, by: 'e1rm' })
  })
  test('on an assisted machine less help is better', () => {
    expect(setTrend(set(20, 8), set(25, 8), { assisted: true })).toMatchObject({ dir: 1, by: 'w', delta: -5 })
    expect(setTrend(set(30, 10), set(25, 8), { assisted: true })).toMatchObject({ dir: -1, by: 'w' })
  })
  test('bodyweight sets go by reps', () => {
    expect(setTrend(set(0, 12), set(0, 10))).toMatchObject({ dir: 1, by: 'r', delta: 2 })
  })
  test('holds by seconds, cardio by minutes then speed', () => {
    expect(setTrend({ sec: 45, done: true }, { sec: 40, done: true }, { mode: 'time' })).toMatchObject({ dir: 1, by: 'sec', delta: 5 })
    expect(setTrend({ min: 20, speed: 10, done: true }, { min: 25, speed: 9, done: true }, { mode: 'cardio' })).toMatchObject({ dir: -1, by: 'min' })
    expect(setTrend({ min: 20, speed: 10, done: true }, { min: 20, speed: 9, done: true }, { mode: 'cardio' })).toMatchObject({ dir: 1, by: 'speed' })
  })
  test('nothing for warm-ups or empty sets', () => {
    expect(setTrend(set(40, 5, { warmup: true, phase: 'warmup' }), set(40, 5))).toBe(null)
    expect(setTrend(set(80, 0), set(80, 8))).toBe(null)
    expect(setTrend(set(80, 8), null)).toBe(null)
  })
})

describe('setTrendsFor', () => {
  const entry = {
    id: 'barbell bench press', target: { mode: 'reps' },
    sets: [
      { w: 40, r: 5, done: true, phase: 'warmup' },
      set(80, 8), set(80, 7), set(70, 6), { w: 75, r: 5, done: false },
    ],
  }
  const last = { sets: [set(77.5, 8), set(80, 7), set(60, 8), set(75, 6)], target: { mode: 'reps' } }
  test('work set N against work set N, skipping warm-ups and sets not done', () => {
    const out = setTrendsFor(entry, last)
    expect(out.map(trendGlyph)).toEqual(['', '↑', '=', '↑', ''])
  })
  test('a set with no counterpart says nothing', () => {
    const out = setTrendsFor(entry, { sets: [set(77.5, 8)] })
    expect(out.map(trendGlyph)).toEqual(['', '↑', '', '', ''])
  })
  test('a hold against rep sets compares nothing', () => {
    expect(setTrendsFor({ ...entry, target: { mode: 'time' } }, last).every(x => x == null)).toBe(true)
  })
  test('per-side sets compare their summary, once both sides are done', () => {
    const side = (w, r, done = true) => ({ w, r, done })
    const e = { id: 'dumbbell lunge', target: { mode: 'reps' }, sets: [
      { w: 20, r: 16, done: true, sides: { L: side(20, 8), R: side(20, 8) } },
      { w: 20, r: 14, done: false, sides: { L: side(20, 7), R: side(20, 7, false) } },
    ] }
    const prev = { sets: [{ w: 20, r: 14, done: true }, { w: 20, r: 14, done: true }] }
    expect(setTrendsFor(e, prev).map(trendGlyph)).toEqual(['↑', ''])
  })
  // #1657: 2 × 12 kg logged per bell is heavier than 20 kg logged as both bells together.
  test('dumbbells logged as both last time and per bell today compare in today\'s meaning', () => {
    const side = (w, r) => ({ w, r, done: true })
    const lunge = w => ({ w, r: 16, done: true, sides: { L: side(w, 8), R: side(w, 8) } })
    const today = { id: '0381', target: { mode: 'reps', side: true, dbLoad: 'each' }, sets: [lunge(12), lunge(12)] }
    const nov6 = { sets: [lunge(20), lunge(20)], target: { mode: 'reps', side: true, dbLoad: 'total' } }
    expect(setTrendsFor(today, nov6).map(trendGlyph)).toEqual(['↑', '↑'])
    // The same meaning both times compares the numbers as they are.
    expect(setTrendsFor(today, { ...nov6, target: { ...nov6.target, dbLoad: 'each' } }).map(trendGlyph)).toEqual(['↓', '↓'])
  })
  test('a goblet lift holds one bell, so per bell and both together never convert', () => {
    const side = (w, r) => ({ w, r, done: true })
    const split = w => ({ w, r: 16, done: true, sides: { L: side(w, 8), R: side(w, 8) } })
    const today = { id: '3691', target: { mode: 'reps', side: true, dbLoad: 'each' }, sets: [split(16), split(16)] }
    const last = { sets: [split(20), split(20)], target: { mode: 'reps', side: true, dbLoad: 'total' } }
    expect(setTrendsFor(today, last).map(trendGlyph)).toEqual(['↓', '↓'])
  })
})

describe('lastTimeBefore', () => {
  const ex = 'barbell squat'
  const wk = (id, d, w) => ({ id, d, start: new Date(d + 'T10:00:00').getTime(), entries: [{ id: ex, target: { mode: 'reps' }, sets: [set(w, 5)] }] })
  const S = { workouts: [wk('a', '2026-10-01', 100), wk('b', '2026-10-05', 105), wk('c', '2026-10-09', 110)] }
  test('an old workout is held against the one before it, never a later one', () => {
    expect(lastTimeBefore(S, S.workouts[1], S.workouts[1].entries[0]).sets[0].w).toBe(100)
    expect(lastTimeBefore(S, S.workouts[0], S.workouts[0].entries[0])).toBe(null)
    expect(lastTimeBefore(S, S.workouts[2], S.workouts[2].entries[0]).sets[0].w).toBe(105)
  })
})

describe('labels and the switch', () => {
  test('say what changed, in plain words', () => {
    expect(trendLabel({ dir: 1, by: 'w', delta: 2.5 }, 'kg')).toBe('2.5 kg more than last time')
    expect(trendLabel({ dir: -1, by: 'w', delta: -5 }, 'lb')).toBe('5 lb less than last time')
    expect(trendLabel({ dir: 1, by: 'w', delta: -5 }, 'kg')).toBe('5 kg less help than last time')
    expect(trendLabel({ dir: -1, by: 'r', delta: -1 })).toBe('1 rep fewer than last time')
    expect(trendLabel({ dir: 1, by: 'r', delta: 2 })).toBe('2 more reps than last time')
    expect(trendLabel({ dir: 0, by: 'w', delta: 0 })).toBe('Same as last time')
    expect(trendLabel({ dir: 1, by: 'e1rm', delta: 4 })).toBe('Better estimated 1RM than last time')
    expect(trendLabel(null)).toBe('')
  })
  test('on unless switched off', () => {
    expect(setTrendOn({})).toBe(true)
    expect(setTrendOn({ setTrend: false })).toBe(false)
  })
})

// Discord: 30 lb as entered last time, 15 each today, and a down arrow. Nothing says whether the 30
// was one bell or both, so an arrow needs both readings to agree.
describe('a dumbbell weight logged as entered beside one that says what it means', () => {
  const PRESS = '0289'
  const e = (sets, dbLoad) => ({ id: PRESS, target: { mode: 'reps', ...(dbLoad ? { dbLoad } : {}) }, sets })
  const glyphs = (today, last) => setTrendsFor(today, { sets: last.sets, target: last.target }).map(trendGlyph)
  test('no arrow while it could be either', () => {
    expect(glyphs(e([set(15, 8)], 'each'), e([set(30, 8)]))).toEqual([''])
    expect(glyphs(e([set(30, 8)]), e([set(15, 8)], 'each'))).toEqual([''])
    expect(glyphs(e([set(30, 8)], 'total'), e([set(15, 8)]))).toEqual([''])
  })
  test('an arrow where both readings say the same', () => {
    expect(glyphs(e([set(35, 8)], 'each'), e([set(30, 8)]))).toEqual(['↑'])
    expect(glyphs(e([set(12, 8)], 'each'), e([set(30, 8)]))).toEqual(['↓'])
  })
  test('one bell means the same either way', () => {
    expect(setTrendsFor({ id: '0292', target: { mode: 'reps', dbLoad: 'each' }, sets: [set(15, 8)] }, { sets: [set(30, 8)], target: { mode: 'reps' } }).map(trendGlyph)).toEqual(['↓'])
  })
})
