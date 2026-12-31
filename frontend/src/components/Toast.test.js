// A toast that wraps (the Coach's refusal of an http:// address runs to four lines) drew as a
// circle about 170 by 230 CSS px over the list and the button under it: its corners were a pill's
// 99px on a box that tall, and the box only ever got half the screen's width to wrap in (Android
// QA, v1.3.9). One line still has to read as a pill.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8')
const rule = css.match(/\n#toast\{([^}]*)\}/)[1]
const px = v => {
  const token = v.match(/^var\((--[\w-]+)\)$/)
  const value = token ? css.match(new RegExp(`${token[1]}:\\s*([^;]+);`))[1].trim() : v
  return parseFloat(value)
}

describe('the toast', () => {
  it('rounds its corners like a pill on one line, not like a circle on four', () => {
    const radius = px(rule.match(/border-radius:([^;]+);/)[1].trim())
    const pad = parseFloat(rule.match(/padding:(\d+)px/)[1])
    // the type scale is in rem (redesign 1.4.5, P1): 1rem is 16 CSS px at the default text size
    const fs = px(rule.match(/font-size:([^;]+);/)[1].trim())
    const size = /font-size:var\(--fs-/.test(rule) ? fs * 16 : fs
    const oneLine = 2 * pad + size * 1.29   // body line-height
    expect(radius).toBeGreaterThanOrEqual(oneLine / 2)   // one line: fully rounded ends
    expect(radius).toBeLessThanOrEqual(oneLine / 2 + 4)  // four lines: a box with round corners
  })

  // left:var(--safe-center) leaves a box without a width half the screen to wrap in: the same
  // message stood as a column about 206 CSS px wide and as tall.
  it('wraps a long message across the screen, not in half of it', () => {
    expect(rule).toMatch(/left:var\(--safe-center\)/)
    expect(rule).toMatch(/width:max-content;max-width:calc\(var\(--safe-width\) \* \.88\)/)
  })
})
