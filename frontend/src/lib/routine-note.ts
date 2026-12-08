// A note for the whole routine (#1742): how to run it ("keep rests strict", "drop the last
// isolation set when short on time"), written in the routine editor under its name and shown,
// read only, at the top of a workout that holds its exercises. Not copied into the logged workout.
//
// `routine.note`: optional plain text, line breaks kept, at most ROUTINE_NOTE_MAX characters.
// An empty note removes the key. A routine is merged field by field (lib/sync-merge.ts
// stampEntry, `_f.note`), so a note edited on one device and an exercise added on another both
// hold; an older app carries the field along untouched.
import type { Routine, State, Workout } from '../types/model.ts'

export const ROUTINE_NOTE_MAX = 1000

/** A note as it is stored: line breaks kept, control characters out, trimmed, capped; '' for none. */
export function cleanRoutineNote(v: unknown): string {
  if (typeof v !== 'string') return ''
  return v.replace(/\r\n?/g, '\n').replace(/\t/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .replace(/\n{3,}/g, '\n\n').trim().slice(0, ROUTINE_NOTE_MAX)
    .replace(/[\ud800-\udbff]$/, '') // a cut emoji would end in half a character
}

export const routineNoteOf = (r?: Pick<Routine, 'note'> | { note?: unknown } | null): string => cleanRoutineNote(r?.note)

/** Writes the note into a routine draft: an empty one removes the key. */
export function setRoutineNote(r: Routine, v: unknown): void {
  const note = cleanRoutineNote(v)
  if (note) r.note = note
  else delete r.note
}

export interface SessionRoutineNote { id: string, name: string, note: string }

/**
 * The notes of the routines whose exercises a workout holds (each entry's `rid`), in the order
 * they first come up: a combined session shows each, an exercise added on top inherits its
 * block's routine, and a freestyle session has none.
 */
export function sessionRoutineNotes(S: Pick<State, 'routines'> | null | undefined, workout: Pick<Workout, 'entries'> | null | undefined): SessionRoutineNote[] {
  const out: SessionRoutineNote[] = []
  const seen = new Set<string>()
  for (const e of workout?.entries || []) {
    const rid = typeof e?.rid === 'string' ? e.rid : null
    if (!rid || seen.has(rid)) continue
    seen.add(rid)
    const r = (S?.routines || []).find(x => x.id === rid)
    const note = routineNoteOf(r)
    if (r && note) out.push({ id: rid, name: r.name, note })
  }
  return out
}
