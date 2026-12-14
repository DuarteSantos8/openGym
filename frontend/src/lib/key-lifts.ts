// Key lifts (Discord #dev-talk 2026-12-02): the lifts you care about, picked in Stats. The
// Exercise progress card opens on the first of them, lists them first and offers them as chips,
// instead of opening on whatever is heaviest (a leg press nobody tracks). Nothing picked keeps
// the automatic order.
//
// `S.keyLifts`: an optional list of exercise ids, in the order picked. A plain profile setting,
// stamped and merged as a whole (lib/sync-merge.ts stampEdits, `edited.keyLifts`); an older app
// carries it along untouched.
import type { State } from '../types/model.ts'

export const KEY_LIFTS_MAX = 8

/** The picked ids, cleaned: strings only, no repeats, at most KEY_LIFTS_MAX. */
export function keyLiftsOf(S: State | null | undefined): string[] {
  const raw = S?.keyLifts
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const id of raw) {
    if (typeof id !== 'string' || !id || out.includes(id)) continue
    out.push(id)
    if (out.length >= KEY_LIFTS_MAX) break
  }
  return out
}

/** The list with `id` added at the end or taken out. A full list takes no more. */
export function toggleKeyLift(list: string[], id: string): string[] {
  if (list.includes(id)) return list.filter(x => x !== id)
  return list.length >= KEY_LIFTS_MAX ? list : [...list, id]
}

/** `ids` with the key lifts it holds first, in the order picked, then the rest as they were. */
export function keyLiftsFirst(ids: string[], keys: string[]): string[] {
  const have = new Set(ids)
  const lead = keys.filter(id => have.has(id))
  const led = new Set(lead)
  return [...lead, ...ids.filter(id => !led.has(id))]
}

/** Writes the list into the profile: an empty one removes the field, so nothing is left behind. */
export function setKeyLifts(S: State, list: string[]): void {
  if (list.length) S.keyLifts = list.slice(0, KEY_LIFTS_MAX)
  else delete S.keyLifts
}
