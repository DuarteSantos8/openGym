// 1.4.8: the app style (`appStyle`) and Dark animations (`darkMedia`) are plain settings in the
// profile, synced like the accent: each one is stamped when changed and the device that changed it
// last wins, whichever copy is newer. A style set back to Classic is a removed field, which must win
// over the older pick too.
import { describe, expect, it } from 'vitest'
import { stampChange, mergeStates } from './sync-merge.ts'
import { styleOf } from './themes/index.ts'

const clone = o => JSON.parse(JSON.stringify(o))
function edit(S, fn, wall) {
  const next = clone(S)
  fn(next)
  next._ts = stampChange(S, next, wall)
  return next
}
const base = () => ({ _ts: 1000, unit: 'kg', theme: 'dark', accent: 'lime', routines: [], workouts: [] })

describe('app style and Dark animations across two devices', () => {
  for (const order of ['phone newer', 'laptop newer']) {
    it(`keeps the style from one and Dark animations from the other (${order})`, () => {
      const S = base()
      const phone = edit(S, s => { s.appStyle = 'hazard' }, order === 'phone newer' ? 5000 : 3000)
      const laptop = edit(S, s => { s.darkMedia = 'auto'; s.accent = 'sky' }, order === 'phone newer' ? 3000 : 5000)
      for (const [a, b] of [[phone, laptop], [laptop, phone]]) {
        const m = mergeStates(a, b)
        expect(m.appStyle).toBe('hazard')
        expect(m.darkMedia).toBe('auto')
        expect(m.accent).toBe('sky')
      }
    })
  }
  it('going back to Classic on one device wins over the older pick on the other', () => {
    const S = edit(base(), s => { s.appStyle = 'paper' }, 2000)
    const phone = edit(S, s => { delete s.appStyle }, 6000)
    const laptop = edit(S, s => { s.restSec = 90 }, 7000)
    for (const [a, b] of [[phone, laptop], [laptop, phone]]) {
      const m = mergeStates(a, b)
      expect(styleOf(m).id).toBe('classic')
      expect(m.restSec).toBe(90)
    }
  })
  it('a style this version does not know is kept for the app that does, and drawn as Classic', () => {
    const S = edit(base(), s => { s.appStyle = 'aurora' }, 2000)
    const other = edit(base(), s => { s.restSec = 60 }, 1500)
    const m = mergeStates(S, other)
    expect(m.appStyle).toBe('aurora')
    expect(styleOf(m).id).toBe('classic')
  })
})

// 1.4.8 (#2014): "Ask which gym when I start" (`askGym`), kept only while on.
describe('Ask which gym when I start across two devices', () => {
  it('goes along with a change made elsewhere, and switching it off wins over the older on', () => {
    const phone = edit(base(), s => { s.askGym = true }, 3000)
    const laptop = edit(base(), s => { s.accent = 'sky' }, 5000)
    for (const [a, b] of [[phone, laptop], [laptop, phone]]) expect(mergeStates(a, b)).toMatchObject({ askGym: true, accent: 'sky' })
    const off = edit(phone, s => { delete s.askGym }, 6000)
    const other = edit(phone, s => { s.accent = 'sky' }, 7000)
    for (const [a, b] of [[off, other], [other, off]]) expect(mergeStates(a, b).askGym).not.toBe(true)
  })
})
