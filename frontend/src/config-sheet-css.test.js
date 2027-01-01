// The exercise settings' styles that no component test sees: a block left open swallows every rule
// after it and still builds, and a ring drawn outside a clipped field shows as one stray edge.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const rule = sel => { const i = css.indexOf('\n' + sel + '{'); return i < 0 ? '' : css.slice(i + 1, css.indexOf('}', i) + 1) }

describe('exercise settings styles', () => {
  it('closes every block it opens', () => {
    let depth = 0
    for (const ch of css) { if (ch === '{') depth++; else if (ch === '}') depth--; expect(depth >= 0).toBe(true) }
    expect(depth).toBe(0)
  })
  it('pins the head, and the picture right under it, but not on a phone on its side', () => {
    expect(rule('.cfg-head')).toContain('position:sticky')
    expect(rule('.cfg-chart')).toMatch(/position:sticky;top:calc\(var\(--cfg-head/)
    expect(css).toMatch(/@media\(max-height:500px\)\{\.cfg-chart\{position:static\}/)
  })
  it('keeps Save above the pinned picture: with the exercise shown the picture slid over it', () => {
    const z = sel => +/z-index:(\d+)/.exec(rule(sel))[1]
    expect(z('.cfg-dock')).toBeGreaterThan(z('.cfg-chart'))
    expect(z('.cfg-chart')).toBeGreaterThan(z('.cfg-head'))
  })
  it('draws the focus ring of a pyramid field inside it, where the cell does not clip it', () => {
    expect(css).toMatch(/\.cfg-pyr :is\(input,button\):focus-visible[^{]*\{[^}]*outline-offset:-2px/)
  })
  it('stills the outline of a new field for reduced motion', () => {
    expect(css).toMatch(/prefers-reduced-motion:reduce\)\{\.cfg-new \.stp,\.cfg-pyr-r\.cfg-new\{animation:none/)
  })
})
