// One optional plain-text note per routine, `routine.note`, shown at the top of the workout.
// Imports nothing: the MCP server loads this under plain node.
export const ROUTINE_NOTE_MAX = 1000

/** A note as it is stored: line breaks kept, control and bidi characters out, trimmed, capped; '' for none. */
export function cleanRoutineNote(v) {
  if (typeof v !== 'string') return ''
  return v.normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, ' ')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f‎‏‪-‮⁦-⁩]/g, '')
    .replace(/\n(?: *\n){2,}/g, '\n\n').trim().slice(0, ROUTINE_NOTE_MAX)
    .replace(/[\ud800-\udbff]$/, '') // a cut emoji would end in half a character
}

export const routineNoteOf = r => cleanRoutineNote(r?.note)

/** The notes of the routines a session was started from, in order: [{ id, name, note }]. Also the hook for spoken cues. */
export function sessionRoutineNotes(S, active) {
  const ids = [].concat(active?.routineIds ?? (active?.routineId ? [active.routineId] : []))
  const out = []
  for (const id of ids) {
    const r = (S?.routines || []).find(x => x.id === id)
    const note = routineNoteOf(r)
    if (note) out.push({ id, name: r.name, note })
  }
  return out
}
