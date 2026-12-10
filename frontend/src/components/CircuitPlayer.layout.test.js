import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8')
const landscape = css.split('@media (orientation:landscape) and (max-height:640px){')[1]?.split('\n}')[0] || ''

describe('Circuit timer on short landscape screens (#1911)', () => {
  it('bounds the clock digits and ring by the viewport height', () => {
    expect(landscape).toContain('.cp-run .cp-clock{grid-column:1;grid-row:2/4;width:min(100%,40vh,260px)}')
    expect(landscape).toContain('.cp-run .cp-time{font-size:min(10vw,10vh,4rem)}')
  })
  it('keeps station information beside the clock and controls below', () => {
    expect(landscape).toContain('grid-template-columns:minmax(0,1fr) minmax(0,1fr)')
    expect(landscape).toContain('.cp-run .cp-station{grid-column:2;grid-row:2;min-width:0')
    expect(landscape).toContain('.cp-run .cp-ctrl{grid-column:1/-1;grid-row:4')
    expect(landscape).toContain('.cp-run .cp-stop{grid-column:1/-1;grid-row:5}')
  })
})
