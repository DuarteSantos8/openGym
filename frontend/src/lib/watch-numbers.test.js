// The decimal sign on the watches is the phone's ("62,5" in German): each watch app carries the list of
// languages with a comma, held here against what the phone prints. Swift only compiles in CI, so the
// screens that show a weight are read as text; each app's own unit tests check the numbers.
import { afterEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { DATE_LOCALES, LANGS, baseLang, _setLangState } from './i18n-core.ts'
import { decimalSeparator } from './number-input.js'
import { watchExtras } from './watch-sync.ts'
import { COMMA_LANGS as ZEPP } from '../../../watch-zepp/lib/i18n.js'

const read = p => readFileSync(new URL(p, import.meta.url), 'utf8')
const listIn = (src, name) => {
  const m = src.match(new RegExp(`${name}[^\\[(]*[\\[(]([^\\])]*)[\\])]`))
  return m[1].match(/"([^"]+)"/g).map(s => s.slice(1, -1)).sort()
}
// What the phone sends as `lang` (Swiss German goes out as German).
const sent = [...new Set(Object.keys(LANGS).map(baseLang))]
const comma = sent.filter(l => decimalSeparator(DATE_LOCALES[l]) === ',').sort()

describe('the watches\' decimal sign', () => {
  afterEach(() => _setLangState('en'))

  it('is a comma in the same languages as on the phone', () => {
    expect(comma).toContain('de')
    expect(listIn(read('../../ios/App/WatchCore/Sources/WatchCore/NumberText.swift'), 'commaLangs')).toEqual(comma)
    expect(listIn(read('../../android/wear/src/main/java/ch/duartesantos/opengym/wear/WatchLogic.kt'), 'COMMA_LANGS')).toEqual(comma)
    expect([...ZEPP].sort()).toEqual(comma.filter(l => !l.includes('-')))
  })

  it('is sent along only for a language the watches cannot tell it by', () => {
    for (const lang of Object.keys(LANGS)) {
      _setLangState(lang)
      const x = watchExtras({})
      expect(x.lang, lang).toBe(baseLang(lang))
      expect(x.dec, lang).toBe(lang === 'de-CH' ? '.' : undefined)
    }
  })

  it('and the weigh-in and the keypad stay left to right in Arabic: 81.4 read "4.81"', () => {
    const cut = (src, from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)))
    const ltr = '.environment(\\.layoutDirection, .leftToRight)'
    expect(cut(read('../../ios/App/Watch/SideScreens.swift'), 'struct WeighInView', '.glass(')).toContain(ltr)
    expect(cut(read('../../ios/App/Watch/SetPage.swift'), 'ForEach([["1", "2", "3"]', 'let ok =')).toContain(ltr)
    const wear = read('../../android/wear/src/main/java/ch/duartesantos/opengym/wear/ui/Screens.kt')
    expect(cut(wear, 'fun WeighInScreen', 'Digits("$whole"')).toContain('LeftToRight { Row(')
    expect(cut(wear, 'for (keys in listOf(', 'for (k in keys)')).toContain('LeftToRight { Row(')
  })

  it('no Apple Watch screen writes a number with a point of its own', () => {
    for (const f of ['SetPage', 'RestHold', 'SideScreens', 'SessionStore', 'Theme']) {
      const src = read(`../../ios/App/Watch/${f}.swift`)
      expect(src, f).not.toMatch(/formatNumber\(|String\(format: "%\.[12]f %@"/)
    }
  })
})
