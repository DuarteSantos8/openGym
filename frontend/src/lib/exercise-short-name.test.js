// The name without the English one in brackets, for the workout's Next button and the Tools chips.
import { afterEach, expect, it } from 'vitest'
import { _setLangState, exerciseNameFor, exerciseShortName } from './i18n-core.ts'
import { exerciseShortText } from './format.ts'

const ex = { id: '0585', n: 'lever leg extension' }
const pack = { '0585': 'Beinstrecken an der Hebelmaschine' }
afterEach(() => { _setLangState('en') })

it('leaves the brackets out and nothing else', () => {
  _setLangState('de', {}, null, pack)
  expect(exerciseNameFor(ex)).toBe('Beinstrecken an der Hebelmaschine (lever leg extension)')
  expect(exerciseShortName(ex)).toBe('Beinstrecken an der Hebelmaschine')
  expect(exerciseShortText(ex)).toBe('Beinstrecken an der Hebelmaschine')
})
it('English, "English names only" and an exercise without a translation keep the English name', () => {
  expect(exerciseShortText(ex)).toBe('Lever Leg Extension')
  _setLangState('de', {}, null, pack, true, true)
  expect(exerciseShortName(ex)).toBe('lever leg extension')
  _setLangState('de', {}, null, {})
  expect(exerciseShortName(ex)).toBe('lever leg extension')
})
