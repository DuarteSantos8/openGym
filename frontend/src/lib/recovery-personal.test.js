import { describe, expect, it } from 'vitest'
import { fatigueEventsOf, fatigueHalfLifeOf, fatigueOf, FATIGUE_STATES } from './recovery.ts'
import { fatigueStateOf } from './recovery-view.js'
import {
  READY_FACTOR, KEEP, FEEL_BANDS, defaultReadyHours, feelEntryHours, isInformative, modelValueAt,
  entriesOf, personalInfo, personalHalfLives, readEntry, withEntry, withReset, halfLifeOfHours, resetAtOf,
} from './recovery-personal.js'

const HOUR = 3600000
const NOW = Date.UTC(2026, 11, 8, 12)
const HL = fatigueHalfLifeOf('chest')

// One stimulus of 1.0 raw unit, `ageH` hours before NOW.
const ev = (ageH, stimulus = 1) => [{ slug: 'chest', timestamp: NOW - ageH * HOUR, stimulus }]
const entry = (T, at, extra = {}) => ({ m: 'chest', at, kind: 'feel', felt: 'ready', T, ...extra })
const feelOf = answer => (events, hl = HL) => feelEntryHours(events, NOW, answer, hl, HL)

describe('READY_FACTOR', () => {
  it('is the time a hard session takes to read ready, per hour of half-life', () => {
    expect(READY_FACTOR).toBeCloseTo(1.797, 3)
    for (const hl of [10 * HOUR, 24 * HOUR, 48 * HOUR]) {
      const at = READY_FACTOR * hl
      expect(modelValueAt([{ timestamp: 0, stimulus: 1 }], at, hl)).toBeCloseTo(0.25, 6)
    }
  })
  it('gives the app estimates 43, 54 and 86 hours', () => {
    expect(Math.round(defaultReadyHours('biceps'))).toBe(43)
    expect(Math.round(defaultReadyHours('chest'))).toBe(54)
    expect(Math.round(defaultReadyHours('quadriceps'))).toBe(86)
  })
})

describe('modelValueAt', () => {
  it('matches fatigueOf for the same history', () => {
    const w = [{ d: '2026-12-07', start: NOW - 20 * HOUR, entries: [{ id: Object.keys({})[0] || '0025', sets: Array.from({ length: 8 }, () => ({ done: true, w: 60, r: 8 })) }] }]
    const events = fatigueEventsOf(w, NOW)
    for (const slug of Object.keys(events)) {
      expect(modelValueAt(events[slug], NOW, fatigueHalfLifeOf(slug))).toBeCloseTo(fatigueOf(w, NOW)[slug], 12)
    }
  })
  it('counts a workout dated in the future as fatigueOf does, so the sheet and the map agree', () => {
    const sets = Array.from({ length: 8 }, () => ({ done: true, w: 60, r: 8 }))
    const w = [
      { d: '2026-12-07', start: NOW - 20 * HOUR, entries: [{ id: '0025', sets }] },
      { d: '2026-12-10', start: NOW + 40 * HOUR, entries: [{ id: '0025', sets }] },
    ]
    const events = fatigueEventsOf(w, NOW)
    const map = fatigueOf(w, NOW)
    for (const slug of Object.keys(events)) {
      expect(modelValueAt(events[slug], NOW, fatigueHalfLifeOf(slug))).toBeCloseTo(map[slug], 12)
    }
    // Future only: the map shows it tired, and so does the sheet.
    const ahead = [w[1]]
    const aheadEvents = fatigueEventsOf(ahead, NOW)
    expect(Object.keys(aheadEvents).length).toBeGreaterThan(0)
    const shown = Object.keys(aheadEvents).map(slug => {
      const v = modelValueAt(aheadEvents[slug], NOW, fatigueHalfLifeOf(slug))
      expect(v).toBeCloseTo(fatigueOf(ahead, NOW)[slug], 12)
      return v
    })
    expect(Math.max(...shown)).toBeGreaterThan(0.25)
  })
})

describe('a word tap (feel entry)', () => {
  it('matches the closed form for one stimulus: age / log2(s / v*)', () => {
    // 20 h after one unit the chest reads about 47% (recovering); say Fatigued.
    const events = ev(20)
    const shown = modelValueAt(events, NOW, HL)
    expect(fatigueStateOf(shown)).toBe(FATIGUE_STATES.RECOVERING)
    const T = feelOf({ felt: 'fatigued' })(events)
    const target = FEEL_BANDS.fatigued[0]
    const hl = 20 * HOUR / Math.log2(1 / -Math.log(1 - target))
    expect(T).toBeCloseTo(READY_FACTOR * hl / HOUR, 6)
    // The new half-life makes the bar read exactly the edge of the word.
    expect(modelValueAt(events, NOW, halfLifeOfHours(T))).toBeCloseTo(target, 6)
  })
  it('returns the half-life in use when the word already agrees', () => {
    const events = ev(20)
    const shown = fatigueStateOf(modelValueAt(events, NOW, HL))
    expect(feelOf({ felt: shown })(events)).toBeCloseTo(READY_FACTOR * HL / HOUR, 9)
    const mine = 40 * HOUR
    expect(feelEntryHours(events, NOW, { felt: fatigueStateOf(modelValueAt(events, NOW, mine)) }, mine, HL)).toBeCloseTo(READY_FACTOR * 40, 9)
  })
  it('clamps at half and three times the default per tap', () => {
    // Trained 10 h ago: Ready would need an absurdly fast half-life, so it stops at 0.5x.
    const fresh = ev(10)
    expect(feelOf({ felt: 'ready' })(fresh)).toBeCloseTo(READY_FACTOR * 0.5 * HL / HOUR, 6)
    // Long ago and ready, Fatigued would need an absurdly slow one: it stops at 3x.
    const old = ev(60)
    expect(modelValueAt(old, NOW, HL)).toBeLessThan(0.25)
    const T = feelOf({ felt: 'fatigued' })(old)
    expect(T).toBeLessThanOrEqual(READY_FACTOR * 3 * HL / HOUR + 1e-9)
  })
  it('is not offered for a muscle that cannot teach anything', () => {
    expect(feelOf({ felt: 'ready' })([])).toBeNull()
    expect(feelOf({ felt: 'ready' })(ev(24 * 29))).toBeNull()
    expect(isInformative(ev(10), NOW, HL)).toBe(true)
    expect(isInformative(ev(1), NOW, HL)).toBe(false)
    expect(isInformative([], NOW, HL)).toBe(false)
  })
  it('ignores an unknown word', () => {
    expect(feelOf({ felt: 'sore' })(ev(20))).toBeNull()
  })
})

describe('a bar drag', () => {
  it('reproduces the dropped value within 0.005', () => {
    const events = ev(12, 1.4)
    for (const pct of [3, 20, 45, 59, 70]) {
      const T = feelEntryHours(events, NOW, { pct }, HL, HL)
      expect(modelValueAt(events, NOW, halfLifeOfHours(T)) * 100).toBeCloseTo(pct, 0)
      expect(Math.abs(modelValueAt(events, NOW, halfLifeOfHours(T)) - pct / 100)).toBeLessThan(0.005)
    }
  })
  it('is bounded by 2 h and 7 d, not 0.5x and 3x', () => {
    const events = ev(1, 3)
    expect(feelEntryHours(events, NOW, { pct: 1 }, HL, HL)).toBeCloseTo(2, 9)
    expect(feelEntryHours(ev(100, 0.5), NOW, { pct: 90 }, HL, HL)).toBeCloseTo(168, 9)
    // A 4 h forearm: trained 4 h ago, dropped into the green.
    const T = feelEntryHours(ev(4, 1), NOW, { pct: 10 }, HL, HL)
    expect(T).toBeLessThan(0.5 * READY_FACTOR * HL / HOUR)
    expect(T).toBeGreaterThanOrEqual(2)
  })
  it('does nothing without a stimulus', () => {
    expect(feelEntryHours([], NOW, { pct: 20 }, HL, HL)).toBeNull()
  })
})

describe('averaging', () => {
  const S = es => ({ recoveryFeel: Object.fromEntries(es.map((e, i) => [`e${i}`, { ...e, _ts: 1 }])) })
  it('is the plain mean of the entries', () => {
    const s = S([entry(72, 3), entry(48, 2), entry(96, 1)])
    expect(personalInfo(s, 'chest').avgHours).toBe(72)
    expect(personalHalfLives(s).chest).toBeCloseTo(halfLifeOfHours(72), 6)
  })
  it('keeps the newest eight: a ninth drops the oldest', () => {
    const es = Array.from({ length: KEEP + 1 }, (_, i) => entry(10 + i * 10, 1000 + i))
    const info = personalInfo(S(es), 'chest')
    expect(info.entries).toHaveLength(KEEP)
    expect(info.entries.map(e => e.T)).not.toContain(10)
    expect(info.avgHours).toBe(es.slice(1).reduce((a, e) => a + e.T, 0) / KEEP)
  })
  it('has no entry and no personal half-life for an untouched muscle', () => {
    const s = S([entry(72, 1)])
    expect(personalInfo(s, 'biceps')).toBeNull()
    expect(personalHalfLives(s)).toEqual({ chest: halfLifeOfHours(72) })
    expect(personalHalfLives({})).toEqual({})
    expect(personalHalfLives({ recoveryFeel: {} })).toEqual({})
  })
  it('leaves the half-life alone as time passes', () => {
    const s = S([entry(72, 1)])
    expect(personalHalfLives(s)).toEqual(personalHalfLives(s))
  })
})

describe('reset', () => {
  it('ignores entries before it and counts the ones after', () => {
    let map = withEntry({}, 'a', entry(48, 100), 100)
    map = withEntry(map, 'b', entry(96, 200), 200)
    map = withReset(map, 'chest', 300, 300)
    expect(entriesOf({ recoveryFeel: map }, 'chest')).toEqual([])
    expect(personalHalfLives({ recoveryFeel: map })).toEqual({})
    map = withEntry(map, 'c', entry(24, 400), 400)
    expect(entriesOf({ recoveryFeel: map }, 'chest').map(e => e.T)).toEqual([24])
    // A later reset overwrites the same key.
    map = withReset(map, 'chest', 500, 500)
    expect(Object.keys(map).filter(k => k.startsWith('reset-'))).toEqual(['reset-chest'])
    expect(entriesOf({ recoveryFeel: map }, 'chest')).toEqual([])
  })
  it('only resets its own muscle', () => {
    let map = withEntry({}, 'a', { ...entry(48, 100), m: 'biceps' }, 100)
    map = withReset(map, 'chest', 300, 300)
    expect(entriesOf({ recoveryFeel: map }, 'biceps')).toHaveLength(1)
  })
})

describe('one entry per visit', () => {
  it('overwrites the same id and adds a new one', () => {
    let map = withEntry({}, 'v1', entry(48, 100), 100)
    map = withEntry(map, 'v1', entry(60, 110), 110)
    expect(Object.keys(map)).toEqual(['v1'])
    expect(map.v1.T).toBe(60)
    expect(map.v1._ts).toBe(110)
    map = withEntry(map, 'v2', entry(30, 120), 120)
    expect(Object.keys(map)).toHaveLength(2)
  })
})

describe('corrupt entries', () => {
  it('are ignored', () => {
    const bad = [
      { m: 'nope', at: 1, kind: 'feel', felt: 'ready', T: 50 },
      { m: 'chest', at: 1, kind: 'wish', felt: 'ready', T: 50 },
      { m: 'chest', at: 1, kind: 'feel', felt: 'sore', T: 50 },
      { m: 'chest', at: 1, kind: 'feel', T: 50 },
      { m: 'chest', at: 1, kind: 'feel', pct: 140, T: 50 },
      { m: 'chest', at: 1, kind: 'feel', felt: 'ready', T: NaN },
      { m: 'chest', at: 1, kind: 'feel', felt: 'ready', T: 1 },
      { m: 'chest', at: 1, kind: 'feel', felt: 'ready', T: 169 },
      { m: 'chest', at: 'x', kind: 'feel', felt: 'ready', T: 50 },
      { _ts: 3 }, null, 7,
    ]
    for (const b of bad) expect(readEntry(b)).toBeNull()
    const map = Object.fromEntries(bad.map((b, i) => [`b${i}`, b]))
    map.good = entry(50, 5)
    expect(entriesOf({ recoveryFeel: map }, 'chest')).toHaveLength(1)
    expect(readEntry({ m: 'chest', at: 1, kind: 'feel', pct: 20, T: 14.2, model: 0.59 })).toMatchObject({ pct: 20, model: 0.59 })
  })
  it('survive a missing or odd map', () => {
    expect(entriesOf({}, 'chest')).toEqual([])
    expect(entriesOf({ recoveryFeel: [] }, 'chest')).toEqual([])
    expect(personalHalfLives(null)).toEqual({})
  })
})

describe('word answers stay inside what an entry may hold', () => {
  it('a 48 h muscle tapped Fatigued is capped at 7 days and reads back', () => {
    const hl = fatigueHalfLifeOf('quadriceps')
    const events = [{ slug: 'quadriceps', timestamp: NOW - 72 * HOUR, stimulus: 1 }]
    const T = feelEntryHours(events, NOW, { felt: 'fatigued' }, hl, hl)
    expect(T).toBeLessThanOrEqual(168)
    expect(T).toBeGreaterThanOrEqual(2)
    const stored = readEntry({ m: 'quadriceps', at: NOW, kind: 'feel', felt: 'fatigued', T: Math.round(T * 100) / 100 })
    expect(stored).not.toBeNull()
    const map = withEntry({}, 'a', { m: 'quadriceps', at: NOW, kind: 'feel', felt: 'fatigued', T: Math.round(T * 100) / 100 }, NOW)
    expect(personalHalfLives({ recoveryFeel: map }).quadriceps).toBeGreaterThan(0)
  })
  it('every word on every muscle default gives a readable entry', () => {
    for (const slug of ['biceps', 'chest', 'quadriceps', 'lower-back']) {
      const hl = fatigueHalfLifeOf(slug)
      for (const age of [6, 20, 48, 72, 120]) {
        const events = [{ slug, timestamp: NOW - age * HOUR, stimulus: 1.5 }]
        for (const felt of Object.keys(FEEL_BANDS)) {
          const T = feelEntryHours(events, NOW, { felt }, hl, hl)
          if (T != null) expect(readEntry({ m: slug, at: NOW, kind: 'feel', felt, T })).not.toBeNull()
        }
      }
    }
  })
})

describe('a reset never goes back in time', () => {
  it('keeps a later reset already in the map when an older one is applied', () => {
    let map = withReset({}, 'chest', 120, 120)
    map = withEntry(map, 'a', entry(48, 110), 110) // between the two cutoffs
    const after = withReset(map, 'chest', 100, 130)
    expect(after['reset-chest']).toEqual(map['reset-chest'])
    expect(resetAtOf(after, 'chest')).toBe(120)
    expect(entriesOf({ recoveryFeel: after }, 'chest')).toEqual([])
  })
  it('still moves the reset forward, and does not touch the input', () => {
    const map = withReset({}, 'chest', 100, 100)
    const after = withReset(map, 'chest', 200, 200)
    expect(resetAtOf(after, 'chest')).toBe(200)
    expect(resetAtOf(map, 'chest')).toBe(100)
    expect(resetAtOf(undefined, 'chest')).toBe(0)
  })
})
