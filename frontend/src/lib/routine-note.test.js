import { describe, expect, it } from 'vitest'
import { ROUTINE_NOTE_MAX, cleanRoutineNote, routineNoteOf, sessionRoutineNotes } from './routine-note.ts'

describe('routine note', () => {
  it('keeps line breaks, strips control characters, trims, caps', () => {
    expect(cleanRoutineNote('  a\r\nb\u0007\tc‮  ')).toBe('a\nb c')
    expect(cleanRoutineNote('a\n\n\n\n\nb')).toBe('a\n\nb')
    expect(cleanRoutineNote('x'.repeat(2000))).toHaveLength(ROUTINE_NOTE_MAX)
  })
  it('gives empty for non-text', () => {
    for (const v of [null, undefined, 5, {}, '   \n ']) expect(cleanRoutineNote(v)).toBe('')
    expect(routineNoteOf({ note: ' hi ' })).toBe('hi')
    expect(routineNoteOf(null)).toBe('')
  })
  it('collapses blank lines that hold spaces and never ends in half an emoji', () => {
    expect(cleanRoutineNote('a\n \n \n \nb')).toBe('a\n\nb')
    expect(cleanRoutineNote('x'.repeat(ROUTINE_NOTE_MAX - 1) + '😀')).toBe('x'.repeat(ROUTINE_NOTE_MAX - 1))
  })
  const S = { routines: [{ id: 'a', name: 'A', note: 'one' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C', note: 'three' }] }
  it('reads the notes of the routines a session started from', () => {
    expect(sessionRoutineNotes(S, { routineId: 'a' })).toEqual([{ id: 'a', name: 'A', note: 'one' }])
    expect(sessionRoutineNotes(S, { routineIds: ['c', 'a'] }).map(x => x.id)).toEqual(['c', 'a'])
  })
  it('skips missing, noteless and quick-start', () => {
    expect(sessionRoutineNotes(S, { routineIds: ['b', 'zz'] })).toEqual([])
    expect(sessionRoutineNotes(S, {})).toEqual([])
    expect(sessionRoutineNotes(S, null)).toEqual([])
  })
})
