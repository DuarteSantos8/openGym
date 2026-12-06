import { describe, expect, it } from 'vitest'
import { curveCovers, curveReadings, curveVersion, mergeCurves, exerciseCurve, exerciseHeart, heartFormat, heartLatest, heartPoints, packCurve, parseFormat, setCurve, unpackCurve } from './heart-history.js'

const DAY = 86400000
const T0 = Date.UTC(2026, 10, 1, 9)
const ROPE = '2612', PUSH = '0662'
const timed = (sec, avg, max, rest) => ({ done: true, sec, hr: { avg, max }, ...(rest ? { restHr: { avg: rest, max: rest + 5 } } : {}) })
const reps = (r, w, avg, max) => ({ done: true, r, w, hr: { avg, max } })
const workout = (i, entries) => ({ id: 'w' + i, d: new Date(T0 + i * DAY).toISOString().slice(0, 10), start: T0 + i * DAY, end: T0 + i * DAY + 3600000, entries })

describe('heartFormat', () => {
  it('names a timed set by its seconds and a rep set by its reps and load', () => {
    expect(heartFormat({ sec: 60 }, 'time')).toBe('t:60')
    expect(heartFormat({ r: 12, w: 0 }, 'reps')).toBe('r:12@0')
    expect(heartFormat({ r: 5, w: 62.5 }, 'reps')).toBe('r:5@62.5')
    expect(heartFormat({ min: 10 }, 'cardio')).toBeNull()
    expect(heartFormat({ sec: 0 }, 'time')).toBeNull()
    expect(parseFormat('r:5@62.5')).toEqual({ mode: 'reps', r: 5, w: 62.5 })
    expect(parseFormat('t:60')).toEqual({ mode: 'time', sec: 60 })
  })
})

describe('exerciseHeart', () => {
  const ws = [
    workout(0, [{ id: ROPE, target: { mode: 'time' }, sets: [timed(60, 160, 175, 120), timed(60, 166, 180, 128)] }]),
    workout(3, [{ id: ROPE, target: { mode: 'time' }, sets: [timed(60, 150, 170, 110), timed(30, 140, 150)] }]),
    workout(5, [{ id: ROPE, target: { mode: 'time' }, sets: [timed(60, 154, 172), { done: true, sec: 60 }, { done: false, sec: 60, hr: { avg: 90, max: 99 } }] }]),
    workout(6, [{ id: PUSH, target: { mode: 'reps' }, sets: [reps(16, 0, 120, 140)] }]),
  ]

  it('puts the format done in most sessions first', () => {
    const { formats } = exerciseHeart(ws, ROPE)
    expect(formats.map(f => f.key)).toEqual(['t:60', 't:30'])
    expect(formats[0]).toMatchObject({ sessions: 3, sets: 4 })
  })

  it('compares only the sets of one format, newest session first', () => {
    const s = exerciseHeart(ws, ROPE).sessions('t:60')
    expect(s.map(x => x.id)).toEqual(['w5', 'w3', 'w0'])
    expect(s[2]).toMatchObject({ n: 2, avg: 163, max: 180, rest: 124 })
    // the 30 s set stays out of the 60 s curve, the set without a reading and the unticked one too
    expect(s[1]).toMatchObject({ n: 1, avg: 150, max: 170, rest: 110 })
    expect(s[0]).toMatchObject({ n: 1, avg: 154, rest: null })
  })

  it('puts a session without a start by its day, the newest still first', () => {
    // brought in from another app: a day, no start, a reading per set
    const { start, end, ...noStart } = workout(2, [{ id: ROPE, target: { mode: 'time' }, sets: [timed(60, 158, 174)] }])
    const s = exerciseHeart([...ws, noStart], ROPE).sessions('t:60')
    expect(s.map(x => x.id)).toEqual(['w5', 'w3', 'w2', 'w0'])
    expect(s.map(x => x.at)).toEqual([...s.map(x => x.at)].sort((a, b) => b - a))
    // its time is its day at local noon, as everywhere else (history.js workoutAt), not UTC midnight
    expect(s.find(x => x.id === 'w2').at).toBe(new Date(noStart.d + 'T12:00:00').getTime())
  })

  it('leaves warm-ups out and ignores readings that cannot be a heart', () => {
    const w = workout(0, [{ id: PUSH, target: { mode: 'reps' }, sets: [
      { ...reps(16, 0, 100, 110), phase: 'warmup' }, reps(16, 0, 300, 320), reps(16, 0, 130, 150),
    ] }])
    const h = exerciseHeart([w], PUSH)
    expect(h.formats).toHaveLength(1)
    expect(h.sessions('r:16@0')[0]).toMatchObject({ n: 1, avg: 130 })
  })

  it('draws a measure oldest first and gives the change since the session before', () => {
    const s = exerciseHeart(ws, ROPE).sessions('t:60')
    expect(heartPoints(s, 'avg').map(p => p.y)).toEqual([163, 150, 154])
    expect(heartPoints(s, 'rest').map(p => p.y)).toEqual([124, 110])
    expect(heartLatest(s, 'avg')).toEqual({ value: 154, delta: 4 })
    // the last session has no rest reading: an older one is not shown as the last session's
    expect(heartLatest(s, 'rest')).toEqual({ value: null, delta: null })
    expect(heartLatest(s.slice(1), 'rest')).toEqual({ value: 110, delta: -14 })
  })

  it('tells two older workouts without an id apart, by day and start', () => {
    const old = (d, start) => ({ d, start, entries: [{ id: ROPE, target: { mode: 'time' }, sets: [{ done: true, sec: 60, hr: { avg: 150, max: 160 } }] }] })
    const ids = exerciseHeart([old('2026-01-02', 1000), old('2026-01-03', 2000)], ROPE).sessions('t:60').map(x => x.id)
    expect(new Set(ids).size).toBe(2)
  })

  it('has nothing for an exercise without a reading', () => {
    expect(exerciseHeart(ws, '9999').formats).toEqual([])
    expect(exerciseHeart(null, ROPE).formats).toEqual([])
  })
})

describe('exerciseCurve', () => {
  // Push-ups ticked at +5 and +7 min, rope at +9 and +11, push-ups again at +13 min.
  const at = m => T0 + m * 60000
  const w = { id: 'w', start: T0, end: at(20), entries: [
    { id: PUSH, sets: [{ done: true, at: at(5) }, { done: true, at: at(7) }, { done: true, at: at(13) }] },
    { id: ROPE, sets: [{ done: true, at: at(9) }, { done: true, at: at(11) }] },
  ] }
  const samples = Array.from({ length: 21 }, (_, m) => [at(m), 100 + m])

  it('averages its goes over all their readings, rounded once', () => {
    // first go (start → +7 min) 100 and 101, second go (+11 → +13 min) 100: 301 / 3 = 100
    const few = [[at(1), 100], [at(2), 101], [at(12), 100]]
    expect(exerciseCurve(w, PUSH, few, 190).stats.avg).toBe(100)
  })
  it('keeps the readings of the exercise from the start of its span, its later go straight after', () => {
    const c = exerciseCurve(w, PUSH, samples, 190)
    // first go: start → +7 min (8 readings), then +11 → +13 (3 readings) shifted to follow on
    expect(c.span).toBe(9 * 60000)
    expect(c.points[0]).toEqual({ t: 0, hr: 100 })
    expect(c.points.at(-1)).toEqual({ t: 9 * 60000, hr: 113 })
    expect(c.points).toHaveLength(11)
    expect(c.stats).toMatchObject({ max: 113, n: 11 })
  })

  it('takes in the rest before the exercise, from the last tick of the one before', () => {
    const c = exerciseCurve(w, ROPE, samples, 190)
    expect(c.span).toBe(4 * 60000)
    expect(c.points.map(p => p.hr)).toEqual([107, 108, 109, 110, 111])
  })

  it('keeps only the sets of the format asked for, each with the rest before it', () => {
    // a 60 s set ticked at +9 min after push-ups at +7, a 30 s one at +11
    const mixed = { ...w, entries: [
      { id: PUSH, sets: [{ done: true, at: at(7) }] },
      { id: ROPE, target: { mode: 'time' }, sets: [{ done: true, sec: 60, at: at(9) }, { done: true, sec: 30, at: at(11) }] }] }
    const c = exerciseCurve(mixed, ROPE, samples, 190, 't:60')
    expect(c.span).toBe(2 * 60000)
    expect(c.points.map(p => p.hr)).toEqual([107, 108, 109])
    expect(exerciseCurve(mixed, ROPE, samples, 190, 't:30').points.map(p => p.hr)).toEqual([109, 110, 111])
    expect(exerciseCurve(mixed, ROPE, samples, 190, 't:45')).toBeNull()
  })

  it('starts a set after a per-side set at that set\'s later side, and joins sets back to back', () => {
    const sides = { id: PUSH, sets: [{ done: true, sides: { L: { done: true, at: at(7) }, R: { done: true, at: at(8) } } }] }
    const rope = { id: ROPE, target: { mode: 'time' }, sets: [{ done: true, sec: 60, at: at(9) }, { done: true, sec: 60, at: at(10) }] }
    const c = exerciseCurve({ ...w, entries: [sides, rope] }, ROPE, samples, 190, 't:60')
    // one span from +8 (the later side) to +10: readings at 8, 9 and 10, the one at 9 once
    expect(c.span).toBe(2 * 60000)
    expect(c.points.map(p => p.hr)).toEqual([108, 109, 110])
  })

  it('starts a set after a per-side set with one side done at that side', () => {
    // push-ups ticked at +5, then a per-side set with only its left side done (+7): the rope's
    // first set starts at +7, not at the push-ups' +5
    const plain = { id: PUSH, sets: [{ done: true, at: at(5) }] }
    const oneSide = { id: '0663', sets: [{ done: false, sides: { L: { done: true, at: at(7) }, R: { done: false } } }] }
    const rope = { id: ROPE, target: { mode: 'time' }, sets: [{ done: true, sec: 60, at: at(9) }, { done: true, sec: 60, at: at(10) }] }
    const c = exerciseCurve({ ...w, entries: [plain, oneSide, rope] }, ROPE, samples, 190, 't:60')
    expect(c.span).toBe(3 * 60000)
    expect(c.points.map(p => p.hr)).toEqual([107, 108, 109, 110])
  })

  it('takes only the ticks inside the session, and nothing without a start', () => {
    const late = { ...w, entries: [
      { id: PUSH, sets: [{ done: true, at: at(7) }] },
      { id: ROPE, target: { mode: 'time' }, sets: [{ done: true, sec: 60, at: at(9) }, { done: true, sec: 60, at: at(25) }] }] }
    // the set ticked after the end (+25 min, the session ends at +20) is not part of the curve
    expect(exerciseCurve(late, ROPE, samples, 190, 't:60').span).toBe(2 * 60000)
    const { start, ...noStart } = late
    expect(exerciseCurve(noStart, ROPE, samples, 190, 't:60')).toBeNull()
  })

  it('has no curve without readings or without the exercise', () => {
    expect(exerciseCurve(w, ROPE, [], 190)).toBeNull()
    expect(exerciseCurve(w, '9999', samples, 190)).toBeNull()
  })
})

describe('setCurve', () => {
  it('lays a session out set by set from the sets\' own readings, one format only', () => {
    const w = workout(0, [{ id: ROPE, target: { mode: 'time' }, sets: [timed(60, 150, 170), timed(30, 140, 150), timed(60, 158, 175)] }])
    expect(setCurve(w, ROPE, 't:60')).toEqual([{ x: 1, hr: 150, max: 170 }, { x: 2, hr: 158, max: 175 }])
    expect(setCurve(w, ROPE, 't:45')).toEqual([])
  })
})

describe('packCurve', () => {
  const start = T0, end = T0 + 60000
  it('keeps one whole bpm per 5 s slot, the average of its readings, trimmed at both ends', () => {
    const c = packCurve([[start + 12000, 120], [start + 13000, 125], [start + 21000, 130], [start + 36000, 140]], start, end)
    expect(c).toEqual({ s: start + 10000, step: 5, v: [123, 0, 130, 0, 0, 140] })
    expect(unpackCurve(c)).toEqual([[start + 12500, 123], [start + 22500, 130], [start + 37500, 140]])
    expect(curveReadings(c)).toBe(3)
  })

  it('leaves out readings outside the workout or that cannot be a heart, and needs two', () => {
    expect(packCurve([[start - 1000, 120], [end + 1000, 130], [start + 1000, 300], [start + 2000, 110]], start, end)).toBeNull()
    expect(packCurve([], start, end)).toBeNull()
    expect(unpackCurve(null)).toEqual([])
    // the last slot's reading stays inside the workout
    expect(unpackCurve({ s: 1000, step: 5, v: [100, 110] }, 7000)).toEqual([[3500, 100], [7000, 110]])
    // a workout made shorter than where its kept readings start: nothing, not every slot
    expect(unpackCurve({ s: 10000, step: 5, v: [120, 130] }, 9000)).toEqual([])
    expect(unpackCurve({ s: 10000, step: 5, v: [120, 130] }, 10000)).toEqual([])
    expect(unpackCurve({ s: 10000, step: 5, v: [120, 130] })).toEqual([[12500, 120], [17500, 130]])
  })
  it('leaves out what was kept past a workout made shorter since, and a curve with no step forward', () => {
    // three hours kept, the workout then set to one hour: no reading piles up at its end
    const start = 1e12, end = start + 3600e3
    const out = unpackCurve({ s: start, step: 5, v: new Array(3 * 720).fill(120) }, end)
    expect(out.length).toBe(720)
    expect(out.every(([ms]) => ms <= end)).toBe(true)
    expect(out.filter(([ms]) => ms === end).length).toBeLessThanOrEqual(1)
    expect(unpackCurve({ s: start, step: -5, v: [120, 121] })).toEqual([])
    expect(unpackCurve({ s: 'x', v: [100] })).toEqual([])
  })

  it('holds an hour in a few kilobytes', () => {
    const hour = Array.from({ length: 3600 }, (_, i) => [start + i * 1000, 100 + (i % 60)])
    const c = packCurve(hour, start, start + 3600000)
    expect(c.v).toHaveLength(720)
    expect(JSON.stringify(c).length).toBeLessThan(3500)
  })
})

describe('curveCovers', () => {
  const w = { start: 0, end: 600000 }
  it('is true for a curve from the start to the end, within a minute', () => {
    expect(curveCovers({ s: 30000, step: 5, v: new Array(110).fill(120) }, w)).toBe(true)
  })
  it('is false for a part of the session, or none', () => {
    expect(curveCovers({ s: 0, step: 5, v: new Array(40).fill(120) }, w)).toBe(false)
    expect(curveCovers(null, w)).toBe(false)
    expect(curveCovers({ s: 0, step: 5, v: [120] }, { start: 5, end: 5 })).toBe(false)
  })
  it('leaves out a gap kept past an end moved earlier since', () => {
    // a 60 min curve with readings missing from minute 42 to 44, the workout then made 41 min long
    const v = new Array(720).fill(120)
    for (let i = 42 * 12; i < 44 * 12; i++) v[i] = 0
    expect(curveCovers({ s: 0, step: 5, v }, { start: 0, end: 60 * 60e3 })).toBe(false)
    expect(curveCovers({ s: 0, step: 5, v }, { start: 0, end: 41 * 60e3 })).toBe(true)
  })
  it('is false for a curve that starts after a workout made shorter ends', () => {
    // 30 s workout, the kept curve from 10 s after its end: within a minute of the start, but none of it inside
    expect(curveCovers({ s: 1040000, step: 5, v: [120, 130] }, { start: 1000000, end: 1030000 })).toBe(false)
    expect(curveCovers({ s: 1000000, step: 5, v: [120, 130] }, { start: 1000000, end: 1030000 })).toBe(true)
  })
  it('is false for a curve with readings near both ends but more than a minute missing between', () => {
    const v = new Array(120).fill(120)
    for (let i = 40; i < 53; i++) v[i] = 0 // 65 s without a reading
    expect(curveCovers({ s: 0, step: 5, v }, w)).toBe(false)
    for (let i = 40; i < 52; i++) v[i] = 0
    v[52] = 120 // 60 s: still covered
    expect(curveCovers({ s: 0, step: 5, v }, w)).toBe(true)
  })
})

describe('curveVersion', () => {
  it('changes when a gap is filled, the start and the length staying the same', () => {
    const a = curveVersion({ s: 1000, step: 5, v: [120, 0, 140] })
    expect(curveVersion({ s: 1000, step: 5, v: [120, 130, 140] })).not.toBe(a)
    expect(curveVersion({ s: 1000, step: 5, v: [120, 0, 140] })).toBe(a)
    expect(curveVersion({ s: 6000, step: 5, v: [120, 0, 140] })).not.toBe(a)
    expect(curveVersion(null)).toBe('')
  })
  it('tells apart curves a 32-bit hash would confuse', () => {
    // (120 * 31 + 0) * 31 + 140 === (116 * 31 + 124) * 31 + 140
    expect(curveVersion({ s: 1000, step: 5, v: [116, 124, 140] })).not.toBe(curveVersion({ s: 1000, step: 5, v: [120, 0, 140] }))
  })
})

describe('mergeCurves', () => {
  it('keeps the first curve\'s slots the second misses, the second winning where both have one', () => {
    expect(mergeCurves({ s: 0, step: 5, v: [100, 110, 0, 130] }, { s: 5000, step: 5, v: [111, 121, 0, 141] })).toEqual({ s: 0, step: 5, v: [100, 111, 121, 130, 141] })
  })
  it('does not merge curves a day or more apart, nor one with no step forward', () => {
    const b = { s: 864e5, step: 5, v: [120] }
    expect(mergeCurves({ s: 0, step: 5, v: [100] }, b)).toBe(b)
    expect(mergeCurves({ s: 0, step: -5, v: [100] }, b)).toBe(b)
  })
  it('takes the one there is', () => {
    expect(mergeCurves(null, { s: 0, step: 5, v: [100] })).toEqual({ s: 0, step: 5, v: [100] })
    expect(mergeCurves({ s: 0, step: 5, v: [100] }, null)).toEqual({ s: 0, step: 5, v: [100] })
  })
})
