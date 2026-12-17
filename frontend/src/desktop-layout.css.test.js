// desktop.css (Settings → Look & Home → Desktop layout, Beta): with the switch off nothing in it may
// apply. Every rule sits in a media query that asks for the md width and a 540px tall window, and
// every selector starts with html.desktop-layout, the class lib/desktop-layout.ts sets.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const css = readFileSync(resolve(process.cwd(), 'src/desktop.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

/** The top-level blocks: [prelude, body]. */
function blocks(text) {
  const out = []
  let i = 0
  while (i < text.length) {
    const open = text.indexOf('{', i)
    if (open < 0) { expect(text.slice(i).trim()).toBe(''); break }
    let depth = 1, j = open + 1
    for (; j < text.length && depth; j++) { if (text[j] === '{') depth++; else if (text[j] === '}') depth-- }
    out.push([text.slice(i, open).trim(), text.slice(open + 1, j - 1)])
    i = j
  }
  return out
}

describe('desktop.css is switched off unless chosen', () => {
  const top = blocks(css)

  it('has nothing outside a media query for a wide, tall enough window', () => {
    expect(top.length).toBeGreaterThan(0)
    for (const [prelude] of top) {
      expect(prelude).toMatch(/^@media \(min-width:\d+px\) and \(min-height:540px\)/)
      expect(Number(prelude.match(/min-width:(\d+)px/)[1])).toBeGreaterThanOrEqual(768)
    }
  })

  it('starts every selector with html.desktop-layout', () => {
    let rules = 0
    for (const [, body] of top) {
      for (const [selectors] of blocks(body)) {
        for (const sel of selectors.split(',')) {
          rules++
          expect(sel.trim()).toMatch(/^html\.desktop-layout(\s|$|\{)/)
        }
      }
    }
    expect(rules).toBeGreaterThan(10)
  })

  it('turns the tab bar into the sidebar, Start first', () => {
    expect(css).toContain('html.desktop-layout #tabbar{')
    expect(css).toContain('flex-direction:column')
    expect(css).toContain('html.desktop-layout #tabbar button.start{order:-1')
    expect(css).toContain('html.desktop-layout #root:has(> #tabbar){padding-inline-start:var(--side-w)}')
  })

  it('is loaded after index.css, so it wins where both speak', () => {
    const main = readFileSync(resolve(process.cwd(), 'src/main.jsx'), 'utf8')
    expect(main.indexOf("import './desktop.css'")).toBeGreaterThan(main.indexOf("import './index.css'"))
  })
})
