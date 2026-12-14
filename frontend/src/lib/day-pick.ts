// What a date was given by hand (the day sheet's per-date override), one routine or several.
//
//   S.dayPlan[iso]:    string     a routine id (or a pinned queue session), or 'rest'. Every app
//                                 version reads this, so its shape never changes: with several
//                                 routines picked it holds the first one.
//   S.dayPlanIds[iso]: string[]   optional, 1.4.7 on: the whole pick, written only when it holds
//                                 two or more routines. Its first id is always dayPlan[iso].
//
// The list counts only while its first id is still the date's dayPlan value. An older app knows
// nothing of the list and rewrites dayPlan[iso] alone (or clears it): the first id no longer
// matches, so the list is stale and ignored, and the next write here drops it. The same rule
// settles a merged copy where the two fields came from different devices. Both fields sync per
// date (sync-merge.ts PER_KEY), and one pick writes both at once, so they carry the same stamp.
import type { ISODate } from '../types/model.ts'

type DayPlanBag = { dayPlan?: Record<string, unknown> | null; dayPlanIds?: Record<string, unknown> | null }

const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** The date's combined list when it still holds (its first id is dayPlan[iso]), else null. */
export function dayPickList(S: DayPlanBag | null | undefined, iso: ISODate): string[] | null {
  const ov = isMap(S?.dayPlan) ? S!.dayPlan![iso] : undefined
  if (typeof ov !== 'string' || !ov || ov === 'rest') return null
  const raw = isMap(S?.dayPlanIds) ? S!.dayPlanIds![iso] : undefined
  if (!Array.isArray(raw) || raw[0] !== ov) return null
  const ids = [...new Set(raw.filter((x): x is string => typeof x === 'string' && !!x && x !== 'rest'))]
  return ids.length > 1 ? ids : null
}

/**
 * The routine ids picked by hand for a date, in pick order: the combined list when it holds,
 * else the one dayPlan id. `[]` for no override and for 'rest' (ask dayPlan for the rest marker).
 */
export function dayPick(S: DayPlanBag | null | undefined, iso: ISODate): string[] {
  const list = dayPickList(S, iso)
  if (list) return list
  const ov = isMap(S?.dayPlan) ? S!.dayPlan![iso] : undefined
  return typeof ov === 'string' && ov && ov !== 'rest' ? [ov] : []
}

/** Every dated pick in the plan, `[iso, ids]`, rest days and empty dates left out. */
export function dayPicks(S: DayPlanBag | null | undefined): [ISODate, string[]][] {
  return Object.keys(isMap(S?.dayPlan) ? S!.dayPlan! : {}).map(iso => [iso, dayPick(S, iso)] as [ISODate, string[]]).filter(([, ids]) => ids.length > 0)
}

/** Drops every list that no longer holds (see the file's header). Mutates `s`. */
export function tidyDayPlanIds(s: DayPlanBag): void {
  if (!isMap(s.dayPlanIds)) { if ('dayPlanIds' in s) delete s.dayPlanIds; return }
  for (const iso of Object.keys(s.dayPlanIds)) if (!dayPickList(s, iso)) delete s.dayPlanIds[iso]
  if (!Object.keys(s.dayPlanIds).length) delete s.dayPlanIds
}

/**
 * Writes a date's pick, in place on a store draft: a list of routine ids (the first goes in
 * dayPlan, the whole list in dayPlanIds when there are two or more), 'rest', or null / [] to go
 * back to the weekly plan (both cleared). Stale lists are dropped on the way.
 */
export function setDayPick(s: DayPlanBag, iso: ISODate, pick: string[] | 'rest' | null): void {
  const ids = pick === 'rest' ? [] : [...new Set((pick || []).filter(x => typeof x === 'string' && x && x !== 'rest'))]
  const plan: Record<string, unknown> = isMap(s.dayPlan) ? s.dayPlan : (s.dayPlan = {})
  if (pick === 'rest') plan[iso] = 'rest'
  else if (ids.length) plan[iso] = ids[0]
  else delete plan[iso]
  if (ids.length > 1) {
    const lists: Record<string, unknown> = isMap(s.dayPlanIds) ? s.dayPlanIds : (s.dayPlanIds = {})
    lists[iso] = ids
  } else if (isMap(s.dayPlanIds)) delete s.dayPlanIds[iso]
  tidyDayPlanIds(s)
}
