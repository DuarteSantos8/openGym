// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'

// The live workout payload (lib/live-activity.js): what the workout screen's live strip shows.

const L = await import('./live-activity.js')

const set = (over = {}) => ({ w: 60, r: 8, done: false, ...over })
const entry = (id, sets, over = {}) => ({ id, target: { mode: 'reps', restSec: 120 }, sets, ...over })
const S = (active, over = {}) => ({ unit: 'kg', restSec: 90, accent: 'lime', active, ...over })

describe('upcomingSets', () => {
  it('goes through the current exercise first, then the ones after it, then the ones before', () => {
    const A = { id: 'a', cur: 1, entries: [entry('0025', [set(), set()]), entry('0043', [set({ done: true }), set()]), entry('0001', [set()])] }
    expect(L.upcomingSets(S(A)).map(x => [x.entryIdx, x.setIdx])).toEqual([[1, 1], [2, 0], [0, 0], [0, 1]])
  })
  it('takes a superset round by round, resting after each round only', () => {
    const A = { id: 'a', cur: 0, entries: [entry('0025', [set(), set()], { sg: 'g' }), entry('0043', [set(), set()], { sg: 'g' })] }
    const up = L.upcomingSets(S(A))
    expect(up.map(x => [x.entryIdx, x.setIdx])).toEqual([[0, 0], [1, 0], [0, 1], [1, 1]])
    expect(up.map(x => x.restAfter > 0)).toEqual([false, true, false, true])
  })
  it('is empty without a workout', () => {
    expect(L.upcomingSets(S(null))).toEqual([])
  })
})

describe('buildLiveActivity', () => {
  const A = { id: 'w1', name: 'Push', start: 1000, cur: 0, entries: [entry('0025', [set({ done: true }), set({ w: 62.5 }), set()]), entry('c9', [set()], { target: { name: 'Cable thing', mode: 'reps' } })] }

  it('shows the set to do now, the few after it, and how far along the session is', () => {
    const live = L.buildLiveActivity(S(A))
    expect(live.attributes).toMatchObject({ v: 4, wid: 'w1', start: 1000, accent: '#30d158' })
    for (const k of ['done', 'rest', 'next', 'allDone', 'restOver', 'nextExercise', 'skipRest', 'openApp']) expect(typeof live.attributes.labels[k], k).toBe('string')
    expect(live.state.name).toBe('Push')
    expect(live.state.cur).toMatchObject({ exId: '0025', entryIdx: 0, setIdx: 1, setLine: 'Set 2 of 3', restAfter: 120 })
    expect(live.state.cur.target).toMatch(/62[.,]5/)
    expect(live.state.ahead.map(x => [x.entryIdx, x.setIdx])).toEqual([[0, 2], [1, 0]])
    expect(live.state.ahead[1].exName).toBe('Cable thing')
    // Title-cased the way the workout screen shows it (CSS capitalize there), not the stored
    // lower-case name (Discord: lower-case on the Lock Screen).
    expect(live.state.cur.exName).toBe('Barbell Bench Press')
    expect(live.state).toMatchObject({ done: 1, total: 4, restEndsAt: null, restLeft: null })
  })
  it('carries the rest: its end while it runs, what is left while paused, nothing once over', () => {
    expect(L.buildLiveActivity(S(A), { endsAt: 5000, total: 90, left: 40 }).state).toMatchObject({ restEndsAt: 5000, restTotal: 90, restLeft: null })
    expect(L.buildLiveActivity(S(A), { endsAt: 5000, total: 90, left: 40, paused: true }).state).toMatchObject({ restEndsAt: null, restLeft: 40 })
    expect(L.buildLiveActivity(S(A), { endsAt: 5000, total: 90, left: 0, ready: true }).state.restEndsAt).toBeNull()
  })
  it('has no current set once everything is ticked', () => {
    const all = { ...A, entries: A.entries.map(e => ({ ...e, sets: e.sets.map(s => ({ ...s, done: true })) })) }
    expect(L.buildLiveActivity(S(all)).state).toMatchObject({ cur: null, ahead: [], done: 4, total: 4 })
  })
  it('says Log set, not Done, so it does not read like finishing the workout (Discord)', () => {
    expect(L.buildLiveActivity(S(A)).attributes.labels.done).toBe('Log set')
  })
  it('tags each set with its exercise unit and carries the first open set of the next exercises', () => {
    const W = { id: 'w2', cur: 1, entries: [
      entry('0025', [set({ done: true }), set()]),
      entry('0043', [set(), set()], { sg: 'g' }), entry('0001', [set(), set()], { sg: 'g' }),
      entry('0100', [set({ done: true })]),
      entry('0200', [set(), set()]),
    ] }
    const st = L.buildLiveActivity(S(W)).state
    // the superset (entries 1 and 2) is one unit, named by its first entry
    expect(st.cur).toMatchObject({ entryIdx: 1, setIdx: 0, unit: 1 })
    expect(st.ahead[0]).toMatchObject({ entryIdx: 2, setIdx: 0, unit: 1 })
    // entry 3 has nothing open; after the last one it wraps round to the first
    expect(st.unitStarts.map(x => [x.unit, x.entryIdx, x.setIdx])).toEqual([[4, 4, 0], [0, 0, 1]])
  })
  it('carries no next exercise when the current one is the only one with sets open', () => {
    const W = { id: 'w2', cur: 0, entries: [entry('0025', [set(), set()]), entry('0043', [set({ done: true })])] }
    expect(L.buildLiveActivity(S(W)).state.unitStarts).toEqual([])
  })
  it('stays inside its 4 KB budget with long names, dropping the farthest sets first', () => {
    const long = 'ท่าบริหารกล้ามเนื้อที่ยาวมากเป็นพิเศษ'.repeat(3)
    const W = { id: 'w3', cur: 0, entries: Array.from({ length: 10 }, (_, k) => entry('x' + k, [set(), set(), set()], { target: { name: long + k, mode: 'reps' } })) }
    const live = L.buildLiveActivity(S(W))
    expect(new TextEncoder().encode(JSON.stringify(live)).length).toBeLessThanOrEqual(3600)
    expect(live.state.cur).toBeTruthy()
    expect(live.state.unitStarts.length).toBeGreaterThan(0)
    const short = L.buildLiveActivity(S({ ...W, entries: W.entries.map(e => ({ ...e, target: { mode: 'reps' } })) }))
    expect(short.state.ahead).toHaveLength(L.LIVE_AHEAD)
    expect(short.state.unitStarts).toHaveLength(L.LIVE_UNITS)
  })
  it('is null without a running workout, and for a saved one being edited', () => {
    expect(L.buildLiveActivity(S(null))).toBeNull()
    expect(L.buildLiveActivity(S({ ...A, editingWorkoutId: 'w0' }))).toBeNull()
  })
})

describe('timed holds that run themselves', () => {
  const A = { id: 'w1', cur: 0, entries: [entry('0025', [set(), set()])] }
  it('counts the count-in and the hold down under their own words, and says the chain runs', () => {
    const live = L.buildLiveActivity(S(A), null, { countIn: { endsAt: 9000, total: 3, left: 3 } })
    expect(live.state).toMatchObject({ holdEndsAt: 9000, holdTotal: 3, holdLeft: null, holdKind: 'countin', auto: true })
    for (const k of ['hold', 'getReady', 'stopAuto']) expect(typeof live.attributes.labels[k], k).toBe('string')
    expect(L.buildLiveActivity(S(A), null, { work: { endsAt: 40_000, total: 30, left: 30, auto: true } }).state).toMatchObject({ holdEndsAt: 40_000, holdKind: 'hold', auto: true })
    expect(L.buildLiveActivity(S(A), null, { work: { endsAt: 0, total: 30, left: 12, paused: true, auto: true } }).state).toMatchObject({ holdEndsAt: null, holdLeft: 12 })
  })
  it('shows a hold started by hand without the chain, and the rest before an auto hold as part of it', () => {
    expect(L.buildLiveActivity(S(A), null, { work: { endsAt: 40_000, total: 30, left: 30 } }).state).toMatchObject({ holdKind: 'hold', auto: false })
    expect(L.buildLiveActivity(S(A), { endsAt: 5000, total: 90, left: 40 }, { autoNext: true }).state).toMatchObject({ restEndsAt: 5000, holdEndsAt: null, auto: true })
    expect(L.buildLiveActivity(S(A)).state).toMatchObject({ holdEndsAt: null, holdKind: null, auto: false })
  })
})
