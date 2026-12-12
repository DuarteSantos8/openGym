import { afterEach, describe, expect, it } from 'vitest'
import { _setLangState } from './i18n-core.js'
import { auditLine } from './audit.js'
import { adminT } from './admin-i18n.js'

afterEach(() => _setLangState('en', {}, null, null))

describe('admin locale packs', () => {
  it('uses the selected pack and keeps the English fallback elsewhere', () => {
    _setLangState('it', {}, null, null)
    expect(adminT('Users')).toBe('Utenti')
    expect(adminT('{0} min ago', 4)).toBe('4 min fa')
    expect(adminT('nochange')).toBe('nessuna modifica')
    expect(adminT('Identity provider')).toBe('Provider di identità')
    expect(adminT('Community')).toBe('Community')
    expect(adminT('auto-hide')).toBe('nascosto automaticamente')
    expect(adminT('reports')).toBe('segnalazioni')
    expect(adminT(' (paused)')).toBe(' (in pausa)')
    _setLangState('zh', {}, null, null)
    expect(adminT('Users')).toBe('用户')
    expect(adminT('{0} min ago', 4)).toBe('4 分钟前')
    expect(adminT('nochange')).toBe('无需更改')
    expect(adminT('Identity provider')).toBe('身份提供商')
    expect(adminT('Community')).toBe('社区')
    expect(adminT('auto-hide')).toBe('自动隐藏')
    expect(adminT('reports')).toBe('举报')
    expect(adminT(' (paused)')).toBe('（已暂停）')
    _setLangState('fr', {}, null, null)
    expect(adminT('Users')).toBe('Users')
  })

  it('preserves technical and unknown values', () => {
    _setLangState('it', {}, null, null)
    expect(adminT('COACH_DISABLED')).toBe('COACH_DISABLED')
    expect(adminT('Provider: {0}', 'fixture')).toBe('Provider: fixture')
    _setLangState('zh', {}, null, null)
    expect(adminT('COACH_DISABLED')).toBe('COACH_DISABLED')
  })
  it.each(['en', 'it', 'zh'])('inserts names literally in %s confirmations', lang => {
    _setLangState(lang, {}, null, null)
    for (const name of ['$&', '$`', "$'", '$$', 'Alice $& Bob']) {
      const expected = { it: `Eliminare ${name}?`, zh: `删除 ${name}？`, en: `Delete ${name}?` }[lang]
      expect(adminT('Delete {0}?', name)).toBe(expected)
    }
  })

  it('translates the unnamed failed audit caller', () => {
    _setLangState('it', {}, null, null)
    expect(auditLine({ ev: 'auth.login.fail', ok: false }).sub).toBe('richiedente sconosciuto')
    _setLangState('zh', {}, null, null)
    expect(auditLine({ ev: 'auth.login.fail', ok: false }).sub).toBe('未知调用者')
  })

})
