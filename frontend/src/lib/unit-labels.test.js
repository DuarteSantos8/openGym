import { afterEach, describe, expect, it } from 'vitest'
import { _setLangState } from './i18n-core.js'
import ru from '../locales/ru.js'
import { unitText, fmtUnit } from './format.js'
import { exLine } from './history.js'

afterEach(() => _setLangState('en', {}, null, null))

describe('weight unit labels', () => {
  it('kg follows the UI language', () => {
    _setLangState('ru', ru, null, null)
    expect(unitText('kg')).toBe('кг')
    expect(fmtUnit('kg')).toBe('кг')
    expect(exLine({ sets: 3, reps: 10, weight: 60 }, 'kg')).toBe('3 × 10 · 60 кг')
  })

  it('keeps English symbols in English', () => {
    expect(unitText('kg')).toBe('kg')
    expect(fmtUnit('lb')).toBe('lb')
  })
})
