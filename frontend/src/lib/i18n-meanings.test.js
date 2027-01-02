import { describe, it, expect, afterEach } from 'vitest'
import { _setLangState } from './i18n-core.ts'
import { monthLong, weekdayInText, setCount, rangeLabel, MONTHS_LONG, DAYN, capFirst } from './format.ts'
import de from '../locales/de.js'
import cs from '../locales/cs.js'
import he from '../locales/he.js'
import ru from '../locales/ru.js'
import vi from '../locales/vi.js'

// One English word with two meanings, and words that need the language's own form (#2042).
const use = (lang, pack) => _setLangState(lang, pack)
afterEach(() => use('en', {}))

describe('names of months and weekdays', () => {
  it('are the English ones in English', () => {
    use('en', {})
    expect(MONTHS_LONG.map((_, i) => monthLong(i))).toEqual(MONTHS_LONG)
    expect(DAYN.map((_, i) => weekdayInText(i))).toEqual(DAYN)
  })
  it('give the long May, and a weekday as it stands inside a sentence', () => {
    use('cs', cs)
    expect(monthLong(4)).toBe('Květen')
    expect(weekdayInText(1)).toBe('pondělí')
    use('de', de)
    expect(weekdayInText(1)).toBe('Montag')
    use('he', he)
    expect(weekdayInText(1)).toBe('יום שני')
    use('vi', vi)
    expect(monthLong(4)).toBe('Tháng 5')
  })
})

describe('counts and ranges', () => {
  it('takes the form from the number and shows what it is given', () => {
    use('en', {})
    expect([setCount(1), setCount(2), setCount(12, '3/12'), setCount(0.2, '<1')]).toEqual(['1 set', '2 sets', '3/12 sets', '<1 sets'])
    use('ru', ru)
    expect(new Set([setCount(1), setCount(2), setCount(5)].map(s => s.replace(/\d+\s*/, ''))).size).toBe(3)
  })
  it('keeps the short English ranges and uses the unit of the language elsewhere', () => {
    use('en', {})
    expect([rangeLabel(1, 'month'), rangeLabel(90, 'day'), rangeLabel(1, 'year')]).toEqual(['1M', '90d', '1Y'])
    use('ru', ru)
    expect(rangeLabel(90, 'day')).toMatch(/^90\sдн/)
  })
  it('starts a phrase with one capital, not every word', () => {
    expect(capFirst('parte inferior de la espalda')).toBe('Parte inferior de la espalda')
  })
})
