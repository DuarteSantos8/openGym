import { describe, it, expect, afterEach } from 'vitest'
import { _setLangState } from './i18n-core.ts'
import { adminSentence } from './admin-i18n.js'

describe('adminSentence', () => {
  afterEach(() => _setLangState('en', {}, null, null))
  it('uses ASCII punctuation in English and drops empty parts', () => {
    _setLangState('en', {}, null, null)
    expect(adminSentence(['23 events', false, 'without IP addresses'])).toBe('23 events, without IP addresses.')
  })
  it('uses full-width punctuation in Chinese', () => {
    _setLangState('zh', {}, null, null)
    expect(adminSentence(['23 个事件', '保留 90 天'])).toBe('23 个事件，保留 90 天。')
  })
})
