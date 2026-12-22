// What a progress photo's own day recorded (#2015): that day's body weight, in the profile's unit
// (S.bodyweight), and the body fat of its check-in (S.measurements, percent). Never a value from
// another day: it would pass for this one's. Body fat a health app keeps stays on the phone that
// read it (lib/health-body.js) and is not looked up here.
//
// Whether they show is this device's choice and stays here: some days you want the picture, not
// the number. A comparison you share never carries them (lib/compare-image.js draws the dates).
import { measurementValue } from './measurements.js'
import type { ISODate, State } from '../types/model.ts'

export interface PhotoStats { weight: number | null; fat: number | null }

export function photoStatsOf(S: Partial<State> | null | undefined, d: ISODate | null | undefined): PhotoStats {
  // 0 is a field left at zero, not a reading.
  const real = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null)
  const on = <T extends { d?: unknown }>(list: unknown): T | undefined => (d && Array.isArray(list) ? (list as (T | null)[]).find(e => e?.d === d) || undefined : undefined)
  return {
    weight: real(on<{ d?: unknown; w?: unknown }>(S?.bodyweight)?.w),
    fat: real(measurementValue(on(S?.measurements), 'bodyFat')),
  }
}

const KEY = 'og_photo_stats'
export const photoStatsShown = (): boolean => { try { return localStorage.getItem(KEY) !== '0' } catch { return true } }
export function setPhotoStatsShown(on: boolean): void {
  try { if (on) localStorage.removeItem(KEY); else localStorage.setItem(KEY, '0') } catch { /* private mode: it lasts as long as the page */ }
}
