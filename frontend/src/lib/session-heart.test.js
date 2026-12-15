import { describe, expect, it } from 'vitest'
import { addHeart, lastHeart, watchCurve, heartOrigin, onPhoneClock, heartBatchFor, heartBandShown, feedHeart, watchClockKnown, watchClockOff, _resetSessionHeart } from './session-heart.js'

// The watch's readings for the heart rate band of the workout in progress.
describe('addHeart', () => {
  it('keeps the readings in time order, once each, without nonsense', () => {
    let s = addHeart(null, 'w1', [[5000, 120], [1000, 100.4]])
    s = addHeart(s, 'w1', [[3000, 110], [5400, 121], [7000, 400], [8000, 'x'], [0, 90]])
    expect(s).toEqual({ wid: 'w1', samples: [[1000, 100], [3000, 110], [5000, 120]], watch: false, source: null })
  })
  it('starts again for another workout', () => {
    const s = addHeart(addHeart(null, 'w1', [[1000, 100]]), 'w2', [[9000, 140]])
    expect(s).toEqual({ wid: 'w2', samples: [[9000, 140]], watch: false, source: null })
  })
  it('gives back the same state when nothing is new', () => {
    const s = addHeart(null, 'w1', [[1000, 100]])
    expect(addHeart(s, 'w1', [[1200, 101]])).toBe(s)
  })
  it('keeps which live source measures the workout: the watch, or the iPhone\u2019s own session (AirPods)', () => {
    const phone = addHeart(null, 'w1', [[1000, 100]], { watch: true, source: 'phone' })
    expect(phone.source).toBe('phone')
    expect(watchCurve(phone, 'w1')).toBe(true)
    // read back from Apple Health afterwards: still the phone's
    expect(addHeart(phone, 'w1', [[6000, 110]]).source).toBe('phone')
    // the watch takes over: the last live source wins
    expect(addHeart(phone, 'w1', [[9000, 120]], { watch: true }).source).toBe('watch')
    // another workout starts with none
    expect(addHeart(phone, 'w2', [[9000, 120]]).source).toBeNull()
  })
})

describe('watchCurve', () => {
  it('shows only once the watch itself has sent readings for this workout', () => {
    const health = addHeart(null, 'w1', [[1000, 100]])
    expect(watchCurve(health, 'w1')).toBe(false)
    const live = addHeart(health, 'w1', [[6000, 110]], { watch: true })
    expect(watchCurve(live, 'w1')).toBe(true)
    expect(watchCurve(live, 'w2')).toBe(false)
    // Read back from Apple Health afterwards, it stays the watch's curve.
    expect(watchCurve(addHeart(live, 'w1', [[9000, 120]]), 'w1')).toBe(true)
    // Nothing new but the flag: a new state all the same.
    expect(addHeart(health, 'w1', [], { watch: true })).not.toBe(health)
  })
})

describe('heartBandShown', () => {
  const S = { modules: {} }
  const A = { id: 'w1' }
  it('is on for a live session in the iPhone app with the Health module on, the Watch module on or not', () => {
    expect(heartBandShown(S, A, { ios: true })).toBe(true)
    // AirPods alone, through the iPhone's own session: no watch needed
    expect(heartBandShown({ modules: { watch: false } }, A, { ios: true })).toBe(true)
  })
  it('is off on another platform, for a session logged afterwards or being edited, or without a workout', () => {
    expect(heartBandShown(S, A, { ios: false })).toBe(false)
    expect(heartBandShown(S, { ...A, backfill: true }, { ios: true })).toBe(false)
    expect(heartBandShown(S, A, { ios: true, editing: true })).toBe(false)
    expect(heartBandShown(S, null, { ios: true })).toBe(false)
  })
  it('is off with the Health module off, or the curve switched off', () => {
    expect(heartBandShown({ modules: { health: false } }, A, { ios: true })).toBe(false)
    expect(heartBandShown({ modules: {}, heartCurve: false }, A, { ios: true })).toBe(false)
  })
})

describe('heartBatchFor', () => {
  it('files a batch under the workout running here only when the batch names it', () => {
    expect(heartBatchFor({ wid: 'w1', samples: [] }, 'w1')).toBe('w1')
    expect(heartBatchFor({ wid: 'w0', samples: [] }, 'w1')).toBe(null)
    expect(heartBatchFor({ samples: [] }, 'w1')).toBe(null)
    expect(heartBatchFor({ wid: 'w1' }, null)).toBe(null)
    expect(heartBatchFor(null, 'w1')).toBe(null)
  })
})

describe('heartOrigin', () => {
  it('is the start before any pause moved it on', () => {
    expect(heartOrigin({ start: 100000, pausedMs: 30000 })).toBe(70000)
    expect(heartOrigin({ start: 100000 })).toBe(100000)
    expect(heartOrigin(null)).toBe(0)
  })
})

describe('onPhoneClock', () => {
  it('puts the watch readings on the phone clock', () => {
    expect(onPhoneClock([[10000, 120]], 2000)).toEqual([[8000, 120]])
    expect(onPhoneClock([[10000, 120]], -2000)).toEqual([[12000, 120]])
  })
  it('leaves them as they are without a gap, or with one that makes no sense', () => {
    const r = [[10000, 120]]
    expect(onPhoneClock(r, 0)).toBe(r)
    expect(onPhoneClock(r, undefined)).toBe(r)
    expect(onPhoneClock(r, 13 * 3600e3)).toBe(r)
    expect(onPhoneClock(undefined, 2000)).toBeUndefined()
  })
})

// The watch's clock gap is known for a workout once a live batch of the watch's for it came in:
// with its gap, or with none (an older watch app, on the phone's clock). The phone's session never
// says anything about the watch's clock.
describe('the watch\u2019s clock gap', () => {
  it('is known for a workout after its first live watch batch, 0 when the batch has none', () => {
    _resetSessionHeart()
    expect(watchClockKnown('w1')).toBe(false)
    feedHeart('w1', [[1e12, 120]], { watch: true, off: 4000 })
    expect([watchClockKnown('w1'), watchClockOff()]).toEqual([true, 4000])
    feedHeart('w2', [[1e12 + 60e3, 121]], { watch: true })
    expect([watchClockKnown('w1'), watchClockKnown('w2'), watchClockOff()]).toEqual([false, true, 0])
  })
  it('is left as it was by the phone\u2019s own session and by a read-back', () => {
    _resetSessionHeart()
    feedHeart('w1', [[1e12, 120]], { watch: true, off: 4000 })
    feedHeart('w1', [[1e12 + 5e3, 122]], { watch: true, source: 'phone', off: 5000 })
    feedHeart('w1', [[1e12 + 10e3, 124]])
    expect([watchClockKnown('w1'), watchClockOff()]).toEqual([true, 4000])
    _resetSessionHeart()
  })
})

describe('lastHeart', () => {
  it('is the last reading while it is under a minute old', () => {
    const s = { wid: 'w1', samples: [[1000, 100], [2000, 130]] }
    expect(lastHeart(s, 50000)).toEqual({ bpm: 130, at: 2000 })
    expect(lastHeart(s, 70000)).toBeNull()
    expect(lastHeart(null)).toBeNull()
  })
})
