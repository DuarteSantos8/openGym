import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (f) => readFileSync(resolve(process.cwd(), 'src', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

// The body of the first top-level block whose prelude matches `head`, braces counted.
function block(css, head) {
  const at = css.search(head)
  if (at < 0) return ''
  const open = css.indexOf('{', at)
  let depth = 0
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++
    else if (css[i] === '}' && --depth === 0) return css.slice(open + 1, i)
  }
  return ''
}
const rule = (css, sel) => {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return css.match(new RegExp(`(?:^|[}\\s])${esc}\\s*\\{([^}]*)\\}`))?.[1] || ''
}
const token = (decls, name) => decls.match(new RegExp(`${name}:\\s*([^;}]+)`))?.[1]?.trim()

const hex = (h) => { h = h.replace('#', ''); if (h.length === 3) h = [...h].map((c) => c + c).join(''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) }
const rgba = (v) => { const m = v.match(/rgba\(([^)]+)\)/); const p = m[1].split(',').map(Number); return { rgb: p.slice(0, 3), a: p[3] } }
const lum = (rgb) => { const l = rgb.map((c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2] }
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
const over = ({ rgb, a }, bg) => rgb.map((c, i) => c * a + bg[i] * (1 - a))

describe('Increase Contrast (#707)', () => {
  const css = read('index.css')
  const hc = block(css, /@media\s*\(prefers-contrast:\s*more\)/)
  const themes = [
    ['dark', rule(css, ':root'), rule(hc, ':root')],
    ['light', rule(css, ':root[data-theme="light"]'), rule(hc, ':root[data-theme="light"]')],
  ]

  it.each(themes)('%s: secondary text reads at 4.5:1 on a card, hairlines get firmer', (_t, base, more) => {
    expect(more).not.toBe('')
    const card = hex(token(base, '--surface'))
    expect(ratio(over(rgba(token(more, '--label-2')), card), card)).toBeGreaterThanOrEqual(4.5)
    // label-3 is the tertiary text (hints, units): at least the large-text bar.
    expect(ratio(over(rgba(token(more, '--label-3')), card), card)).toBeGreaterThanOrEqual(3)
    for (const k of ['--label-2', '--label-3', '--sep', '--sep-op']) {
      expect(rgba(token(more, k)).a, k).toBeGreaterThan(rgba(token(base, k)).a)
    }
  })

  it('every accent keeps a 4.5:1 label on its filled button in both themes', () => {
    const accents = [...css.matchAll(/:root\[data-accent="(\w+)"\]\s*\{\s*--acc:var\(--(\w+)\)[^}]*--on-acc:(#\w+)/g)]
    expect(accents.length).toBeGreaterThanOrEqual(8)
    const darkInk = token(rule(hc, ':root:not([data-theme="light"])'), '--on-acc')
    const lightInks = Object.fromEntries([...css.matchAll(/((?::root\[data-theme="light"\]\[data-accent="\w+"\],?\s*)+)\{\s*--on-acc:(#\w+)/g)]
      .flatMap((m) => [...m[1].matchAll(/data-accent="(\w+)"/g)].map((a) => [a[1], m[2]])))
    for (const [, name, colour, ink] of accents) {
      const dark = hex(token(rule(hc, ':root'), `--${colour}`))
      const light = hex(token(rule(hc, ':root[data-theme="light"]'), `--${colour}`))
      expect(ratio(hex(darkInk || ink), dark), `${name} dark`).toBeGreaterThanOrEqual(4.5)
      expect(ratio(hex(lightInks[name] || ink), light), `${name} light`).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe('Reduce Transparency (#708)', () => {
  // Every blurred surface in a sheet has to be listed in that sheet's own
  // prefers-reduced-transparency block, with the blur off. A new frosted bar that forgets it
  // stays see-through for the people who asked for less of exactly that.
  it.each(['index.css', 'coach.css'])('%s: no surface keeps its blur', (file) => {
    const css = read(file)
    const reduce = block(css, /@media\s*\(prefers-reduced-transparency:\s*reduce\)/)
    const off = [...reduce.matchAll(/([^{}]+)\{[^}]*(?:^|;)\s*backdrop-filter:none/g)]
      .flatMap((m) => m[1].split(',').map((s) => s.trim()))
    const blurred = [...css.matchAll(/([^{}]+)\{[^}]*backdrop-filter:[^;}]*blur\(/g)]
      .flatMap((m) => m[1].split(',').map((s) => s.trim()))
      .filter((s) => !s.startsWith('@'))
    expect(blurred.length).toBeGreaterThan(0)
    for (const sel of blurred) expect(off, sel).toContain(sel)
  })

  // The opaque fallbacks reuse the base rules' own selectors with no extra weight, so they win
  // only by coming later. A base rule for the same selector written after the block puts its
  // blur or see-through fill back, and the fallback silently does nothing.
  const fallbacks = [
    ['the Reduce Transparency block', /@media\s*\(prefers-reduced-transparency:\s*reduce\)/],
    ['the no-backdrop-filter fallback', /@supports\s+not\s*\(\s*\(\s*backdrop-filter/],
  ]
  const props = (body) => new Set([...body.matchAll(/(?:^|[;{\s])(?:-webkit-)?(backdrop-filter|background)(?:-color)?\s*:/g)].map((m) => m[1]))
  const rules = (css, from = 0) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map((m) => ({ at: from + m.index, sels: m[1].split(',').map((s) => s.trim()), props: props(m[2]) }))
  it.each(['index.css', 'coach.css'])('%s: nothing after a fallback block undoes it', (file) => {
    const css = read(file)
    // [start, end] of each fallback block; one fallback following another is not a base rule
    const spans = fallbacks.map(([name, head]) => {
      const at = css.search(head)
      if (at < 0) return null
      const inner = block(css, head)
      return { name, at, end: css.indexOf(inner, at) + inner.length + 1, inner }
    }).filter(Boolean)
    expect(spans.length).toBeGreaterThan(0)
    const inFallback = (i) => spans.some((s) => i >= s.at && i < s.end)
    for (const { name, end, inner } of spans) {
      const set = rules(inner)
      expect(set.length, name).toBeGreaterThan(0)
      for (const later of rules(css.slice(end), end).filter((r) => !inFallback(r.at))) {
        for (const sel of later.sels) {
          for (const r of set.filter((r) => r.sels.includes(sel))) {
            const both = [...r.props].filter((p) => later.props.has(p))
            expect(both, `${sel} sets ${both.join(', ')} again after ${name}`).toEqual([])
          }
        }
      }
    }
  })
})

describe('Text that was under 4.5:1 (Liquid Glass pass)', () => {
  const css = read('index.css')
  const dark = rule(css, ':root'), light = rule(css, ':root[data-theme="light"]')
  const mix = (a, b, p) => a.map((c, i) => c * p + b[i] * (1 - p))
  const text = (c, bg) => ratio(over(rgba(c), bg), bg)

  it('dialog small note (--label-dim) reads on the dialog fill', () => {
    expect(text(token(dark, '--label-dim'), hex(token(dark, '--surface-raised')))).toBeGreaterThanOrEqual(4.5)
  })

  it('the sync icon\'s tones read on its button fill, both themes', () => {
    const tones = rule(css, '.sync-ic.sync-ok,.sync-ic.sync-busy,.sync-ic.sync-off,.sync-ic.sync-quiet,.sync-badge.sync-ok,.sync-badge.sync-busy,.sync-badge.sync-off,.sync-badge.sync-quiet')
    expect(tones).toContain('var(--label)')
    expect(rule(css, '.sync-ic.sync-wait,.sync-badge.sync-wait')).toContain('var(--gold-ink)')
    expect(rule(css, '.sync-ic.sync-bad,.sync-badge.sync-bad')).toContain('var(--red-ink)')
    for (const [theme, t] of [['dark', dark], ['light', light]]) {
      const bg = hex(token(t, '--surface'))
      expect(ratio(hex(token(t, '--label')), bg), theme + ' --label').toBeGreaterThanOrEqual(4.5)
      // the sheet's badge sits on --bg
      const bb = hex(token(t, '--bg'))
      expect(ratio(hex(token(t, '--label')), bb), theme + ' --label on --bg').toBeGreaterThanOrEqual(4.5)
    }
    expect(rule(css, '.sync-badge')).toContain('background:var(--bg)')
    // in trouble the header button is filled: the glyph is a graphic, 3:1 on the fill and the fill 3:1 on the page
    expect(rule(css, '.sync-ic.sync-wait')).toBe('background:var(--yellow);color:#000')
    expect(rule(css, '.sync-ic.sync-bad')).toBe('background:var(--red);color:#fff')
    for (const [theme, t] of [['dark', dark], ['light', light]]) {
      expect(ratio(hex('#000'), hex(token(t, '--yellow'))), theme + ' black on yellow').toBeGreaterThanOrEqual(3)
      expect(ratio(hex('#fff'), hex(token(t, '--red'))), theme + ' white on red').toBeGreaterThanOrEqual(3)
      expect(ratio(hex(token(t, '--red')), hex(token(t, '--bg'))), theme + ' red on page').toBeGreaterThanOrEqual(3)
    }
    const darkInk = { '--gold-ink': '--yellow', '--red-ink': '--red' } // dark: var(--yellow) / var(--red)
    for (const name of ['--gold-ink', '--red-ink']) {
      const bb = hex(token(dark, '--bg'))
      expect(ratio(hex(token(dark, darkInk[name])), bb), 'dark ' + name + ' on --bg').toBeGreaterThanOrEqual(4.5)
      const lb = hex(token(light, '--bg'))
      const ink = hex(css.match(new RegExp(':root\\[data-theme="light"\\]\\{[^}]*' + name + ':(#[0-9a-f]{6})'))[1])
      expect(ratio(ink, lb), 'light ' + name + ' on --bg').toBeGreaterThanOrEqual(4.5)
    }
    // the two inks are system colours in the dark theme; the light theme sets its own shades
    const bg = hex(token(light, '--surface'))
    for (const name of ['--gold-ink', '--red-ink']) {
      const ink = hex(css.match(new RegExp(':root\\[data-theme="light"\\]\\{[^}]*' + name + ':(#[0-9a-f]{6})'))[1])
      expect(ratio(ink, bg), 'light ' + name).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('a ticked set keeps its text at 4.5:1 once faded', () => {
    const k = +rule(css, '.setrow.done>*:not(.n)').match(/opacity:\s*([\d.]+)/)[1]
    for (const [theme, t] of [['dark', dark], ['light', light]]) {
      const card = hex(token(t, '--surface')), label = hex(token(t, '--label'))
      expect(ratio(mix(label, card, k), card), theme).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('search placeholders read on the grey field', () => {
    expect(text(token(dark, '--label-2'), hex(token(dark, '--surface-2')))).toBeGreaterThanOrEqual(4.5)
    const v = rule(css, ':root[data-theme="light"] .search .input::placeholder,:root[data-theme="light"] .searchf .field::placeholder')
    const field = over({ rgb: [118, 118, 128], a: 0.12 }, hex(token(light, '--bg')))
    expect(text(v.match(/color:\s*(rgba\([^)]+\))/)[1], field)).toBeGreaterThanOrEqual(4.5)
  })
})

// QA 1.4.5, measured in the browser on the light theme: the heatmap's month names and legend were
// 1.7:1 (tertiary label on a white card), a finished challenge's "4 / 4" 3.5:1.
describe('small text that is read, not decoration', () => {
  const css = read('index.css')
  it('the heatmap month names and legend use the secondary label, not the tertiary one', () => {
    expect(rule(css, '.hm-months span')).toContain('color:var(--label-2)')
    expect(rule(css, '.hm-legend')).toContain('color:var(--label-2)')
  })
  it('the light theme\'s "done" green reads at 4.5:1 on a white card', () => {
    const light = [...css.matchAll(/:root\[data-theme="light"\]\s*\{([^}]*)\}/g)].map(m => m[1]).find(b => b.includes('--win-ink'))
    expect(ratio(hex(token(light, '--win-ink')), [255, 255, 255])).toBeGreaterThanOrEqual(4.5)
  })
})

describe('status colours as words use their ink shade (light theme, QA 1.4.5)', () => {
  const src = f => readFileSync(resolve(process.cwd(), 'src', f), 'utf8')
  it('the running clock under the tab bar\'s Start button', () => {
    expect(rule(read('index.css'), '#tabbar button.start.rec span')).toContain('color:var(--orange-ink)')
  })
  it('Home\'s Resume tag and the balance check\'s verdicts', () => {
    expect(src('views/Home.jsx')).toMatch(/className="tag" style=\{\{ color: 'var\(--orange-ink\)'/)
    const sb = src('views/StructuralBalance.jsx')
    for (const ink of ['--green-ink', '--gold-ink', '--red-ink']) expect(sb).toContain(`var(${ink})`)
    expect(sb).not.toMatch(/balanced: 'var\(--green\)'/)
  })
})
