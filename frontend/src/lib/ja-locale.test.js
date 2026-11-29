import { afterEach, describe, expect, test } from 'vitest'
import ja from '../locales/ja.js'
import { DATE_LOCALES, LANGS, _setLangState, t, tn } from './i18n-core.js'
import { matchLocale } from './default-lang.js'

// Japanese locale: full UI pack, translated from the English source strings.
describe('Japanese locale', () => {
  afterEach(() => _setLangState('en', {}, null, null))

  test('is selectable, with Japanese dates, and a Japanese browser picks it', () => {
    expect(LANGS.ja).toBe('日本語')
    expect(DATE_LOCALES.ja).toBe('ja-JP')
    expect(matchLocale('ja-JP')).toBe('ja')
    expect(matchLocale('ja')).toBe('ja')
  })

  test('speaks Japanese and keeps the numbers in their sentences', () => {
    _setLangState('ja', ja, null, null)
    expect(t('Cancel')).toBe('キャンセル')
    expect(t('Delete')).toBe('削除')
    expect(tn('{0} workout', '{0} workouts', 3)).toBe('3回のワークアウト')
    expect(t('Next session: {0}, {1}', 'Mon', 'Push')).toBe('次回セッション：Mon、Push')
  })

  test('carries no leftover keys that no other pack has (the old exercise list)', () => {
    expect(Object.keys(ja).some(k => / variation \d+$/.test(k))).toBe(false)
  })
})
