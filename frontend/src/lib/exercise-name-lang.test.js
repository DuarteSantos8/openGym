// @vitest-environment happy-dom
/* Exercise names in a language of their own (S.exLang): the app in English with the names in
   Portuguese, or the other way round, and '' following the app as before. */
import { describe, expect, it } from 'vitest'
import { setLang, getLang, t, exerciseNameFor, namesLangOf } from './i18n.js'

const bench = { id: '0025', n: 'barbell bench press' }

describe('exercise name language', () => {
  it('shows Portuguese names in an English app', async () => {
    await setLang('en', true, false, 'pt-BR')
    expect(getLang()).toBe('en')
    expect(t('Plan')).toBe('Plan')
    expect(exerciseNameFor(bench).toLowerCase()).toBe('supino com barra (barbell bench press)')
  })

  it('keeps the English switches of the name language', async () => {
    await setLang('en', false, false, 'pt-BR')
    expect(exerciseNameFor(bench).toLowerCase()).toBe('supino com barra')
    await setLang('en', true, true, 'pt-BR')
    expect(exerciseNameFor(bench)).toBe('barbell bench press')
  })

  it('shows English names in a Portuguese app', async () => {
    await setLang('pt-BR', true, false, 'en')
    expect(getLang()).toBe('pt-BR')
    expect(exerciseNameFor(bench)).toBe('barbell bench press')
  })

  it('keeps the last pick when an earlier one finishes loading after it', async () => {
    await setLang('en', true, false, '')
    const slow = setLang('en', true, false, 'de')
    await setLang('en', true, false, '')
    await slow
    expect(exerciseNameFor(bench)).toBe('barbell bench press')
  })

  it('keeps the language on screen when the app switches back while another one loads', async () => {
    await setLang('en', true, false, 'pt-BR')
    const slow = setLang('de', true, false, 'pt-BR')
    await setLang('en', true, false, 'pt-BR')
    await slow
    expect(getLang()).toBe('en')
    expect(t('Plan')).toBe('Plan')
  })

  it('follows the app when nothing or an unknown language is picked', async () => {
    await setLang('en', true, false, '')
    expect(exerciseNameFor(bench)).toBe('barbell bench press')
    await setLang('pt-BR', false, false, 'xx')
    expect(exerciseNameFor(bench).toLowerCase()).toBe('supino com barra')
    expect(namesLangOf({ exLang: '' }, 'de')).toBe('de')
    expect(namesLangOf({ exLang: 'pt-BR' }, 'en')).toBe('pt-BR')
    expect(namesLangOf(null, 'en')).toBe('en')
  })
})
