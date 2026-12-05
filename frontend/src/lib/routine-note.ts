// One optional plain-text note per routine, `routine.note`, shown at the top of the workout.
// Erasable TypeScript only: the MCP server loads this file directly under plain Node 22.
import type { Routine, State, Workout } from '../types/model.ts'

export const ROUTINE_NOTE_MAX = 1000

export interface SessionRoutineNote {
  id: string
  name: string
  note: string
}

/** A note as it is stored: line breaks kept, control and bidi characters out, trimmed, capped; '' for none. */
export function cleanRoutineNote(v: unknown): string {
  if (typeof v !== 'string') return ''
  return v.normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, ' ')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\n(?: *\n){2,}/g, '\n\n').trim().slice(0, ROUTINE_NOTE_MAX)
    .replace(/[\ud800-\udbff]$/, '') // a cut emoji would end in half a character
}

export const routineNoteOf = (r?: { note?: unknown } | Routine | null): string => cleanRoutineNote(r?.note)

/** The notes of the routines a session was started from, in order: [{ id, name, note }]. Also the hook for spoken cues. */
export function sessionRoutineNotes(
  S?: Pick<State, 'routines'> | null,
  active?: (Pick<Workout, 'routineId'> & { routineIds?: string[] | string | null }) | null,
): SessionRoutineNote[] {
  const rawIds = active?.routineIds ?? (active?.routineId ? [active.routineId] : [])
  const ids = Array.isArray(rawIds) ? rawIds : [rawIds]
  const out: SessionRoutineNote[] = []
  for (const id of ids) {
    const r = (S?.routines || []).find(x => x.id === id)
    const note = routineNoteOf(r)
    if (r && note) out.push({ id, name: r.name, note })
  }
  return out
}
