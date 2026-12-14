import { afterEach, describe, expect, it } from 'vitest'
import { tnf, _setLangState } from './i18n-core.ts'

afterEach(() => _setLangState('en'))

describe('tnf with plural forms under the singular key', () => {
  it('reads the form instead of throwing', () => {
    _setLangState('pl', { '{0} set': { one: '{0} seria', few: '{0} serie', other: '{0} serii' } })
    expect(tnf('{0} set', '{0} sets', 1, '1')).toBe('1 seria')
  })
  it('still uses a plain singular string', () => {
    _setLangState('de', { '{0} set': '{0} Satz', '{0} sets': '{0} Sätze' })
    expect(tnf('{0} set', '{0} sets', 1, '1')).toBe('1 Satz')
    expect(tnf('{0} set', '{0} sets', 3, '3')).toBe('3 Sätze')
  })
})
