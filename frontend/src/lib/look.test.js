import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { lookOf, LOOKS, DEFAULT_LOOK } from './look.js'
import { accentKey, accentValue, NEW_ACCENT, HEX_PRESETS, applyAccent } from './accent.js'
import { ACCENTS, ACCENT_INK, ACCENT_NAMES } from './format.js'

describe('Ironvane looks', () => {
  it('Glass unless another look was picked; junk and old profiles are Glass', () => {
    expect(DEFAULT_LOOK).toBe('glass')
    expect(LOOKS).toEqual(['glass', 'bold', 'refined', 'blocks'])
    expect(lookOf({})).toBe('glass')
    expect(lookOf(null)).toBe('glass')
    expect(lookOf({ look: 'bold' })).toBe('bold')
    expect(lookOf({ look: 'refined' })).toBe('refined')
    expect(lookOf({ look: '<script>' })).toBe('glass')
  })

  it('the Bold rules and the bundled font exist, and the font ships its licence', () => {
    const css = fs.readFileSync(new URL('../index.css', import.meta.url), 'utf8')
    expect(css).toMatch(/:root\[data-look="bold"\]\{/)
    for (const m of css.matchAll(/url\('\.\/(assets\/fonts\/[^']+)'\)/g))
      expect(fs.existsSync(new URL('../' + m[1], import.meta.url)), m[1]).toBe(true)
    expect(fs.readFileSync(new URL('../assets/fonts/SpaceGrotesk-OFL.txt', import.meta.url), 'utf8')).toMatch(/SIL Open Font License/)
  })
})

it('Blocks has its rules, is loaded with the other looks and can be picked', () => {
  const read = p => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
  expect(read('../kinetic/blocks.css')).toMatch(/:root\[data-look="blocks"\]\{/)
  expect(read('../kinetic/skin.js')).toMatch(/blocks\.css/)
  expect(read('../views/Settings.jsx')).toMatch(/value: 'blocks'/)
})

describe('Ironvane orange accent', () => {
  it('is what a new profile starts on, named and inked', () => {
    expect(NEW_ACCENT).toBe('ironvane')
    expect(ACCENTS.ironvane).toBe('#ff6b2c')
    expect(ACCENT_INK.ironvane).toBe('#000000')
    expect(ACCENT_NAMES.ironvane).toBe('Ironvane orange')
  })

  it('is drawn through the own-colour path: a hex value, contrast-checked per theme', () => {
    expect(HEX_PRESETS.has('ironvane')).toBe(true)
    expect(accentKey({ accent: 'ironvane' })).toBe('ironvane')
    expect(accentValue({ accent: 'ironvane' })).toBe('#ff6b2c')
    const props = {}
    const el = { dataset: {}, style: { setProperty: (k, v) => { props[k] = v }, removeProperty: k => { delete props[k] } } }
    applyAccent(el, accentValue({ accent: 'ironvane' }), 'light')
    expect(el.dataset.accent).toBe('custom')
    expect(props['--acc']).toBeTruthy()
    expect(props['--acc-ink']).not.toBe('#ff6b2c')   // darkened to be read on white
  })
})

describe('Glass, dark: accent words on the accent tint', () => {
  // Guided workout's Next button: --acc-ink on --acc-soft (16% accent) over --surface-2.
  // Blue, purple, pink and red sit under 4.5:1 on every look, as before Glass: not settled here.
  it('keeps 4.5:1 for the two accents a new profile can start on', () => {
    const css = fs.readFileSync(new URL('../kinetic/glass.css', import.meta.url), 'utf8')
    const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
    const mix = (a, b, k) => a.map((v, i) => v * k + b[i] * (1 - k))
    const lum = c => c.map(v => v / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0)
    const surface = hex(css.match(/not\(\[data-theme="light"\]\) body\.iv-kinetic\{[^}]*--surface-2:(#[0-9a-f]{6})/)[1])
    const share = Number(css.match(/--acc-ink:color-mix\(in srgb,var\(--acc\) (\d+)%,#fff\)/)[1]) / 100
    for (const name of [NEW_ACCENT, 'kinetic']) {
      const value = ACCENTS[name]
      const ink = lum(mix(hex(value), [255, 255, 255], share)), fill = lum(mix(hex(value), surface, 0.16))
      expect((Math.max(ink, fill) + 0.05) / (Math.min(ink, fill) + 0.05), name).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe('Blocks on a custom accent', () => {
  // The accent can be dark (navy on the light theme), so a panel filled with it takes --on-acc.
  it('never puts the fixed black ink on a panel filled with the accent', () => {
    const css = fs.readFileSync(new URL('../kinetic/blocks.css', import.meta.url), 'utf8')
    const wrong = css.split('}').filter(rule => /background(-color)?:var\(--acc\)/.test(rule) && rule.includes('var(--blk-ink)'))
    expect(wrong).toEqual([])
  })

  // A full body day is filled with the label colour, which is dark on the light theme.
  it('writes a filled full body day in the page colour, and the fixed colours in black', () => {
    const css = fs.readFileSync(new URL('../kinetic/blocks.css', import.meta.url), 'utf8')
    expect(css).toMatch(/\.iv-week li\{\s*--c:var\(--label\);--ink:var\(--bg\)/)
    for (const kind of ['push', 'legs', 'rest']) expect(css).toMatch(new RegExp('\\[data-kind=' + kind + '\\]\\{--c:var\\(--blk-\\w+\\);--ink:var\\(--blk-ink\\)\\}'))
  })
})
