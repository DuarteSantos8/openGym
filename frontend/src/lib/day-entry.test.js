// The promise of "Edit for this day" (lib/day-edit.ts, lib/day-entry.ts): the day opens exactly as
// typed, and the routine, its progression and the next normal session go on as if the day had not
// been changed. What was lifted stays history.
import { describe, expect, it } from 'vitest'
import { buildCombinedEntries } from './session-merge.js'
import { buildPlannedEntry, plannedConfigOf } from './session-start.js'
import { buildCompletedWorkout, sessionPrs } from './finish-workout.ts'
import { clearDayEdit, dayEditBase, dayEditOf, setDayEdit, mapDayEdits } from './day-edit.ts'
import { dayPlanOf } from './day-entry.ts'
import { convertStateUnit, relabelStateUnit } from './units.js'
import { mergeExercise, undoMerge } from './exercise-merge.js'
import { keepDayEdits, mergeStates, stampEdits } from './sync-merge.ts'
import * as Server from '../../../api/sync-stamps.js'
import { routineOffers, updatedRoutineEx } from './routine-update.ts'
import { leadEntries, leftoversOf } from './leftovers.js'
import { applyStepToAll } from './weight-step.js'
import { dropBrokenRows } from './backup-sane.js'
import { planDoneOn } from './today-done.js'
import { nextSessionIds } from './day-sessions.js'
import { todayRoutineIds } from './voice.js'
import { nextTrainingDay } from './history/day-plan.ts'
import { planMediaUrls } from './media-prefetch.js'
import { swapActiveExercise } from './active-exercise-swap.js'
import { routineFromSession } from './session-routines.js'
import { replaceSlotExercise } from './routines.ts'
import { lastEntryFor } from './history.ts'
import { isWarmupRow } from './workout-model.ts'
import { isoOf, todayISO } from './format.ts'

const clone = v => JSON.parse(JSON.stringify(v))
const plus = n => { const d = new Date(todayISO() + 'T12:00:00'); d.setDate(d.getDate() + n); return isoOf(d) }
const TODAY = todayISO(), NEXT = plus(7)
const BENCH = '0025', SQUAT = '0043', ROW = '0027', PUSHUP = '0662'
const at = iso => new Date(iso + 'T18:00:00').getTime()

const logged = (d, id, n, r, w, planned, extra = {}) => ({
  id: 'w' + d, d, start: at(d), end: at(d) + 3600000, routineIds: ['a'], prs: [],
  entries: [{ id, rid: 'a', target: { sets: n, reps: r, weight: w, mode: 'reps', ...extra }, planned, sets: Array.from({ length: n }, () => ({ w, r, done: true })) }],
})
// Bench 3 x 5, stored at 60 from when the routine was made; 100 kg was lifted last week, 102.5 is due.
const state = (slot = {}, over = {}) => {
  const bench = { id: BENCH, sets: 3, reps: 5, weight: 60, ...slot }
  return { unit: 'kg', week: {}, dayPlan: {}, exWeights: {}, bodyweight: [], customEx: [], queue: null, active: null, routines: [{ id: 'a', name: 'Push', ex: [bench, { id: SQUAT, sets: 3, reps: 5, weight: 80 }] }],
    workouts: [logged(plus(-7), BENCH, 3, 5, 100, { sets: 3, reps: 5, weight: 60 })], ...over }
}
const editDay = (s, fn, d = TODAY, rid = 'a') => {
  const ex = clone(s.routines.find(r => r.id === rid).ex)
  setDayEdit(s, d, rid, fn(ex) || ex, { now: 1000, today: TODAY })
  return s
}
const start = (s, d = TODAY) => buildCombinedEntries({ ...s, active: null }, ['a'], { day: d }).entries
const work = e => e.sets.filter(x => !isWarmupRow(x)).map(x => [x.w, x.r])
// Trains every open set as it opened and saves the workout.
const train = (s, d = TODAY, id = 'day') => {
  const entries = start(s, d).map(e => ({ ...e, sets: e.sets.map(x => ({ ...x, done: true })) }))
  const active = { id, d, start: at(d), routineIds: ['a'], name: 'Push', entries }
  const w = buildCompletedWorkout(active, { end: at(d) + 3600000 })
  return { active, w, after: { ...s, workouts: [...s.workouts, clone(w)] } }
}

describe('the day opens exactly as typed', () => {
  it('a weight typed for the day is the one on the bar, whatever was due (numbers-2)', () => {
    const [e] = start(editDay(state(), ex => { ex[0].weight = 80 }))
    expect(work(e)).toEqual([[80, 5], [80, 5], [80, 5]])
    expect(e.target.weight).toBe(80)
    expect(e.plan.why).toBeUndefined()
  })
  it('sets or reps typed alone keep the weight that is due', () => {
    expect(work(start(editDay(state(), ex => { ex[0].sets = 2 }))[0])).toEqual([[102.5, 5], [102.5, 5]])
    expect(work(start(editDay(state(), ex => { ex[0].reps = 8 }))[0])).toEqual([[102.5, 8], [102.5, 8], [102.5, 8]])
  })
  it('an odd weight is not moved to the rack or the bar', () => {
    const s = editDay(state(), ex => { ex[0].weight = 13.7 })
    expect(work(start(s)[0]).map(x => x[0])).toEqual([13.7, 13.7, 13.7])
  })
  it('with "start from your last session" and with progression off', () => {
    for (const over of [{ startFrom: 'last' }, {}]) {
      const s = editDay(state({ prog: 'off' }, over), ex => { ex[0].weight = 70; ex[0].reps = 6 })
      expect(work(start(s)[0])).toEqual([[70, 6], [70, 6], [70, 6]])
    }
  })
  it('a range keeps today\'s aim when it fits, triple progression follows the typed sets', () => {
    const s = editDay(state({ prog: 'double', reps: 8, repsMin: 5 }), ex => { ex[0].reps = 12; ex[0].repsMin = 10 })
    expect(work(start(s)[0]).every(x => x[1] === 10)).toBe(true)
    const t = editDay(state({ prog: 'triple', reps: 8, repsMin: 5, setsMax: 5 }), ex => { ex[0].sets = 2 })
    expect(work(start(t)[0])).toHaveLength(2)
  })
  it('a 5/3/1 lift given its own weight and reps for the day is just that', () => {
    const s = editDay(state({ prog: 'wendler', tm: 100, tmU: 'kg' }), ex => { ex[0].weight = 50; ex[0].reps = 8 })
    const [e] = start(s)
    expect(work(e)).toEqual([[50, 8], [50, 8], [50, 8]])
    expect(e.target.wk).toBeUndefined()
    expect(e.target.rowWeights).toBeUndefined()
  })
  it('which side goes first changes no number and keeps the session in line', () => {
    const slot = { prog: 'off', side: true, reps: 10, weight: 20 }
    const s = state(slot, { startFrom: 'last', workouts: [logged(plus(-7), BENCH, 3, 10, 30, { sets: 3, reps: 10, weight: 20 }, { side: true })] })
    const day = editDay(clone(s), ex => { ex[0].sideOrder = 'RL' })
    expect(start(s)[0].sets.at(-1).w).toBe(30)
    expect(start(day)[0].sets).toEqual(start(s)[0].sets)
    expect(start(day)[0].target.sideOrder).toBe('RL')
    expect(train(day).w.entries[0].dayEdit?.apart).toBeUndefined()
  })
  it('per side, timed and a pinned unit', () => {
    const side = start(editDay(state({ side: true, reps: 10 }), ex => { ex[0].weight = 20; ex[0].reps = 12 }))[0]
    expect(side.sets.at(-1).sides.L).toMatchObject({ w: 20, r: 6 })
    const hold = editDay(state(), ex => { ex[0] = { id: BENCH, mode: 'time', sets: 2, sec: 40, weight: 10 } })
    expect(start(hold)[0].sets.map(x => [x.w, x.sec])).toEqual([[10, 40], [10, 40]])
    const lb = editDay(state({}, { exUnit: { [BENCH]: { unit: 'lb', _ts: 1 } } }), ex => { ex[0].weight = 45.3592 })
    expect(start(lb)[0].target.weight).toBe(45.3592)
    expect(start(lb)[0].planned.weight).toBe(60)
    expect(work(start(lb)[0])[0][0]).toBeCloseTo(45.3592, 3)
  })
  it('an exercise put in for the day opens at the numbers its row shows', () => {
    const s = state({}, {})
    s.workouts.push({ ...logged(plus(-3), ROW, 3, 10, 70, { sets: 3, reps: 10, weight: 40 }) })
    editDay(s, ex => { ex.push({ id: ROW, sets: 2, reps: 8, weight: 50 }) })
    expect(work(start(s)[2])).toEqual([[50, 8], [50, 8]])
    // Swapped in, the row takes the weight last lifted, not the one that session was planned at.
    expect(replaceSlotExercise(s.routines[0].ex[0], ROW, s, 'a').weight).toBe(40)
    expect(replaceSlotExercise(s.routines[0].ex[0], ROW, s, 'a', { lifted: true }).weight).toBe(70)
  })
  it('an exercise the day left alone builds as on any other day', () => {
    const s = editDay(state(), ex => { ex[0].weight = 80 })
    const { dayEdit, ...e } = start(s)[1]
    expect(dayEdit).toEqual({ at: 1000 })
    expect(e).toEqual(start(s, plus(1))[1])
  })
  it('the workout\'s settings sheet opens on the day\'s plan, and saving it unchanged changes nothing', () => {
    const s = editDay(state(), ex => { ex[0].weight = 80; ex[0].reps = 6 })
    const [e] = start(s)
    const open = plannedConfigOf(e)
    expect(open).toMatchObject({ sets: 3, reps: 6, weight: 80 })
    expect(dayPlanOf(e)).toMatchObject({ reps: 6, weight: 80 })
    const again = buildPlannedEntry(s, { ...open, id: BENCH }, s.routines[0], { own: s.routines[0].ex[0] })
    expect(work(again)).toEqual(work(e))
    expect(again.planned).toEqual(e.planned)
  })
})

describe('the next normal session', () => {
  const next = s => start(s, NEXT)[0]
  const untouched = next(state())
  for (const [what, fn] of [
    ['weight and reps', ex => { ex[0].weight = 80; ex[0].reps = 3 }],
    ['weight', ex => { ex[0].weight = 80 }],
    ['weight, sets', ex => { ex[0].weight = 80; ex[0].sets = 2 }],
    ['reps', ex => { ex[0].reps = 8 }],
    ['a timed hold', ex => { ex[0] = { id: BENCH, mode: 'time', sets: 2, sec: 30, weight: 40 } }],
    ['a drop-set', ex => { ex[0].intensifier = { type: 'dropset', count: 2, pct: 20 } }],
  ]) {
    it(`opens as if the day had not been changed (${what})`, () => {
      const { after, w } = train(editDay(state(), fn))
      expect(w.entries[0].planned).toEqual({ sets: 3, reps: 5, weight: 60 })
      const e = next(after)
      expect(work(e)).toEqual(work(untouched))
      expect(e.plan).toEqual(untouched.plan)
      expect(lastEntryFor(after, BENCH, 'a').sets[0].w).toBe(100)
    })
  }
  it('a day with only fewer sets counts: every rep done moves the weight on', () => {
    const { after } = train(editDay(state(), ex => { ex[0].sets = 2 }))
    expect(work(next(after))).toEqual([[105, 5], [105, 5], [105, 5]])
  })
  it('but not where the rule counts sets itself: a bodyweight climb keeps its own number', () => {
    const s = state()
    s.routines[0].ex = [{ id: PUSHUP, sets: 3, reps: 10, repsMax: 15 }]
    s.workouts = [logged(plus(-7), PUSHUP, 3, 12, 0, { sets: 3, reps: 10 })]
    const plain = start(s, NEXT)[0]
    const { after } = train(editDay(s, ex => { ex[0].sets = 6 }))
    expect(work(start(after, NEXT)[0])).toEqual(work(plain))
  })
  it('a 5/3/1 cycle stays in its week', () => {
    const s = state({ prog: 'wendler', tm: 100, tmU: 'kg' })
    const { after: one } = train(s, plus(-1), 'wk1')
    const due = start(one, NEXT)[0]
    expect(due.target.wk).toBe(1)
    const { after } = train(editDay(one, ex => { ex[0].weight = 50; ex[0].reps = 8 }))
    expect(start(after, NEXT)[0].target.wk).toBe(1)
  })
  it('the lifted sets are still history: volume, records and the saved rows', () => {
    const s = editDay(state(), ex => { ex[0].weight = 120; ex[0].reps = 3 })
    const { active, w } = train(s)
    expect(w.entries[0].sets.map(x => [x.w, x.r])).toEqual([[120, 3], [120, 3], [120, 3]])
    expect(w.entries[0].noProg).toBeUndefined()
    expect(w.entries[0].dayEdit).toEqual({ plan: { sets: 3, reps: 3, weight: 120 }, apart: true })
    expect(w.entries[1].dayEdit).toBeUndefined()
    expect(sessionPrs(s, active.entries).prs).toContain(BENCH)
  })
  it('a routine saved from such a workout takes what the day was', () => {
    const { w } = train(editDay(state(), ex => { ex[0].sets = 2 }))
    expect(routineFromSession(w).ex[0]).toMatchObject({ id: BENCH, sets: 2, reps: 5 })
    expect(routineFromSession(w).ex[0].dayEdit).toBeUndefined()
  })
  it('swapped out in the workout, the day\'s numbers do not stick to the new exercise', () => {
    const { active } = train(editDay(state(), ex => { ex[0].weight = 80 }))
    active.entries[0].sets.forEach(x => { x.done = false })
    swapActiveExercise(active, 0, { id: ROW, target: {}, sets: [{ w: 1, r: 1, done: false }] })
    expect(active.entries[0].dayEdit).toEqual({ at: 1000 })
  })
})

describe('the finish summary offers only what the workout changed (data-dayedit-offered-to-routine, numbers-3)', () => {
  const edit = ex => { ex[0].reps = 3; ex.splice(1, 1); ex.push({ id: ROW, sets: 2, reps: 10, weight: 40 }) }
  const offers = (s, active) => routineOffers(active, s.routines, { dayEdit: rid => s.dayEdits?.[TODAY]?.[rid] || null,
    addedSlot: e => ({ id: e.id, sets: e.sets.length, reps: 10 }) })
  const long = () => { const s = state(); s.routines[0].ex.push({ id: PUSHUP, sets: 3, reps: 10 }); return s }
  it('nothing for the day\'s own changes', () => {
    const s = editDay(long(), edit)
    expect(offers(s, train(s).active)).toEqual([])
  })
  it('a set added in the workout is offered on the routine\'s own slot', () => {
    const s = editDay(long(), ex => { ex.splice(0, 1) })   // bench out for the day: squat is slot 0 of the day, 1 of the routine
    const { active } = train(s)
    active.entries[0].sets.push({ ...active.entries[0].sets[0] })
    const [offer] = offers(s, active)
    expect(offer.changes).toEqual([{ key: 'sets:1', kind: 'sets', at: 1, id: SQUAT, from: 3, to: 4 }])
    const ex = updatedRoutineEx(s.routines[0], offer, ['sets:1'], { swapSlot: x => x })
    expect(ex.map(e => [e.id, e.sets])).toEqual([[BENCH, 3], [SQUAT, 4], [PUSHUP, 3]])
  })
  it('a number the day had changed is never offered, and nothing once the edit is gone', () => {
    const s = editDay(long(), ex => { ex[0].sets = 2 })
    const { active } = train(s)
    active.entries[0].sets.push({ ...active.entries[0].sets[0] })
    active.entries.pop()
    expect(offers(s, active)[0].changes.map(c => c.key)).toEqual(['remove:2'])
    delete s.dayEdits
    expect(offers(s, active)).toEqual([])
  })
  it('a plain session offers what it always did', () => {
    const s = long()
    const { active } = train(s)
    active.entries.pop()
    expect(offers(s, active)[0].changes.map(c => c.key)).toEqual(['remove:2'])
  })
})

describe('changes made to every routine reach the edited days', () => {
  it('kg to lb converts the day\'s weights, and a saved day plan (data-dayedits-unit)', () => {
    const s = editDay(state({ inc: 2.5 }), ex => { ex[0].weight = 80 })
    const { after } = train(s)
    const lb = convertStateUnit(after, 'lb')
    const e = lb.dayEdits[TODAY].a
    expect(e.at).toBe(1000)
    expect(e.ex[0]).toMatchObject({ weight: 176.5, inc: 5 })
    expect(e.ex[1]).toEqual(lb.routines[0].ex[1])
    expect(lb.workouts.at(-1).entries[0].dayEdit.plan.weight).toBe(176.5)
    expect(after.dayEdits[TODAY].a.ex[0].weight).toBe(80)
  })
  it('merging an exercise moves it in the day too, and Undo puts it back (data-dayedit-dead-exercise)', () => {
    const s = editDay(state(), ex => { ex[0] = { id: 'c1', sets: 3, reps: 5, weight: 10, subs: [BENCH] } })
    s.customEx = [{ id: 'c1', n: 'Mine', bp: 'chest', eq: 'barbell' }]
    const was = clone(s.dayEdits)
    const { undo } = mergeExercise(s, 'c1', ROW)
    expect(s.dayEdits[TODAY].a.ex[0].id).toBe(ROW)
    undoMerge(s, undo)
    expect(s.dayEdits).toEqual(was)
  })
  it('"Apply to all" of the weight step clears the day\'s own step', () => {
    const s = editDay(state({ inc: 5 }), ex => { ex[0].weight = 80 })
    Object.assign(s, applyStepToAll(s))
    expect(s.dayEdits[TODAY].a.ex[0]).toEqual({ id: BENCH, sets: 3, reps: 5, weight: 80 })
  })
  it('mapDayEdits leaves an untouched date the same object, so it is not stamped', () => {
    const s = editDay(editDay(state(), ex => { ex[0].reps = 9 }), ex => { ex.pop() }, plus(1))
    const out = mapDayEdits(s.dayEdits, ex => (ex.length === 2 ? ex.slice(1) : ex))
    expect(out[plus(1)]).toBe(s.dayEdits[plus(1)])
    expect(out[TODAY].a.ex).toHaveLength(1)
    expect(mapDayEdits(s.dayEdits, ex => ex)).toBe(s.dayEdits)
  })
  it('a damaged edit in a backup is cleaned', () => {
    const { state: out, dropped } = dropBrokenRows({ dayEdits: { [TODAY]: { a: { ex: [null, { id: BENCH }], at: 1 } } } })
    expect(dropped).toBe(1)
    expect(out.dayEdits[TODAY].a.ex).toEqual([{ id: BENCH }])
    expect(dropBrokenRows({ dayEdits: [] }).state.dayEdits).toBeUndefined()
  })
})

describe('sync', () => {
  it('an edit an older app\'s merge lost comes back, a real reset stays (data-dayedits-old-app-merge)', () => {
    const base = { ...state(), _ts: 100, edited: {} }
    const phone = clone(base); editDay(phone, ex => { ex[0].reps = 9 }); stampEdits(base, phone, 2000); phone._ts = 2000
    // 1.4.7 merged: its newer copy without the field, with the stamps of both.
    const tablet = { ...clone(base), restSec: 77, _ts: 3000, edited: { ...clone(phone.edited), restSec: 3000 } }
    for (const m of [mergeStates(phone, tablet), mergeStates(tablet, phone)]) {
      expect(m.dayEdits[TODAY].a.ex[0].reps).toBe(9)
      expect(m.restSec).toBe(77)
    }
    const reset = clone(phone); delete reset.dayEdits; stampEdits(phone, reset, 4000); reset._ts = 4000
    for (const m of [mergeStates(phone, reset), mergeStates(reset, phone)]) expect(m.dayEdits?.[TODAY]).toBeUndefined()
  })
  it('a workout keeps its day mark through a merge and a push of an app that does not know it', () => {
    const { after, w } = train(editDay(state(), ex => { ex[0].weight = 80 }))
    const mark = w.entries[0].dayEdit
    const a = { ...after, _ts: 5000, edited: {} }, b = { ...state(), _ts: 6000, edited: {} }
    for (const m of [mergeStates(a, b), mergeStates(b, a)]) expect(m.workouts.find(x => x.id === 'day').entries[0].dayEdit).toEqual(mark)
    const old = clone(a); delete old.edited; delete old.workouts.at(-1).entries[0].dayEdit; old.restSec = 45
    const kept = Server.stampPut(clone(a), old, { overRead: true, now: 7000 })
    expect(kept.workouts.find(x => x.id === 'day').entries[0].dayEdit).toEqual(mark)
  })
})

describe('what else reads the day', () => {
  it('an exercise taken out for the day was not left over, and leftovers keep the day\'s numbers', () => {
    const s = editDay(state(), ex => { ex.splice(1, 1); ex.push({ id: ROW, sets: 2, reps: 9, weight: 33 }) })
    const { after } = train(s)
    after.workouts.at(-1).entries = after.workouts.at(-1).entries.filter(e => e.id !== ROW)
    const left = leftoversOf(after, TODAY)
    expect(left.ex.map(x => x.id)).toEqual([ROW])
    expect(work(leadEntries(after, left)[0])).toEqual([[33, 9], [33, 9]])
  })
  it('a day edited down to nothing is no session, an empty routine filled for the day is one', () => {
    const week = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(d => [d, ['a']]))
    const s = editDay(state({}, { week, workouts: [] }), () => [])
    expect(nextSessionIds(s, TODAY)).toBeNull()
    expect(todayRoutineIds(s)).toEqual([])
    expect(planDoneOn(s)).toBe(false)
    editDay(s, () => [], plus(1))
    expect(nextTrainingDay(s, TODAY).iso).toBe(plus(2))
    s.routines[0].ex = []
    setDayEdit(s, TODAY, 'a', [{ id: ROW, sets: 1, reps: 5 }], { today: TODAY })
    expect(nextSessionIds(s, TODAY)).toEqual(['a'])
  })
  it('an exercise put in for one date is fetched for offline use too', () => {
    const s = editDay(state(), ex => { ex.push({ id: ROW, sets: 1 }) })
    const index = { [ROW]: { id: ROW, img: 'img/row.jpg', gif: 'gif/row.gif' } }
    expect(planMediaUrls(s, 'https://x.test/', index).length).toBeGreaterThan(0)
  })
  it('rows a coach set for the day give way to numbers typed later', () => {
    const target = _ts => ({ t1: { rid: 'a', d: TODAY, unit: 'kg', ex: [{ id: BENCH, rows: [{ w: 90, r: 4 }] }], _ts } })
    const s = editDay(state(), ex => { ex[0].weight = 80 })
    expect(work(start({ ...s, sessionTargets: target(500) })[0])[0]).toEqual([80, 5])
    expect(work(start({ ...s, sessionTargets: target(2000) })[0])).toEqual([[90, 4]])
  })
})

// data-old-app-merge-loses-dayedit-and-revives-reset: 1.4.7 meets a conflict, takes the newer
// stamps and keeps its own older copy of every edited date.
describe('an app before 1.4.8 merged in between', () => {
  const D7 = plus(7), D14 = plus(14)
  const make = () => {
    const base = { ...state(), _ts: 1000, edited: {} }
    setDayEdit(base, D7, 'a', [{ id: ROW, sets: 1 }], { now: 1000, today: TODAY })
    base.edited[`dayEdits.${D7}`] = 1000
    const fresh = clone(base)
    setDayEdit(fresh, D14, 'a', [{ id: ROW, sets: 4 }], { now: 2000, today: TODAY })
    clearDayEdit(fresh, D7, 'a', { now: 2000, today: TODAY })
    stampEdits(base, fresh, 2000); fresh._ts = 2000
    const old = { ...clone(base), restSec: 77, _ts: 3000, edited: { ...clone(fresh.edited), restSec: 3000 } }
    old.workouts.push(logged(TODAY, BENCH, 1, 5, 50))
    return { base, fresh, old }
  }
  const right = S => {
    expect(dayEditOf(S, D7, 'a')).toBeNull()
    expect(dayEditOf(S, D14, 'a').ex).toEqual([{ id: ROW, sets: 4 }])
    expect(S.restSec).toBe(77)
    expect(S.workouts).toHaveLength(2)
  }
  it('the server keeps the edit and the reset, and has the writer read it again', () => {
    const { fresh, old } = make()
    const report = {}
    right(Server.stampPut(clone(fresh), clone(old), { stamped: true, overRead: true, now: 4000, report }))
    expect(report.changed).toBe(true)
    // Once it has them, nothing is put back again.
    const again = {}, cur = Server.stampPut(clone(fresh), clone(old), { stamped: true, now: 4000 })
    Server.stampPut(clone(cur), clone(cur), { stamped: true, now: 5000, report: again })
    expect(again.changed).toBeUndefined()
  })
  it('a merge here does too, in either order', () => {
    const { fresh, old } = make()
    right(mergeStates(fresh, old)); right(mergeStates(old, fresh))
  })
  it('and a pull from a server that stored it takes them back up', () => {
    const { fresh, old } = make()
    const next = clone(old)
    expect(keepDayEdits(next, fresh)).toBe(true)
    right(next)
    expect(keepDayEdits(next, fresh)).toBe(false)
  })
  it('a change with a later stamp is a change, and a reset of the whole profile stays one', () => {
    const { fresh } = make()
    const next = clone(fresh)
    setDayEdit(next, D14, 'a', [{ id: ROW, sets: 1 }], { now: 1500, today: TODAY })   // a clock behind
    stampEdits(fresh, next, 5000)
    expect(dayEditOf(Server.stampPut(clone(fresh), clone(next), { stamped: true, now: 6000 }), D14, 'a').ex[0].sets).toBe(1)
    expect(dayEditOf(mergeStates(fresh, next), D14, 'a').ex[0].sets).toBe(1)
    const wiped = { ...state(), _ts: 9000, resetAt: 9000, edited: clone(fresh.edited) }
    expect(Server.stampPut(clone(fresh), wiped, { stamped: true, now: 9000 }).dayEdits).toBeUndefined()
  })
  it('an edit after a reset with the clock set back is still the later one', () => {
    const s = state()
    setDayEdit(s, D7, 'a', [{ id: ROW }], { now: 5000, today: TODAY })
    clearDayEdit(s, D7, 'a', { now: 4000, today: TODAY })
    setDayEdit(s, D7, 'a', [{ id: ROW }], { now: 3000, today: TODAY })
    expect(s.dayEdits[D7].a.at).toBe(5002)
  })
})

describe('the unit of an edited day', () => {
  // 1.4.7 switches the profile, converting the routines and not the days it does not know.
  const switched = () => {
    const s = editDay(state(), ex => { ex[0].weight = 50 })
    const lb = convertStateUnit(s, 'lb')
    return { ...lb, dayEdits: clone(s.dayEdits), unitSet: { at: 5000, convert: true } }
  }
  it('an older app\'s switch is seen and read in the new unit (data-old-app-unit-switch-dayedits)', () => {
    const s = switched()
    expect(dayEditOf(s, TODAY, 'a').ex.map(x => x.weight)).toEqual([110, 176.5])
    expect(start(s)[0].target.weight).toBe(110)
    // The next change writes it down, a switch back lands on the old numbers.
    const ex = dayEditBase(s, TODAY, 'a')
    expect(convertStateUnit(s, 'kg').dayEdits[TODAY].a).toMatchObject({ unit: 'kg', ex: [{ weight: 50 }, { weight: 80 }] })
    setDayEdit(s, TODAY, 'a', ex, { today: TODAY })
    expect(s.dayEdits[TODAY].a).toMatchObject({ unit: 'lb', ex: [{ weight: 110 }, { weight: 176.5 }] })
  })
  it('a switch that kept the numbers keeps the day\'s too, here and in an older app', () => {
    const s = editDay(state(), ex => { ex[0].weight = 50 })
    const here = { ...relabelStateUnit(s, 'lb'), unitSet: { at: 5000, convert: false } }
    expect(here.dayEdits[TODAY].a.unit).toBe('lb')
    const there = { ...s, unit: 'lb', unitSet: { at: 5000, convert: false } }
    for (const S of [here, there]) expect(dayEditOf(S, TODAY, 'a').ex[0].weight).toBe(50)
  })
  it('a copy still in the other unit is merged in the right one', () => {
    const s = editDay({ ...state(), _ts: 1000, edited: {} }, ex => { ex[0].weight = 50 })
    s.edited[`dayEdits.${TODAY}`] = 1000
    const lb = { ...switched(), _ts: 6000, edited: clone(s.edited) }
    for (const m of [mergeStates(s, lb), mergeStates(lb, s)]) {
      expect(m.unit).toBe('lb')
      expect(dayEditOf(m, TODAY, 'a').ex[0].weight).toBe(110)
    }
  })
  it('a day from before the field says nothing and is in the profile\'s unit', () => {
    const s = state({}, { unit: 'lb', dayEdits: { [TODAY]: { a: { ex: [{ id: BENCH, weight: 100 }], at: 1 } } } })
    expect(dayEditOf(s, TODAY, 'a').ex[0].weight).toBe(100)
  })
})
