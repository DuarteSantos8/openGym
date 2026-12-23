import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import * as C from '../src/common/core/session.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const fixtureRaw = fs.readFileSync(path.join(__dirname, 'fixtures', 'snapshot.json'), 'utf8')

test('parses official openGym snapshot.json contract fixture', () => {
  const snap = C.parseSnapshot(fixtureRaw)
  assert.ok(snap)
  assert.equal(snap.unit, 'kg')
  assert.equal(snap.restSec, 90)
  assert.equal(snap.active.id, 'w-1')
  assert.equal(snap.active.entries.length, 2)
  assert.equal(snap.active.entries[0].id, '0025')
  assert.equal(snap.active.entries[0].sets[0].done, true)
  assert.equal(snap.streak.weeks, 1)
})

test('full workout lifecycle emits ONLY relay-allowed events with valid shape', () => {
  let s = C.emptyState()
  const readySession = {
    routineIds: ['r-push'],
    name: '推日训练',
    entries: [
      {
        id: '0025',
        name: '杠铃卧推',
        mode: 'reps',
        restSec: 90,
        sets: [
          { w: 60, r: 8, sec: null, done: false, warmup: false, sid: 's001' },
          { w: 60, r: 8, sec: null, done: false, warmup: false, sid: 's002' }
        ],
        best: { w: 57.5, r: 6 },
        step: 2.5
      }
    ]
  }

  let [s1, evStart] = C.start(s, readySession, { at: 1000, id: 'ev-start', seq: 1, off: 500 })
  assert.ok(evStart.wid.startsWith('watch-'))
  assert.equal(evStart.type, 'start')
  assert.equal(evStart.seq, 1)
  assert.equal(evStart.off, 500)
  assert.ok(C.ALLOWED_EVENT_TYPES.includes(evStart.type))

  let [s2, evTick] = C.tick(s1, {
    ei: 0, si: 0, w: 62.5, r: 8, at: 2000, id: 'ev-t1', seq: 2, off: 500, restEnd: 92000, hr: { avg: 126, max: 142 }
  })
  assert.equal(evTick.type, 'setDone')
  assert.equal(evTick.sid, 's001')
  assert.equal(evTick.restEnd, 92000)
  assert.deepEqual(evTick.hr, { avg: 126, max: 142 })

  // Rate RIR during rest -> emits newer setDone
  let [s3, evRir] = C.rateEffort(s2, { ei: 0, si: 0, rir: 2, at: 2500, id: 'ev-rir', seq: 3, off: 500 })
  assert.equal(evRir.type, 'setDone')
  assert.equal(evRir.rir, 2)
  assert.ok(evRir.at > evTick.at)
  assert.equal(s3.workout.entries[0].sets[0].rir, 2)

  // Edit already-logged set -> emits strictly newer setDone
  let [s4, evEdit] = C.editSet(s3, { ei: 0, si: 0, w: 65, r: 6, at: 2500, id: 'ev-edit', seq: 4, off: 500 })
  assert.equal(evEdit.w, 65)
  assert.equal(evEdit.r, 6)
  assert.ok(evEdit.at > evRir.at)
  assert.equal(s4.workout.entries[0].sets[0].w, 65)

  // Verify summary detects PR (65x6 beats 57.5x6)
  const sum = C.summary(s4.workout, 62000, { hr: { avg: 130, max: 150 } })
  assert.equal(sum.sets, 1)
  assert.equal(sum.volume, 390)
  assert.deepEqual(sum.prs, ['杠铃卧推'])
  assert.equal(sum.hrAvg, 130)

  let [s5, evFinish] = C.finish(s4, { at: 62000, id: 'ev-fin', seq: 5, off: 500 })
  assert.equal(s5.workout, null)
  assert.equal(evFinish.type, 'finish')
  assert.ok(C.ALLOWED_EVENT_TYPES.includes(evFinish.type))

  // Disallowed relay events are filtered out of outbox
  assert.equal(C.enqueue([], { id: 'bad', type: 'rest' }).length, 0)
  assert.equal(C.enqueue([], { id: 'bad2', type: 'addSet' }).length, 0)
})

test('superset rotation rests only after completing a round', () => {
  const s = C.stateOf({
    workout: {
      id: 'w-ss',
      name: '超级组',
      unit: 'kg',
      cur: 0,
      restSec: 60,
      entries: [
        { id: 'a', name: 'A', mode: 'reps', group: 'g1', sets: [{ done: true }, { done: false }] },
        { id: 'b', name: 'B', mode: 'reps', group: 'g1', sets: [{ done: false }, { done: false }] }
      ]
    }
  })
  assert.deepEqual(C.next(s, 0, 0), [1, false])
  const sAfterB = C.stateOf({
    workout: {
      ...s.workout,
      entries: [
        s.workout.entries[0],
        { ...s.workout.entries[1], sets: [{ done: true }, { done: false }] }
      ]
    }
  })
  assert.deepEqual(C.next(sAfterB, 1, 0), [0, true])
})

test('per-side set requires both L and R before resting', () => {
  const s = C.stateOf({
    workout: {
      id: 'w-side',
      name: '单侧',
      unit: 'kg',
      cur: 0,
      restSec: 60,
      entries: [
        {
          id: 'u1',
          name: '单臂划船',
          mode: 'reps',
          perSide: true,
          sets: [{ w: 20, r: 10, done: false, warmup: false, sides: { L: { w: 20, r: 10, done: false }, R: { w: 20, r: 10, done: false } } }]
        }
      ]
    }
  })
  const [sL] = C.tick(s, { ei: 0, si: 0, side: 'L', w: 20, r: 10, at: 1000, id: 'eL' })
  assert.equal(C.sideUp(sL.workout.entries[0].sets[0]), 'R')
  assert.deepEqual(C.next(sL, 0, 0), [0, false])

  const [sR] = C.tick(sL, { ei: 0, si: 0, side: 'R', w: 20, r: 10, at: 2000, id: 'eR' })
  assert.equal(sR.workout.entries[0].sets[0].done, true)
  assert.deepEqual(C.next(sR, 0, 0), [1, true])
})

test('updateClockOffset tracks smallest offset within +/-12h', () => {
  assert.equal(C.updateClockOffset(0, 10000, 10500), 500)
  assert.equal(C.updateClockOffset(500, 10000, 10200), 200)
  assert.equal(C.updateClockOffset(200, 10000, 10800), 200)
  assert.equal(C.updateClockOffset(200, 10000, 10000 + 13 * 3600 * 1000), 200)
})
