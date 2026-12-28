// A date with several routines (Discord 2026-12-06). S.dayPlan[iso] stays the one string every app
// version reads (the first pick); S.dayPlanIds[iso] holds the whole list, and counts only while its
// first id is still dayPlan's (lib/day-pick.ts).
import { describe, expect, it } from 'vitest'
import { dayPick, dayPickList, dayPicks, setDayPick, tidyDayPlanIds } from './day-pick.ts'
import { effectiveRoutineIds, dayOverridden, nextTrainingDay, weeklyRoutineIds, dayPickFor } from './history.ts'
import { queueNext, queueView } from './queue.ts'
import { mergeStates, stampEdits, localExtras } from './sync-merge.ts'
import * as Server from '../../../api/sync-stamps.js'
import { dayPick as serverDayPick, effectiveRoutineId as serverFirst } from '../../../api/queue.js'
import { dayRoutines } from '../../../api/integrations/calendar.js'
import { deleteRoutine, restoreRoutine, routineSnapshot } from './routines.ts'
import { stopPass } from './rotation.js'
import { isoOf, todayISO } from './format.ts'

const clone = v => JSON.parse(JSON.stringify(v))
const plus = n => { const d = new Date(todayISO() + 'T12:00:00'); d.setDate(d.getDate() + n); return isoOf(d) }
const DAY = plus(3)
const routines = [
  { id: 'a', name: 'Push', ex: [{ id: '0025' }] },
  { id: 'b', name: 'Pull', ex: [{ id: '0025' }] },
  { id: 'c', name: 'Core', ex: [{ id: '0025' }] },
]
const state = (over = {}) => ({ routines: clone(routines), week: {}, dayPlan: {}, workouts: [], queue: null, ...over })

describe('the first-id rule, both ways', () => {
  it('a list counts while its first id is dayPlan\'s', () => {
    const S = state({ dayPlan: { [DAY]: 'a' }, dayPlanIds: { [DAY]: ['a', 'c'] } })
    expect(dayPick(S, DAY)).toEqual(['a', 'c'])
    expect(effectiveRoutineIds(S, DAY)).toEqual(['a', 'c'])
    expect(serverDayPick(S, DAY)).toEqual(['a', 'c'])
  })
  it('an older app changed dayPlan alone: the list is stale and ignored', () => {
    const S = state({ dayPlan: { [DAY]: 'b' }, dayPlanIds: { [DAY]: ['a', 'c'] } })
    expect(dayPickList(S, DAY)).toBeNull()
    expect(effectiveRoutineIds(S, DAY)).toEqual(['b'])
    expect(serverDayPick(S, DAY)).toEqual(['b'])
  })
  it('an older app cleared the day or set it to rest: the list goes with it', () => {
    const ids = { [DAY]: ['a', 'c'] }
    expect(effectiveRoutineIds(state({ dayPlanIds: ids }), DAY)).toEqual([])
    expect(effectiveRoutineIds(state({ dayPlan: { [DAY]: 'rest' }, dayPlanIds: ids }), DAY)).toEqual([])
    expect(dayPick(state({ dayPlan: { [DAY]: 'rest' }, dayPlanIds: ids }), DAY)).toEqual([])
  })
  it('an older-app state (dayPlan strings only) reads exactly as before', () => {
    const S = state({ dayPlan: { [DAY]: 'b' }, week: { [new Date(DAY + 'T12:00:00').getDay()]: ['a', 'c'] } })
    expect(effectiveRoutineIds(S, DAY)).toEqual(['b'])
    expect(dayPicks(S)).toEqual([[DAY, ['b']]])
    expect(dayOverridden(S, DAY)).toBe(true)
  })
  it('a combined pick replaces the weekday, and a deleted routine in it drops out', () => {
    const wd = new Date(DAY + 'T12:00:00').getDay()
    const S = state({ week: { [wd]: ['c'] }, dayPlan: { [DAY]: 'a' }, dayPlanIds: { [DAY]: ['a', 'gone', 'b'] } })
    expect(effectiveRoutineIds(S, DAY)).toEqual(['a', 'b'])
    expect(nextTrainingDay(S, plus(2)).routines.map(r => r.id)).toEqual(['a', 'b'])
  })
})

describe('setDayPick', () => {
  it('writes the first id to dayPlan and the list only for two or more', () => {
    const S = state()
    setDayPick(S, DAY, ['a'])
    expect(S.dayPlan[DAY]).toBe('a')
    expect(S.dayPlanIds).toBeUndefined()
    setDayPick(S, DAY, ['a', 'b'])
    expect(S).toMatchObject({ dayPlan: { [DAY]: 'a' }, dayPlanIds: { [DAY]: ['a', 'b'] } })
    setDayPick(S, DAY, 'rest')
    expect(S.dayPlan[DAY]).toBe('rest')
    expect(S.dayPlanIds).toBeUndefined()
  })
  it('clearing the day clears both', () => {
    const S = state({ dayPlan: { [DAY]: 'a' }, dayPlanIds: { [DAY]: ['a', 'b'] } })
    setDayPick(S, DAY, null)
    expect(S.dayPlan).toEqual({})
    expect(S.dayPlanIds).toBeUndefined()
  })
  it('drops stale lists on the way', () => {
    const S = state({ dayPlan: { [DAY]: 'c', [plus(5)]: 'a' }, dayPlanIds: { [DAY]: ['a', 'b'], [plus(5)]: ['a', 'b'] } })
    setDayPick(S, plus(1), ['b', 'c'])
    expect(S.dayPlanIds).toEqual({ [plus(1)]: ['b', 'c'], [plus(5)]: ['a', 'b'] })
    tidyDayPlanIds(S)
    expect(Object.keys(S.dayPlanIds).sort()).toEqual([plus(1), plus(5)])
  })
})

describe('sync: both fields per date', () => {
  it('stamps each date of dayPlanIds like dayPlan', () => {
    const prev = state()
    const next = clone(prev)
    setDayPick(next, DAY, ['a', 'b'])
    stampEdits(prev, next, 1000)
    expect(next.edited).toMatchObject({ [`dayPlan.${DAY}`]: 1000, [`dayPlanIds.${DAY}`]: 1000 })
  })
  it('the copy that changed the date last wins both fields', () => {
    const base = { ...state(), _ts: 100 }
    const phone = clone(base); setDayPick(phone, DAY, ['a', 'b']); stampEdits(base, phone, 2000); phone._ts = 2000
    const laptop = clone(base); laptop.restSec = 60; stampEdits(base, laptop, 3000); laptop._ts = 3000
    for (const m of [mergeStates(phone, laptop), mergeStates(laptop, phone)]) {
      expect(m.dayPlan[DAY]).toBe('a')
      expect(m.dayPlanIds[DAY]).toEqual(['a', 'b'])
      expect(m.restSec).toBe(60)
    }
  })
  it('an older app\'s later change of dayPlan wins it, and the first-id rule retires the list', () => {
    const base = { ...state(), _ts: 100 }
    const phone = clone(base); setDayPick(phone, DAY, ['a', 'b']); stampEdits(base, phone, 2000); phone._ts = 2000
    // 1.4.6 knows only dayPlan; the server stamped its change (stampPut, a writer that does not stamp).
    const old = clone(phone); delete old.edited; old.dayPlan = { [DAY]: 'c' }
    const stored = Server.stampPut(clone(phone), old, { overRead: true, now: 5000 })
    expect(stored.dayPlanIds[DAY]).toEqual(['a', 'b'])     // kept: a field the writer does not know
    expect(stored.edited[`dayPlan.${DAY}`]).toBeGreaterThan(2000)
    const m = mergeStates(phone, stored)
    expect(m.dayPlan[DAY]).toBe('c')
    expect(effectiveRoutineIds(m, DAY)).toEqual(['c'])
  })
  it('the server stamps dayPlanIds per date too (PER_KEY on both sides)', () => {
    const cur = { ...state(), _ts: 100, edited: {} }
    const next = clone(cur); setDayPick(next, DAY, ['a', 'b'])
    const out = Server.stampPut(clone(cur), next, { overRead: true, now: 5000 })
    expect(out.edited[`dayPlanIds.${DAY}`]).toBeGreaterThan(100)
    expect(out.edited.dayPlanIds).toBeUndefined()
  })
  it('a reset decides dayPlanIds as it decides dayPlan', () => {
    const R = 5000
    const reset = { ...state(), _ts: R, resetAt: R }
    const stale = { ...state({ dayPlan: { [DAY]: 'a' }, dayPlanIds: { [DAY]: ['a', 'b'] } }), _ts: 6000 }
    for (const m of [mergeStates(reset, stale), mergeStates(stale, reset)]) {
      expect(m.dayPlan || {}).toEqual({})
      expect(m.dayPlanIds || {}).toEqual({})
    }
  })
  it('a signed-out guest\'s combined date counts as set-up to keep', () => {
    expect(localExtras(state({ dayPlan: { [DAY]: 'a' }, dayPlanIds: { [DAY]: ['a', 'b'] } }), state()).setup).toBe(2)
  })
})

describe('queue pins in a combined pick', () => {
  const SINCE = Date.now() - 2 * 86400000
  const q = { ids: ['a', 'b'], since: SINCE, startsOn: plus(-1), label: 'W1' }
  it('every queue session in the list is pinned there, so today floats past them', () => {
    const S = state({ queue: q, dayPlan: { [DAY]: 'c' }, dayPlanIds: { [DAY]: ['c', 'a'] } })
    expect(queueNext(S, todayISO(), todayISO())).toBe('b')
    expect(queueView(S, todayISO()).items.find(i => i.id === 'a')).toMatchObject({ state: 'pinned', on: DAY })
    expect(effectiveRoutineIds(S, DAY)).toEqual(['c', 'a'])
    expect(serverFirst({ ...S, reminder: {} }, DAY, todayISO())).toBe('c')
  })
  it('a done session drops out of the day; a pick with nothing left reads as unpinned', () => {
    const start = SINCE + 3600000
    const w = { id: 'w', d: isoOf(new Date(start)), start, end: start + 1, routineIds: ['a'], name: 'Push', entries: [] }
    // A pin before today on a done session is fulfilled (pinState).
    const P = plus(-1), T = todayISO()
    const S = state({ queue: q, workouts: [w], dayPlan: { [P]: 'a' }, dayPlanIds: { [P]: ['a', 'c'] } })
    expect(effectiveRoutineIds(S, P, T)).toEqual(['c'])
    expect(dayOverridden(S, P, T)).toBe(true)
    const wd = new Date(P + 'T12:00:00').getDay()
    const all = state({ queue: { ...q, ids: ['a'] }, workouts: [w], week: { [wd]: ['b'] }, dayPlan: { [P]: 'a' }, dayPlanIds: { [P]: ['a', 'gone'] } })
    expect(effectiveRoutineIds(all, P, T)).toEqual(['b'])
    expect(dayOverridden(all, P, T)).toBe(false)
  })
  it('stopping the pass takes its sessions out of the list and keeps the rest', () => {
    const S = state({ queue: q, dayPlan: { [DAY]: 'a' }, dayPlanIds: { [DAY]: ['a', 'c'] } })
    stopPass(S, todayISO())
    expect(S.dayPlan[DAY]).toBe('c')
    expect(S.dayPlanIds).toBeUndefined()
  })
})

describe('deleting a routine on a combined date', () => {
  it('keeps the others, and Undo puts the whole pick back', () => {
    const S = state({ dayPlan: { [DAY]: 'a' }, dayPlanIds: { [DAY]: ['a', 'b', 'c'] } })
    const snap = routineSnapshot(S, 'a')
    deleteRoutine(S, 'a')
    expect(S.dayPlan[DAY]).toBe('b')
    expect(S.dayPlanIds[DAY]).toEqual(['b', 'c'])
    restoreRoutine(S, snap)
    expect(S.dayPlan[DAY]).toBe('a')
    expect(S.dayPlanIds[DAY]).toEqual(['a', 'b', 'c'])
  })
})

describe('the calendar feed', () => {
  it('lists every routine of a combined date', () => {
    const S = state({ dayPlan: { [DAY]: 'a' }, dayPlanIds: { [DAY]: ['a', 'c'] } })
    expect(dayRoutines(S, DAY, todayISO())).toEqual(['a', 'c'])
    expect(dayRoutines({ ...S, dayPlan: { [DAY]: 'b' } }, DAY, todayISO())).toEqual(['b'])
  })
})

describe('the day sheet\'s pick (dayPickFor), which the MCP\'s set_day_plan writes too', () => {
  const wd = new Date(DAY + 'T12:00:00').getDay()

  it('weeklyRoutineIds is the date without its own pick', () => {
    const S = state({ week: { [wd]: ['a'] }, dayPlan: { [DAY]: 'b' } })
    expect(effectiveRoutineIds(S, DAY)).toEqual(['b'])
    expect(weeklyRoutineIds(S, DAY)).toEqual(['a'])
  })

  it('none is rest, the weekly plan clears the pick, anything else is the list', () => {
    const S = state({ week: { [wd]: ['a'] } })
    expect(dayPickFor(S, DAY, [])).toBe('rest')
    expect(dayPickFor(S, DAY, ['a'])).toBe(null)
    expect(dayPickFor(S, DAY, ['a', 'c'])).toEqual(['a', 'c'])
    expect(dayPickFor(S, DAY, ['c', 'a'])).toEqual(['c', 'a'])
    expect(dayPickFor(S, DAY, ['b'])).toEqual(['b'])
  })

  it('on a date already changed, the weekly plan still clears it', () => {
    const S = state({ week: { [wd]: ['a'] }, dayPlan: { [DAY]: 'b' } })
    expect(dayPickFor(S, DAY, ['a'])).toBe(null)
    expect(dayPickFor(S, DAY, ['b'])).toEqual(['b'])
    expect(dayPickFor(S, DAY, [])).toBe('rest')
  })

  it('under a coach week the plan is its next session with the weekday riding along', () => {
    // A week that starts on DAY answers for DAY (queueNext speaks for one date: today or its start).
    const q = { ids: ['b', 'c'], since: Date.now(), startsOn: DAY, label: 'W1' }
    const S = state({ queue: q, week: { [wd]: ['a'] }, dayPlan: { [DAY]: 'c' } })
    expect(weeklyRoutineIds(S, DAY)).toEqual(['b', 'a'])
    expect(dayPickFor(S, DAY, ['b', 'a'])).toBe(null)
    expect(dayPickFor(S, DAY, ['a', 'b'])).toEqual(['a', 'b'])
    // Picking the other session pins it to the date.
    expect(dayPickFor(S, DAY, ['c', 'a'])).toEqual(['c', 'a'])
  })

  it('ticking in the sheet and naming the final list store the same day', () => {
    const S = state({ week: { [wd]: ['a'] } })
    // The sheet: tick c beside the weekly a, then untick a (DayOverride's toggle).
    const sheet = clone(S)
    for (const id of ['c', 'a']) {
      const eff = effectiveRoutineIds(sheet, DAY)
      const next = eff.includes(id) ? eff.filter(x => x !== id) : [...eff, id]
      setDayPick(sheet, DAY, dayPickFor(sheet, DAY, next))
    }
    // set_day_plan: the list the day ends with.
    const named = clone(S)
    setDayPick(named, DAY, dayPickFor(named, DAY, ['c']))
    expect(named.dayPlan).toEqual(sheet.dayPlan)
    expect(named.dayPlanIds).toEqual(sheet.dayPlanIds)
    expect(effectiveRoutineIds(named, DAY)).toEqual(['c'])
  })
})
