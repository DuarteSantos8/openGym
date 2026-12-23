import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { ALL_CAPS, bodyExtrasReadable, bodyKindsReadable, canRead, capsOf, gatedHealth, readsFor, vitalsReadable, writesHeartRate, BODY_READS } from './health-caps.ts'

// v1.4.7, Google Play review 2026-12-11: what the page offers follows the permissions the build
// declares (HealthConnectPlugin status `available`), never a channel name.
const PLAY = capsOf({ available: ['heartRate', 'weight', 'bodyFat', 'leanMass', 'exercise'] })

describe('health caps', () => {
  it('no list (Apple Health, an older native side) means everything, as before', () => {
    for (const st of [null, undefined, {}, { available: 'x' }]) expect(capsOf(st)).toBe(ALL_CAPS)
    expect(vitalsReadable(ALL_CAPS)).toBe(true)
    expect(bodyExtrasReadable(ALL_CAPS)).toBe(true)
    expect(readsFor(BODY_READS, ALL_CAPS)).toEqual(BODY_READS)
    expect(canRead(null, 'history')).toBe(true)
  })

  it('the Play build: no vitals, body fat and lean mass only, no history', () => {
    expect(vitalsReadable(PLAY)).toBe(false)
    expect(bodyExtrasReadable(PLAY)).toBe(false)
    expect([...bodyKindsReadable(PLAY)]).toEqual(['fat', 'lean'])
    expect(readsFor(BODY_READS, PLAY)).toEqual(['bodyFat', 'leanMass'])
    expect(canRead(PLAY, 'history')).toBe(false)
    expect(canRead(PLAY, 'exercise')).toBe(true)
  })

  it('writing heart rate: only a build whose status names it (v1.4.8)', () => {
    const available = ['heartRate']
    expect(writesHeartRate({ status: 'available', available, granted: true })).toBe(false)
    expect(writesHeartRate({ status: 'available', available, heartRate: false })).toBe(true)
    for (const st of [null, {}, { status: 'available' }, { status: 'missing', available }]) expect(writesHeartRate(st)).toBe(true)
  })

  it('the two Play manifests leave out the same ten permissions, the two new writes among them', () => {
    const path = (p: string) => fileURLToPath(new URL(`../../android/app/src/${p}/AndroidManifest.xml`, import.meta.url))
    const health = (p: string, tail = '') => [...readFileSync(path(p), 'utf8').matchAll(new RegExp(`android:name="android\\.permission\\.health\\.(\\w+)"${tail}`, 'g'))].map(m => m[1]!)
    const gone = health('play', ' tools:node="remove"')
    expect(health('playNoBackgroundLocation', ' tools:node="remove"')).toEqual(gone)
    expect(gone).toEqual(expect.arrayContaining(['WRITE_HEART_RATE', 'WRITE_TOTAL_CALORIES_BURNED']))
    expect(health('main').filter(p => !gone.includes(p)).sort()).toEqual(['READ_BODY_FAT', 'READ_EXERCISE', 'READ_HEART_RATE', 'READ_LEAN_BODY_MASS',
      'READ_WEIGHT', 'WRITE_ACTIVE_CALORIES_BURNED', 'WRITE_EXERCISE', 'WRITE_WEIGHT'])
  })

  it('one vital is enough for the switch', () => {
    expect(vitalsReadable(capsOf({ available: ['steps'] }))).toBe(true)
  })

  it('gatedHealth turns off what the build cannot read, and leaves the file alone', () => {
    const file = { readVitals: true, readBody: true, wHistory: true, readHr: true, vitals: { days: {} } }
    const g = gatedHealth(file, PLAY)
    expect(g).toMatchObject({ readVitals: false, readBody: true, wHistory: false, readHr: true })
    expect(file.readVitals).toBe(true)
    expect(gatedHealth(file, ALL_CAPS)).toBe(file)
    expect(gatedHealth(file, capsOf({ available: ['heartRate'] })).readBody).toBe(false)
    expect(gatedHealth(null, PLAY)).toBe(null)
  })
})
