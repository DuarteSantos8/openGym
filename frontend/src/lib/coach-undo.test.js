// Undo of the last Coach changes keeps what was made by hand since (#2262, by @alfredayeye): it
// used to put back a whole copy of the plan, and every routine made after it was gone, on the
// synced devices too.
import { describe, expect, it } from 'vitest'
import { applyChangeSet, applyCreatedPlan, canRevert, markStale, pushSnapshot, revertLast, revertPreview, CONSENT_VERSION } from './coach.js'
import { chooseFixedWeek, refillAfter, rotationIds, saveRotation, scheduleModeOf, segmentAt, sequenceOf, startNewPass, startPass } from './rotation.js'
import { mergeStates, stampChange } from './sync-merge.ts'
import * as server from '../../../api/sync-stamps.js'

const clone = o => JSON.parse(JSON.stringify(o))
const T = 1_800_000_000_000
const base = (over = {}) => ({
  _ts: T, unit: 'kg', lang: 'en', exWeights: {}, workouts: [], customEx: [], bodyweight: [], dayPlan: {}, active: null,
  week: { 1: ['push'], 3: ['legs'] },
  routines: [
    { id: 'push', name: 'Push', ex: [{ id: '0043', sets: 3, reps: 5, weight: 100 }], _ts: T },
    { id: 'legs', name: 'Legs', ex: [{ id: '0739', sets: 3, reps: 10 }], _ts: T },
    { id: 'pull', name: 'Pull', ex: [{ id: '0027', sets: 3, reps: 8 }], _ts: T },
  ],
  coach: { consent: { agreedAt: 1, version: CONSENT_VERSION }, log: [], snapshots: [], chat: [] },
  ...over,
})
const review = (S, changes, id = 'r1') => markStale({ id, kind: 'review', summary: 's', changes: changes.map((c, i) => ({ id: 'c' + i, why: 'w', before: null, ...c })) }, S)
const accept = (S, changes, id) => { const p = review(S, changes, id); return applyChangeSet(S, p, p.changes.map(c => c.id)) }
const sets = (routineId, exId, after) => ({ type: 'sets', target: { routineId, exId }, after })
const ids = S => S.routines.map(r => r.id)
const plan = {
  id: 'p1', kind: 'create', bundle: {
    opengym_plan: 1, name: 'Coach plan', summary: 's', week: { 1: 'x1', 4: 'x2' }, customEx: [],
    routines: [{ id: 'x1', name: 'Coach A', ex: [{ id: '0043', sets: 3, reps: 5, mode: 'reps' }] }, { id: 'x2', name: 'Coach B', ex: [{ id: '0027', sets: 3, reps: 8, mode: 'reps' }] }],
  },
}

describe('undo keeps what was made since', () => {
  it('a routine made by hand after the change, and its weekday (the reporter’s test)', () => {
    const S = base()
    accept(S, [{ type: 'warmup', target: { routineId: 'push', exId: '0043' }, after: { mode: 'auto' } }])
    S.routines.push({ id: 'mine', name: 'Mine', ex: [] })
    S.week[2] = ['mine']
    expect(revertPreview(S)).toEqual({ ok: true, at: expect.any(Number), kept: [] })
    expect(revertLast(S)).toBe(true)
    expect(ids(S)).toEqual(['push', 'legs', 'pull', 'mine'])
    expect(S.week).toEqual({ 1: ['push'], 2: ['mine'], 3: ['legs'] })
    expect(S.routines[0]).toEqual(base().routines[0])
  })

  it('after a whole Coach plan: its routines go, the old week returns, yours stays', () => {
    const S = base({ dayPlan: { '2099-01-01': 'rest', '2099-01-02': 'pull' } })
    applyCreatedPlan(S, plan, { schedule: true })
    expect(S.week).toEqual({ 1: [expect.any(String)], 4: [expect.any(String)] })
    S.routines.push({ id: 'mine', name: 'Mine', ex: [] })
    S.week[2] = ['mine']
    S.dayPlan['2099-01-01'] = 'mine'                  // that date planned again since
    revertLast(S)
    expect(ids(S)).toEqual(['push', 'legs', 'pull', 'mine'])
    expect(S.week).toEqual({ 1: ['push'], 2: ['mine'], 3: ['legs'] })
    expect(S.dayPlan).toEqual({ '2099-01-01': 'mine', '2099-01-02': 'pull' })
  })

  it('an edit of a routine the change never touched', () => {
    const S = base()
    accept(S, [sets('push', '0043', 5)])
    S.routines[1].ex[0].sets = 6
    revertLast(S)
    expect(S.routines.map(r => r.ex[0].sets)).toEqual([3, 6, 3])
  })

  it('a routine the change removed comes back in its place, with the ones deleted since left out', () => {
    const S = base({ week: { 1: ['push', 'legs'], 3: ['legs'] } })
    accept(S, [{ type: 'remove-routine', target: { routineId: 'legs' }, after: null }])
    S.routines = S.routines.filter(r => r.id !== 'push')
    S.week = {}
    revertLast(S)
    expect(ids(S)).toEqual(['legs', 'pull'])
    expect(S.week).toEqual({ 1: ['legs'], 3: ['legs'] })
  })
})

describe('a part changed again since', () => {
  it('stays, is named, and the rest still goes back', () => {
    const S = base()
    accept(S, [sets('push', '0043', 5), sets('legs', '0739', 5), { type: 'week', target: { weekday: 5 }, after: 'pull' }])
    S.routines[0].ex[0].note = 'elbows in'             // not in the plan's fingerprint, still yours
    S.week[5] = ['pull', 'push']
    expect(revertPreview(S).kept).toEqual([{ kind: 'routine', id: 'push', name: 'Push' }, { kind: 'day', day: 5 }])
    expect(revertLast(S)).toBe(true)
    expect(S.routines[0].ex[0]).toMatchObject({ sets: 5, note: 'elbows in' })
    expect(S.routines[1].ex[0].sets).toBe(3)
    expect(S.week[5]).toEqual(['pull', 'push'])
  })

  it('a routine the Coach added and you edited is not deleted', () => {
    const S = base()
    applyCreatedPlan(S, plan, { schedule: false })
    S.routines.find(r => r.name === 'Coach A').ex[0].weight = 60
    revertLast(S)
    expect(S.routines.map(r => r.name)).toEqual(['Push', 'Legs', 'Pull', 'Coach A'])
  })

  it('refuses, and touches nothing, when nothing is left to take back', () => {
    const S = base()
    accept(S, [sets('push', '0043', 5)])
    S.routines[0].ex[0].weight = 110
    const was = clone(S)
    expect(revertPreview(S).ok).toBe(false)
    expect(revertLast(S)).toBe(false)
    expect(S).toEqual(was)
    expect(canRevert(S)).toBe(true)
  })

  it('refuses after a switch to pounds: the old copy is in kilos', () => {
    const S = base()
    accept(S, [{ type: 'remove-routine', target: { routineId: 'push' }, after: null }])
    S.unit = 'lb'
    expect(revertLast(S)).toBe(false)
  })

  it('a rotation you set yourself since is kept', () => {
    const S = base({ scheduleMode: 'rotation', rotation: { id: 'rot', sequence: ['push', 'rest', 'legs'], label: 'Mine', at: 1 }, queue: null })
    applyCreatedPlan(S, plan, { schedule: true })
    S.rotation = { ...S.rotation, sequence: [...S.rotation.sequence, 'pull'] }
    const loop = clone(S.rotation), pass = clone(S.queue)
    // its Coach routines stay in it, and are named too
    expect(revertPreview(S).kept.map(k => k.name || k.kind)).toEqual(['Coach A', 'Coach B', 'rotation'])
    revertLast(S)
    expect(S.rotation).toEqual(loop)
    expect(S.queue).toEqual(pass)
    expect(rotationIds(S)).toEqual(loop.sequence)
    expect(S.week).toEqual(base().week)
  })

  it('a switch to the fixed week since is not switched back, and a planner’s queue stays', () => {
    for (const planner of [false, true]) {
      const S = base({ scheduleMode: 'rotation', rotation: { id: 'rot', sequence: ['push', 'legs'], label: 'Mine', at: 0 }, queue: null })
      startPass(S)
      applyCreatedPlan(S, plan, { schedule: true })
      chooseFixedWeek(S)
      if (planner) S.queue = { ids: ['pull'], since: 5, startsOn: '2026-01-01', label: 'US W1' }
      const queue = clone(S.queue)
      expect(revertLast(S)).toBe(true)
      expect(S.rotation.sequence).toEqual(['push', 'legs'])
      expect(S.queue).toEqual(queue)
      if (!planner) expect(scheduleModeOf(S)).toBe('week')
    }
  })

  it('a running pass of the Coach’s loop goes back to the old one', () => {
    const S = base({ scheduleMode: 'rotation', rotation: { id: 'rot', sequence: ['push', 'legs'], label: 'Mine', at: 0 }, queue: null })
    startPass(S)
    const queue = clone(S.queue)
    applyCreatedPlan(S, plan, { schedule: true })
    revertLast(S)
    expect(S.queue).toEqual(queue)
  })

  it('a Coach routine you put on another weekday stays there', () => {
    const S = base()
    applyCreatedPlan(S, plan, { schedule: true })
    const b = S.routines.find(r => r.name === 'Coach B').id
    delete S.week[4]
    S.week[5] = [b]
    expect(revertPreview(S).kept).toEqual([{ kind: 'routine', id: b, name: 'Coach B' }, { kind: 'day', day: 4 }])
    revertLast(S)
    expect(S.week).toEqual({ 1: ['push'], 3: ['legs'], 5: [b] })
    expect(S.routines.map(r => r.name)).toEqual(['Push', 'Legs', 'Pull', 'Coach B'])
  })

  it('a programme the Coach wrote and you started is named, not said to be gone', () => {
    const S = base()
    accept(S, [sets('push', '0043', 5), { type: 'programme', target: {}, after: { name: 'Block', weeks: [{ kind: 'normal' }] } }])
    const id = S.coach.snapshots[0].programmeRestore.id
    S.programme = { id, start: '2026-01-01' }
    expect(revertPreview(S)).toMatchObject({ ok: true, kept: [{ kind: 'programme', id, name: 'Block' }] })
    revertLast(S)
    expect(S.programmes[id]).toBeTruthy()
    expect(S.routines[0].ex[0].sets).toBe(3)
  })
})

describe('a routine the Coach removed goes back into the rotation (r149)', () => {
  const T0 = '2026-12-01'
  const loop = (sequence, over = {}) => {
    const S = base({ scheduleMode: 'rotation', rotation: { id: 'rot', sequence, label: 'Mine', at: 0 }, queue: null, ...over })
    startPass(S, T0, 1000)
    return S
  }
  const drop = S => accept(S, [{ type: 'remove-routine', target: { routineId: 'legs' }, after: null }])
  // the pass and the loop agree, so a finished pass is followed by the next one
  const runsOn = S => {
    const q = clone(S.queue)
    S.workouts = q.ids.map((id, i) => ({ id: 'w' + i, routineIds: [id], name: id, d: q.startsOn, start: q.since + 1 + i, entries: [] }))
    return refillAfter(S, S.workouts.at(-1), q.startsOn, q.since + 1000)
  }

  it('nothing done since: the loop is as it was', () => {
    const S = loop(['push', 'legs', 'pull']), was = clone(S)
    drop(S)
    revertLast(S)
    expect(S.rotation).toEqual(was.rotation)
    expect(S.queue).toEqual(was.queue)
  })

  it('the loop saved without it since: in its old place, in the loop and the running pass', () => {
    const S = loop(['push', 'legs', 'pull'])
    drop(S)
    saveRotation(S, ['push', 'pull'], 'Mine', T0, 2000)
    revertLast(S)
    expect(rotationIds(S)).toEqual(['push', 'legs', 'pull'])
    expect(S.queue.ids).toEqual(['push', 'legs', 'pull'])
    expect(S.queue.since).toBe(1000)
    expect(runsOn(S)).toBe(true)
  })

  it('a new pass started since: the pass gets it too, or the loop would never go on', () => {
    for (const sequence of [['push', 'legs', 'pull'], ['legs', 'push', 'pull'], ['push', 'pull', 'legs']]) {
      const S = loop(sequence)
      drop(S)
      expect(runsOn(S)).toBe(true)
      S.workouts = []
      expect(S.queue.ids).not.toContain('legs')
      revertLast(S)
      expect(rotationIds(S)).toEqual(sequence)
      expect([...S.queue.ids].sort()).toEqual(['legs', 'pull', 'push'])
      expect(runsOn(S)).toBe(true)
    }
  })

  it('a loop you changed since keeps your order, with the routine after the one it followed', () => {
    const S = loop(['push', 'legs', 'pull'], { routines: [...base().routines, { id: 'mine', name: 'Mine', ex: [], _ts: T }] })
    drop(S)
    saveRotation(S, ['pull', 'mine', 'push'], 'Mine', T0, 2000)
    revertLast(S)
    expect(rotationIds(S)).toEqual(['pull', 'mine', 'push', 'legs'])
    expect(S.queue.ids).toEqual(['pull', 'mine', 'push', 'legs'])
  })

  it('with rest days and repeats: every place, and the running stretch stays the one it was', () => {
    const seq = ['push', 'legs', 'rest', 'pull', 'legs', 'rest']
    const S = loop(seq)
    drop(S)
    saveRotation(S, sequenceOf(S), 'Mine', T0, 2000)
    expect(S.rotation.sequence).toEqual(['push', 'rest', 'pull', 'rest'])
    expect(runsOn(S)).toBe(true)                        // on to the second stretch: pull
    S.workouts = []
    revertLast(S)
    expect(S.rotation.sequence).toEqual(seq)
    expect(S.queue.ids).toEqual(['pull', 'legs'])
    expect(segmentAt(seq, S.rotation.at).ids).toEqual(['pull', 'legs'])
    expect(runsOn(S)).toBe(true)
  })

  it('a loop with the same stretch twice stays on the one that runs', () => {
    const S = loop(['legs', 'rest', 'push', 'rest', 'push', 'rest'])
    expect(runsOn(S)).toBe(true)
    expect(runsOn(S)).toBe(true)
    S.workouts = []
    expect(S.rotation.at).toBe(4)
    const was = clone(S)
    drop(S)
    revertLast(S)
    expect(S.rotation).toEqual(was.rotation)
    expect(S.queue).toEqual(was.queue)
  })

  it('another loop, a planner’s queue or a fixed week since are left alone', () => {
    const S = loop(['push', 'legs', 'pull'])
    drop(S)
    S.rotation = { id: 'other', sequence: ['push', 'pull'], label: 'New', at: 0 }
    startNewPass(S, T0, 3000)
    const was = clone([S.rotation, S.queue])
    revertLast(S)
    expect([S.rotation, S.queue]).toEqual(was)

    const P = loop(['push', 'legs', 'pull'])
    drop(P)
    P.queue = { ids: ['pull'], since: 5, startsOn: '2026-01-01', label: 'US W1' }
    revertLast(P)
    expect(P.queue.ids).toEqual(['pull'])

    const W = loop(['push', 'legs', 'pull'])
    drop(W)
    chooseFixedWeek(W, T0)
    revertLast(W)
    expect(W.queue).toBeNull()
    expect(rotationIds(W)).toEqual(['push', 'legs', 'pull'])
  })

  it('a snapshot without the note of the loop (an older app) still mends the pass', () => {
    const S = loop(['push', 'legs', 'pull'])
    drop(S)
    delete S.coach.snapshots.at(-1).loopRestore
    runsOn(S)
    S.workouts = []
    revertLast(S)
    expect(runsOn(S)).toBe(true)
  })

  it('the note of the loop comes through the merges, here and on the server', () => {
    const phone = change(base({ rotation: { id: 'rot', sequence: ['push', 'legs'], label: '', at: 0 } }), T + 1000, drop)
    const want = { id: 'rot', sequence: ['push', 'legs'] }
    const other = change(base({ rotation: phone.rotation }), T + 2000, s => { s.restSec = 50 })
    expect(phone.coach.snapshots[0].loopRestore).toEqual(want)
    for (const out of [mergeStates(phone, other).coach, mergeStates(other, phone).coach, server.mergeCoach(clone(phone.coach), clone(other.coach)), server.mergeCoach(clone(other.coach), clone(phone.coach))]) {
      expect(out.snapshots[0].loopRestore).toEqual(want)
    }
  })
})

it('a date with several routines gets the removed one back, unless it was planned again since', () => {
  for (const both of [false, true]) {
    const S = base({ dayPlan: { '2099-01-01': 'legs', '2099-01-02': 'legs' }, dayPlanIds: { '2099-01-01': ['legs', 'pull'], '2099-01-02': ['legs', 'pull'] } })
    accept(S, ['legs', ...(both ? ['pull'] : [])].map(routineId => ({ type: 'remove-routine', target: { routineId }, after: null })))
    expect(S.dayPlan['2099-01-01']).toBe(both ? undefined : 'pull')
    S.dayPlan['2099-01-02'] = 'push'
    revertLast(S)
    expect(S.dayPlan).toEqual({ '2099-01-01': 'legs', '2099-01-02': 'push' })
    expect(S.dayPlanIds).toEqual({ '2099-01-01': ['legs', 'pull'] })
  }
})

it('a date you made a rest day since stays one, also when all of its routines come back', () => {
  const S = base({ dayPlan: { '2099-01-01': 'legs' }, dayPlanIds: { '2099-01-01': ['legs', 'pull'] } })
  accept(S, ['legs', 'pull'].map(routineId => ({ type: 'remove-routine', target: { routineId }, after: null })))
  S.dayPlan['2099-01-01'] = 'rest'
  revertLast(S)
  expect(S.dayPlan).toEqual({ '2099-01-01': 'rest' })
  expect(S.dayPlanIds).toBeUndefined()
})

describe('dates you gave to a routine that goes with the undo', () => {
  it('are named before, from today on, and cleared; a combined date keeps the other routine', () => {
    const S = base()
    applyCreatedPlan(S, plan, { schedule: false })
    const a = S.routines.find(r => r.name === 'Coach A').id
    Object.assign(S.dayPlan, { '2099-02-03': a, '2099-02-01': 'push', '2099-02-02': 'pull', '2001-01-01': a })
    S.dayPlanIds = { '2099-02-02': ['pull', a] }
    expect(revertPreview(S)).toEqual({ ok: true, at: expect.any(Number), kept: [], dates: ['2099-02-02', '2099-02-03'] })
    revertLast(S)
    expect(S.dayPlan).toEqual({ '2099-02-01': 'push', '2099-02-02': 'pull' })
    expect(S.dayPlanIds).toBeUndefined()
  })
  it('are not named when the routine stays', () => {
    const S = base()
    applyCreatedPlan(S, plan, { schedule: false })
    const a = S.routines.find(r => r.name === 'Coach A')
    a.ex[0].weight = 60
    S.dayPlan['2099-02-03'] = a.id
    expect(revertPreview(S).dates).toBeUndefined()
    revertLast(S)
    expect(S.dayPlan['2099-02-03']).toBe(a.id)
  })
})

it('the newest change, then the one before it', () => {
  const S = base()
  accept(S, [sets('push', '0043', 5)], 'one')
  accept(S, [sets('push', '0043', 6), sets('legs', '0739', 6)], 'two')
  S.routines.push({ id: 'mine', name: 'Mine', ex: [] })
  revertLast(S)
  expect(S.routines.map(r => r.ex[0]?.sets)).toEqual([5, 3, 3, undefined])
  expect(revertLast(S)).toBe(true)
  expect(S.routines.map(r => r.ex[0]?.sets)).toEqual([3, 3, 3, undefined])
})

// The store stamps every change (stampChange); `wall` is the device's clock.
const change = (prev, wall, mut) => { const n = clone(prev); mut(n); n._ts = stampChange(prev, n, wall); return n }

describe('a snapshot from an app before it noted the outcome', () => {
  const old = (mut = s => accept(s, [sets('push', '0043', 5), { type: 'week', target: { weekday: 5 }, after: 'pull' }])) => change(base(), T + 1000, s => {
    mut(s)
    const snap = s.coach.snapshots.at(-1)
    delete snap.after
    snap.at = T + 990
  })
  it('goes back while nothing was changed since', () => {
    const S = old()
    expect(revertLast(S)).toBe(true)
    expect(S.routines[0].ex[0].sets).toBe(3)
    expect(S.week[5]).toBeUndefined()
  })
  it('also for a whole plan', () => {
    const S = old(s => applyCreatedPlan(s, plan, { schedule: true }))
    expect(revertLast(S)).toBe(true)
    expect(ids(S)).toEqual(['push', 'legs', 'pull'])
    expect(S.week).toEqual(base().week)
  })
  it.each([
    ['a routine made', s => { s.routines.push({ id: 'mine', name: 'Mine', ex: [] }) }],
    ['a routine edited', s => { s.routines[0].ex[0].weight = 110 }],
    ['a routine deleted', s => { s.routines.splice(2, 1) }],
    ['a weekday planned', s => { s.week[6] = ['push'] }],
  ])('is refused once %s since', (_, mut) => {
    // the next stamp in line, as from a device whose clock runs behind
    const S = change(old(), T + 1, mut)
    const was = clone(S)
    expect(revertLast(S)).toBe(false)
    expect(S).toEqual(was)
  })
  it('is refused when nothing says when a routine was changed', () => {
    const S = base()
    pushSnapshot(S, 'p', 'x')
    S.routines.push({ id: 'mine', name: 'Mine', ex: [] })
    expect(revertLast(S)).toBe(false)
  })
})

describe('across devices', () => {
  it('a routine made offline on another device survives the Undo here, there and on the server', () => {
    const S0 = base()
    const phone = change(S0, T + 1000, s => accept(s, [sets('push', '0043', 5)]))
    const laptop = change(S0, T + 2000, s => { s.routines.push({ id: 'mine', name: 'Mine', ex: [] }); s.week[2] = ['mine'] })
    for (const met of [mergeStates(phone, laptop), mergeStates(laptop, phone)]) {
      expect(met.coach.snapshots[0].after).toEqual(phone.coach.snapshots[0].after)
      const undone = change(met, T + 3000, s => expect(revertLast(s)).toBe(true))
      for (const out of [undone, mergeStates(undone, laptop), mergeStates(laptop, undone), mergeStates(undone, met)]) {
        expect(ids(out)).toEqual(['push', 'legs', 'pull', 'mine'])
        expect(out.week).toEqual({ 1: ['push'], 2: ['mine'], 3: ['legs'] })
        expect(out.routines[0].ex[0].sets).toBe(3)
        expect(out.coach.snapshots).toEqual([])
      }
    }
  })
  it('the outcome comes through the server’s merge', () => {
    const phone = change(base(), T + 1000, s => accept(s, [sets('push', '0043', 5)]))
    const other = change(base(), T + 2000, s => { s.coach.chat = [{ id: 'm', role: 'user', kind: 'text', text: 'hi', at: T + 2000 }] })
    for (const out of [server.mergeCoach(clone(phone.coach), clone(other.coach)), server.mergeCoach(clone(other.coach), clone(phone.coach))]) {
      expect(out.snapshots[0].after).toEqual(phone.coach.snapshots[0].after)
    }
  })
})
