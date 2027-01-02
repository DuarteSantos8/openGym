// "Edit for today" (1.4.8, lib/day-edit.ts): a routine changed for one date only. The routine is
// never touched, a start on that date builds from the day's copy, and the copy syncs per date
// like dayPlan (sync-merge.ts and api/sync-stamps.js PER_KEY).
import { describe, expect, it } from 'vitest'
import { KEEP_DAYS, clearDayEdit, dayEditBase, dayEditOf, dayEditedIds, pruneDayEdits, routineOnDay, setDayEdit } from './day-edit.ts'
import { buildCombinedEntries } from './session-merge.js'
import { buildReady } from './watch-sync.ts'
import { mergeStates, stampEdits, localExtras } from './sync-merge.ts'
import * as Server from '../../../api/sync-stamps.js'
import { KEY_CATEGORY } from '../../../api/tokens.js'
import { deleteRoutine } from './routines.ts'
import { isoOf, todayISO } from './format.ts'
import { isWarmupRow } from './workout-model.ts'

const clone = v => JSON.parse(JSON.stringify(v))
const plus = n => { const d = new Date(todayISO() + 'T12:00:00'); d.setDate(d.getDate() + n); return isoOf(d) }
const TODAY = todayISO()
const DAY = plus(2)
const BENCH = '0025', SQUAT = '0043', ROW = '0027'
const routines = [
  { id: 'a', name: 'Push', ex: [{ id: BENCH, sets: 3, reps: 8, w: 60 }, { id: SQUAT, sets: 3, reps: 5, w: 100 }] },
  { id: 'b', name: 'Pull', ex: [{ id: ROW, sets: 3, reps: 10, w: 50 }] },
]
const state = (over = {}) => ({ routines: clone(routines), week: {}, dayPlan: {}, workouts: [], exWeights: {}, queue: null, unit: 'kg', ...over })
const ids = entries => entries.map(e => e.id)
// The edit the user makes: bench swapped for rows at 4 x 6, squat gone.
const edited = [{ id: ROW, sets: 4, reps: 6, w: 55 }]

describe('the day copy', () => {
  it('is written per date and routine, and leaves the routine alone', () => {
    const s = state()
    setDayEdit(s, DAY, 'a', edited, { now: 1000, today: TODAY })
    expect(s.dayEdits[DAY].a).toEqual({ ex: edited, at: 1000, unit: 'kg' })
    expect(s.routines[0].ex).toEqual(routines[0].ex)
    expect(dayEditOf(s, DAY, 'a').ex).toEqual(edited)
    expect(dayEditOf(s, DAY, 'b')).toBeNull()
    expect(dayEditOf(s, TODAY, 'a')).toBeNull()
    expect(dayEditedIds(s, DAY)).toEqual(['a'])
  })
  it('the same exercises as the routine (an edit undone by hand) clear the day instead', () => {
    const s = state()
    setDayEdit(s, DAY, 'a', edited, { today: TODAY })
    setDayEdit(s, DAY, 'a', clone(routines[0].ex), { today: TODAY })
    expect(dayEditedIds(s, DAY)).toEqual([])
    expect(dayEditOf(s, DAY, 'a')).toBeNull()
  })
  it('Reset to routine drops one routine\'s edit and keeps the other\'s', () => {
    const s = state()
    setDayEdit(s, DAY, 'a', edited, { today: TODAY })
    setDayEdit(s, DAY, 'b', [], { today: TODAY })
    clearDayEdit(s, DAY, 'a', { today: TODAY })
    expect(dayEditedIds(s, DAY)).toEqual(['b'])
    clearDayEdit(s, DAY, 'b', { today: TODAY })
    expect(dayEditedIds(s, DAY)).toEqual([])
    // The marks say when, always later than the edit, and a second reset changes nothing.
    expect(s.dayEdits[DAY].a).toEqual({ reset: true, at: expect.any(Number) })
    const was = clone(s.dayEdits)
    clearDayEdit(s, DAY, null, { today: TODAY })
    expect(s.dayEdits).toEqual(was)
    clearDayEdit(s, plus(1), 'a', { today: TODAY })
    expect(s.dayEdits[plus(1)]).toBeUndefined()
  })
  it('prunes dates older than KEEP_DAYS on every write, today and later stay', () => {
    const old = plus(-(KEEP_DAYS + 1)), recent = plus(-KEEP_DAYS)
    const s = state({ dayEdits: { [old]: { a: { ex: edited, at: 1 } }, [recent]: { a: { ex: edited, at: 1 } }, junk: { a: {} }, [plus(1)]: {} } })
    setDayEdit(s, DAY, 'b', edited, { today: TODAY })
    expect(Object.keys(s.dayEdits).sort()).toEqual([recent, DAY].sort())
    const t = { dayEdits: { [old]: { a: { ex: [], at: 1 } } } }
    pruneDayEdits(t, TODAY)
    expect(t.dayEdits).toBeUndefined()
  })
  it('a further edit starts from the day\'s copy, a first one from the routine', () => {
    const s = state()
    expect(dayEditBase(s, DAY, 'a')).toEqual(routines[0].ex)
    setDayEdit(s, DAY, 'a', edited, { today: TODAY })
    expect(dayEditBase(s, DAY, 'a')).toEqual(edited)
    expect(dayEditBase(s, DAY, 'gone')).toBeNull()
  })
  it('an unreadable entry (another version, a hand edit) reads as no edit', () => {
    expect(dayEditOf({ dayEdits: { [DAY]: { a: { ex: 'x' } } } }, DAY, 'a')).toBeNull()
    expect(dayEditOf({ dayEdits: { [DAY]: 'a' } }, DAY, 'a')).toBeNull()
    expect(dayEditOf({ dayEdits: { [DAY]: { a: { ex: [{ id: '' }, null, { id: ROW }] } } } }, DAY, 'a').ex).toEqual([{ id: ROW }])
  })
})

describe('starting the day', () => {
  it('a start on that date builds the edited exercises; any other date the routine', () => {
    const s = state()
    setDayEdit(s, TODAY, 'a', edited, { today: TODAY })
    const on = buildCombinedEntries(s, ['a'], { day: TODAY })
    expect(ids(on.entries)).toEqual([ROW])
    expect(on.entries[0].rid).toBe('a')
    expect(on.entries[0].sets.filter(x => !isWarmupRow(x)).length).toBe(4)
    expect(on.routineIds).toEqual(['a'])
    expect(ids(buildCombinedEntries(s, ['a'], { day: plus(1) }).entries)).toEqual([BENCH, SQUAT])
    expect(ids(buildCombinedEntries(s, ['a']).entries)).toEqual([BENCH, SQUAT])
  })
  it('a combined day takes each routine\'s own edit', () => {
    const s = state()
    setDayEdit(s, TODAY, 'b', [{ id: BENCH, sets: 2, reps: 5 }, { id: ROW, sets: 3, reps: 10 }], { today: TODAY })
    expect(ids(buildCombinedEntries(s, ['a', 'b'], { day: TODAY }).entries)).toEqual([BENCH, SQUAT, BENCH, ROW])
  })
  it('a routine changed since still starts what the day showed', () => {
    const s = state()
    setDayEdit(s, TODAY, 'a', edited, { today: TODAY })
    s.routines[0].ex = [{ id: SQUAT, sets: 5, reps: 5 }]
    expect(ids(buildCombinedEntries(s, ['a'], { day: TODAY }).entries)).toEqual([ROW])
  })
  it('a deleted routine falls back gracefully: nothing to start, nothing thrown', () => {
    const s = state()
    setDayEdit(s, TODAY, 'a', edited, { today: TODAY })
    deleteRoutine(s, 'a')
    expect(buildCombinedEntries(s, ['a', 'b'], { day: TODAY }).routineIds).toEqual(['b'])
    expect(routineOnDay(s, s.routines[0], TODAY)).toBe(s.routines[0])
  })
  it('Reset to routine starts the routine again', () => {
    const s = state()
    setDayEdit(s, TODAY, 'a', edited, { today: TODAY })
    clearDayEdit(s, TODAY, 'a', { today: TODAY })
    expect(ids(buildCombinedEntries(s, ['a'], { day: TODAY }).entries)).toEqual([BENCH, SQUAT])
  })
  it('the watches get today\'s edited list (the ready sessions the phone sends)', () => {
    const s = state({ week: { [new Date(TODAY + 'T12:00:00').getDay()]: ['a'] } })
    setDayEdit(s, TODAY, 'a', edited, { today: TODAY })
    const ready = buildReady(s, TODAY)
    expect(ready.today.entries.map(e => e.id)).toEqual([ROW])
  })
})

describe('sync: per date, like dayPlan', () => {
  it('stamps each date on its own', () => {
    const prev = state()
    const next = clone(prev)
    setDayEdit(next, DAY, 'a', edited, { today: TODAY })
    stampEdits(prev, next, 1000)
    expect(next.edited).toMatchObject({ [`dayEdits.${DAY}`]: 1000 })
    expect(next.edited.dayEdits).toBeUndefined()
  })
  it('two devices editing different dates: both hold', () => {
    const base = { ...state(), _ts: 100 }
    const phone = clone(base); setDayEdit(phone, TODAY, 'a', edited, { today: TODAY }); stampEdits(base, phone, 2000); phone._ts = 2000
    const laptop = clone(base); setDayEdit(laptop, DAY, 'b', [], { today: TODAY }); stampEdits(base, laptop, 3000); laptop._ts = 3000
    for (const m of [mergeStates(phone, laptop), mergeStates(laptop, phone)]) {
      expect(m.dayEdits[TODAY].a.ex).toEqual(edited)
      expect(m.dayEdits[DAY].b.ex).toEqual([])
    }
  })
  it('two devices editing the same date: the later edit wins that date', () => {
    const base = { ...state(), _ts: 100 }
    const phone = clone(base); setDayEdit(phone, DAY, 'a', edited, { today: TODAY }); stampEdits(base, phone, 3000); phone._ts = 3000
    const laptop = clone(base); setDayEdit(laptop, DAY, 'a', [{ id: SQUAT }], { today: TODAY }); stampEdits(base, laptop, 2000); laptop._ts = 4000
    for (const m of [mergeStates(phone, laptop), mergeStates(laptop, phone)]) expect(m.dayEdits[DAY].a.ex).toEqual(edited)
  })
  it('a reset to routine on one device wins over the older edit on the other', () => {
    const base = { ...state(), _ts: 100 }
    const both = clone(base); setDayEdit(both, DAY, 'a', edited, { today: TODAY }); stampEdits(base, both, 2000); both._ts = 2000
    const phone = clone(both); clearDayEdit(phone, DAY, 'a', { today: TODAY }); stampEdits(both, phone, 3000); phone._ts = 3000
    const laptop = clone(both); laptop.restSec = 90; stampEdits(both, laptop, 4000); laptop._ts = 4000
    for (const m of [mergeStates(phone, laptop), mergeStates(laptop, phone)]) {
      expect(dayEditedIds(m, DAY)).toEqual([])
      expect(m.restSec).toBe(90)
    }
  })
  it('the server stamps it per date too, and an older app that never sends it keeps it', () => {
    const cur = { ...state(), _ts: 100, edited: {} }
    const next = clone(cur); setDayEdit(next, DAY, 'a', edited, { today: TODAY })
    const out = Server.stampPut(clone(cur), next, { overRead: true, now: 5000 })
    expect(out.edited[`dayEdits.${DAY}`]).toBeGreaterThan(100)
    expect(out.edited.dayEdits).toBeUndefined()
    // 1.4.7 rewrites its whole copy with the field as it came (it never touches it).
    const old = clone(out); delete old.edited; old.restSec = 45
    const kept = Server.stampPut(clone(out), old, { overRead: true, now: 6000 })
    expect(kept.dayEdits[DAY].a.ex).toEqual(edited)
  })
  it('a plans token covers it like dayPlan, and a guest\'s edited day counts as set-up to keep', () => {
    expect(KEY_CATEGORY.dayEdits).toEqual(KEY_CATEGORY.dayPlan)
    const guest = state(); setDayEdit(guest, DAY, 'a', edited, { today: TODAY })
    expect(localExtras(guest, state()).setup).toBe(1)
    clearDayEdit(guest, DAY, 'a', { today: TODAY })
    expect(localExtras(guest, state()).setup).toBeUndefined()
  })
})
