import { afterEach, expect, test } from 'vitest'
import { _setLangState } from '../i18n-core.js'
import { formatNutrition } from './format.js'
afterEach(() => _setLangState('en', {}, null, null))
test('nutrition uses the UI locale and retains three places without padding whole amounts', () => {
  _setLangState('en', {}, null, null)
  expect(formatNutrition(0.024)).toBe('0.024')
  expect(formatNutrition(300)).toBe('300')
  _setLangState('de', {}, null, null)
  expect(formatNutrition(0.024)).toBe('0,024')
  expect(formatNutrition(2.4)).toBe('2,4')
})
test('a total no entry knows is unknown, never a zero', async () => {
  const { formatTotal } = await import('./format.js')
  _setLangState('en', {}, null, null)
  // Two entries, neither says the nutrient: nothing is known about it.
  expect(formatTotal({ value: 0, unknown: 2 }, 2)).toBe('–')
  // One of two says it: the known part is the total, and the note says the rest is unknown.
  expect(formatTotal({ value: 120, unknown: 1 }, 2)).toBe('120')
  // A real zero that was logged stays a zero.
  expect(formatTotal({ value: 0, unknown: 0 }, 1)).toBe('0')
  // No entries at all: the caller says there is nothing logged; the number is what it is.
  expect(formatTotal({ value: 0, unknown: 0 }, 0)).toBe('0')
})
