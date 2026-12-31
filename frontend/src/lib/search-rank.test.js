// What people type at the gym finds the lift they mean (search-rank.queries.js). Tune the ranking in
// lib/exercises.ts against the whole list, not against the one search somebody reported.
import { describe, expect, it } from 'vitest'
import { CATALOGUE, EXIDX, matchExercise, searchExercises } from './exercises.ts'
import { WANTED } from './search-rank.queries.js'


const first = (q, n = 3) => searchExercises(CATALOGUE, q).slice(0, n)
const ids = (q, n) => first(q, n).map(e => e.id)

it.each(WANTED)('"%s" has its lift in the first three', (q, wanted) => {
  const top = first(q)
  expect(top.some(e => (typeof wanted === 'string' ? e.id === wanted : wanted.test(e.n))), top.map(e => e.n).join(' ; ')).toBe(true)
})

describe('a bare word opens on the lift people mean', () => {
  it.each([
    ['squat', '0043'], ['curls', '0031'], ['ohp', '1162'], ['press ups', '0662'], ['pullups', '0652'], ['deadlift', '0032'],
    ['side raises', '0334'], ['bodyweight squat', '1197'], ['forearm', '0126'], ['rower', '1161'], ['running', '0685'],
    ['farmers walk', '2133'], ['single arm row', '0292'], ['1-arm row', '0292'], ['core', '0274'],
  ])('%s', (q, id) => { expect(ids(q, 1)).toEqual([id]) })
})

it('lists a plain name before the same name with something in brackets', () => {
  const names = searchExercises(CATALOGUE, 'russian twist').map(e => e.n)
  expect(names[0]).toBe('russian twist')
  expect(names.indexOf('dumbbell russian twist')).toBeLessThan(names.indexOf('russian twist (with medicine ball)'))
})

it('guesses at typos only for a word nothing has', () => {
  // "power" and "lower" are one letter from "rower".
  expect(searchExercises(CATALOGUE, 'rower').every(e => /row/.test(e.n))).toBe(true)
  expect(first('romainian deadlift', 1)[0].n).toMatch(/romanian deadlift/)
})

it('still finds an exercise of your own that is named the way it was typed', () => {
  const own = [
    { id: 'c1', n: 'Clean & Jerk', bp: 'full body', eq: 'barbell', custom: true },
    { id: 'c2', n: 'Scott curl', bp: 'upper arms', eq: 'barbell', custom: true },
  ]
  const list = [...own, ...CATALOGUE]
  expect(searchExercises(list, 'clean & jerk').slice(0, 3)).toContain(own[0])
  expect(searchExercises(list, 'scott curl')[0]).toBe(own[1])
  expect(matchExercise(EXIDX['0070'], 'scott curl')).toBe(true)
  expect(matchExercise(EXIDX['0070'], 'hex bar')).toBe(false)
})

it.each(['squat', 'curl', 'deadlift', 'back squat', 'ohp', 'plank', 'running', 'core', 'press ups', 'hex bar deadlift'])(
  'opens "%s" on your own exercise of that name', q => {
    const own = { id: 'c1', n: q[0].toUpperCase() + q.slice(1), bp: 'upper legs', eq: 'barbell', custom: true }
    expect(searchExercises([own, ...CATALOGUE], q)[0]).toBe(own)
  })
