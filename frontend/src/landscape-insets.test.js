// A phone held sideways (4C): a low tab bar, the notch beside the page, sheets as a column in the
// middle. Checked in Chrome with simulated insets; this keeps the rules in place.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const css = readFileSync(fileURLToPath(new URL('./index.css', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const block = head => { const at = css.indexOf(head); let d = 0, i = css.indexOf('{', at); const from = i; do { if (css[i] === '{') d++; else if (css[i] === '}') d--; i++ } while (d); return at < 0 ? '' : css.slice(from, i) }

describe('landscape', () => {
  it('knows the insets at the sides, as left and right in every language', () => {
    expect(css).toMatch(/--sal:env\(safe-area-inset-left,0px\)/)
    expect(css).toMatch(/--sar:env\(safe-area-inset-right,0px\)/)
    expect(css).not.toMatch(/inline-start:[^;}]*--sa[lr]\)?[;}]/)
  })
  it('a sheet is at most 560 px wide from 600 px up and steps around the notch below that', () => {
    expect(css).toMatch(/@media \(min-width:600px\) and \(max-width:999px\)\{\.sheet\{max-width:560px;margin-inline:auto/)
    expect(css).toMatch(/\.sheet\{padding-left:max\(18px,var\(--sal\)\);padding-right:max\(18px,var\(--sar\)\)\}/)
  })
  it('the tab bar is one 44 px line, never on a phone held upright with its keyboard up', () => {
    const head = '@media (orientation:landscape) and (max-height:500px) and (min-width:500px)'
    const b = block(head)
    expect(b).toMatch(/#tabbar button\{flex-direction:row;[^}]*min-height:44px/)
    expect(b).toMatch(/#tabbar button\.start\{margin-top:0\}/)
    expect(b).toMatch(/var\(--sal\)/)
  })
})
