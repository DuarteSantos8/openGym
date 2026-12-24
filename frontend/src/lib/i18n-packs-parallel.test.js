// @vitest-environment happy-dom
/* A start in another language than English loads three packs. The words and the exercise names are
   fetched side by side and the app switches as soon as those two are here; the steps, the biggest
   by far, are fetched after them (1.4.9), or a slow line kept the app in English for all three. */
import { describe, expect, it, vi } from 'vitest'

const log = vi.hoisted(() => [])
vi.mock('../locales/de.js', async () => {
  log.push('words')
  await new Promise(r => setTimeout(r, 30))
  log.push('words done')
  return { default: { Plan: 'Plan (de)' } }
})
const steps = vi.hoisted(() => ({ de: null, fr: null, frWords: null, en: 0 }))
vi.mock('../instr/de.js', async () => { log.push('steps'); await new Promise(r => { steps.de = r }); return { default: { '0025': ['Leg dich hin.'] } } })
vi.mock('../exercise-names/de.js', () => { log.push('names'); return { default: { '0025': 'Bankdrücken' } } })
vi.mock('../locales/fr.js', async () => { await new Promise(r => { steps.frWords = r }); return { default: { Plan: 'Plan (fr)' } } })
vi.mock('../instr/fr.js', () => ({ default: {} }))
vi.mock('../exercise-names/fr.js', () => ({ default: {} }))
vi.mock('../instr/en.js', () => { steps.en++; return { default: { '0025': ['Lie down.'] } } })

import { setLang, t, getLang, onLangChange, instrFor, exerciseNameFor, getWordsVersion } from './i18n.js'
import { getVersion } from './i18n-core.ts'

const until = async ok => { for (let i = 0; i < 200 && !ok(); i++) await new Promise(r => setTimeout(r, 10)); expect(ok()).toBe(true) }
const BENCH = { id: '0025', n: 'Barbell bench press' }

describe('setLang', () => {
  it('fetches words and names side by side and switches before the steps are here', async () => {
    const told = []
    onLangChange(() => told.push([getLang(), instrFor(BENCH).join()]))
    const all = setLang('de')
    await until(() => getLang() === 'de')
    expect(t('Plan')).toBe('Plan (de)')
    expect(exerciseNameFor(BENCH)).toContain('Bankdrücken')
    expect(log.indexOf('names')).toBeLessThan(log.indexOf('words done'))
    expect(told).toHaveLength(1)
    // On their way: neither the English steps nor a load of the English pack.
    await until(() => !!steps.de)
    expect(instrFor(BENCH)).toEqual([])
    expect(steps.en).toBe(0)
    const words = getWordsVersion(), version = getVersion()

    // Left for French and picked again before French is here: that starts nothing new, and both the
    // German steps and the late French words find the right language.
    const french = setLang('fr')
    await until(() => !!steps.frWords)
    await setLang('de')
    steps.de()
    await all
    expect(instrFor(BENCH)).toEqual(['Leg dich hin.'])
    steps.frWords()
    await french
    expect(getLang()).toBe('de')
    expect(t('Plan')).toBe('Plan (de)')
    expect(told.at(-1)).toEqual(['de', 'Leg dich hin.'])
    // The steps draw the page again, and leave what is made from the words alone.
    expect(getVersion()).toBeGreaterThan(version)
    expect(getWordsVersion()).toBe(words)
  })

  it('keeps the steps it has when only the English names in brackets are switched', async () => {
    const words = getWordsVersion()
    const seen = []
    const off = onLangChange(() => seen.push(instrFor(BENCH).join()))
    await setLang('de', false)
    off()
    expect(seen).toEqual(['Leg dich hin.'])
    expect(getWordsVersion()).toBeGreaterThan(words)
  })

  it('ends on the last choice when a display switch goes there and back before the first is through', async () => {
    await setLang('de', true)
    const there = setLang('de', false)
    await setLang('de', true)
    await there
    expect(exerciseNameFor(BENCH)).toContain('(')
  })
})
