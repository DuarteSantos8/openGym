import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8')
const landscape = css.split('@media (orientation:landscape) and (max-height:640px){')[1]?.split('\n}')[0] || ''

describe('Circuit timer on short landscape screens (#1911)', () => {
  it('bounds the clock digits and ring by the viewport height', () => {
    expect(landscape).toContain('.cp-run .cp-clock{grid-column:1;grid-row:2;width:min(100%,40vh,260px)}')
    expect(landscape).toContain('.cp-run .cp-time{font-size:min(10vw,10vh,4rem)}')
  })
  it('keeps station information beside the clock and controls below', () => {
    expect(landscape).toContain('grid-template-columns:minmax(0,3fr) minmax(0,7fr)')
    expect(landscape).toContain('.cp-run .cp-station{grid-column:2;grid-row:2;min-width:0')
    expect(landscape).toContain('.cp-run .cp-ctrl{grid-column:1/-1;grid-row:4')
  })
  it('fits every button without a scroll: stop under the clock, controls one line high', () => {
    expect(landscape).toContain('.cp-run .cp-stop{grid-column:1;grid-row:3}')
    expect(landscape).toContain('.cp-run .cp-ctrl button{min-height:48px;flex-direction:row')
    expect(landscape).toContain('.cp-run .cp-station>.cp-media{grid-column:1;')
  })
})

// jsdom lays nothing out, so this reads the rules that keep the buttons above Android's navigation bar.
describe('Circuit timer taller than the screen', () => {
  const rule = sel => css.split('\n' + sel + '{')[1]?.split('}')[0] || ''
  it('lets the body grow, so the bottom padding stays below the last button', () => {
    expect(rule('.cp-screen')).toContain('align-items:flex-start')
    expect(rule('.cp-screen')).toContain('calc(var(--sab) + 16px)')
    expect(rule('.cp-body')).toContain('min-height:100%')
  })
  it('gives the picture up to 200px, and the ring what is left', () => {
    expect(css).toContain('.cp-run{--cp-pic:clamp(120px,calc(var(--dvh100) - var(--sat) - var(--sab) - 510px),200px)')
    expect(css).toContain('.cp-run .cp-media .exmedia.compact :is(img,video,.exmedia-x){height:var(--cp-pic)}')
    expect(rule('.cp-clock')).toContain('- 360px - var(--cp-pic,120px)')
    // Without a picture the ring gets its room too.
    expect(css).toContain('.cp-run:not(:has(.exmedia)){--cp-pic:0px}')
  })
  it('sets "Then" and the next exercise on one baseline', () => {
    expect(rule('.cp-after')).toContain('align-items:baseline')
  })
  it('shrinks the ring, and the digits with it, before the buttons leave the screen', () => {
    expect(rule('.cp-clock')).toContain('var(--dvh100) - var(--sat) - var(--sab)')
    expect(rule('.cp-clock')).toContain('--cp-ring:min(72vw,40vh,320px,var(--cp-fit))')
    expect(rule('.cp-clock')).toContain('width:var(--cp-ring)')
    // Not in container units: iOS 15 has none, and would drop the whole size.
    expect(rule('.cp-time')).toContain('font-size:min(clamp(3.5rem,19vw,6.5rem),calc(var(--cp-ring) * .31))')
  })
})
