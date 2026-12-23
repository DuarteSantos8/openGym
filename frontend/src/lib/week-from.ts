// Since when a weekday's plan counts (1.4.9). A starter plan picked on a Wednesday puts something on
// Monday too, and this week's Monday then read as a session that was missed: on Home's dots, in the
// calendar, in "2 of 3 left this week". So loading a plan notes, per weekday it writes, the first date
// it is meant for, and the days before it have no plan.
//
//   S.weekFrom = { '1': '2026-12-23', '5': '2026-12-23' }
//
// Optional and additive: a weekday without a note counts for every date, as it always did, and an app
// that does not know the field shows those days as planned, as before. Synced per weekday like `week`.
import type { ISODate, State, Weekday } from '../types/model.ts'

/** The routine ids the weekly plan has for this date, before it was made: none. */
export function weekIdsOn(S: State, iso: ISODate): string[] {
  const wd = String(new Date(iso + 'T12:00:00').getDay()) as `${Weekday}`
  const from = S.weekFrom?.[wd]
  if (typeof from === 'string' && iso < from) return []
  return ([] as string[]).concat(S.week?.[wd] || [])
}
