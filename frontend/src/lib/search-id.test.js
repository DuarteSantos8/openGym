// A plan file, a share link or an import names an exercise only by its catalogue id, so the search
// finds one by it (#2323).
import { expect, it } from 'vitest'
import { CATALOGUE, EXIDX, searchExercises, similarExercises } from './exercises.ts'
import { EXALIAS } from './exercises-data.js'

const ids = q => searchExercises(CATALOGUE, q).map(e => e.id)

it('finds an exercise by its catalogue id, and nothing else', () => {
  expect(EXIDX['0579'].n).toBe('lever front pulldown')
  expect(ids('0579')).toEqual(['0579'])
  expect(ids(' 0579 ')).toEqual(['0579'])
  expect(ids('10189')).toEqual(['10189'])
  expect(similarExercises(CATALOGUE, '0579', searchExercises(CATALOGUE, '0579'))).toEqual([])
})

it('finds the exercise a drawing’s id stands for', () => {
  const [drawing, exercise] = Object.entries(EXALIAS).find(([, to]) => EXIDX[to])
  expect(ids(drawing)).toEqual([exercise])
})

it('needs the whole id: a part of one, or an unknown one, finds nothing', () => {
  for (const q of ['579', '057', '05790', '99999']) expect(ids(q), q).toEqual([])
})

it('leaves a number in a name to the name', () => {
  expect(ids('45').length).toBeGreaterThan(1)
  expect(ids('45')).not.toContain('0045')
  expect(ids('0579 pulldown')).toEqual([])
})

it('keeps the exercises that have the number in their name, after the one with the id', () => {
  const own = { id: 'c1', n: '1000 m row', bp: 'cardio', eq: 'rower', tg: 'cardiovascular system' }
  expect(EXIDX['1000']).toBeTruthy()
  expect(searchExercises([own, ...CATALOGUE], '1000').map(e => e.id)).toEqual(['1000', 'c1'])
})

it('only finds what the list holds', () => {
  expect(searchExercises(CATALOGUE.filter(e => e.bp === 'chest'), '0579')).toEqual([])
})
