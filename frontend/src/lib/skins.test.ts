import { describe, expect, test } from 'vitest'
import { contrast, mix } from './accent.js'
import { mergeStates } from './sync-merge.ts'
import { SKINS, skinAccent, skinKey, skinVars } from './skins.ts'

// Page, text and card fills as index.css and the spec's "How it looks" draw them.
const MODES = {
  dark: { bg: '#000000', label: '#ffffff', label2: 'rgba(235,235,245,.6)', card: 'rgba(36,36,39,.78)', series: '#1c1c1e' },
  light: { bg: '#f2f2f7', label: '#000000', label2: 'rgba(60,60,67,.75)', card: 'rgba(255,255,255,.7)', series: '#ffffff' },
} as const
const MODE_KEYS = ['dark', 'light'] as const

// accent.js mixes hex only, so a see-through colour is laid over its backdrop first.
const flat = (c: string, over: string) => {
  if (c[0] === '#') return c
  const [r, g, b, a] = c.match(/[\d.]+/g)!.map(Number)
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
    expect(m.skin).toBe('bi')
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
    const { bg, label, label2, card } = MODES[m]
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

test('week dots stand out on a card', () => {
  for (const [key, s] of Object.entries(SKINS)) for (const m of MODE_KEYS)
    for (const c of s.series[m]) expect(contrast(c, MODES[m].series), `${key} ${m} ${c}`).toBeGreaterThanOrEqual(3)
})

test('skinVars gives a gradient, an alpha and seven series colours', () => {
  const v = skinVars('unity', 'dark')
  expect(v['--flag-stops']).toBe(SKINS.unity.flag.dark.join(','))
  expect(v['--glow-a']).toBe(String(SKINS.unity.alpha.dark))
  expect(Object.keys(v).filter(k => k.startsWith('--series-'))).toHaveLength(7)
  expect(v['--series-3']).toBe(v['--series-1']) // two colours repeat
})
