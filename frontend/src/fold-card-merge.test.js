// #1831: a collapsed Home or Stats card, opened, showed its line and the card under it as two
// fully rounded boxes with a gap. Open over a card, the line is now that card's header: one shape,
// square where the two meet, the way a .card-head sits inside its .card.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const rule = sel => css.match(new RegExp('(?:^|\\})\\s*' + sel.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&') + '\\{([^}]*)\\}'))?.[1] || ''

describe('an opened folded card', () => {
  it('joins its header line to the card under it', () => {
    const head = rule('.fold.open:has(>.fold-b>.card:first-child) .fold-h')
    expect(head).toMatch(/margin-bottom:0/)
    expect(head).toMatch(/border-end-start-radius:0/)
    expect(head).toMatch(/border-end-end-radius:0/)
    const body = rule('.fold.open>.fold-b>.card:first-child')
    expect(body).toMatch(/border-start-start-radius:0/)
    expect(body).toMatch(/border-start-end-radius:0/)
  })

  it('keeps the line apart over content that is no card', () => {
    expect(rule('.fold.open .fold-h')).toMatch(/margin-bottom:6px/)
  })
})
