import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = file => readFileSync(resolve(process.cwd(), 'src/components', file), 'utf8')
const jsx = read('Wrapped.jsx')
const css = read('Wrapped.css').replace(/\/\*[\s\S]*?\*\//g, '')

describe('the body card content keeps the card padding', () => {
  it('uses wr-card-content for the inner container', () => {
    expect(jsx).toContain('<div className="wr-card-content">')
  })

  it('does not give the outer wr-body modifier its own CSS rule', () => {
    expect(css).not.toMatch(/(^|[{},])\s*\.wr-body\s*(?=[{,])/m)
    expect(css).toMatch(/\.wr-card-content\{[^}]*padding:12px 0 24px/)
    expect(css).toContain('.wr-card-content > *')
  })
})
