// With RIR or RPE on, a rep row's numbers shrink for the effort column (eff3). A row with no third
// column (a timed hold, a carry by distance, flat cardio) carries effort-on and takes the same size, on a
// narrow phone too, where the timed rule's own .875rem would otherwise win at Largest text.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

describe('set numbers when effort is rated', () => {
  it('are one size on rows with and without the effort column', () => {
    expect(css).toContain('.setrow.eff3 .stp .num,.setrow.effort-on .stp .num{font-size:min(.875rem, calc(14px * 1.12))}')
    expect(css).toContain('.setrow.timed.effort-on .stp .num{font-size:min(.875rem, calc(14px * 1.12))}')
  })
})
