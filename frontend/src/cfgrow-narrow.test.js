import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Night QA 146: Sets / Reps / Weight abreast at 320 px clipped "72.5" to "72.".
describe('the exercise settings steppers at 320 px', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8')
  it('three abreast get narrower buttons below 360px, a row of four or more keeps its own wrap', () => {
    expect(css).toContain('@media (max-width:389px){.cfgrow:has(>:nth-child(3)):not(:has(>:nth-child(4))) .stp button{width:min(26px, calc(30px / var(--text-k, 1)))}}')
    expect(css).toMatch(/@media \(max-width:359px\)\{\s*\.cfgrow:not\(:has\(>:nth-child\(4\)\)\) \.stp button,[^{]*\{width:20px\}/)
  })
  // #2247: the wrap hung on the names of two rules, so Steady double progression, five cardio fields
  // and a target with a rep range stayed in one line and showed a digit or nothing. It counts now.
  it('any row of four or more wraps into pairs on a phone, whatever is in it', () => {
    expect(css).toMatch(/@media \(max-width:499px\)\{\s*\.cfgrow:has\(>:nth-child\(4\)\)\{flex-wrap:wrap\}\s*\.cfgrow:has\(>:nth-child\(4\)\)>div\{flex-basis:calc\(50% - 4px\)\}/)
    expect(css).not.toContain('cfgrow-4')
  })
  // Full QA 146: at Text size Largest on a 360 px phone the Tools RPE row clipped "108" to "10".
  it('at the bigger text sizes the buttons give width back and the number stops growing past Large', () => {
    expect(css).toMatch(/\.cfgrow \.stp button\{width:min\(30px, calc\(30px \/ var\(--text-k, 1\)\)\)\}/)
    expect(css).toMatch(/\.cfgrow \.stp \.num\{font-size:min\(var\(--fs-body\), calc\(17px \* 1\.12\)\)\}/)
  })
  it('a long exercise name on the Tools chips stays inside its card', () => {
    expect(css).toMatch(/\.tools-chips \.chip\{flex:none;max-width:100%;display:inline-flex\}/)
    expect(css).toMatch(/\.tools-chips \.chip>span\{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap\}/)
  })
})
