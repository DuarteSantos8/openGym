import { test } from 'node:test'
import assert from 'node:assert/strict'
import { muscleLoad } from '../coach/core/context.js'

test('extra sets count as muscle work in the Coach context, without a workout', () => {
  const now = Date.UTC(2026, 10, 2, 20)
  const S = { extraLogs: { x: { d: '2026-11-02', exId: '0025', sets: [{ w: 60, r: 8 }, { w: 60, r: 8 }] } } }
  const m = muscleLoad(S, now)
  assert.equal(m.reduce((n, row) => n + row.sets7d, 0), 2)
  assert.equal(muscleLoad({ extraLogs: { x: { d: '2026-11-02', exId: '0025', sets: [] } } }, now).length, 0)
  assert.deepEqual(muscleLoad({ workouts: [], extraLogs: {} }, now), [])
})
