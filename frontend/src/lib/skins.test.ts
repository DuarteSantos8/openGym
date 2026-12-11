// @vitest-environment happy-dom
import { describe, expect, test } from 'vitest'
import { accentValue, contrast, mix } from './accent.js'
import { mergeStates } from './sync-merge.ts'
import { SKIN_LABEL2, SKINS, applySkin, skinAccent, skinKey, skinVars } from './skins.ts'

// Page, text and card fills as index.css and the spec's "How it looks" draw them.
const MODES = {
  dark: { bg: '#000000', label: '#ffffff', card: 'rgba(36,36,39,.78)' },
  light: { bg: '#f2f2f7', label: '#000000', card: 'rgba(255,255,255,.7)' },
} as const
const MODE_KEYS = ['dark', 'light'] as const

// accent.js mixes hex only, so a see-through colour is laid over its backdrop first.
const flat = (c: string, over: string) => {
  if (c[0] === '#') return c
  const [r = 0, g = 0, b = 0, a = 1] = c.match(/[\d.]+/g)!.map(Number)
  return mix(over, '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join(''), a)
}

test('skinKey knows only its own keys', () => {
  expect(skinKey({ skin: 'pride' })).toBe('pride')
  for (const skin of ['bi', 'x;}', '', 42, {}, null, undefined, 'constructor', '__proto__'])
    expect(skinKey({ skin })).toBe(null)
  expect(skinKey(null)).toBe(null)
})

test('an unknown stored skin survives a sync merge and draws no skin', () => {
  const a = { skin: 'bi', _ts: 200 }, b = { _ts: 100 }
  for (const m of [mergeStates(a, b), mergeStates(b, a)]) {
    expect(m?.skin).toBe('bi')
    expect(skinKey(m)).toBe(null)
  }
})

test('skinAccent is a plain hex or null', () => {
  for (const k of Object.keys(SKINS)) expect(skinAccent({ skin: k })).toMatch(/^#[0-9a-f]{6}$/)
  expect(skinAccent({ skin: 'bi' })).toBe(null)
})

test('every colour is safe for CSS', () => {
  const hex = /^#[0-9a-f]{6}$/, rgba = /^rgba\(\d+,\d+,\d+,\.?\d+(\.\d+)?\)$/
  for (const s of Object.values(SKINS)) {
    expect(s.accent).toMatch(hex)
    for (const m of MODE_KEYS) {
      for (const c of s.series[m]) expect(c).toMatch(hex)
      for (const c of s.flag[m]) expect(hex.test(c) || rgba.test(c)).toBe(true)
    }
  }
})

describe('contrast over the glow', () => {
  for (const [key, s] of Object.entries(SKINS)) for (const m of MODE_KEYS) {
    const { bg, label, card } = MODES[m]
    const label2 = SKIN_LABEL2[m]
    s.flag[m].forEach((stripe, i) => {
      const glow = mix(bg, flat(stripe, bg), s.alpha[m])
      test(`${key} ${m} stripe ${i}: text on the page`, () => {
        expect(contrast(label, glow)).toBeGreaterThanOrEqual(4.5)
        expect(contrast(flat(label2, glow), glow)).toBeGreaterThanOrEqual(4.5)
      })
      test(`${key} ${m} stripe ${i}: text on a see-through card`, () => {
        const c = flat(card, glow)
        expect(contrast(label, c)).toBeGreaterThanOrEqual(4.5)
        expect(contrast(flat(label2, c), c)).toBeGreaterThanOrEqual(4.5)
      })
    })
  }
})

// Under a skin the card is see-through and the dots sit in the first card, over the glow.
test('week dots stand out on a card, plain or over any stripe', () => {
  for (const [key, s] of Object.entries(SKINS)) for (const m of MODE_KEYS) {
    const { bg, card } = MODES[m]
    const cards = [flat(card, bg), ...s.flag[m].map(x => flat(card, mix(bg, flat(x, bg), s.alpha[m])))]
    for (const c of s.series[m]) for (const cd of cards)
      expect(contrast(c, cd), `${key} ${m} ${c} on ${cd}`).toBeGreaterThanOrEqual(3)
  }
})

test('skinVars gives a gradient, an alpha and seven series colours', () => {
  const v = skinVars('unity', 'dark')
  expect(v['--flag-stops']).toBe('#e31b23,#4a4a4e,#00a651')
  expect(v['--glow-a']).toBe('0.42')
  expect(Object.keys(v).filter(k => k.startsWith('--series-'))).toHaveLength(7)
  expect(v['--series-3']).toBe(v['--series-1']) // two colours repeat
})

test('applySkin sets and fully clears', () => {
  const el = document.createElement('div')
  applySkin(el, 'pride', 'dark')
  expect(el.dataset.skin).toBe('pride')
  expect(el.style.getPropertyValue('--series-7')).not.toBe('')
  applySkin(el, null, 'dark')
  expect(el.dataset.skin).toBeUndefined()
  expect(el.getAttribute('style') || '').not.toMatch(/--(flag-stops|glow-a|series-)/)
})

test('accentValue does not know about skins', () => {
  expect(accentValue({ accent: 'sky', skin: 'pride' })).toBe('sky')
})
