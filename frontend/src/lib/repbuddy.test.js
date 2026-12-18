import { describe, it, expect } from 'vitest'
import { measure, summarize, atTime, markRep, importTracks } from './repbuddy.js'
import { inspectFrame } from './repbuddy-vision.js'

const sequence = fn => Array.from({ length: 121 }, (_, i) => ({ t: i / 10, ...fn(Math.cos(i * Math.PI / 10), i) }))
describe('Rep Buddy replay', () => {
  it('finds contractions in opposite directions and honors a cutoff', () => {
    for (const mode of ['row', 'curl']) {
      const data = sequence(c => ({ skin: 0.4 + c * (mode === 'row' ? 0.25 : -0.25) }))
      const reps = measure(data, mode)
      expect(reps.map(r => r.t)).toEqual([1, 3, 5, 7, 9, 11])
      expect(reps[2].pull).toBeCloseTo(1)
      expect(reps[2].back).toBeCloseTo(1)
      expect(measure(data, mode, 6)).toHaveLength(3)
    }
  })
  it('measures bar motion without assigning range to a pulldown', () => {
    const reps = measure(sequence(c => ({ position: 0.5 - c * 0.2 })), 'lat')
    expect(reps).toHaveLength(6)
    expect(reps[3].range).toBeNull()
  })
  it('ignores noise and incomplete edges', () => {
    expect(measure(sequence(c => ({ skin: 0.15 + c * 0.002 })), 'row')).toEqual([])
    expect(measure([], 'lat')).toEqual([])
    expect(measure(sequence((_, i) => ({ skin: i / 150 })), 'curl')).toEqual([])
  })
  it('flags changes against the set and suppresses slowdown after a pause', () => {
    const rows = [1,3,5,7,9,11,16].map((t, i) => ({ t, pull: i > 4 ? 1.6 : 1, depth: i === 2 ? 0.4 : 1 }))
    const reps = summarize(rows, 'row')
    expect(reps[2].short).toBe(true)
    expect(reps[5].slow).toBe(true)
    expect(reps[6]).toMatchObject({ pause: true, slow: false })
    expect(atTime(reps, 13, 60).paused).toBe(false)
    expect(atTime(reps, 14, 60).paused).toBe(true)
    expect(atTime(reps, 16, 60).paused).toBe(false)
    expect(atTime(reps, 17, 60).rest).toBeNull()
    expect(atTime(reps, 20.2, 60).rest).toBe(57)
    expect(atTime(reps, 200, 60).rest).toBe(0)
    expect(atTime([], 10, 60).rest).toBeNull()
  })
  it('lets a user add or remove a mark without fabricating tempo', () => {
    const rows = markRep([{ t: 2 }], 1, 'row')
    expect(rows[0].pull).toBeUndefined()
    expect(rows.map(r => r.t)).toEqual([1, 2])
    expect(markRep(rows, 1.05, 'row').map(r => r.t)).toEqual([2])
  })
  it('rejects incompatible cache files and normalizes actual track coordinates', () => {
    const frames = sequence(() => ({ skin: 0.2, flow: 0, dets: [{ cls: 'bottle', box: [10, 5, 90, 100] }] }))
    const data = { W: 100, H: 200, frames }
    expect(importTracks(data, 12)[0].boxes[0].box).toEqual([0.1, 0.025, 0.9, 0.5])
    expect(() => importTracks(data, 4)).toThrow()
    expect(() => importTracks({ ...data, frames: [{}] }, 12)).toThrow()
  })
  it('locates a contrasting moving horizontal bar and ignores uniform frames', () => {
    const frame = new Uint8ClampedArray(96 * 144 * 4)
    expect(inspectFrame(frame, 96, 144).position).toBeNull()
    frame.fill(240, 96 * 63 * 4, 96 * 70 * 4)
    expect(inspectFrame(frame, 96, 144).position).toBeCloseTo(0.46, 1)
  })
})

it('integrates the optional analyzer flow without accumulating camera drift', () => {
  const frames = Array.from({ length: 241 }, (_, i) => ({ t: i / 30, flow: Math.sin(i * Math.PI / 30) + 0.02 }))
  const reps = measure(frames, 'lat')
  expect(reps.map(r => Math.round(r.t))).toEqual([1, 3, 5, 7])
  expect(reps.every(r => r.range === null)).toBe(true)
})

it('recognizes a pause even when there are only two intervals', () => {
  expect(summarize([0, 1, 5].map(t => ({ t })), 'row').map(r => r.pause)).toEqual([false, false, true])
})
