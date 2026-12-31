// @vitest-environment happy-dom
// Layout rules for 320 px phones, long languages and the Largest text size that a screenshot found
// missing (QA 1.4.8). The test DOM does no layout, so this holds the rules themselves.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { dayHead } from './lib/format.ts'
import { setLang, tn } from './lib/i18n.js'
import { contrast } from './lib/accent.js'

const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const rule = sel => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m => m[1].trim().split(/,\s*/).includes(sel)).map(m => m[2]).join(';')
afterEach(() => setLang('en'))

it('the month grid’s columns do not grow with their weekday', () => {
  expect(rule('.cal-grid')).toContain('minmax(0,1fr)')
})
it('the calendar legend wraps and is as dark as other small text', () => {
  expect(rule('.cal-legend')).toMatch(/flex-wrap:wrap/)
  expect(rule('.cal-legend')).toContain('color:var(--label-2)')
})
it('a page bar gives its back button and its actions their width; the title takes a second line', () => {
  expect(rule('.sp-nav')).toContain('grid-template-columns:minmax(max-content,1fr) minmax(0,max-content) minmax(max-content,1fr)')
  expect(rule('.sp-title')).toContain('line-clamp:2')
  // "Share yours" (Community) next to the back label left "Communi / ty"
  expect(css).toContain('@media (max-width:479px){.sp-acts:has(.btn){grid-area:3/1/auto/-1')
})
it('a long one-word name breaks inside its row', () => {
  expect(rule('.item .tt')).toContain('overflow-wrap:break-word')
})
it('the compare switch is readable on the black viewer in the light theme too', () => {
  // fixed colours, not the page theme's: white words on a dark chosen part
  expect(rule('.mviewer .pcmp-foot .seg.seg button')).toBe('color:#fff')
  expect(contrast('#ffffff', rule('.mviewer .pcmp-foot .seg.seg .seg-sel').match(/#[0-9a-f]{6}/)[0])).toBeGreaterThan(4.5)
})
it('no language’s weekday heads are wider than a column', async () => {
  for (const l of ['en', 'de', 'ru', 'fi', 'ar']) {
    await setLang(l)
    for (let d = 0; d < 7; d++) expect(dayHead(d).length, `${l} ${d}`).toBeLessThanOrEqual(4)
  }
})
it('the Arabic record badge says the number once', async () => {
  await setLang('ar')
  expect(tn('{0} PR', '{0} PRs', 1)).toBe('1 رقم قياسي')
  for (const n of [2, 4, 17]) expect(tn('{0} PR', '{0} PRs', n).match(new RegExp(String(n), 'g'))).toHaveLength(1)
})

it('the filled Next has three lines at a smaller size, so a long name keeps the word that tells it apart', () => {
  expect(rule('.wk-next')).toContain('font-size:var(--fs-subhead)')
  expect(rule('.wk-next>span')).toContain('-webkit-line-clamp:3')
})
it('large text: the filled Next gets a fourth line and smaller letters instead of losing the end of the name', () => {
  expect(rule('.text-big .wk-next')).toBe('font-size:min(var(--fs-subhead),17px)')
  expect(rule('.text-big .wk-next>span')).toBe('-webkit-line-clamp:4')
})
it('the words of a control in a row stop growing before they touch ("Abgeschlossen", "Im Dunkelmodus")', () => {
  expect(rule('.text-big .seg-inline button')).toContain('font-size:min(var(--fs-footnote),15px)')
  expect(css).toMatch(/\.seg-inline\.mus-mode button\{[^}]*font-size:min\(var\(--fs-footnote\),3\.4vw\)/)
  expect(css).toMatch(/\.text-big \.seg-inline\.seg-full button\{font-size:min\(var\(--fs-caption\),3\.6vw\)\}/)
})
it('the picker’s Done gives its place to the results while the keyboard is up', () => {
  expect(css).toContain('@media (pointer:coarse){.sheet:has(.picker-search input:focus) .picker-foot{position:static}}')
})
it('one long word as an exercise’s name breaks instead of pushing the star off the sheet', () => {
  expect(rule('.sheet h3:has(+.fav-btn)')).toContain('overflow-wrap:anywhere')
  expect(rule('#toast')).toContain('overflow-wrap:break-word')
})
it('the weigh-in’s time field has a set width, an iPhone drew it over the edge of the screen without one', () => {
  expect(rule('.bw-when>.bw-time')).toContain('flex:0 0 8rem')
  expect(css).toContain('@supports (-webkit-touch-callout:none){.bw-time .timef{padding-inline:0;')
  expect(rule('.bw-when>.measure-date')).toContain('min-width:0')
})

// The five tab labels grew with the text size and ran into each other and off the edge (Russian,
// German at 320 and 360 px). Measured in the browser in every language; these are what keep it so.
it('the tab bar labels stop growing on a narrow phone, and every tab stays 44 px wide', () => {
  expect(rule('#tabbar button')).toContain('font-size:min(var(--fs-caption2),3.6vw)')
  expect(rule('#tabbar button')).toContain('padding:3px 3px 0')
  expect(rule('#tabbar button>span:last-child')).toContain('min-width:38px')
  expect(rule('#tabbar button.start>span:last-child')).toContain('overflow-wrap:anywhere')
})

// A rest is the longest thing on screen in a workout: a gliding bar kept the phone drawing at 60 fps.
it('the rest bar moves in steps, not every frame', () => {
  expect(rule('#timer .bar i')).toMatch(/transition:transform 1s steps\(\d\)/)
  // the three seconds before a hold cross the whole bar, which must glide
  expect(rule('#timer.countin .bar i')).toContain('transition-timing-function:linear')
})
