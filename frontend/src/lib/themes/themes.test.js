// @vitest-environment happy-dom
// App styles (lib/themes): the registry, the CSS a style puts on the page, and that every style
// stays readable: the text and accent pairs over each style's own fills, to WCAG AA.
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  STYLES, DEFAULT_STYLE, CLASSIC_DARK, CLASSIC_LIGHT, styleOf, modeFor, tokensOf, styleCss,
  applyStyle, applyDarkMedia, darkMediaOf, darkMediaOn, barColor,
} from './index.ts'
import { ACCENTS } from '../format.ts'
import { contrast } from '../accent.js'

const here = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(join(here, '../../index.css'), 'utf8')
const localesDir = join(here, '../../locales')

// '#rrggbb' or 'rgba(r,g,b,a)' laid over an opaque '#rrggbb', as '#rrggbb'.
function over(color, bg) {
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
  if (color.startsWith('#')) return color
  const m = color.match(/rgba?\(([^)]+)\)/)
  const [r, g, b, a = 1] = m[1].split(',').map(Number)
  const base = hex(bg)
  return '#' + [r, g, b].map((v, i) => Math.round(v * a + base[i] * (1 - a)).toString(16).padStart(2, '0')).join('')
}

// --acc-ink per preset in the light theme, read from index.css; in the dark theme it is the accent.
const lightInk = Object.fromEntries([...css.matchAll(/:root\[data-theme="light"\]\[data-accent="(\w+)"\]\s*\{\s*--acc-ink:(#[0-9a-f]{6})\s*\}/gi)].map(m => [m[1], m[2]]))
const inkOf = (k, mode) => (mode === 'light' ? lightInk[k] : k === 'brand' ? '#a3e635' : ACCENTS[k])

// Where text sits in a style: the page, a card, a nested or pressed fill, a dialog, and any
// gradient stop its deco paints on cards.
const fillsOf = (style, mode) => {
  const tk = tokensOf(style, mode)
  return [tk['--bg'], tk['--surface'], tk['--surface-raised'] || tk['--surface-2'], ...(style.textOn || [])].filter(Boolean)
}
const cases = STYLES.flatMap(s => (s.base ? [[s, s.base]] : [[s, 'dark'], [s, 'light']]))

describe('the registry', () => {
  it('Classic comes first and is the default', () => {
    expect(STYLES[0].id).toBe(DEFAULT_STYLE)
    expect(STYLES[0].base).toBeNull()
  })
  it('has unique, short lowercase ids and at least 4 styles besides Classic', () => {
    const ids = STYLES.map(s => s.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9-]{0,23}$/)
    expect(STYLES.length - 1).toBeGreaterThanOrEqual(4)
  })
  it('every style with a base sets the tokens a page needs', () => {
    for (const s of STYLES.filter(x => x.base)) {
      for (const k of ['--bg', '--surface', '--label', '--label-2']) expect(s.tokens[k], `${s.id} ${k}`).toBeTruthy()
    }
  })
  it('names every style in every language pack', () => {
    const files = readdirSync(localesDir).filter(f => f.endsWith('.js') && !f.includes('.test.'))
    for (const f of files) {
      const src = readFileSync(join(localesDir, f), 'utf8')
      for (const s of STYLES) expect(src.includes(JSON.stringify(s.name) + ':') || src.includes(`'${s.name}':`) || f === 'pt-BR.js', `${f} ${s.name}`).toBe(true)
    }
  })
  it('never names a franchise', () => {
    const words = /\b(eva|nerv|evangelion|final fantasy|materia|magi)\b/i
    for (const s of STYLES) expect(`${s.id} ${s.name} ${s.deco || ''}`).not.toMatch(words)
  })
  it("Classic's copied values match index.css", () => {
    const root = css.match(/:root \{([\s\S]*?)\n\}/)[1]
    const light = css.match(/:root\[data-theme="light"\] \{([\s\S]*?)\n\}/)[1]
    const val = (block, k) => block.match(new RegExp(`${k}:\\s*([^;]+);`))[1].trim().replace(/\s+/g, '')
    for (const k of Object.keys(CLASSIC_DARK)) if (k !== '--label-dim') expect(val(root, k), k).toBe(CLASSIC_DARK[k].replace(/\s+/g, ''))
    for (const k of Object.keys(CLASSIC_LIGHT)) if (k !== '--label-dim') expect(val(light, k), k).toBe(CLASSIC_LIGHT[k].replace(/\s+/g, ''))
  })
})

describe('readable in every style (WCAG AA)', () => {
  it.each(cases.map(([s, m]) => [s.id, m, s]))('%s (%s): text on every fill', (_id, mode, style) => {
    const tk = tokensOf(style, mode)
    for (const bg of fillsOf(style, mode)) {
      expect(contrast(over(tk['--label'], bg), bg), `label on ${bg}`).toBeGreaterThanOrEqual(7)
      expect(contrast(over(tk['--label-2'], bg), bg), `label-2 on ${bg}`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(over(tk['--label-dim'], bg), bg), `label-dim on ${bg}`).toBeGreaterThanOrEqual(4.5)
    }
  })
  it.each(cases.map(([s, m]) => [s.id, m, s]))('%s (%s): every preset accent stands out on page and card', (_id, mode, style) => {
    const tk = tokensOf(style, mode)
    for (const k of Object.keys(ACCENTS)) {
      const ink = inkOf(k, mode)
      expect(ink, k).toBeTruthy()
      for (const bg of [tk['--bg'], tk['--surface'], ...(style.textOn || [])]) {
        expect(contrast(ink, bg), `${k} on ${bg}`).toBeGreaterThanOrEqual(3)
      }
    }
  })
  it('a light style keeps the light theme’s text-grade accent inks at 4.5:1', () => {
    for (const s of STYLES.filter(x => x.base === 'light')) {
      const tk = tokensOf(s)
      for (const k of Object.keys(ACCENTS)) {
        for (const bg of [tk['--bg'], tk['--surface']]) expect(contrast(lightInk[k], bg), `${s.id} ${k} on ${bg}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
})

describe('the CSS a style adds', () => {
  it('Classic adds none', () => {
    expect(styleCss(styleOf({}))).toBe('')
  })
  it('scopes every rule to the style and its base', () => {
    for (const s of STYLES.filter(x => x.base)) {
      const scope = `:root[data-style="${s.id}"][data-theme="${s.base}"]`
      const out = styleCss(s)
      expect(out).not.toContain(':style')
      const selectors = out.replace(/\{[^}]*\}/g, '\n').split('\n').map(x => x.trim()).filter(Boolean)
      for (const sel of selectors) for (const part of sel.split(/,(?![^(]*\))/)) expect(part.trim().startsWith(scope), `${s.id}: ${part}`).toBe(true)
    }
  })
  it('writes only tokens it knows how to write safely', () => {
    const evil = { id: 'x', name: 'X', base: 'dark', tokens: { '--bg': 'red;}body{display:none' }, vars: { 'color': '#fff' } }
    expect(styleCss(evil)).toBe(':root[data-style="x"][data-theme="dark"]{}\n\n')
  })
})

describe('picking and applying', () => {
  it('draws Classic for no pick, an unknown pick and junk', () => {
    expect(styleOf({}).id).toBe('classic')
    expect(styleOf({ appStyle: 'neon-from-the-future' }).id).toBe('classic')
    expect(styleOf({ appStyle: 42 }).id).toBe('classic')
    expect(styleOf(null).id).toBe('classic')
    expect(styleOf({ appStyle: 'paper' }).id).toBe('paper')
  })
  it('a style with a base overrides Theme; Classic follows it', () => {
    expect(modeFor(styleOf({ appStyle: 'paper' }), 'dark')).toBe('light')
    expect(modeFor(styleOf({ appStyle: 'midnight' }), 'light')).toBe('dark')
    expect(modeFor(styleOf({}), 'light')).toBe('light')
  })
  it('puts one <style> on the page, swaps it, and takes it away for Classic', () => {
    const de = document.documentElement
    applyStyle(de, styleOf({ appStyle: 'hazard' }))
    expect(de.dataset.style).toBe('hazard')
    expect(document.querySelectorAll('#app-style')).toHaveLength(1)
    expect(document.getElementById('app-style').textContent).toContain('[data-style="hazard"]')
    applyStyle(de, styleOf({ appStyle: 'quest' }))
    expect(document.querySelectorAll('#app-style')).toHaveLength(1)
    expect(document.getElementById('app-style').textContent).not.toContain('hazard')
    applyStyle(de, styleOf({}))
    expect(de.dataset.style).toBeUndefined()
    expect(document.getElementById('app-style')).toBeNull()
  })
  it('colours the browser bar with the page', () => {
    expect(barColor(styleOf({ appStyle: 'paper' }), 'light')).toBe('#f4f2ed')
    expect(barColor(styleOf({}), 'dark')).toBe('#000000')
    expect(barColor(styleOf({}), 'light')).toBe('#f2f2f7')
  })
})

describe('Dark animations', () => {
  it('is off unless asked, always on with on, and on a dark page only with auto', () => {
    expect(darkMediaOf({})).toBe('off')
    expect(darkMediaOf({ darkMedia: 'nope' })).toBe('off')
    expect(darkMediaOn({}, 'dark')).toBe(false)
    expect(darkMediaOn({ darkMedia: 'on' }, 'light')).toBe(true)
    expect(darkMediaOn({ darkMedia: 'auto' }, 'dark')).toBe(true)
    expect(darkMediaOn({ darkMedia: 'auto' }, 'light')).toBe(false)
  })
  it('lands as html[data-media="dark"] and leaves again', () => {
    const de = document.documentElement
    applyDarkMedia(de, { darkMedia: 'auto' }, 'dark')
    expect(de.dataset.media).toBe('dark')
    applyDarkMedia(de, { darkMedia: 'auto' }, 'light')
    expect(de.dataset.media).toBeUndefined()
  })
  it('index.css inverts only the catalogue’s pictures', () => {
    expect(css).toMatch(/:root\[data-media="dark"\] \.exmedia\.cat>img,\s*:root\[data-media="dark"\] \.exmedia\.cat>video,\s*:root\[data-media="dark"\] img\.thumb\.cat\{filter:invert\(\.9\) hue-rotate\(180deg\)\}/)
    expect(css).not.toMatch(/data-media="dark"\][^{]*\.exmedia(?!\.cat)[ >{]/)
  })
})
