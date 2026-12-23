// What this build of the app may read from the phone's health store (v1.4.7, Play review 2026-12-11).
//
// The Google Play build declares only the Health Connect permissions it can justify to Google's
// review: writing workouts, weigh-ins and active energy, and reading heart rate, weigh-ins, body fat,
// lean mass and other apps' workouts (src/play/AndroidManifest.xml removes the rest). The GitHub APK,
// F-Droid and the rest keep them all. The native plugin says which read permissions the installed
// app declares (HealthConnectPlugin status `available`, from the package's own permission list), so
// the page follows the manifest and never a channel name: a build that declares a permission offers
// its switch, one that does not hides it.
//
// No `available` in the answer (the iPhone's Apple Health, or an older native side): everything, as
// before. A switch the user turned on earlier stays on in the file; a build that cannot read it
// treats it as off (gatedHealth) and nothing is deleted.

/** Health Connect's read names (HealthRead.readPermission) for the body-composition switch. */
export const BODY_READS = ['bodyFat', 'leanMass', 'boneMass', 'bodyWater', 'bmr']
/** The vitals switch's four (lib/vitals.js): one switch, each its own permission in the dialog. */
export const VITAL_READS = ['sleep', 'restingHeartRate', 'hrv', 'steps']
// The kind each body read is stored and shown as (lib/health-read.js BODY_KINDS).
const BODY_KIND: Record<string, string> = { bodyFat: 'fat', leanMass: 'lean', boneMass: 'bone', bodyWater: 'water', bmr: 'bmr' }

/** `reads`: the read names this build declares, or null for "all of them". */
export interface HealthCaps { reads: string[] | null }

export const ALL_CAPS: HealthCaps = { reads: null }

/** The caps in a status answer from the native plugin. */
export function capsOf(st: { available?: unknown } | null | undefined): HealthCaps {
  const a = st?.available
  return Array.isArray(a) ? { reads: a.filter((x): x is string => typeof x === 'string') } : ALL_CAPS
}

export function canRead(caps: HealthCaps | null | undefined, name: string): boolean {
  return !caps?.reads || caps.reads.includes(name)
}

/**
 * Whether this build may write heart rate, from a status answer: the native side leaves the key out
 * when the manifest does not declare it (the Play build since v1.4.8). Without that, Samsung Health
 * takes no workout at all (#1370), so the page does not talk about it. No `available`: as before.
 */
export function writesHeartRate(st: { available?: unknown, status?: unknown, heartRate?: unknown } | null | undefined): boolean {
  return !(st?.status === 'available' && Array.isArray(st.available) && st.heartRate === undefined)
}

/** Of `names`, the ones this build can ask for. */
export function readsFor(names: string[], caps: HealthCaps | null | undefined): string[] {
  return names.filter(n => canRead(caps, n))
}

/** Whether the vitals switch (sleep, resting heart rate, HRV, steps) has anything to read here. */
export function vitalsReadable(caps: HealthCaps | null | undefined): boolean {
  return VITAL_READS.some(n => canRead(caps, n))
}

/** Whether body composition reads more than body fat and lean mass here (bone, water, BMR). */
export function bodyExtrasReadable(caps: HealthCaps | null | undefined): boolean {
  return ['boneMass', 'bodyWater', 'bmr'].some(n => canRead(caps, n))
}

/** The stored body kinds ('fat', 'lean', ...) this build can read, so their rows may show. */
export function bodyKindsReadable(caps: HealthCaps | null | undefined): Set<string> {
  return new Set(readsFor(BODY_READS, caps).map(n => BODY_KIND[n] ?? n))
}

type HealthFile = { readVitals?: boolean, readBody?: boolean, wHistory?: boolean }

/**
 * The health file as this build can use it: a read whose permissions it does not declare counts as
 * off (and the year of weigh-in history as the 30 days). Only a view: the file keeps the user's
 * switches, so the GitHub APK on the same phone, or a later build, finds them as they were.
 */
export function gatedHealth<T extends HealthFile>(h: T, caps: HealthCaps | null | undefined): T
export function gatedHealth<T extends HealthFile>(h: T | null | undefined, caps: HealthCaps | null | undefined): T | null | undefined
export function gatedHealth<T extends HealthFile>(h: T | null | undefined, caps: HealthCaps | null | undefined): T | null | undefined {
  if (!h || !caps?.reads) return h
  const out = { ...h }
  if (out.readVitals && !vitalsReadable(caps)) out.readVitals = false
  if (out.readBody && !BODY_READS.some(n => canRead(caps, n))) out.readBody = false
  if (out.wHistory && !canRead(caps, 'history')) out.wHistory = false
  return out
}
