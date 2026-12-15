import { describe, expect, it } from 'vitest'
import {
  MEASUREMENT_KEYS, DEFAULT_MEASUREMENT_KEYS, emptyMeasurement, enabledMeasurementFields,
  normalizeMeasurementEntry, normalizeMeasurementsState, measurementSeries,
  toMeasurementDisplay, fromMeasurementDisplay, measurementEntryHasValues,
  measurementUnit, measurementValue, customMeasurementUnits,
} from './measurements.js'

describe('body measurements', () => {
  it('creates a complete entry with nulls instead of ambiguous zeroes', () => {
    const e = emptyMeasurement('2026-08-11', [{ id: 'knee', name: 'Around knees' }])
    expect(Object.keys(e).filter(k => MEASUREMENT_KEYS.includes(k))).toEqual(MEASUREMENT_KEYS)
    expect(MEASUREMENT_KEYS.every(k => e[k] === null)).toBe(true)
    expect(e.other).toEqual([{ id: 'knee', name: 'Around knees', value: null }])
    expect(measurementEntryHasValues(e)).toBe(false)
  })

  it('normalizes partial entries and preserves unknown custom history', () => {
    const e = normalizeMeasurementEntry({
      d: '2026-08-11', waist: 82.54, chest: 0,
      bodyFat: 140,
      other: [{ id: 'old', name: 'Old field', value: 12.34 }],
    }, [{ id: 'knee', name: 'Knee' }])
    expect(e.waist).toBe(82.5)
    expect(e.chest).toBeNull()
    expect(e.bodyFat).toBeNull()
    expect(e.other).toEqual([
      { id: 'old', name: 'Old field', value: 12.3 },
      { id: 'knee', name: 'Knee', value: null },
    ])
  })

  it('uses centimetres as canonical storage and round-trips inches', () => {
    expect(fromMeasurementDisplay(32.5, 'lb')).toBe(82.6)
    expect(toMeasurementDisplay(82.6, 'lb')).toBe(32.5)
    expect(fromMeasurementDisplay(82.6, 'kg')).toBe(82.6)
  })

  it('migrates missing state defaults and sorts entries', () => {
    const s = normalizeMeasurementsState({ measurements: [
      { d: '2026-08-12', waist: 83 }, { d: '2026-08-11', waist: 82 },
    ] })
    expect(s.measurementEnabled).toEqual(DEFAULT_MEASUREMENT_KEYS)
    expect(s.measurements.map(e => e.d)).toEqual(['2026-08-11', '2026-08-12'])
    expect(MEASUREMENT_KEYS.every(k => k in s.measurements[0])).toBe(true)
  })

  it('builds a display-unit series and ignores missing values', () => {
    const s = normalizeMeasurementsState({ unit: 'lb', measurements: [
      { d: '2026-08-11', t: 100, waist: 82.55 },
      { d: '2026-08-12', t: 200, waist: null },
      { d: '2026-08-13', t: 300, waist: 85.09 },
    ] })
    expect(measurementSeries(s, 'waist').map(p => p.y)).toEqual([32.5, 33.5])
  })

  it('folds two entries for one date into a single check-in', () => {
    const s = normalizeMeasurementsState({
      customMeasurements: [{ id: 'knee', name: 'Knee' }],
      measurements: [
        { d: '2026-08-11', t: 100, waist: 82, chest: 101, other: [{ id: 'knee', value: 38 }] },
        { d: '2026-08-11', t: 200, waist: 83, other: [{ id: 'knee', value: null }] },
        { d: '2026-08-12', t: 300, waist: 84 },
      ],
    })
    expect(s.measurements.map(e => e.d)).toEqual(['2026-08-11', '2026-08-12'])
    const [merged] = s.measurements
    expect(merged.t).toBe(200)
    expect(merged.waist).toBe(83)     // later reading wins
    expect(merged.chest).toBe(101)    // only the earlier row had it — kept
    expect(merged.other).toEqual([{ id: 'knee', name: 'Knee', value: 38 }])
  })

  it('orders fields by the field list, not by when each was switched on', () => {
    // measurementEnabled is a set the toggles append to: switching Neck off and on again puts
    // it last there, and the form must not reorder itself because of that.
    const state = {
      measurementEnabled: [...DEFAULT_MEASUREMENT_KEYS.filter(k => k !== 'neck'), 'neck'],
      customMeasurements: [{ id: 'knee', name: 'Around knees', enabled: true }],
    }
    expect(enabledMeasurementFields(state).map(f => f.key))
      .toEqual([...DEFAULT_MEASUREMENT_KEYS, 'other:knee'])
  })
})

describe('custom measurement units (#699)', () => {
  const field = unit => ({ id: 'muscle', name: 'Muscle mass', unit })
  const state = (unit, values = [40, 41.5]) => normalizeMeasurementsState({
    unit: 'lb', customMeasurements: [field(unit)], measurementEnabled: [],
    measurements: values.map((value, i) => ({ d: `2026-10-0${i + 1}`, other: [{ id: 'muscle', value }] })),
  })

  it.each(['cm', 'in', '%', 'kg', 'lb'])('preserves the selected %s unit through repeated normalization', unit => {
    const s = state(unit)
    expect(s.customMeasurements[0].unit).toBe(unit)
    expect(enabledMeasurementFields(s)[0].unit).toBe(unit)
    expect(s.measurements[0].other[0].unit).toBe(unit)
    expect(normalizeMeasurementsState(structuredClone(s))).toEqual(s)
    expect(measurementUnit('kg', field(unit))).toBe(unit)
    expect(measurementUnit('lb', field(unit))).toBe(unit)
  })

  it('never converts a custom percentage to inches on a pounds profile', () => {
    const s = state('%')
    expect(measurementSeries(s, 'other:muscle').map(p => p.y)).toEqual([40, 41.5])
    expect(measurementSeries({ ...s, unit: 'kg' }, 'other:muscle').map(p => p.y)).toEqual([40, 41.5])
    expect(fromMeasurementDisplay(41.5, 'lb', field('%'))).toBe(41.5)
  })

  it('converts explicit inches and pounds at the input/display boundary', () => {
    expect(fromMeasurementDisplay(32.5, 'kg', field('in'))).toBe(82.6)
    expect(toMeasurementDisplay(82.6, 'lb', field('cm'))).toBe(82.6)
    expect(fromMeasurementDisplay(110.2, 'kg', field('lb'))).toBe(49.986)
    expect(toMeasurementDisplay(50, 'kg', field('lb'))).toBe(110.2)
    expect(measurementSeries(state('kg'), 'other:muscle')[0].y).toBe(40)
    expect(measurementSeries(state('lb', [50]), 'other:muscle')[0].y).toBe(110.2)
    // Keep enough canonical precision that saving 110.3 lb does not come back as 110.2 lb.
    const kg = fromMeasurementDisplay(110.3, 'kg', field('lb'))
    const saved = state('lb', [kg])
    expect(measurementSeries(saved, 'other:muscle')[0].y).toBe(110.3)
  })

  it('keeps legacy custom values in cm and follows the profile display unit', () => {
    const s = state(undefined, [82.6])
    expect(s.customMeasurements[0]).not.toHaveProperty('unit')
    expect(s.measurements[0].other[0].value).toBe(82.6)
    expect(measurementSeries(s, 'other:muscle')[0].y).toBe(32.5)
    expect(measurementSeries({ ...s, unit: 'kg' }, 'other:muscle')[0].y).toBe(82.6)
  })

  it('accepts 0–100% including zero, ignores blank/invalid values, and preserves orphaned units', () => {
    const s = state('%', [0, 100, 101, -1, null, ''])
    expect(s.measurements.map(e => e.other[0].value)).toEqual([0, 100, null, null, null, null])
    expect(measurementValue(s.measurements[0], 'other:muscle')).toBe(0)
    expect(measurementEntryHasValues(s.measurements[0])).toBe(true)
    const orphaned = normalizeMeasurementsState({ ...s, customMeasurements: [] })
    expect(orphaned.measurements[0].other[0]).toMatchObject({ value: 0, unit: '%' })
    expect(measurementSeries(orphaned, 'other:muscle').map(p => p.y)).toEqual([0, 100])
  })

  it('allows changing display units within a type, without reinterpreting old readings', () => {
    const mass = state('kg')
    expect(customMeasurementUnits(mass.customMeasurements[0], mass.measurements)).toEqual(['kg', 'lb'])
    const length = state(undefined)
    expect(customMeasurementUnits(length.customMeasurements[0], length.measurements)).toEqual(['cm', 'in'])
    const percent = state('%', [0])
    expect(customMeasurementUnits(percent.customMeasurements[0], percent.measurements)).toEqual(['%'])
    expect(customMeasurementUnits(field('cm'), [])).toEqual(['cm', 'in', '%', 'kg', 'lb', 'none'])
    const before = structuredClone(mass.measurements)
    mass.customMeasurements[0].unit = 'lb'
    normalizeMeasurementsState(mass)
    expect(mass.measurements).toEqual(before)
    expect(measurementSeries(mass, 'other:muscle')[0].y).toBe(88.2)
  })

  it('falls back safely for an unknown unit without altering stored values', () => {
    const s = state('invalid', [82.6])
    expect(s.customMeasurements[0]).not.toHaveProperty('unit')
    expect(measurementSeries(s, 'other:muscle')[0].y).toBe(32.5)
  })

  it('keeps a value and its unit together when folding partial backup readings for one day', () => {
    const s = normalizeMeasurementsState({ measurements: [
      { d: '2026-10-01', t: 1, other: [{ id: 'mass', name: 'Mass', value: 60, unit: 'kg' }] },
      { d: '2026-10-01', t: 2, other: [{ id: 'mass', name: 'Mass', value: null, unit: '%' }] },
    ] })
    expect(s.measurements[0].other[0]).toEqual({ id: 'mass', name: 'Mass', value: 60, unit: 'kg' })
  })
})

describe('the length unit (#932)', async () => {
  const { lengthUnitOf, measurementUnit, measurementSeries } = await import('./measurements.js')
  it('goes with the weight unit until picked, then is its own', () => {
    expect(lengthUnitOf({ unit: 'lb' })).toBe('in')
    expect(lengthUnitOf({ unit: 'kg' })).toBe('cm')
    expect(lengthUnitOf({ unit: 'lb', measureUnit: 'cm' })).toBe('cm')
    expect(lengthUnitOf({ unit: 'kg', measureUnit: 'in' })).toBe('in')
    expect(lengthUnitOf({ unit: 'lb', measureUnit: 'junk' })).toBe('in')
    expect(measurementUnit('cm', { key: 'waist' })).toBe('cm')
    expect(measurementUnit('in', { key: 'waist' })).toBe('in')
    expect(measurementUnit('lb', { key: 'waist' })).toBe('in')
  })
  it('the chart reads in it', () => {
    const S = { unit: 'lb', measureUnit: 'cm', measurements: [{ d: '2026-10-01', waist: 80 }] }
    expect(measurementSeries(S, 'waist').map(p => p.y)).toEqual([80])
    expect(measurementSeries({ ...S, measureUnit: null }, 'waist')[0].y).toBeCloseTo(31.5, 1)
  })
})

// A check-in from outside the logging form (the MCP server's log_measurement): the form's own
// conversion and its one-check-in-per-day rule, as pure helpers.
describe('a check-in from a description (log_measurement)', async () => {
  const {
    measurementInputUnits, fromMeasurementInput, withMeasurementCheckIn, measurementReadings,
  } = await import('./measurements.js')
  const muscle = unit => ({ id: 'muscle', name: 'Muscle mass', ...(unit ? { unit } : {}) })

  it('offers the units of the field\'s recorded type and nothing else', () => {
    expect(measurementInputUnits({ key: 'waist' })).toEqual(['cm', 'in'])
    expect(measurementInputUnits({ key: 'bodyFat' })).toEqual(['%'])
    expect(measurementInputUnits({ key: 'bpSys' })).toEqual(['mmHg'])
    expect(measurementInputUnits({ key: 'pulse' })).toEqual(['bpm'])
    expect(measurementInputUnits(muscle('kg'))).toEqual(['kg', 'lb'])
    expect(measurementInputUnits(muscle('lb'))).toEqual(['kg', 'lb'])
    expect(measurementInputUnits(muscle('in'))).toEqual(['cm', 'in'])
    expect(measurementInputUnits(muscle('%'))).toEqual(['%'])
    expect(measurementInputUnits(muscle('none'))).toEqual(['none'])
    // A legacy field without a unit stores cm.
    expect(measurementInputUnits(muscle())).toEqual(['cm', 'in'])
  })

  it('converts exactly as the logging form does: rounded to 0.1 as typed, then canonical cm, kg to 0.001, % or the plain number', () => {
    const kgProfile = { unit: 'kg' }
    expect(fromMeasurementInput(32.5, 'in', { key: 'waist' }, kgProfile)).toEqual({ value: 82.6, unit: 'in' })
    expect(fromMeasurementInput(82.54, undefined, { key: 'waist' }, kgProfile)).toEqual({ value: 82.5, unit: 'cm' })
    // The profile's length unit when none is given: lb goes with inches until measureUnit is picked.
    expect(fromMeasurementInput(32.5, undefined, { key: 'waist' }, { unit: 'lb' })).toEqual({ value: 82.6, unit: 'in' })
    expect(fromMeasurementInput(80, undefined, { key: 'waist' }, { unit: 'lb', measureUnit: 'cm' })).toEqual({ value: 80, unit: 'cm' })
    expect(fromMeasurementInput(110.3, 'lb', muscle('kg'), kgProfile)).toEqual({ value: fromMeasurementDisplay(110.3, 'kg', muscle('lb')), unit: 'lb' })
    expect(fromMeasurementInput(110.3, 'lb', muscle('kg'), kgProfile).value).toBe(50.031)
    expect(fromMeasurementInput(41.55, undefined, muscle('%'), kgProfile)).toEqual({ value: 41.6, unit: '%' })
    expect(fromMeasurementInput(0, undefined, muscle('%'), kgProfile)).toEqual({ value: 0, unit: '%' })
    expect(fromMeasurementInput(7, undefined, muscle('none'), kgProfile)).toEqual({ value: 7, unit: 'none' })
    expect(fromMeasurementInput(18.25, undefined, { key: 'bodyFat' }, kgProfile)).toEqual({ value: 18.3, unit: '%' })
    // Blood pressure: the form rounds to 0.1 first, then to the whole mmHg.
    expect(fromMeasurementInput(120.45, undefined, { key: 'bpSys' }, kgProfile)).toEqual({ value: 121, unit: 'mmHg' })
    // A legacy custom field (no unit) reads in the profile's length unit and stores cm.
    expect(fromMeasurementInput(15, undefined, muscle(), { unit: 'lb' })).toEqual({ value: 38.1, unit: 'in' })
  })

  it('refuses a unit of another type, a number that is not finite, and a reading out of range', () => {
    const S = { unit: 'kg' }
    expect(fromMeasurementInput(80, 'kg', { key: 'waist' }, S).problem).toMatch(/cm or in/)
    expect(fromMeasurementInput(80, 'cm', muscle('kg'), S).problem).toMatch(/kg or lb/)
    expect(fromMeasurementInput(12, 'cm', muscle('%'), S).problem).toMatch(/%/)
    expect(fromMeasurementInput(12, '%', { key: 'waist' }, S).problem).toBeTruthy()
    for (const v of [NaN, Infinity, -Infinity, '80', null, undefined]) expect(fromMeasurementInput(v, 'cm', { key: 'waist' }, S).problem, String(v)).toMatch(/number/)
    expect(fromMeasurementInput(0, 'cm', { key: 'waist' }, S).problem).toMatch(/more than 0/)
    expect(fromMeasurementInput(-3, 'cm', { key: 'waist' }, S).problem).toMatch(/more than 0/)
    expect(fromMeasurementInput(900, 'cm', { key: 'waist' }, S).problem).toMatch(/at most 500 cm/)
    expect(fromMeasurementInput(250, 'in', { key: 'waist' }, S).problem).toMatch(/at most 196.9 in/)
    expect(fromMeasurementInput(101, undefined, { key: 'bodyFat' }, S).problem).toMatch(/0 and 100/)
    expect(fromMeasurementInput(-1, undefined, muscle('%'), S).problem).toMatch(/0 and 100/)
    expect(fromMeasurementInput(-1, undefined, muscle('none'), S).problem).toMatch(/negative/)
    expect(fromMeasurementInput(2500, 'kg', muscle('kg'), S).problem).toMatch(/at most 1000 kg/)
    expect(fromMeasurementInput(300, undefined, { key: 'bpSys' }, S).problem).toMatch(/50 and 260/)
    expect(fromMeasurementInput(10, undefined, { key: 'pulse' }, S).problem).toMatch(/25 and 230/)
  })

  const STATE = () => ({
    unit: 'kg',
    customMeasurements: [{ id: 'muscle', name: 'Muscle mass', enabled: true, unit: 'kg' }, { id: 'knee', name: 'Knee' }],
    measurements: [
      { d: '2026-10-01', t: 100, waist: 82, chest: 101, note: 'morning', other: [{ id: 'muscle', name: 'Muscle mass', value: 40, unit: 'kg' }] },
      { d: '2026-10-05', t: 200, waist: 81 },
    ],
  })

  it('a new day is one complete check-in in date order, the others untouched', () => {
    const S = STATE()
    const before = structuredClone(S)
    const r = withMeasurementCheckIn(S, { date: '2026-10-03', values: { waist: 81.5, 'other:muscle': 40.5 }, now: 999 })
    expect(S).toEqual(before)
    expect(r.merged).toBe(false)
    expect(r.unchanged).toBe(false)
    expect(r.measurements.map(e => e.d)).toEqual(['2026-10-01', '2026-10-03', '2026-10-05'])
    expect(r.measurements[0]).toBe(S.measurements[0])
    expect(r.measurements[2]).toBe(S.measurements[1])
    expect(r.entry).toMatchObject({ d: '2026-10-03', t: 999, waist: 81.5, chest: null })
    expect(MEASUREMENT_KEYS.every(k => k in r.entry)).toBe(true)
    // Every custom reading carries its unit, as the form stores it; a legacy field has none to carry.
    expect(r.entry.other).toEqual([{ id: 'muscle', name: 'Muscle mass', value: 40.5, unit: 'kg' }, { id: 'knee', name: 'Knee', value: null }])
    expect(normalizeMeasurementsState(structuredClone({ ...S, measurements: r.measurements })).measurements[1]).toEqual(r.entry)
  })

  it('the same day is merged: only the given fields change, the rest and the note stay, never a second row', () => {
    const S = STATE()
    const r = withMeasurementCheckIn(S, { date: '2026-10-01', values: { waist: 80.5 }, now: 999 })
    expect(r.merged).toBe(true)
    expect(r.measurements.filter(e => e.d === '2026-10-01')).toHaveLength(1)
    expect(r.entry).toMatchObject({ waist: 80.5, chest: 101, note: 'morning', t: 999 })
    expect(r.entry.other.find(o => o.id === 'muscle')).toEqual({ id: 'muscle', name: 'Muscle mass', value: 40, unit: 'kg' })
    expect(r.before).toMatchObject({ waist: 82, chest: 101 })
    const noted = withMeasurementCheckIn(S, { date: '2026-10-01', values: {}, note: '  after the holidays\u0007 ', now: 5 })
    expect(noted.entry.note).toBe('after the holidays')
  })

  it('two stored rows for the day are folded into the one it writes', () => {
    const S = STATE()
    S.measurements.push({ d: '2026-10-01', t: 150, hips: 95 })
    const r = withMeasurementCheckIn(S, { date: '2026-10-01', values: { neck: 38 }, now: 999 })
    expect(r.measurements.filter(e => e.d === '2026-10-01')).toHaveLength(1)
    expect(r.entry).toMatchObject({ waist: 82, hips: 95, neck: 38 })
  })

  it('says when nothing would change, and leaves the list as it is', () => {
    const S = STATE()
    const r = withMeasurementCheckIn(S, { date: '2026-10-01', values: { waist: 82, 'other:muscle': 40 }, now: 999 })
    expect(r.unchanged).toBe(true)
    expect(r.measurements).toBe(S.measurements)
  })

  it('blood pressure stays one reading: both numbers, the first the higher, merged with the day', () => {
    const S = { unit: 'kg', measurements: [{ d: '2026-10-01', t: 1, bpSys: 120, bpDia: 80 }] }
    expect(withMeasurementCheckIn(S, { date: '2026-10-02', values: { bpSys: 120 }, now: 2 }).problem).toMatch(/both/)
    expect(withMeasurementCheckIn(S, { date: '2026-10-02', values: { bpSys: 80, bpDia: 90 }, now: 2 }).problem).toMatch(/higher/)
    // The day already holds both numbers: a pulse alone, or a new systolic, fits with them.
    expect(withMeasurementCheckIn(S, { date: '2026-10-01', values: { pulse: 60 }, now: 2 }).entry).toMatchObject({ bpSys: 120, bpDia: 80, pulse: 60 })
    expect(withMeasurementCheckIn(S, { date: '2026-10-01', values: { bpSys: 75 }, now: 2 }).problem).toMatch(/higher/)
  })

  it('reads a check-in back in the display units, a custom reading in its field\'s unit', () => {
    const S = { ...STATE(), unit: 'lb', customMeasurements: [{ id: 'muscle', name: 'Muscle mass', unit: 'lb' }, { id: 'knee', name: 'Knee' }] }
    const entry = normalizeMeasurementEntry({ d: '2026-10-01', waist: 82.6, bodyFat: 18.3, bpSys: 121, bpDia: 80, other: [{ id: 'muscle', value: 50, unit: 'kg' }, { id: 'knee', value: 38.1 }] }, S.customMeasurements)
    expect(measurementReadings(S, entry)).toEqual([
      { field: 'waist', label: 'Waist', value: 32.5, unit: 'in' },
      { field: 'bodyFat', label: 'Body fat', value: 18.3, unit: '%' },
      { field: 'bpSys', label: 'Systolic', value: 121, unit: 'mmHg' },
      { field: 'bpDia', label: 'Diastolic', value: 80, unit: 'mmHg' },
      { field: 'other:muscle', label: 'Muscle mass', value: 110.2, unit: 'lb' },
      { field: 'other:knee', label: 'Knee', value: 15, unit: 'in' },
    ])
    expect(measurementReadings({ ...S, measureUnit: 'cm' }, entry)[0]).toEqual({ field: 'waist', label: 'Waist', value: 82.6, unit: 'cm' })
  })
})
