// update_workout over an in-process api. What a save does to the record is session-edit's
// (frontend/src/lib/session-edit.test.js); this checks the tool reaches the right set.
import { describe, test, expect, beforeEach } from 'vitest'
import { updateWorkoutTool } from '../src/workout-edit-tools.js'
import { _resetWriteWindow } from '../src/write-tools.js'
import { _seedStateForTests } from '../src/state.js'

const env = { OPENGYM_URL: 'http://localhost', OPENGYM_TOKEN: 'tok.secret-value' }
const RAISE = '0178', CURL = '0294'
const set = (w, r, more = {}) => ({ w, r, done: true, ...more })
const workout = (id, d, entries, prs) => ({ id, d, start: Date.parse(d + 'T10:00:00Z'), end: Date.parse(d + 'T11:00:00Z'), vol: 1, _ts: 5, entries, prs })
const DOC = () => ({
  unit: 'kg', routines: [], customEx: [], exWeights: {}, _wid: 'w-abc', _ts: 5,
  workouts: [
    workout('w1', '2026-10-01', [{ id: RAISE, sets: [set(6, 12)] }], []),
    workout('w2', '2026-10-27', [{ id: RAISE, sets: [set(6.5, 14), set(4.5, 12), set(5, 10, { type: 'dropset', drops: [{ w: 3, r: 5 }] })] }, { id: CURL, sets: [set(12, 10)] }], [RAISE, CURL]),
    workout('w3', '2026-11-15', [{ id: RAISE, sets: [set(6, 13)] }], []),
  ],
})
let doc, rev, puts
const fetchImpl = async (url, init = {}) => {
  const path = new URL(url).pathname
  if (path === '/api/me') return Response.json({ user: { id: 'test-uid' } })
  if (init.method !== 'PUT') return Response.json({ state: doc, rev })
  const body = JSON.parse(init.body)
  puts.push(body)
  if (body.baseRev !== rev) return Response.json({ error: 'conflict', rev, state: doc }, { status: 409 })
  doc = body.state
  return Response.json({ ok: true, rev: ++rev })
}
const call = p => updateWorkoutTool.handler({ workout_id: 'w2', ...p }, { env, fetchImpl })

beforeEach(() => { _resetWriteWindow(); doc = DOC(); rev = 7; puts = []; _seedStateForTests({ ...DOC(), _rev: 7 }) })

describe('update_workout', () => {
  test('corrects one set; volume, top set and the trophies follow, here and later', async () => {
    const r = await call({ sets: [{ exercise: 'cable lateral raise', set_number: 1, weight: 6, reps: 10 }] })
    expect(r).toMatchObject({ saved: true, revision: 8, changed: [{ id: RAISE, before: { weight: 6.5, reps: 14 }, after: { weight: 6, reps: 10 } }] })
    expect(r.trophies.removed).toMatchObject([{ date: '2026-10-27', id: RAISE }])
    expect(r.trophies.added).toMatchObject([{ date: '2026-11-15', id: RAISE }])
    expect(doc.workouts[2].prs).toEqual([RAISE])
    const w = doc.workouts[1]
    expect(w.entries[0].sets[0]).toMatchObject({ w: 6, r: 10 })
    expect(w.entries[0].sets[1]).toEqual(DOC().workouts[1].entries[0].sets[1])
    expect(w.entries[0].topW).toBe(6)
    expect(w.vol).toBe(r.volume.after)
    expect(w.prs).toEqual([CURL])
    expect(w._ts).toBeGreaterThan(5)
    expect(doc.workouts[0]).toEqual(DOC().workouts[0])
    expect(doc).not.toHaveProperty('active')
  })

  test('dry_run and an unchanged value save nothing', async () => {
    expect(await call({ dry_run: true, sets: [{ exercise: RAISE, set_number: 1, weight: 6 }] })).toMatchObject({ saved: false, dry_run: true, revision: 7 })
    expect(await call({ sets: [{ exercise: RAISE, set_number: 1, weight: 6.5 }] })).toMatchObject({ saved: false, unchanged: true })
    expect(puts).toEqual([])
  })

  test('one bad set saves none of them', async () => {
    const r = await call({ sets: [
      { exercise: RAISE, set_number: 1, weight: 6 },
      { exercise: 'squat', set_number: 1, weight: 6 },
      { exercise: RAISE, set_number: 9, weight: 6 },
      { exercise: RAISE, set_number: 3, weight: 6 },
      { exercise: RAISE, set_number: 1, seconds: 30 },
      { exercise: RAISE, set_number: 1 },
    ] })
    expect(r.saved).toBe(false)
    expect(r.problems.map(p => p.field)).toEqual(['sets[1]', 'sets[2]', 'sets[3]', 'sets[4]', 'sets[5]'])
    expect((await updateWorkoutTool.handler({ workout_id: 'nope', sets: [{ exercise: RAISE, set_number: 1, weight: 6 }] }, { env, fetchImpl })).problems[0].field).toBe('workout_id')
    expect(puts).toEqual([])
  })
})
