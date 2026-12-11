import { describe, expect, it } from 'vitest'
import { cleanRoutineNote, routineNoteOf, setRoutineNote, sessionRoutineNotes, ROUTINE_NOTE_MAX } from './routine-note.ts'
import { copyRoutine } from './routines.ts'
import { mergeStates, stampChange } from './sync-merge.ts'

describe('the routine note (#1742)', () => {
  it('keeps line breaks, drops control characters and blank runs, trims and caps', () => {
    expect(cleanRoutineNote('  Rest strict.\r\nDrop the last set\u0007 if short.\n\n\n\nGo  ')).toBe('Rest strict.\nDrop the last set if short.\n\nGo')
    expect(cleanRoutineNote(42)).toBe('')
    expect(cleanRoutineNote('x'.repeat(ROUTINE_NOTE_MAX + 50))).toHaveLength(ROUTINE_NOTE_MAX)
    // a cap that lands inside an emoji does not leave half of it
    expect(cleanRoutineNote('x'.repeat(ROUTINE_NOTE_MAX - 1) + '💪')).toBe('x'.repeat(ROUTINE_NOTE_MAX - 1))
  })
  it('an empty note removes the key', () => {
    const r = { id: 'r', name: 'Push', ex: [], note: 'old' }
    setRoutineNote(r, '  \n ')
    expect('note' in r).toBe(false)
    setRoutineNote(r, 'Strict rests')
    expect(routineNoteOf(r)).toBe('Strict rests')
  })
  it('a session shows the note of each routine its exercises came from, in order, once each', () => {
    const S = { routines: [{ id: 'a', name: 'Push', ex: [], note: 'Push note' }, { id: 'b', name: 'Core', ex: [] }, { id: 'c', name: 'Arms', ex: [], note: 'Arms note' }] }
    const A = { entries: [{ id: '1', rid: 'c' }, { id: '2', rid: 'a' }, { id: '3', rid: 'c' }, { id: '4', rid: 'b' }, { id: '5' }] }
    expect(sessionRoutineNotes(S, A)).toEqual([{ id: 'c', name: 'Arms', note: 'Arms note' }, { id: 'a', name: 'Push', note: 'Push note' }])
    expect(sessionRoutineNotes(S, { entries: [{ id: '1' }] })).toEqual([])
  })
  it('a session also keeps the note of the routines it was started from, after the ones its exercises came from', () => {
    const S = { routines: [{ id: 'a', name: 'Push', ex: [], note: 'Push note' }, { id: 'c', name: 'Arms', ex: [], note: 'Arms note' }] }
    expect(sessionRoutineNotes(S, { routineIds: ['a'], entries: [] }).map(x => x.id)).toEqual(['a'])
    expect(sessionRoutineNotes(S, { routineId: 'a', entries: [{ id: '1' }] }).map(x => x.id)).toEqual(['a'])
    expect(sessionRoutineNotes(S, { routineIds: ['a', 'c'], entries: [{ id: '1', rid: 'c' }] }).map(x => x.id)).toEqual(['c', 'a'])
    expect(sessionRoutineNotes(S, { entries: [] })).toEqual([])
  })
  it('a duplicated routine takes its note along', () => {
    expect(copyRoutine({ id: 'r', name: 'Push', ex: [], note: 'Strict rests' }).note).toBe('Strict rests')
  })
  it('syncs field by field: a note written on one device and an exercise added on the other both hold', () => {
    const T = Date.UTC(2026, 11, 8)
    const r = { id: 'r1', name: 'Push', ex: [{ id: '0025', sets: 3, reps: 5 }] }
    const base = { _ts: T, unit: 'kg', workouts: [], routines: [r], customEx: [], bodyweight: [] }
    const phone = structuredClone(base); phone.routines[0].note = 'Strict rests'
    phone._ts = stampChange(base, phone, T + 1000)
    const desk = structuredClone(base); desk.routines[0].ex.push({ id: '0032', sets: 3, reps: 10 })
    desk._ts = stampChange(base, desk, T + 2000)
    for (const m of [mergeStates(phone, desk), mergeStates(desk, phone)]) {
      expect(m.routines[0].note).toBe('Strict rests')
      expect(m.routines[0].ex.map(e => e.id)).toEqual(['0025', '0032'])
    }
    // cleared later on the desk: the clear holds
    const cleared = structuredClone(mergeStates(phone, desk)); delete cleared.routines[0].note
    cleared._ts = stampChange(mergeStates(phone, desk), cleared, T + 3000)
    expect('note' in mergeStates(cleared, phone).routines[0]).toBe(false)
    expect('note' in mergeStates(phone, cleared).routines[0]).toBe(false)
  })
})
