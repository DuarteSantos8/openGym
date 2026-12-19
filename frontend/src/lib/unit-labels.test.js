import { afterEach, describe, expect, it } from 'vitest'
import { _setLangState } from './i18n-core.ts'
import ru from '../locales/ru.js'
import ar from '../locales/ar.js'
import bn from '../locales/bn.js'
import he from '../locales/he.js'
import { unitText, fmtUnit } from './format.ts'
import { exLine } from './history.ts'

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

  it('uses the existing kilogram wording in Arabic and Bengali', () => {
    _setLangState('ar', ar, null, null)
    expect(unitText('kg')).toBe('كغ')
    _setLangState('bn', bn, null, null)
    expect(unitText('kg')).toBe('কেজি')
    _setLangState('he', he, null, null)
    expect(unitText('kg')).toBe('ק״ג')
  })
})
