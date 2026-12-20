import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'


// Review fixes on the approved layout (PR #39): the CSS cannot be laid out in jsdom, so these pin
// the rules that keep the controls clear of each other.
describe('the Library layout rules', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/views/Library.css'), 'utf8')
  it('lifts the Add action above a running rest timer, phone and desktop, auto row included', () => {
    const adaptive = readFileSync(resolve(process.cwd(), 'src/adaptive.css'), 'utf8')
    expect(css).toContain('body.resting .iv-lib-primary{bottom:calc(var(--tabbar-height) + var(--rest-bar-height) + 12px)}')
    expect(css).not.toContain(':has(#timer.auto)')
    expect(adaptive).toMatch(/@media \(min-width:1000px\)[\s\S]*body\.resting \.iv-library \.iv-lib-primary\{\s*bottom:calc\(40px \+ var\(--sab\) \+ var\(--rest-bar-height\)\)/)
  })
  it('keeps the phone thumbnail size to list rows, so Cards keep their full-width pictures', () => {
    expect(css).toMatch(/\.iv-library \.list:not\(\.ex-grid\) \.iv-lib-row \.thumb\{width:56px;height:56px\}/)
    expect(css).not.toMatch(/\.iv-library \.iv-lib-row \.thumb\{/)
  })
  it('moves the result count in past the enlarged Clear button', () => {
    expect(css).toMatch(/\.iv-library \.search\.has-clear \.search-count\{inset-inline-end:52px\}/)
    expect(css).toMatch(/\.iv-library \.search\.has-count\.has-clear \.input\{padding-inline-end:106px\}/)
    // a 48 px target, with only a 24 px round mark drawn inside it
    expect(css).toMatch(/\.iv-library \.search \.clear::before\{content:'';position:absolute;inset:12px;border-radius:50%/)
  })
})
