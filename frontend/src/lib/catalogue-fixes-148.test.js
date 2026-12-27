// Entries whose text and picture showed two different exercises, put right for 1.4.8.
import { describe, expect, it } from 'vitest'
import { EXIDX, gifSrc, imgSrc } from './exercises.ts'
import { packDrawingId } from './anim-quality.js'
import en from '../instr/en.js'
import de from '../instr/de.js'

const file = src => src.split('/').pop().replace(/\.\w+$/, '')

describe('a picture filed under another entry ("media")', () => {
  it.each([['0368', '0369'], ['0369', '0368'], ['0486', '3013'], ['2292', '0380']])('%s shows %s, still, clip and downloaded pack alike', (id, shown) => {
    const ex = EXIDX[id]
    expect(ex.id).toBe(id)                                // what is logged stays under its own id
    expect([imgSrc(ex), gifSrc(ex)].map(file)).toEqual([shown, shown])
    expect(packDrawingId(ex, 'male')).toBe(shown)
  })
  it('every other exercise shows its own', () => {
    const other = Object.values(EXIDX).filter(e => e.gif && file(e.gif) !== e.id).map(e => e.id).sort()
    expect([...new Set(other)].filter(id => EXIDX[id].id === id)).toEqual(['0368', '0369', '0486', '2292'])
  })
})

describe('steps that match the picture', () => {
  it('the roller hip stretch is done face down, and draws the thigh (#2052)', () => {
    expect(en['2202'][0]).toMatch(/face down/)
    expect(de['2202'][0]).toMatch(/Bauch/)
    expect(EXIDX['2202'].tg).toBe('quads')
  })
  it('the arm down rotator stretch uses the stick (#2030)', () => {
    expect(en['1987'].join(' ')).toMatch(/stick/)
  })
  it('the hanging leg raise says the picture is the bent-knee version (#1699)', () => {
    expect(en['0472'][1]).toMatch(/straight\. The picture shows the easier version/)
  })
})
