import { describe, it, expect } from 'vitest'
import { factsFor, LADDERS } from './voice-facts.js'
import { EXIDX } from './exercises.js'
import { exerciseNameFor } from './i18n-core.js'
import { spokenName } from './voice-lines.js'

const NOW = new Date(2026, 10, 19, 18, 30).getTime() // a Thursday evening
const iso = (off) => { const d = new Date(NOW); d.setDate(d.getDate() + off); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') }
const set = (w, r, extra = {}) => ({ w, r, done: true, ...extra })
const wk = (off, over = {}) => ({ d: iso(off), start: new Date(iso(off) + 'T10:00:00').getTime(), routineId: 'r1', name: 'Push', entries: [{ id: 'x1', sets: [set(100, 5)] }], ...over })
const active = (over = {}) => ({ entries: [{ id: 'x1', sets: [set(100, 5, { at: 1 })] }], ...over })
const kinds = fs => fs.map(f => f.kind)
const get = (fs, k) => fs.find(f => f.kind === k)?.vals
// Old enough history, so the 14-day rule passes.
const base = [wk(-30), wk(-20)]
// A finish of today's workout over the saved ones, now moved by `at`.
const endOf = (S, at = NOW, w = wk(0)) => factsFor({ ...S, active: undefined }, 'finish', { now: at, workout: w })

describe('voice-facts', () => {
  it('start, first week of use: only dayPart (the first workout of a week is not news)', () => {
    expect(kinds(factsFor({ workouts: [], active: active() }, 'start', { now: NOW }))).toEqual(['dayPart'])
  })

  it('last week empty at this point: no weekVsSamePoint', () => {
    const S = { workouts: [...base, wk(-1)], active: active() }
    expect(get(endOf(S), 'weekVsSamePoint')).toBeUndefined()
  })

  it('3 this week vs 2 at the same point: weekVsSamePoint; 2 vs 3: none', () => {
    const last = [wk(-10), wk(-9)] // Mon, Tue of last week
    const S = { workouts: [...base, ...last, wk(-3), wk(-1)], active: active() }
    expect(get(endOf(S), 'weekVsSamePoint')).toEqual({ n: 3, before: 2 })
    // last week's workouts after the same weekday do not count at this point (cut by day, not by clock)
    const late = { workouts: [...base, wk(-10), wk(-9), wk(-6), wk(-3), wk(-1)], active: active() }
    expect(get(endOf(late), 'weekVsSamePoint')).toEqual({ n: 3, before: 2 })
    // the same weekday last week counts, whatever the hour: an hour earlier today is no lead
    const same = { workouts: [...base, wk(-10), wk(-8), wk(-7), wk(-3), wk(-1)], active: active() }
    expect(get(endOf(same, new Date(2026, 10, 19, 9).getTime()), 'weekVsSamePoint')).toBeUndefined()
    // finish, same volumes, this Thursday an hour before last Thursday's session: no weekTotal either
    const fin = { workouts: [...base, wk(-10), wk(-8), wk(-7), wk(-3), wk(-1)] }
    expect(get(factsFor(fin, 'finish', { now: new Date(2026, 10, 19, 10).getTime(), workout: wk(0, { start: new Date(2026, 10, 19, 9).getTime() }) }), 'weekTotal')).toBeUndefined()
    const behind = { workouts: [...base, wk(-10), wk(-9), wk(-8), wk(-3)], active: active() }
    expect(get(endOf(behind), 'weekVsSamePoint')).toBeUndefined()
  })

  it('under 14 days of history: no weekVsSamePoint, no weekTotal', () => {
    const young = [wk(-10), wk(-9), wk(-3), wk(-1)]
    expect(get(endOf({ workouts: young }), 'weekVsSamePoint')).toBeUndefined()
    const f = factsFor({ workouts: young }, 'finish', { now: NOW, workout: wk(0, { entries: [{ id: 'x1', sets: [set(300, 5)] }] }) })
    expect(get(f, 'weekVsSamePoint')).toBeUndefined()
    expect(get(f, 'weekTotal')).toBeUndefined()
  })

  it('weekTotal: none when this week is not above last week at this point', () => {
    const S = { workouts: [...base, wk(-10), wk(-9)] }
    expect(get(factsFor(S, 'finish', { now: NOW, workout: wk(0) }), 'weekTotal')).toBeUndefined()
  })

  it('weekTotal: only a real gain (5%) that also sounds higher', () => {
    const lift = (kg) => ({ entries: [{ id: 'x1', sets: [set(kg, 10)] }] }) // volume = 10 x kg
    // last week Mon+Tue 2 x 1000 = 2000; this week Mon+Tue the same, plus today's finish
    const total = (today, mon = 100) => get(factsFor({ workouts: [...base, wk(-10, lift(100)), wk(-9, lift(100)), wk(-3, lift(mon)), wk(-2, lift(100))] }, 'finish', { now: NOW, workout: wk(0, lift(today)) }), 'weekTotal')
    expect(total(1)).toBeUndefined() // 2010 vs 2000: +0.5%
    expect(total(15)).toEqual({ kg: 2150 }) // +7.5%, "2.2 tonnes" over "2 tonnes"
    // 11 tonnes either way: +5% (11025 vs 10500) says the same words, so nothing is said
    const big = (today) => get(factsFor({ workouts: [...base, wk(-10, lift(1050)), wk(-3, lift(1050))] }, 'finish', { now: NOW, workout: wk(0, lift(today)) }), 'weekTotal')
    expect(big(52.5)).toBeUndefined()
    expect(big(150)).toEqual({ kg: 12000 })
  })

  it('Sunday week start moves the week', () => {
    const sunday = wk(-4) // Sun 15 Nov
    expect(get(endOf({ workouts: [...base, sunday], weekStart: 0 }), 'weekCount')).toEqual({ n: 2 })
    expect(get(endOf({ workouts: [...base, sunday] }), 'weekCount')).toBeUndefined()
  })

  it('finish crossing midnight into the next week still counts in its own week', () => {
    // Sunday 23:30 to Monday 00:30, Monday week start: the workout belongs to Sunday's week
    const sun = new Date(2026, 10, 22, 23, 30).getTime()
    const w = { d: '2026-11-22', start: sun, end: sun + 3600000, entries: [{ id: 'x1', sets: [set(100, 5)] }] }
    const earlier = { d: '2026-11-17', start: new Date(2026, 10, 17, 18).getTime(), entries: [] } // Tue of the same week
    const f = factsFor({ weekStart: 1, workouts: [earlier] }, 'finish', { now: sun + 3600000, workout: w })
    expect(get(f, 'weekCount')).toEqual({ n: 2 })
    // no day on the workout: the day it started on
    expect(get(factsFor({ weekStart: 1, workouts: [earlier] }, 'finish', { now: sun + 3600000, workout: { ...w, d: undefined } }), 'weekCount')).toEqual({ n: 2 })
  })

  it('finish counts the unsaved workout', () => {
    const last = [wk(-10), wk(-9)]
    const w = wk(0, { entries: [{ id: 'x1', sets: [set(200, 5)] }], end: NOW })
    const S = { workouts: [...base, ...last, wk(-3)], weekTarget: 3, scheduleMode: 'rotation' }
    const f = factsFor(S, 'finish', { now: NOW, workout: w })
    expect(get(f, 'weekCount')).toEqual({ n: 2 })
    expect(get(f, 'weekTotal')).toEqual({ kg: 1500 })
    expect(get(f, 'weekLeft')).toEqual({ left: 1 })
  })

  it('trend4w picks the first exercise with a rising estimate, none when it fell', () => {
    const mk = (kg, off) => wk(off, { entries: [{ id: 'x1', sets: [set(kg, 5)] }] })
    const S = { customEx: [{ id: 'x1', n: 'Bench' }, { id: 'x9', n: 'Row' }], workouts: [...base, mk(100, -25), mk(105, -14), mk(110, -3)], active: { entries: [{ id: 'x9', sets: [] }, { id: 'x1', sets: [] }] } }
    const t = get(factsFor(S, 'start', { now: NOW }), 'trend4w')
    expect(t).toMatchObject({ id: 'x1', kg: 5.8 }) // best e1RM of the older half 122.5 (105 x5), of the newer 128.3 (110 x5)
    expect(get(factsFor({ ...S, workouts: [mk(110, -3)] }, 'start', { now: NOW }), 'trend4w')).toBeUndefined() // no older half
    const down = { ...S, workouts: [...base, mk(110, -25), mk(105, -14), mk(100, -3)] }
    expect(get(factsFor(down, 'start', { now: NOW }), 'trend4w')).toBeUndefined()
  })

  it('trend4w: a light day and a heavy day that have not changed say nothing', () => {
    const mk = (w, r, off) => wk(off, { entries: [{ id: 'x1', sets: [set(w, r)] }] })
    const offs = [[-25, 60, 12], [-24, 100, 3], [-18, 60, 12], [-17, 100, 3], [-11, 60, 12], [-10, 100, 3], [-4, 60, 12], [-3, 100, 3]]
    const S = { customEx: [{ id: 'x1', n: 'Bench' }], workouts: offs.map(([o, w, r]) => mk(w, r, o)), active: { entries: [{ id: 'x1', sets: [] }] } }
    expect(get(factsFor(S, 'start', { now: NOW }), 'trend4w')).toBeUndefined()
    const up = { ...S, workouts: [...S.workouts, mk(105, 3, -2)] }
    expect(get(factsFor(up, 'start', { now: NOW }), 'trend4w')?.kg).toBeGreaterThanOrEqual(1)
  })

  it('trend4w: a session exactly 14 days back is in the older half, at any hour', () => {
    const mk = (kg, off, h) => wk(off, { start: new Date(iso(off) + `T${h}:00:00`).getTime(), entries: [{ id: 'x1', sets: [set(kg, 5)] }] })
    for (const h of ['06', '23']) {
      const S = { customEx: [{ id: 'x1', n: 'Bench' }], workouts: [mk(100, -14, h), mk(110, -3, '10')], active: { entries: [{ id: 'x1', sets: [] }] } }
      expect(get(factsFor(S, 'start', { now: NOW }), 'trend4w')?.kg).toBe(11.6)
    }
  })

  it('trend4w: every rising lift is a fact, in workout order (the ranker keeps one)', () => {
    const mk = (id, kg, off) => wk(off, { entries: [{ id, sets: [set(kg, 5)] }] })
    const S = {
      customEx: [{ id: 'x1', n: 'Bench' }, { id: 'x2', n: 'Row' }],
      workouts: [mk('x2', 80, -25), mk('x2', 85, -20), mk('x2', 90, -5), mk('x2', 95, -3), mk('x1', 100, -22), mk('x1', 110, -2)],
      active: { entries: [{ id: 'x1', sets: [] }, { id: 'x2', sets: [] }] }
    }
    const t = factsFor(S, 'start', { now: NOW }).filter(f => f.kind === 'trend4w')
    expect(t.map(f => f.vals.id)).toEqual(['x1', 'x2'])
    expect(t[0].vals.n).toBe(12) // the whole number the line says, for the said list
  })

  it('trend4w: a session that does not count is skipped', () => {
    const mk = (kg, off, over = {}) => wk(off, { entries: [{ id: 'x1', sets: [set(kg, 5)] }], ...over })
    const S = { customEx: [{ id: 'x1', n: 'Bench' }], workouts: [mk(100, -20), mk(150, -3, { excludeFromProgression: true })], active: { entries: [{ id: 'x1', sets: [] }] } }
    expect(get(factsFor(S, 'start', { now: NOW }), 'trend4w')).toBeUndefined()
  })

  it('week done on a weekday plan: the workout that reaches the target says it, one past the target does not (R29)', () => {
    // Plan Mon, Tue, Wed, Thu (4); today is the Thursday. Three done: today reaches 4. Four done (a second on Monday): today is the 5th.
    const S = done => ({ routines: [{ id: 'r1', name: 'Push', ex: [] }], week: { 1: ['r1'], 2: ['r1'], 3: ['r1'], 4: ['r1'] }, dayPlan: {}, workouts: [...base, ...done.map(o => wk(o))] })
    expect(get(factsFor(S([-3, -2, -1]), 'finish', { now: NOW, workout: wk(0) }), 'weekLeft')).toEqual({ left: 0 })
    expect(get(factsFor(S([-3, -3, -2, -1]), 'finish', { now: NOW, workout: wk(0) }), 'weekLeft')).toBeUndefined()
  })

  it('week done is said once: the workout that reaches the target, not the ones after', () => {
    const S = n => ({ scheduleMode: 'rotation', weekTarget: 3, workouts: [...base, ...[-3, -2, -1].slice(0, n).map(o => wk(o))] })
    expect(get(factsFor(S(2), 'finish', { now: NOW, workout: wk(0) }), 'weekLeft')).toEqual({ left: 0 })
    expect(get(factsFor(S(3), 'finish', { now: NOW, workout: wk(0) }), 'weekLeft')).toBeUndefined()
  })

  it('the record name starts with a capital (display only)', () => {
    const S = { workouts: base, customEx: [{ id: 'x1', n: 'barbell bench press' }] }
    expect(get(factsFor(S, 'finish', { now: NOW, workout: wk(0, { prs: ['x1'] }) }), 'records')).toEqual({ n: 1, name: 'Barbell bench press' })
  })

  it('records counts distinct exercises', () => {
    const S = { workouts: base, customEx: [{ id: 'x1', n: 'Test Press' }] }
    expect(get(factsFor(S, 'finish', { now: NOW, workout: wk(0, { prs: ['x1', 'x1'] }) }), 'records')).toEqual({ n: 1, name: 'Test Press' })
  })

  it('todayVsUsual needs 4 past sessions and says more only above 1.1x', () => {
    const past = n => Array.from({ length: n }, (_, i) => wk(-30 + i, { entries: [{ id: 'x1', rid: 'r1', sets: [set(100, 5)] }] }))
    const big = (kg) => wk(0, { entries: [{ id: 'x1', sets: [set(kg, 5)] }] })
    expect(get(factsFor({ workouts: past(3) }, 'finish', { now: NOW, workout: big(200) }), 'todayVsUsual')).toBeUndefined()
    expect(get(factsFor({ workouts: past(4) }, 'finish', { now: NOW, workout: big(200) }), 'todayVsUsual')).toEqual({ name: 'Push' })
    expect(get(factsFor({ workouts: past(4) }, 'finish', { now: NOW, workout: big(105) }), 'todayVsUsual')).toBeUndefined()
  })

  it('an exercise with no name says no fact about it', () => {
    const mk = (kg, off) => wk(off, { entries: [{ id: 'x1', sets: [set(kg, 5)] }] })
    const S = { workouts: [...base, mk(100, -25), mk(105, -14), mk(110, -3)], active: { entries: [{ id: 'x1', sets: [] }] } }
    expect(get(factsFor(S, 'start', { now: NOW }), 'trend4w')).toBeUndefined()
    expect(get(factsFor({ workouts: base }, 'finish', { now: NOW, workout: wk(0, { prs: ['x1'] }) }), 'records')).toBeUndefined()
    expect(get(factsFor({ workouts: base }, 'finish', { now: NOW, workout: wk(0, { prs: ['x1', 'x2'] }) }), 'records')).toEqual({ n: 2, name: '' })
  })

  it('a trend under one whole kilo is no news', () => {
    const mk = (kg, off) => wk(off, { entries: [{ id: 'x1', sets: [set(kg, 5)] }] })
    const S = { customEx: [{ id: 'x1', n: 'Bench' }], workouts: [...base, mk(100, -25), mk(100, -14), mk(100.2, -3)], active: { entries: [{ id: 'x1', sets: [] }] } }
    expect(get(factsFor(S, 'start', { now: NOW }), 'trend4w')).toBeUndefined()
  })

  it('todayVsUsual compares a combined day only with past days of the same routines', () => {
    const past = (over) => Array.from({ length: 4 }, (_, i) => wk(-30 + i, { entries: [{ id: 'x1', sets: [set(100, 5)] }], ...over }))
    const big = (over) => wk(0, { entries: [{ id: 'x1', sets: [set(200, 5)] }], ...over })
    const ab = { routineId: 'a', routineIds: ['a', 'b'] }
    expect(get(factsFor({ workouts: past({ routineId: 'a' }) }, 'finish', { now: NOW, workout: big(ab) }), 'todayVsUsual')).toBeUndefined()
    expect(get(factsFor({ workouts: past({ routineId: 'a', routineIds: ['b', 'a'] }) }, 'finish', { now: NOW, workout: big(ab) }), 'todayVsUsual')).toEqual({ name: 'Push' })
  })

  it('the 100th workout is said at the finish, not at the start', () => {
    const S = { workouts: Array.from({ length: 99 }, (_, i) => wk(-300 + i)), active: active() }
    expect(get(factsFor(S, 'start', { now: NOW }), 'milestone')).toBeUndefined()
    expect(get(endOf(S), 'milestone')).toEqual({ what: 'workouts', n: 100 })
    expect(get(endOf({ workouts: S.workouts.slice(1) }), 'milestone')).toBeUndefined() // the 99th
  })

  it('the 1,000th set and the 100th workout on one day are two milestones', () => {
    const many = { d: iso(-30), entries: [{ id: 'x1', sets: Array.from({ length: 998 }, () => set(1, 1)) }] }
    const S = { workouts: [many, ...Array.from({ length: 98 }, (_, i) => wk(-300 + i, { entries: [] }))] }
    const w = wk(0, { entries: [{ id: 'x1', sets: [set(1, 1), set(1, 1), set(1, 1)] }] })
    expect(endOf(S, NOW, w).filter(f => f.kind === 'milestone').map(f => f.vals)).toEqual([{ what: 'workouts', n: 100 }, { what: 'sets', n: 1000 }])
  })

  it('milestone on the set that crosses 1,000 work sets, not on the next', () => {
    const many = { d: iso(-30), entries: [{ id: 'x1', sets: Array.from({ length: 999 }, () => set(1, 1)) }] }
    const a = { entries: [{ id: 'x1', sets: [set(1, 1, { at: 1 }), set(1, 1, { at: 2 })] }] }
    const first = { entries: [{ id: 'x1', sets: [set(1, 1, { at: 1 }), set(1, 1, { done: false })] }] }
    expect(get(factsFor({ workouts: [many], active: first }, 'set', { now: NOW }), 'milestone')).toEqual({ what: 'sets', n: 1000 })
    expect(get(factsFor({ workouts: [many], active: a }, 'set', { now: NOW }), 'milestone')).toBeUndefined()
  })

  it('finish: a rung crossed during the workout', () => {
    const many = { d: iso(-30), entries: [{ id: 'x1', sets: Array.from({ length: 998 }, () => set(1, 1)) }] }
    const w = wk(0, { entries: [{ id: 'x1', sets: [set(1, 1), set(1, 1), set(1, 1)] }] })
    expect(get(factsFor({ workouts: [many] }, 'finish', { now: NOW, workout: w }), 'milestone')).toEqual({ what: 'sets', n: 1000 })
  })

  it('streak: said at the finish of the week\'s first workout, this week counted', () => {
    const S = { workouts: [wk(-30), wk(-20), wk(-13), wk(-6)], active: active() }
    expect(get(factsFor(S, 'start', { now: NOW }), 'streak')).toBeUndefined()
    expect(get(endOf(S), 'streak')?.weeks).toBe(5)
    expect(get(endOf({ workouts: [wk(-6)] }), 'streak')?.weeks).toBe(2)
    expect(get(endOf({ workouts: [wk(-13)] }), 'streak')).toBeUndefined() // a week was skipped: this one is a new run of 1
  })

  it('streak: the second workout of the week says none', () => {
    expect(get(endOf({ workouts: [wk(-30), wk(-20), wk(-13), wk(-6), wk(-1)] }), 'streak')).toBeUndefined()
  })

  it('records with one PR carries the exercise name', () => {
    const S = { workouts: base, customEx: [{ id: 'x1', n: 'Test Press' }] }
    expect(get(factsFor(S, 'finish', { now: NOW, workout: wk(0, { prs: ['x1'] }) }), 'records')).toEqual({ n: 1, name: 'Test Press' })
  })

  it('names an exercise the way the set line does: the shown catalogue name, else the custom name', () => {
    const shown = spokenName(exerciseNameFor(EXIDX['0025']))
    expect(get(factsFor({ workouts: base }, 'finish', { now: NOW, workout: wk(0, { prs: ['0025'] }) }), 'records').name).toBe(shown)
    const mk = (kg, off) => wk(off, { entries: [{ id: '0025', sets: [set(kg, 5)] }] })
    const S = { workouts: [...base, mk(100, -25), mk(105, -14), mk(110, -3)], active: { entries: [{ id: '0025', sets: [] }] } }
    expect(get(factsFor(S, 'start', { now: NOW }), 'trend4w').name).toBe(shown)
    const own = { ...S, customEx: [{ id: 'x1', n: 'Test Press' }], workouts: [...base, ...[-25, -14, -3].map((o, i) => wk(o, { entries: [{ id: 'x1', sets: [set(100 + i * 5, 5)] }] }))], active: active({ entries: [{ id: 'x1', sets: [] }] }) }
    expect(get(factsFor(own, 'start', { now: NOW }), 'trend4w').name).toBe('Test Press')
  })

  it('dayPart boundaries: both ends of every range', () => {
    const part = (h, m = 0) => get(factsFor({ workouts: [], active: active() }, 'start', { now: new Date(2026, 10, 19, h, m).getTime() }), 'dayPart').part
    expect([part(3, 59), part(4), part(11, 59), part(12), part(16, 59), part(17), part(21, 59), part(22)])
      .toEqual(['night', 'morning', 'morning', 'afternoon', 'afternoon', 'evening', 'evening', 'night'])
  })

  it('ladders are ascending', () => {
    for (const l of Object.values(LADDERS)) expect([...l].sort((a, b) => a - b)).toEqual(l)
  })
})

// The week's plan (R2-3): Mon Push, Tue Legs B, Wed Pull A, Thu rest, Fri Legs A.
describe('voice-facts: the weekly plan', () => {
  const WED = new Date(2026, 10, 18, 18, 30).getTime()
  const day = (iso, h = 10) => new Date(`${iso}T${String(h).padStart(2, '0')}:00:00`).getTime()
  const routines = ['p:Push', 'lb:Legs B', 'pa:Pull A', 'la:Legs A', 'a:A', 'b:B', 'c:C'].map(x => ({ id: x.split(':')[0], name: x.split(':')[1], ex: [{ id: 'x1' }] }))
  const done = (iso, id) => ({ d: iso, start: day(iso), routineId: id, name: routines.find(r => r.id === id).name, entries: [{ id: 'x1', sets: [set(100, 5)] }] })
  const plan = { 1: ['p'], 2: ['lb'], 3: ['pa'], 5: ['la'] }
  const mon = done('2026-11-16', 'p'), tue = done('2026-11-17', 'lb')
  const wedW = done('2026-11-18', 'pa')
  const S = (over = {}) => ({ routines, week: plan, dayPlan: {}, workouts: [mon, tue], ...over })
  const startOf = (over, a = {}) => factsFor(S({ active: active({ routineIds: ['pa'], ...a }), ...over }), 'start', { now: WED })

  it('Wednesday, Pull A: the third workout of a plan of four, with the bare greeting', () => {
    const fs = startOf()
    expect(get(fs, 'planToday')).toEqual({ name: 'Pull A', n: 3, of: 4 })
    expect(get(fs, 'dayPart')).toEqual({ part: 'evening', bare: true })
  })

  it('a combined session names its routines with plus', () => {
    expect(get(startOf({}, { routineIds: ['pa', 'la'] }), 'planToday').name).toBe('Pull A + Legs A')
  })

  it('a free workout: no name, still counted', () => {
    expect(get(startOf({}, { routineIds: undefined }), 'planToday')).toEqual({ name: '', n: 3, of: 4 })
  })

  it('past the plan the counts say so (n above of)', () => {
    const fs = startOf({ workouts: [mon, tue, done('2026-11-16', 'p'), done('2026-11-17', 'p')] })
    expect(get(fs, 'planToday')).toMatchObject({ n: 5, of: 4 })
  })

  it('no plan and the first workout of the week: no plan fact, the plain greeting', () => {
    const fs = startOf({ week: {}, workouts: [] })
    expect(kinds(fs)).toEqual(['dayPart'])
    expect(get(fs, 'dayPart').bare).toBe(false)
  })

  it('no plan, the second workout: no plan fact, the week count says it', () => {
    const fs = startOf({ week: {}, workouts: [mon] })
    expect(get(fs, 'planToday')).toEqual({ name: '', n: 2, of: 0 }) // R58: the plan fact says the count
    expect(get(fs, 'weekCount')).toBeUndefined()
    expect(get(fs, 'dayPart').bare).toBe(true)
  })

  it('a Sunday week start counts a Sunday workout in this week', () => {
    const sun = done('2026-11-15', 'p')
    expect(get(startOf({ workouts: [sun, mon], weekStart: 0 }), 'planToday').n).toBe(3)
    expect(get(startOf({ workouts: [sun, mon] }), 'planToday').n).toBe(2)
  })

  const finishOf = (over, w = wedW) => get(factsFor(S(over), 'finish', { now: day(w.d, 19), workout: w }), 'planNext')

  it('finish: Thursday is a rest day, or a routine', () => {
    expect(finishOf()).toEqual({ when: 'tomorrow', rest: true })
    expect(finishOf({ week: { ...plan, 4: ['la'] } })).toEqual({ when: 'tomorrow', name: 'Legs A' })
  })

  it('finish: sessions apart are listed, no plan says nothing', () => {
    expect(finishOf({ week: { ...plan, 4: ['la', 'p'] }, weekApart: { 4: true } })).toEqual({ when: 'tomorrow', name: 'Legs A and Push' })
    expect(finishOf({ week: {} })).toBeUndefined()
  })

  const rot = (ids, since) => ({ routines, week: {}, dayPlan: {}, rotation: { id: 'rot', sequence: ['a', 'b', 'rest', 'c'], at: 0, label: '' }, queue: { ids, since, startsOn: '2026-11-16', rotationId: 'rot' }, workouts: [] })
  it('rotation A, B, rest, C: A is followed by B, B by a rest day', () => {
    const a = { ...done('2026-11-17', 'a'), start: day('2026-11-17') }
    const S1 = { ...rot(['a', 'b'], day('2026-11-16')) }
    expect(get(factsFor(S1, 'finish', { now: a.start + 3600000, workout: a }), 'planNext')).toEqual({ when: 'next', name: 'B' })
    const b = { ...done('2026-11-18', 'b'), start: day('2026-11-18') }
    const S2 = { ...S1, workouts: [a] }
    expect(get(factsFor(S2, 'finish', { now: b.start + 3600000, workout: b }), 'planNext')).toEqual({ when: 'next', rest: true })
  })

  it('a queue session pinned to tomorrow is tomorrow', () => {
    const a = { ...done('2026-11-17', 'a'), start: day('2026-11-17') }
    const S1 = { ...rot(['a', 'b'], day('2026-11-16')), dayPlan: { '2026-11-18': 'b' } }
    expect(get(factsFor(S1, 'finish', { now: a.start + 3600000, workout: a }), 'planNext')).toEqual({ when: 'tomorrow', name: 'B' })
  })

  it('a finished simple loop says what the next pass opens with', () => {
    const S1 = { ...rot(['a', 'b'], day('2026-11-16')), rotation: { id: 'rot', sequence: ['a', 'b'], at: 0, label: '' } }
    const a = done('2026-11-16', 'a'), b = done('2026-11-17', 'b')
    expect(get(factsFor({ ...S1, workouts: [a] }, 'finish', { now: b.start + 3600000, workout: b }), 'planNext')).toEqual({ when: 'next', name: 'A' })
  })

  it('R59: a rotation with a weekly target counts the week against the target', () => {
    const x = { ...done('2026-11-16', 'a'), start: day('2026-11-16') }
    const S1 = { ...rot(['b', 'c'], day('2026-11-17')), rotation: { id: 'rot', sequence: ['a', 'b', 'rest', 'c'], at: 2, label: '' }, weekTarget: 3, workouts: [x], active: active({ routineIds: ['b'] }) }
    expect(get(factsFor(S1, 'start', { now: WED }), 'planToday')).toEqual({ name: 'B', n: 2, of: 3 })
  })

  it('R62: a rotation with no weekly target says its place in the pass', () => {
    const x = { ...done('2026-11-16', 'a'), start: day('2026-11-16') }
    const S1 = { ...rot(['b', 'c'], day('2026-11-17')), rotation: { id: 'rot', sequence: ['a', 'b', 'rest', 'c'], at: 2, label: '' }, workouts: [x], active: active({ routineIds: ['b'] }) }
    expect(get(factsFor(S1, 'start', { now: WED }), 'planToday')).toMatchObject({ name: 'B', n: 2, of: 2 })
  })

  it('R60: a coach week that starts next week does not answer before it starts', () => {
    const S1 = { ...rot(['a', 'b'], day('2026-11-23')), queue: { ids: ['a', 'b'], since: day('2026-11-23'), startsOn: '2026-11-23' }, rotation: undefined, week: { ...plan, 4: ['la'] } }
    expect(finishOf(S1)).toEqual({ when: 'tomorrow', name: 'Legs A' })
    expect(finishOf({ ...S1, week: {} })).toEqual({ when: 'next', name: 'A' })
  })

  it('every remaining session pinned to a later day: the earliest pin is next', () => {
    const a = { ...done('2026-11-17', 'a'), start: day('2026-11-17') }
    const S1 = { ...rot(['a', 'b', 'c'], day('2026-11-16')), dayPlan: { '2026-11-21': 'b', '2026-11-20': 'c' } }
    expect(get(factsFor(S1, 'finish', { now: a.start + 3600000, workout: a }), 'planNext')).toEqual({ when: 'next', name: 'C' })
  })

  it('R61: a one-off pin for tomorrow with no weekday plan says tomorrow', () => {
    expect(finishOf({ week: {}, dayPlan: { '2026-11-19': 'la' } })).toEqual({ when: 'tomorrow', name: 'Legs A' })
  })

  it('a combined tomorrow is one session', () => {
    expect(finishOf({ week: { ...plan, 4: ['la', 'p'] } })).toEqual({ when: 'tomorrow', name: 'Legs A + Push' })
  })

  it('a throw inside planNext leaves the ranked facts', () => {
    const fs = factsFor(S({ week: { get 4() { throw new Error('broken plan') } } }), 'finish', { now: day('2026-11-18', 19), workout: wedW })
    expect(kinds(fs)).toContain('weekCount')
  })
})

describe('voice-facts: the start looks forward (R2-4)', () => {
  const mk = (kg, off) => wk(off, { entries: [{ id: 'x1', sets: [set(kg, 5)] }] })
  it('a rising trend, a streak and the 100th workout: the start has the greeting, the week count and the trend only', () => {
    const filler = Array.from({ length: 95 }, (_, i) => wk(-400 + i, { entries: [] }))
    const S = { customEx: [{ id: 'x1', n: 'Bench' }], workouts: [...filler, wk(-13, { entries: [] }), mk(100, -25), mk(105, -14), mk(110, -3)], active: { entries: [{ id: 'x1', sets: [] }] } }
    expect(S.workouts.length).toBe(99)
    expect(kinds(factsFor(S, 'start', { now: NOW }))).toEqual(['dayPart', 'planToday', 'trend4w'])
    const f = endOf({ ...S, active: undefined })
    expect(kinds(f)).toEqual(expect.arrayContaining(['milestone']))
  })

  it('the trend cut for 14 days back follows the calendar day across a clock change', () => {
    // 00:30 on 30 Mar 2026, the night after clocks went forward in Europe: 14 x 24 h back lands on 15 Mar, a day short of 16 Mar.
    // This shows the bug only in a zone that changed clocks that night (TZ=Europe/Zurich); in UTC CI it is a plain regression test.
    const at = new Date(2026, 2, 30, 0, 30).getTime()
    const w = (kg, d) => wk(0, { d, start: new Date(`${d}T10:00:00`).getTime(), entries: [{ id: 'x1', sets: [set(kg, 5)] }] })
    const S = { customEx: [{ id: 'x1', n: 'Bench' }], workouts: [w(100, '2026-03-16'), w(110, '2026-03-29')], active: { entries: [{ id: 'x1', sets: [] }] } }
    expect(get(factsFor(S, 'start', { now: at }), 'trend4w')?.kg).toBe(11.6) // 14 days back is the older half
  })
})
