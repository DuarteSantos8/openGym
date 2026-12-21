// Your locker number on Home (#1096): typed on the check-in card when you put your bag away, read
// back on the way out. Gyms hand out lockers both ways: a new one every visit, or the same one all
// year. So the number stays until you clear it, and one set on an earlier day says which day, so a
// day-locker user sees at a glance it is last time's and not today's.
//
// `S.locker`: `{ n, d }`, the number as typed (a locker can be "B12" or "214 left") and the day it
// was set; absent or null for none. A plain setting, so sync merges it by its own stamp like any
// other (lib/sync-merge.ts) and an older app carries it along untouched.
import type { ISODate, State } from '../types/model.ts'

export const LOCKER_MAX = 16

/** A locker as it is stored: one line, spaces collapsed, trimmed, capped; '' for none. */
export function cleanLocker(v: unknown): string {
  if (typeof v !== 'string' && typeof v !== 'number') return ''
  return String(v)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, LOCKER_MAX).trim()
    .replace(/[\ud800-\udbff]$/, '') // a cut emoji would end in half a character
}

export interface LockerView { n: string; d: ISODate | null; today: boolean }

/** What the card shows: the number, the day it was set and whether that is `today`; null for none. */
export function lockerOf(S: Pick<State, 'locker'> | null | undefined, today: ISODate): LockerView | null {
  const l = S?.locker
  if (!l || typeof l !== 'object') return null
  const n = cleanLocker(l.n)
  if (!n) return null
  const d = typeof l.d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(l.d) ? l.d : null
  return { n, d, today: d === today }
}

/** Writes the locker into a state draft: an empty number removes it. */
export function setLocker(s: State, v: unknown, today: ISODate): void {
  const n = cleanLocker(v)
  if (n) s.locker = { n, d: today }
  else delete s.locker
}
