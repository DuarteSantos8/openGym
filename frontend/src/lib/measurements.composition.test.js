// A body composition scan (InBody and the like): masses in kg shown in the profile's kg/lb, a
// level or score without a unit, the metabolic rate in kcal, and each arm, leg and the trunk.
import { describe, expect, it } from 'vitest'
import {
  MEASUREMENT_FIELDS, SCAN_KEYS, SCAN_KEY, builtinUnit, builtinCsvColumn, measurementUnit, profileUnits,
  toMeasurementDisplay, fromMeasurementDisplay, normalizeMeasurementEntry, measurementSeries, measurementValue,
  measurementEntryHasValues, inMeasurementRange, storedUnit, bmiOf, dayWeight, dayBmi, bmiFromWeight, bmiSeries,
} from './measurements.js'
import { bodyCSV } from './export-csv.js'
import { parseBodyweight } from './import-csv.js'
import { lastLogged, checkinLabel } from './checkin-reminder.js'
import * as serverReminder from '../../../api/checkin-reminder.js'

const segments = ['ArmLeft', 'ArmRight', 'Trunk', 'LegLeft', 'LegRight']

describe('body composition fields', () => {
  it('cover a scan: totals, a lean and a fat mass per segment, all optional', () => {
    for (const s of segments) {
      expect(SCAN_KEYS).toContain('lean' + s)
      expect(SCAN_KEYS).toContain('fat' + s)
    }
    for (const k of ['fatMass', 'skeletalMuscle', 'leanMass', 'bodyWater', 'protein', 'minerals', 'visceralFat', 'bmr', 'compScore']) expect(SCAN_KEYS).toContain(k)
    expect(MEASUREMENT_FIELDS.filter(f => f.scan).every(f => f.optional)).toBe(true)
    // Body fat % keeps its own reminder, as it had before the scan fields.
    expect(SCAN_KEYS).not.toContain('bodyFat')
  })

  it('show masses in the profile weight unit, whatever the length unit', () => {
    const field = { key: 'skeletalMuscle' }
    expect(profileUnits({ unit: 'lb', measureUnit: 'cm' })).toEqual({ length: 'cm', mass: 'lb' })
    expect(measurementUnit(profileUnits({ unit: 'kg', measureUnit: 'in' }), field)).toBe('kg')
    expect(measurementUnit(profileUnits({ unit: 'lb' }), field)).toBe('lb')
    expect(measurementUnit(profileUnits({ unit: 'lb' }), { key: 'waist' })).toBe('in')
    expect(measurementUnit('cm', field)).toBe('kg')
    expect(toMeasurementDisplay(35, { mass: 'lb' }, field)).toBe(77.2)
    // A tenth of a pound round-trips through the stored kg.
    const kg = fromMeasurementDisplay(77.3, { mass: 'lb' }, field)
    expect(toMeasurementDisplay(kg, { mass: 'lb' }, field)).toBe(77.3)
    expect(fromMeasurementDisplay(35.4, { mass: 'kg' }, field)).toBe(35.4)
  })

  it('keep a level, a score and a metabolic rate as they are', () => {
    expect(builtinUnit('visceralFat')).toBe('none')
    expect(builtinUnit('compScore')).toBe('none')
    expect(builtinUnit('bmr')).toBe('kcal')
    expect(builtinUnit('leanTrunk')).toBeNull()
    expect(toMeasurementDisplay(9, { mass: 'lb', length: 'in' }, { key: 'visceralFat' })).toBe(9)
    expect(fromMeasurementDisplay(1650.4, { mass: 'lb' }, { key: 'bmr' })).toBe(1650)
    const e = normalizeMeasurementEntry({ d: '2026-11-01', visceralFat: 0, bmr: 1712.6, fatTrunk: '8.25', leanLegLeft: -1 })
    expect(e.visceralFat).toBe(0)
    expect(e.bmr).toBe(1713)
    expect(e.fatTrunk).toBe(8.25)
    expect(e.leanLegLeft).toBeNull()
    expect(measurementEntryHasValues(e)).toBe(true)
    expect(measurementValue(e, 'fatTrunk')).toBe(8.25)
    expect(inMeasurementRange('visceralFat', 12)).toBe(true)
    expect(inMeasurementRange('visceralFat', 80)).toBe(false)
    expect(inMeasurementRange('bmr', 40)).toBe(false)
  })

  it('chart in the profile weight unit', () => {
    const measurements = [
      normalizeMeasurementEntry({ d: '2026-10-01', skeletalMuscle: 34 }),
      normalizeMeasurementEntry({ d: '2026-11-01', skeletalMuscle: 35 }),
    ]
    expect(measurementSeries({ unit: 'kg', measurements }, 'skeletalMuscle').map(p => p.y)).toEqual([34, 35])
    expect(measurementSeries({ unit: 'lb', measureUnit: 'cm', measurements }, 'skeletalMuscle').map(p => p.y)).toEqual([75, 77.2])
  })

  it('have CSV columns in kg, kcal or bare that come back in', () => {
    const col = key => builtinCsvColumn(MEASUREMENT_FIELDS.find(f => f.key === key))
    expect(col('skeletalMuscle')).toBe('skeletal_muscle_kg')
    expect(col('fatArmLeft')).toBe('fat_arm_left_kg')
    expect(col('bmr')).toBe('bmr_kcal')
    expect(col('visceralFat')).toBe('visceral_fat')
    expect(col('waist')).toBe('waist_cm')
    const values = { skeletalMuscle: 35.2, fatMass: 14.1, leanTrunk: 26.4, fatLegRight: 2.3, visceralFat: 7, bmr: 1650 }
    const S = { unit: 'lb', bodyweight: [], measurements: [normalizeMeasurementEntry({ d: '2026-11-01', ...values })] }
    const back = parseBodyweight(bodyCSV(S), 'lb')
    expect(back.measurements[0].values).toEqual(values)
  })

  it('remind as one scan, due from the last day any of it was logged', () => {
    const S = { measurements: [
      normalizeMeasurementEntry({ d: '2026-10-01', fatTrunk: 8 }),
      normalizeMeasurementEntry({ d: '2026-10-20', waist: 80 }),
      normalizeMeasurementEntry({ d: '2026-11-02', bmr: 1600 }),
    ] }
    expect(lastLogged(S, SCAN_KEY)).toBe('2026-11-02')
    expect(lastLogged(S, 'waist')).toBe('2026-10-20')
    expect(checkinLabel(S, SCAN_KEY)).toBe('Body composition scan')
  })
})

describe('the scan weight and BMI', () => {
  const bodyweight = [{ d: '2026-10-01', w: 80, t: 1 }, { d: '2026-11-01', w: 78.5, t: 2 }]
  it('reads the day weight from the weigh-ins and the BMI over the profile height', () => {
    const S = { unit: 'kg', heightCm: 180, bodyweight }
    expect(bmiOf(80, 180)).toBe(24.7)
    expect(bmiOf(80, null)).toBeNull()
    expect(dayWeight(S, '2026-11-01')).toBe(78.5)
    expect(dayWeight(S, '2026-11-02')).toBeNull()
    expect(dayBmi(S, '2026-11-01')).toBe(24.2)
    expect(bmiFromWeight(S, 72.9)).toBe(22.5)
    expect(bmiSeries(S).map(p => p.y)).toEqual([24.7, 24.2])
  })
  it('turns a weight in lb into kg first, and has no BMI without a height', () => {
    expect(dayBmi({ unit: 'lb', heightCm: 180, bodyweight: [{ d: '2026-11-01', w: 176.4, t: 1 }] }, '2026-11-01')).toBe(24.7)
    expect(dayBmi({ unit: 'kg', bodyweight }, '2026-11-01')).toBeNull()
    expect(bmiSeries({ unit: 'kg', bodyweight })).toEqual([])
  })
})

describe('the server copy of the scan reminder', () => {
  it('names the same scan fields as the app', () => {
    expect(serverReminder.SCAN_KEY).toBe(SCAN_KEY)
    expect([...serverReminder.SCAN_KEYS].sort()).toEqual([...SCAN_KEYS].sort())
  })
})

describe('the scan values hold up whichever way they come in', () => {
  it('a level or rate no one has is no reading, from a CSV or a sync as much as the form', () => {
    expect(normalizeMeasurementEntry({ d: '2026-11-01', bmr: 7000, visceralFat: 99, compScore: 0, skeletalMuscle: 35 }))
      .toMatchObject({ compScore: 0, skeletalMuscle: 35 })
    const e = normalizeMeasurementEntry({ d: '2026-11-01', bmr: 7000, visceralFat: 99 })
    expect(e.bmr).toBeNull()
    expect(e.visceralFat).toBeNull()
    const csv = 'date,weight_kg,bmr_kcal,skeletal_muscle_kg\n2026-11-01,,7000,35\n'
    expect(parseBodyweight(csv, 'kg').measurements[0].values).toEqual({ skeletalMuscle: 35 })
    // A negative level does not round up to a 0 that would count as a reading.
    expect(parseBodyweight('date,weight_kg,visceral_fat,skeletal_muscle_kg\n2026-11-01,,-0.01,35\n', 'kg').measurements[0].values).toEqual({ skeletalMuscle: 35 })
    // A rate that rounds into range is taken, the way the form takes it.
    expect(parseBodyweight('date,weight_kg,bmr_kcal\n2026-11-01,,6000.4\n', 'kg').measurements[0].values).toEqual({ bmr: 6000.4 })
  })

  it('a custom field named like a built-in column keeps its own readings through a CSV', () => {
    const S = {
      unit: 'kg', bodyweight: [],
      customMeasurements: [{ id: 'c1', name: 'visceral_fat', unit: 'none' }],
      measurements: [normalizeMeasurementEntry({ d: '2026-11-01', visceralFat: 7, other: [{ id: 'c1', value: 3, unit: 'none' }] },
        [{ id: 'c1', name: 'visceral_fat', unit: 'none' }])],
    }
    const text = bodyCSV(S)
    expect(text.split(/\r?\n/)[0].split(',').filter(h => h === 'visceral_fat')).toHaveLength(2)
    const day = parseBodyweight(text, 'kg').measurements[0]
    expect(day.values).toEqual({ visceralFat: 7 })
    expect(day.other).toEqual([expect.objectContaining({ name: 'visceral_fat', value: 3 })])
  })

  it('says what each built-in is stored in', () => {
    expect(storedUnit('skeletalMuscle')).toBe('kg')
    expect(storedUnit('waist')).toBe('cm')
    expect(storedUnit('bodyFat')).toBe('%')
    expect(storedUnit('bmr')).toBe('kcal')
    expect(storedUnit('visceralFat')).toBeNull()
  })
})
