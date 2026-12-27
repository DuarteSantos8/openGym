// The finish summary's "Next up": the session the plan has after the one just saved. It reads the
// same rules as Home (lib/day-sessions.js, lib/queue.ts, nextTrainingDay), so the two never disagree.
import { nextSessionIds } from './day-sessions.js'
import { queueView } from './queue.ts'
import { nextTrainingDay } from './history.ts'
import { scheduleModeOf } from './rotation.js'
import type { State } from '../types/model.ts'

type ISO = string
/** `today`: later the same day. `weekday` 0 to 6, or null when the session has no day of its own. */
export interface NextUp { name: string; today: boolean; weekday: number | null }

const at = (iso: ISO): Date => new Date(iso + 'T12:00:00')

export function nextUpAfter(S: State, today: ISO): NextUp | null {
  const names = (ids: string[] | null | undefined): string =>
    (ids || []).map(id => S.routines.find(r => r.id === id)?.name).filter(Boolean).join(' + ')
  // Within a week the weekday says it; further off it would name the wrong one.
  const day = (iso: ISO, ids: string[]): NextUp | null => {
    const days = Math.round((at(iso).getTime() - at(today).getTime()) / 86400000)
    const name = names(ids)
    return name ? { name, today: days === 0, weekday: days > 0 && days <= 7 ? at(iso).getDay() : null } : null
  }
  // A rotation or a coach's week runs by order: the next one, on whatever day you train. Only a
  // session given a date of its own says when.
  const q = queueView(S, today)
  if (q) {
    const next = q.items.find(i => i.state === 'next')
    if (next) return { name: next.name, today: false, weekday: null }
    const pin = q.items.filter(i => i.state === 'pinned' && i.on).sort((a, b) => (a.on! < b.on! ? -1 : 1))[0]
    return pin ? day(pin.on!, [pin.id]) : null
  }
  if (scheduleModeOf(S) === 'rotation') return null
  const later = names(nextSessionIds(S, today) as string[] | null)
  if (later) return { name: later, today: true, weekday: null }
  const n = nextTrainingDay(S, today)
  return n && day(n.iso, n.routines.map(r => r.id))
}
