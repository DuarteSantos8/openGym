// @vitest-environment happy-dom
// App styles (lib/themes): the registry, the CSS a style puts on the page, and that every style
// stays readable: the text and accent pairs over each style's own fills, to WCAG AA.
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  STYLES, DEFAULT_STYLE, LIGHT_ACCENTS, STATUS_INKS, fillsOf as styleFills, styleInks, CLASSIC_DARK, CLASSIC_LIGHT, styleOf, modeFor, tokensOf, styleCss,
  applyStyle, applyDarkMedia, darkMediaOf, darkMediaOn, barColor,
} from './index.ts'
import { ACCENTS } from '../format.ts'
import { contrast, customAccentVars, inkContrast, INK_TEXT, mix, TINT } from '../accent.js'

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
  return [...new Set([tk['--bg'], tk['--surface'], tk['--surface-raised'] || tk['--surface-2'], ...(styleFills(style)?.tinted || [])])].filter(Boolean)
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
      for (const bg of [tk['--bg'], tk['--surface'], ...(styleFills(style)?.tinted || [])]) {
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

// Tinted buttons and tags, list rows, sheets: every accent as small text on each fill of a style that
// brings its own, plain and on its own 16 % tint, and the status colours the same way.
describe('accents and status colours as text in a style (4.5:1)', () => {
  const styles = STYLES.filter(s => s.base)
  const mode = s => s.base
  const accentOf = (s, k) => {
    const [fill, ink] = mode(s) === 'light' ? LIGHT_ACCENTS[k] : [ACCENTS[k], ACCENTS[k]]
    return { fill, ink: styleInks(s).accents[k] || ink }
  }
  it.each(styles.map(s => [s.id, s]))('%s: links, tinted buttons and rows with every preset', (_id, s) => {
    const f = styleFills(s)
    for (const k of Object.keys(ACCENTS)) {
      const { fill, ink } = accentOf(s, k)
      for (const bg of f.bgs) expect(contrast(ink, bg), `${k} on ${bg}`).toBeGreaterThanOrEqual(INK_TEXT)
      for (const bg of f.tinted) expect(contrast(ink, mix(bg, fill, TINT)), `${k} tinted on ${bg}`).toBeGreaterThanOrEqual(INK_TEXT)
    }
  })
  it.each(styles.map(s => [s.id, s]))('%s: Delete and the other status words', (_id, s) => {
    const own = styleInks(s).status
    for (const [k, [fill, ink]] of Object.entries(STATUS_INKS[mode(s)])) {
      expect(inkContrast(own[k] || ink, { ...styleFills(s), fill }), k).toBeGreaterThanOrEqual(INK_TEXT)
    }
  })
  it.each(styles.map(s => [s.id, s]))('%s: a colour of your own', (_id, s) => {
    for (const hex of ['#0a1f6b', '#7a1fa2', '#808080', '#ffff66', '#00aa55']) {
      const v = customAccentVars(hex, mode(s), styleFills(s))
      expect(inkContrast(v['--acc-ink'], { ...styleFills(s), fill: v['--acc'] }), hex).toBeGreaterThanOrEqual(INK_TEXT)
    }
  })
  it('knows a sheet, a row and every stop of a panel’s gradient', () => {
    const quest = styleOf({ appStyle: 'quest' }), stops = quest.tokens['--panel'].match(/#[0-9a-f]{6}/g)
    expect(stops).toHaveLength(2)
    expect(styleFills(quest).tinted).toEqual(expect.arrayContaining([...stops, quest.tokens['--bg-el'], quest.tokens['--surface']]))
    expect(styleFills(styleOf({}))).toBeNull()
    expect(styleInks(styleOf({}))).toEqual({ accents: {}, status: {} })
  })
  it('leaves Classic’s shades alone and writes a style’s own into its CSS', () => {
    expect(customAccentVars('#0a84ff', 'dark')).toEqual(customAccentVars('#0a84ff', 'dark', styleFills(styleOf({}))))
    expect(styleCss(styleOf({ appStyle: 'quest' }))).toMatch(/\[data-accent="sky"\]\{--acc-ink:#[0-9a-f]{6}\}/)
  })
  it('the copied light accents and status colours match index.css', () => {
    const light = css.match(/:root\[data-theme="light"\] \{([\s\S]*?)\n\}/)[1]
    const v = k => light.match(new RegExp(`--${k}:(#[0-9a-f]{6})`))[1]
    const from = { lime: 'green', sky: 'blue', orange: 'orange', violet: 'purple', pink: 'pink', red: 'red', teal: 'teal', gold: 'yellow' }
    expect(css).toContain(`:root[data-theme="light"][data-accent="brand"] { --acc:${LIGHT_ACCENTS.brand[0]};`)
    for (const k of Object.keys(ACCENTS)) {
      expect(LIGHT_ACCENTS[k][1], k).toBe(lightInk[k])
      if (from[k]) expect(LIGHT_ACCENTS[k][0], k).toBe(v(from[k]))
    }
    const inks = css.match(/:root\[data-theme="light"\]\{\s*--streak-ink([\s\S]*?)\n\}/)[1]
    for (const [k, [, ink]] of Object.entries(STATUS_INKS.light)) if (k !== '--danger-ink') expect(inks, k).toContain(`${k}:${ink}`)
    expect(STATUS_INKS.light['--danger-ink'][1]).toBe(v('red'))
  })
})

// A style draws one edge on every surface (index.css "The edges of an app style"), so no screen is
// left with black on black, or with one framed card beside an unframed one.
it('the chosen segment of a style keeps its label readable', () => {
  for (const s of STYLES) if (s.tokens['--seg-on']) expect(contrast(over(s.tokens['--label'], s.tokens['--seg-on']), s.tokens['--seg-on']), s.id).toBeGreaterThanOrEqual(4.5)
})

describe('every surface has its edge in a style', () => {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const edgeLists = [...bare.matchAll(/([^{}]+)\{box-shadow:(?:var\(--edge(?:-row|-small|-sheet)?\)|none)\}/g)].map(m => m[1]).filter(s => s.includes(':root[data-style]')).join(' ')
  // Not a surface with a shape of its own: parts and states of one that is listed, things with their
  // own ring or shadow, a table's rows, a picture's ground, and small marks.
  const NOT = ['.seg-sel', '.seg', '.dev-sign', '.menu-item', '.sharew-canvas', '.streak-party-icon', '.challenges', '.ch-crown', '#totop', '.datep-title', '.swatch-own',
    '.ss-card', '.ci-card', '.leaflet-control-attribution', '.gmap-locate', '.cr-i', '.tsz-preview', '.band', '.bandrow', '.gl-off', '.lp-card', '.mk-not', '.chev', '.conn-a']
  it('every rule of index.css on --surface or --panel is on an edge list, or is no surface', () => {
    const missing = []
    for (const [, sel, body] of bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/background(-color)?:[^;]*var\(--(surface|panel)\)/.test(body)) continue
      for (const part of sel.split(/,(?![^(]*\))/)) {
        const names = part.replace(/:not\([^)]*\)/g, '').match(/[.#][\w-]+/g) || []
        if (names.length && !names.some(n => NOT.includes(n) || new RegExp(n.replace('.', '\\.') + '(?![\\w-])').test(edgeLists))) missing.push(part.trim())
      }
    }
    expect(missing).toEqual([])
  })
  it('the edges are only there with a style, and never beat a component’s own shadow', () => {
    const rules = [...bare.matchAll(/([^{}]+)\{box-shadow:var\(--edge[\w-]*\)\}/g)].map(m => m[1].trim())
    expect(rules.length).toBeGreaterThanOrEqual(4)
    // all of it inside :where(), the commas in it included: nothing is left once those are taken out
    for (const r of rules) {
      let rest = r, was
      do { was = rest; rest = rest.replace(/:(?:is|not)\([^()]*\)/g, '') } while (rest !== was)
      expect(rest).toMatch(/^:where\(:root\[data-style\] [^()]*\)(,\s*:where\(:root\[data-style\] [^()]*\))*$/)
    }
  })
  it.each(STYLES.filter(s => s.base).map(s => [s.id, s]))('%s: cards stand out from the page by their fill or an edge', (_id, s) => {
    const tk = tokensOf(s)
    expect(contrast(tk['--surface'], tk['--bg']) >= 1.12 || !!tk['--edge'], 'panels').toBe(true)
    expect(styleCss(s)).toMatch(/--edge-small:[^;]+/)
    expect(styleCss(s)).toMatch(/--edge-sheet:[^;]+/)
    expect(styleCss(s)).toContain('--row-fill:transparent')
  })
  it('rows that slide or are dragged inside a panel do not paint a flat patch on it', () => {
    for (const sel of ['.swfront', '.lay-row']) expect(bare.match(new RegExp(`\\n\\${sel}\\{([^}]*)\\}`))[1], sel).toContain('background:var(--row-fill)')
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
    expect(styleCss(evil)).not.toMatch(/red;|display:none|color:#fff/)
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
    expect(css).toMatch(/:root\[data-media="dark"\] \.exmedia\.cat>img,\s*:root\[data-media="dark"\] \.exmedia\.cat>video,\s*:root\[data-media="dark"\] \.exmedia\.cat>canvas\.catanim,\s*:root\[data-media="dark"\] img\.thumb\.cat\{filter:invert\(\.9\) hue-rotate\(180deg\)\}/)
    expect(css).not.toMatch(/data-media="dark"\][^{]*\.exmedia(?!\.cat)[ >{]/)
  })
})
