// QA 1.4.7: the Spanish (and Catalan) body-up was named "(elevación en banco)", a bench raise it
// is not, and the Spanish barbell squat opened on the English description.
import { afterEach, expect, it } from 'vitest'
import { EXIDX } from './exercises.ts'
import { _setLangState, exerciseNameFor } from './i18n-core.ts'
import es from '../exercise-names/es.js'
import ca from '../exercise-names/ca.js'
import esDesc from '../exercise-desc/es.js'

afterEach(() => _setLangState('en', {}, null, null))

it('the body-up is a body-up in Spanish and Catalan, without a second name in brackets', () => {
  for (const pack of [es, ca]) {
    _setLangState(pack === es ? 'es' : 'ca', {}, null, pack)
    expect(exerciseNameFor(EXIDX['0137'])).toBe('body-up')
  }
})

it('the Spanish barbell squat and body-up have a Spanish description', () => {
  expect(esDesc['0043']).toMatch(/^Sentadilla profunda/)
  expect(esDesc['0137']).toMatch(/plancha sobre los antebrazos/)
})
