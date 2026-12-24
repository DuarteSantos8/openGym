import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { isLongSide, longSides } from './side-words.ts'
import { _setLangState } from './i18n-core.ts'

afterEach(() => _setLangState('en', null, null, null))
const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8')

describe('left and right on a set row', () => {
  it('is a letter in English and a word in Arabic', () => {
    expect(longSides()).toBe(false)
    _setLangState('ar', { L: 'يسار', R: 'يمين' }, null, null)
    expect(longSides()).toBe(true)
  })
  // Two words nobody measured are a badge over the minus button again: look at the row first.
  it('only Arabic and Persian write a word', async () => {
    const long = []
    for (const f of readdirSync(resolve(process.cwd(), 'src/locales')).filter(f => f.endsWith('.js'))) {
      const pack = (await import(`../locales/${f}`)).default
      if (isLongSide(pack.L) || isLongSide(pack.R)) long.push(f)
    }
    expect(long).toEqual(['ar.js', 'fa.js'])
  }, 60000)
  it('the word leaves the row as it is: placed out of the flow, toward the row’s start', () => {
    for (const sel of ['.sidetag.long>span{', '.tag.sidepill.long>.short{']) expect(css.split(sel)[1]).toMatch(/^position:absolute;inset-inline-end:0;/)
  })
  it('large text does not push the word over the card’s edge', () => {
    for (const sel of ['.sidetag.long>span{', '.tag.sidepill.long>.short{']) expect(css.split(sel)[1].split('}')[0]).toMatch(/font-size:min\([^;]+13px\)/)
  })
})
