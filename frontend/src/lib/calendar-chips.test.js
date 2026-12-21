// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { dayChips, chipTint, CHIP_TINTS, readCalStyle, writeCalStyle } from './calendar-chips.js'

const lift = (id, name, start, rid) => ({ id, name, d: '2026-12-01', start, end: start + 3600e3, routineIds: rid ? [rid] : [],
  entries: [{ id: '0025', target: { sets: 1, reps: 5 }, sets: [{ w: 100, r: 5, done: true }] }] })
const run = (id, start) => ({ id, name: 'Run', d: '2026-12-01', start, end: start + 32 * 60e3, routineIds: ['cardio'],
  entries: [{ id: '0025', target: { mode: 'cardio', min: 30 }, sets: [{ min: 30, done: true }] }] })
const S = { unit: 'kg' }

describe('dayChips (#1713)', () => {
  it('one chip per workout in the order done, tinted by routine, the rest as +n', () => {
    const out = dayChips([lift('b', 'Pull', 2000, 'r2'), lift('a', 'Push', 1000, 'r1'), lift('c', '', 3000, null)], S)
    expect(out.chips.map(c => c.label)).toEqual(['Push', 'Pull'])
    expect(out.chips[0].tint).toBe(chipTint('r1'))
    expect(out.more).toBe(1)
    expect(out.detail).toBe('Push · 500 kg, Pull · 500 kg, Workout · 500 kg')
  })
  it('a cardio session says its time, not a volume', () => {
    expect(dayChips([run('r', 1000)], S).detail).toBe('Run · 32 min')
    // imported: no target, minutes on its sets
    const imp = { ...run('i', 1000), entries: [{ id: '0025', sets: [{ min: 30, speed: 10, done: true }] }] }
    expect(dayChips([imp], S).detail).toBe('Run · 32 min')
  })
  it('the same routine is the same colour; a freestyle session the accent', () => {
    expect(chipTint('legs')).toBe(chipTint('legs'))
    expect(CHIP_TINTS).toContain(chipTint('legs'))
    expect(chipTint(null)).toBe('var(--acc)')
  })
})

describe('calendar style on this device', () => {
  beforeEach(() => localStorage.clear())
  it('dots unless names was chosen', () => {
    expect(readCalStyle()).toBe('dots')
    writeCalStyle('names'); expect(readCalStyle()).toBe('names')
    writeCalStyle('dots'); expect(readCalStyle()).toBe('dots')
  })
})
