// The fatigue the app shows for a profile (Stats → Muscles → Fatigue): the logged workouts and the
// activities (lib/activities.js, unless the profile turned them off), with the last weigh-in as
// the body-mass part of a bodyweight exercise's load. One function, so the MCP's get_recovery and
// the app read the same numbers.
import { fatigueOf, LB_TO_KG } from './recovery.ts'
import { activityStimuli } from './activities.js'
import type { Millis, State } from '../types/model.ts'
import type { MuscleWeights } from '../types/library.ts'

/** The user's last weigh-in by date, in kg, or null (fatigue's and estimated effort's body weight). */
export function profileBodyweightKg(S: Pick<State, 'bodyweight' | 'unit'> | null | undefined): number | null {
  const entries = Array.isArray(S?.bodyweight) ? S.bodyweight : []
  if (!entries.length) return null
  const last = entries.slice().sort((a, b) => String(a.d).localeCompare(String(b.d))).at(-1)
  const w = Number(last?.w)
  if (!(w > 0)) return null
  return S?.unit === 'lb' ? w * LB_TO_KG : w
}

/** Per-muscle fatigue at `now` (fatigueOf's map), as the recovery view computes it. */
export function profileFatigue(S: State, now: Millis = Date.now()): MuscleWeights {
  return fatigueOf(S.workouts || [], now, { bodyweightKg: profileBodyweightKg(S), unit: S.unit, activities: activityStimuli(S, now) })
}
