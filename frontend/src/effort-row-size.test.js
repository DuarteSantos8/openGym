// With RIR or RPE on, a rep row's numbers shrink for the effort column (eff3). A row with no third
// column (a timed hold, a carry by distance, flat cardio) carries effort-on and takes the same size.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

describe('set numbers when effort is rated', () => {
  it('are one size on rows with and without the effort column', () => {
    expect(css).toContain('.setrow.eff3 .stp .num,.setrow.effort-on .stp .num{font-size:min(.875rem, calc(14px * 1.12))}')
  })

  // A narrow phone (359 px and under) gives a timed row the same cap, never a bare .875rem (19.6 px at
  // Largest), and a load field "102.5" fits in at every text size; an L/R hold at 340 px has no room
  // to grow at all, as an L/R effort row.
  it('fit a timed row on a narrow phone at every text size', () => {
    expect(css).toContain('.setrow.timed .stp .num{font-size:min(.875rem, calc(14px * var(--num-k)))}')
    expect(css).not.toMatch(/\.setrow\.timed \.stp \.num\{font-size:\.875rem\}/)
    expect(css).toContain('.setrow.timed .stp.r,.sethead.timed .r-sp{--num:calc(45px * max(var(--num-k), 1))}')
    expect(css).toContain('.setrow.timed .stp.w,.sethead.timed .w-sp{--num:calc(30px * max(var(--num-k), 1))}')
    expect(css).toContain('.setrow.timed,.sethead.timed{gap:6px}')
    expect(css).toContain('.setrow.timed:has(>.sidepill) .stp.w{--num:30px}')
    expect(css).toContain('.setrow.timed:has(>.sidepill) .stp.r{--num:41px}')
    expect(css).toContain('.setrow.timed:has(>.sidepill) .stp .num{font-size:min(var(--fs-footnote), 13px)}')
  })
})
