import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  emptyState,
  parseSnapshot,
  applySnapshot,
  handleButton,
  recordHr,
  renderSurfaces,
  checkRestFinished,
} from '../lib/session.js'

const makeSnapshot = (overrides = {}) => ({
  v: 2,
  now: 1700000000000,
  unit: 'kg',
  restSec: 90,
  settings: { restHaptics: true, lang: 'en', show: { hr: true, last: true, next: true } },
  ready: {
    today: {
      routineIds: ['r-push'],
      name: 'Push Day',
      entries: [
        { id: '0025', name: 'Bench Press', mode: 'reps', restSec: 90, step: 2.5, sets: [{ w: 80, r: 8, done: false, sid: 's1' }, { w: 80, r: 8, done: false, sid: 's2' }] },
        { id: '0030', name: 'Incline DB', mode: 'reps', restSec: 60, step: 2, sets: [{ w: 30, r: 10, done: false, sid: 's3' }] },
      ],
    },
    others: [],
  },
  active: {
    id: 'w-1',
    name: 'Push Day',
    unit: 'kg',
    cur: 0,
    restSec: 90,
    rest: null,
    start: 1699999900000,
    entries: [
      { id: '0025', name: 'Bench Press', mode: 'reps', restSec: 90, step: 2.5, sets: [{ w: 80, r: 8, done: false, sid: 's1' }, { w: 80, r: 8, done: false, sid: 's2' }] },
      { id: '0030', name: 'Incline DB', mode: 'reps', restSec: 60, step: 2, sets: [{ w: 30, r: 10, done: false, sid: 's3' }] },
    ],
  },
  ...overrides,
})

describe('CMF Watch openGym session state machine', () => {
  it('renders current exercise HUD, 20-row contacts routine list, and weather ticker', () => {
    const snap = parseSnapshot(JSON.stringify(makeSnapshot()))
    let st = applySnapshot(emptyState(), snap, 1700000000000)
    st = recordHr(st, 134, 1700000005000)

    const ui = renderSurfaces(st, 1700000006000)
    assert.match(ui.status.line1, /Bench Press/)
    assert.match(ui.status.line1, /1\/2/)
    assert.match(ui.status.line2, /80kg/)
    assert.match(ui.status.line2, /8/)
    assert.match(ui.status.line2, /134/)
    assert.equal(ui.menu.length, 2)
    assert.match(ui.menu[0].name, /Bench Press/)
    assert.match(ui.menu[0].detail, /0\/2/)
    assert.ok(new TextEncoder().encode(ui.ticker).length <= 32)
  })

  it('adjusts weight with vol_up/vol_down and logs setDone with HR and restEnd on play', () => {
    const snap = parseSnapshot(JSON.stringify(makeSnapshot()))
    let st = applySnapshot(emptyState(), snap, 1700000000000)
    st = recordHr(st, 130, 1700000001000)
    st = recordHr(st, 146, 1700000003000)

    // Bump weight +2.5 kg via vol_up
    let res = handleButton(st, 'vol_up', 1700000004000)
    st = res.state
    assert.equal(res.events.length, 0)
    assert.match(renderSurfaces(st, 1700000004000).status.line2, /82\.5kg/)

    // Press play to log set 1
    res = handleButton(st, 'play', 1700000005000)
    st = res.state
    assert.equal(res.events.length, 1)
    const ev = res.events[0]
    assert.equal(ev.type, 'setDone')
    assert.equal(ev.wid, 'w-1')
    assert.equal(ev.exId, '0025')
    assert.equal(ev.entryIdx, 0)
    assert.equal(ev.setIdx, 0)
    assert.equal(ev.sid, 's1')
    assert.equal(ev.w, 82.5)
    assert.equal(ev.r, 8)
    assert.deepEqual(ev.hr, { avg: 138, max: 146 })
    assert.equal(ev.restEnd, 1700000005000 + 90000)
    assert.equal(st.restEndsAt, 1700000005000 + 90000)
  })

  it('uses prev/next for +15s and Skip during rest, and switches exercises when not resting', () => {
    const snap = parseSnapshot(JSON.stringify(makeSnapshot()))
    let st = applySnapshot(emptyState(), snap, 1700000000000)

    // Not resting: next switches to Incline DB, prev returns to Bench Press
    st = handleButton(st, 'next', 1700000001000).state
    assert.equal(st.entryIndex, 1)
    st = handleButton(st, 'prev', 1700000002000).state
    assert.equal(st.entryIndex, 0)

    // Log a set to start 90s rest
    st = handleButton(st, 'play', 1700000005000).state
    const initialEnd = st.restEndsAt

    // During rest: prev adds +15s and emits rest event
    let r = handleButton(st, 'prev', 1700000010000)
    st = r.state
    assert.equal(st.restEndsAt, initialEnd + 15000)
    assert.equal(r.events[0].type, 'rest')
    assert.equal(r.events[0].endsAt, initialEnd + 15000)

    // During rest: next skips rest and emits rest event with endsAt: null
    r = handleButton(st, 'next', 1700000015000)
    st = r.state
    assert.equal(st.restEndsAt, null)
    assert.equal(r.events[0].type, 'rest')
    assert.equal(r.events[0].endsAt, null)
  })

  it('fires rest-over alert once when countdown expires', () => {
    const snap = parseSnapshot(JSON.stringify(makeSnapshot()))
    let st = applySnapshot(emptyState(), snap, 1700000000000)
    st = handleButton(st, 'play', 1700000000000).state

    let check = checkRestFinished(st, 1700000050000)
    assert.equal(check.alert, null)

    check = checkRestFinished(st, 1700000090500)
    assert.ok(check.alert)
    assert.equal(check.alert.buzz, true)
    assert.match(check.alert.title, /Rest/i)

    // Calling again must not repeat the buzz
    const check2 = checkRestFinished(check.state, 1700000092000)
    assert.equal(check2.alert, null)
  })

  it('starts today routine from idle on play and finishes workout on double-play when all sets done', () => {
    const idleSnap = parseSnapshot(JSON.stringify(makeSnapshot({ active: null })))
    let st = applySnapshot(emptyState(), idleSnap, 1700000000000)
    let r = handleButton(st, 'play', 1700000001000)
    st = r.state
    assert.equal(r.events[0].type, 'start')
    assert.deepEqual(r.events[0].routineIds, ['r-push'])
    assert.ok(st.workout)

    // Mark all 3 sets done
    st = handleButton(st, 'play', 1700000010000).state
    st = handleButton(st, 'next', 1700000011000).state // skip rest
    st = handleButton(st, 'play', 1700000020000).state
    st = handleButton(st, 'next', 1700000021000).state // skip rest
    st = handleButton(st, 'play', 1700000030000).state
    st = handleButton(st, 'next', 1700000031000).state // skip rest

    // First play arms finish confirmation, second play emits finish
    r = handleButton(st, 'play', 1700000040000)
    st = r.state
    assert.equal(r.events.length, 0)
    assert.equal(st.confirmFinish, true)

    r = handleButton(st, 'play', 1700000042000)
    st = r.state
    assert.equal(r.events.length, 1)
    assert.equal(r.events[0].type, 'finish')
    assert.equal(st.workout, null)
  })

  it('prunes outbox events listed in snapshot.acked', () => {
    const snap = parseSnapshot(JSON.stringify(makeSnapshot()))
    let st = applySnapshot(emptyState(), snap, 1700000000000)
    st = handleButton(st, 'play', 1700000005000).state
    assert.equal(st.outbox.length, 1)
    const id = st.outbox[0].id

    const ackSnap = parseSnapshot(JSON.stringify(makeSnapshot({ acked: [id] })))
    st = applySnapshot(st, ackSnap, 1700000010000)
    assert.equal(st.outbox.length, 0)
  })
})
