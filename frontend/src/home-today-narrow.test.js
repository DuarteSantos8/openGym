// Home's Today row at 320px: the routine name shared ~120px with the mini body map and the Start
// tag, so even "Push Day" wrapped in ru (night QA 10-19). Below 360px the map steps aside; wider
// screens keep it, and the name still clamps to two lines with an ellipsis.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

describe("Home's Today row on a narrow phone", () => {
  it('hides the mini body map below 360px only', () => {
    const narrow = [...css.matchAll(/@media \(max-width:(\d+)px\)\{([\s\S]*?)\n\}/g)]
      .filter(m => /\.today-row \.bm-mini-wrap\{display:none\}/.test(m[2]))
    expect(narrow).toHaveLength(1)
    expect(+narrow[0][1]).toBe(359)
    // Large text takes the name's room on any phone: a container query, whose em grows with the text.
    const large = css.match(/@container \(max-width:14\.5em\)\{([\s\S]*?)\n\}/)?.[0] || ''
    expect(large).toContain('.today-row .bm-mini-wrap{display:none}')
    expect(css).toContain('.today-row{container-type:inline-size}')
    // Nowhere outside those two is the map hidden.
    const outside = css.replace(narrow[0][0], '').replace(large, '')
    expect(outside).not.toMatch(/\.today-row \.bm-mini-wrap\{[^}]*display:none/)
  })

  it('still clamps the name to two lines', () => {
    const rule = css.match(/\.today-row \.ttl\{([^}]*)\}/)?.[1] || ''
    expect(rule).toMatch(/line-clamp:2/)
    expect(rule).toMatch(/text-overflow:ellipsis/)
  })

  // A routine name is the user's own text and "Rest day" comes translated: CSS title case made
  // "Beine und Po (erledigt)" read "Beine Und Po (Erledigt)" (QA 1.4.5).
  it('shows the name as typed, without CSS capitalisation', () => {
    const rule = css.match(/\.today-row \.ttl\{([^}]*)\}/)?.[1] || ''
    expect(rule).not.toMatch(/text-transform/)
  })
})
