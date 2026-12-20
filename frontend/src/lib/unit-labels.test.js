import { afterEach, describe, expect, it } from 'vitest'
import { _setLangState } from './i18n-core.ts'
import ru from '../locales/ru.js'
import ar from '../locales/ar.js'
import bn from '../locales/bn.js'
import he from '../locales/he.js'
import { unitText, fmtUnit } from './format.ts'
import { exLine } from './history.ts'
import { fmtDist } from './distance.js'
import { fmtDuration } from './duration.js'
import { challengeCount } from './challenge-copy.js'
import { volumeParts } from './wrapped-cards.js'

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

  it('uses localized length, pace, volume and rate units in Russian', () => {
    _setLangState('ru', ru, null, null)
    expect(unitText('lb')).toBe('фунт')
    expect(unitText('t')).toBe('т')
    expect(unitText('k')).toBe('тыс.')
    expect(unitText('km')).toBe('км')
    expect(unitText('mi')).toBe('ми')
    expect(unitText('cm')).toBe('см')
    expect(unitText('in')).toBe('дюйм')
    expect(unitText('bpm')).toBe('уд/мин')
    expect(unitText('kcal')).toBe('ккал')
    expect(unitText('m')).toBe('м')
    expect(unitText('yd')).toBe('ярд')
    expect(unitText('ft')).toBe('фут')
    expect(unitText('km/h')).toBe('км/ч')
    expect(unitText('mph')).toBe('миль/ч')
    expect(fmtDist(5, 'km')).toBe('5 км')
    expect(fmtDuration(45)).toBe('45 с')
    expect(volumeParts(5000, 'kg')).toEqual({ value: '5', unit: 'т' })
    expect(challengeCount({ id: 'volume', n: 5000, u: 'kg', have: 2500 }, 'kg')).toContain('2,5 / 5 т')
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
