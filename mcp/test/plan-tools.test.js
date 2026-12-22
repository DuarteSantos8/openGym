import assert from 'node:assert/strict'
import { test } from 'vitest'
import { convertBodyWeight, convertWeight } from '../../frontend/src/lib/units.js'
import { _seedStateForTests } from '../src/state.js'
import {
  assignWeekday, overrideDay, planView, readPlan, saveRoutineTool,
  upsertRoutine, _resetPlanWindow,
} from '../src/plan-tools.js'
import { setProfileTool } from '../src/record-tools.js'

function profile() {
  return { routines: [{ id: 'push', name: 'Push', ex: [] }], week: {}, dayPlan: {}, customEx: [] }
}

test('assign and clear a weekday', () => {
  const S = profile()
  const set = assignWeekday(S, 'monday', 'push')
  assert.equal(set.weekday, 1)
  assert.deepEqual(S.week[1], ['push'])
  assignWeekday(S, 1, 'rest')
  assert.equal(S.week[1], undefined)
})

test('override one date and clear it', () => {
  const S = profile()
  overrideDay(S, '2026-11-10', 'push')
  assert.equal(S.dayPlan['2026-11-10'], 'push')
  overrideDay(S, '2026-11-10', 'rest')
  assert.equal(S.dayPlan['2026-11-10'], 'rest')
  overrideDay(S, '2026-11-10', 'clear')
  assert.equal(S.dayPlan['2026-11-10'], undefined)
})

test('unknown routine is refused', () => {
  assert.throws(() => assignWeekday(profile(), 2, 'missing'), /no routine/)
})

test('save a routine from a library id', () => {
  const S = profile()
  const saved = upsertRoutine(S, {
    name: 'Lower',
    exercises: [{ exercise: '0032', sets: 3, reps: 5, weight: 100 }],
  })
  assert.equal(saved.saved, true)
  assert.equal(S.routines.at(-1).name, 'Lower')
  assert.equal(S.routines.at(-1).ex[0].reps, 5)
  assert.equal(S.routines.at(-1).ex[0].weight, 100)
  const again = upsertRoutine(S, {
    name: 'lower',
    exercises: [{ exercise: saved.exercises[0].id, sets: 4, reps: 3, weight: 110 }],
  })
  assert.equal(again.routine_id, saved.routine_id)
  assert.equal(S.routines.filter(r => r.name.toLowerCase() === 'lower').length, 1)
  assert.equal(S.routines.at(-1).ex[0].sets, 4)
})

test('an ambiguous exercise saves nothing', () => {
  const S = profile()
  const out = upsertRoutine(S, { name: 'X', exercises: [{ exercise: 'press' }] })
  assert.equal(out.saved, false)
  assert.ok(out.problems[0].candidates.length > 1)
  assert.equal(S.routines.length, 1)
})

test('an omitted cardio speed uses the mph profile default', () => {
  const S = { ...profile(), unit: 'lb' }
  const saved = upsertRoutine(S, {
    name: 'Walk',
    exercises: [{ exercise: '2259', mode: 'cardio', sets: 1, duration: 30 }],
  })
  assert.equal(saved.saved, true)
  assert.equal(S.routines.at(-1).ex[0].speed, 4.83)
})

test('a pyramid on a one-arm slot uses stride 2 unless side is explicitly false', () => {
  const S = profile()
  const inherited = upsertRoutine(S, {
    name: 'Row pyramid',
    exercises: [{ exercise: '0292', pyramid: [5, 7, 9] }],
  })
  assert.equal(inherited.saved, true)
  assert.deepEqual(S.routines.at(-1).ex[0].pyramid, [6, 8, 10])
  const off = upsertRoutine(S, {
    name: 'Row pyramid off',
    exercises: [{ exercise: '0292', pyramid: [5, 7, 9], side: false }],
  })
  assert.equal(off.saved, true)
  assert.deepEqual(S.routines.at(-1).ex[0].pyramid, [5, 7, 9])
  assert.equal(S.routines.at(-1).ex[0].side, undefined)
})

test('cardio minutes and speed are stored, not the 20 min / speed 8 default', () => {
  const S = profile()
  const saved = upsertRoutine(S, {
    name: 'Run',
    exercises: [{ exercise: '2259', mode: 'cardio', sets: 1, duration: 45, speed: 10, incline: 2 }],
  })
  assert.equal(saved.saved, true)
  assert.equal(saved.exercises[0].mode, 'cardio')
  assert.equal(saved.exercises[0].minutes, 45)
  assert.equal(saved.exercises[0].speed, 10)
  assert.equal(saved.exercises[0].incline, 2)
  const slot = S.routines.at(-1).ex[0]
  assert.equal(slot.mode, 'cardio')
  assert.equal(slot.min, 45)
  assert.equal(slot.speed, 10)
  assert.equal(slot.reps, undefined)
})

test('plan view names the weekday', () => {
  const S = profile()
  assignWeekday(S, 'friday', 'push')
  const view = planView(S)
  assert.equal(view.week.friday[0].name, 'Push')
})

test('an impossible calendar date is refused', () => {
  assert.throws(() => overrideDay(profile(), '2026-02-30', 'push'), /not a date the calendar has/)
})

test('side false clears the one-arm default', () => {
  const S = profile()
  const saved = upsertRoutine(S, {
    name: 'Row',
    exercises: [{ exercise: '0292', sets: 3, reps: 10, weight: 20, side: false }],
  })
  assert.equal(saved.saved, true)
  assert.equal(S.routines.at(-1).ex[0].side, undefined)
})

test('plan view reads a cardio slot that stored min and speed without a mode', () => {
  const S = profile()
  S.routines[0].ex = [{ id: '2259', sets: 1, min: 20, speed: 8 }]
  const view = planView(S)
  assert.equal(view.routines[0].exercises[0].mode, 'cardio')
  assert.equal(view.routines[0].exercises[0].minutes, 20)
})

test('override_day replaces a combined date pick', () => {
  const S = {
    routines: [{ id: 'push', name: 'Push', ex: [] }, { id: 'pull', name: 'Pull', ex: [] }],
    week: {}, dayPlan: { '2026-11-10': 'push' }, dayPlanIds: { '2026-11-10': ['push', 'pull'] }, customEx: [],
  }
  overrideDay(S, '2026-11-10', 'push')
  assert.equal(S.dayPlan['2026-11-10'], 'push')
  assert.equal(S.dayPlanIds, undefined)
  const view = planView({
    ...S,
    dayPlan: { '2026-11-10': 'push' },
    dayPlanIds: { '2026-11-10': ['push', 'pull'] },
  })
  assert.deepEqual(view.day_plan['2026-11-10'].routine_ids, ['push', 'pull'])
})

test('save_routine with a missing routine_id does not fall back to the name', () => {
  const S = profile()
  assert.throws(() => upsertRoutine(S, {
    name: 'Push',
    routine_id: 'gone',
    exercises: [{ exercise: '0032', sets: 3, reps: 5 }],
  }), /no routine/)
  assert.equal(S.routines.length, 1)
})

const TOKEN = 'tok.secret-value'
const ENV = { OPENGYM_URL: 'http://127.0.0.1:9', OPENGYM_TOKEN: TOKEN }
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body })

function stubFetch(state, { uid = 'u1', puts = [], onPut } = {}) {
  let doc = structuredClone(state)
  let rev = 7
  const fetchImpl = async (url, init = {}) => {
    const path = new URL(url).pathname
    if (path.endsWith('/api/me')) return json(200, { user: { id: uid, name: 'Matt' } })
    if (path.endsWith('/api/data') && (!init.method || init.method === 'GET')) return json(200, { state: doc, rev })
    if (path.endsWith('/api/data') && init.method === 'PUT') {
      const body = JSON.parse(init.body)
      puts.push(body)
      if (onPut) {
        const next = onPut(body, { doc, rev })
        if (next) {
          doc = next.state
          rev = next.rev
          return json(409, { error: 'conflict', rev, state: doc })
        }
      }
      doc = body.state
      rev++
      return json(200, { ok: true, rev })
    }
    return json(404, { error: 'not found' })
  }
  return { fetchImpl, puts, get doc() { return doc } }
}

test('a token for another profile is refused before a plan write', async () => {
  _resetPlanWindow()
  _seedStateForTests(profile())
  const stub = stubFetch(profile(), { uid: 'someone-else' })
  await assert.rejects(
    () => saveRoutineTool.handler({ name: 'Lower', exercises: [{ exercise: '0032', sets: 3, reps: 5 }] }, { env: ENV, fetchImpl: stub.fetchImpl }),
    err => err.code === 'EPROFILE',
  )
  assert.equal(stub.puts.length, 0)
})

test('read_plan refuses a token for another profile', async () => {
  _seedStateForTests(profile())
  const stub = stubFetch(profile(), { uid: 'someone-else' })
  await assert.rejects(
    () => readPlan.handler({}, { env: ENV, fetchImpl: stub.fetchImpl }),
    err => err.code === 'EPROFILE',
  )
})

test('a scoped token cannot use the paired-session plan tools', async () => {
  let called = 0
  const env = { OPENGYM_URL: 'http://127.0.0.1:9', OPENGYM_TOKEN: 'ogt_' + 'a'.repeat(43) }
  const fetchImpl = async () => { called++; throw new Error('scoped token must be refused before the api') }
  await assert.rejects(
    () => readPlan.handler({}, { env, fetchImpl }),
    err => err.code === 'ESCOPE',
  )
  await assert.rejects(
    () => saveRoutineTool.handler({ name: 'Lower', exercises: [{ exercise: '0032', sets: 3, reps: 5 }] }, { env, fetchImpl }),
    err => err.code === 'ESCOPE',
  )
  assert.equal(called, 0)
})

test('save_routine keeps the first-read unit across a kg to lb retry', async () => {
  _resetPlanWindow()
  const start = { unit: 'kg', routines: [], customEx: [], week: {}, dayPlan: {} }
  _seedStateForTests(start)
  let switched = false
  const stub = stubFetch(start, {
    uid: 'test-uid',
    onPut: (body, cur) => {
      if (switched) return null
      switched = true
      return { state: { ...cur.doc, unit: 'lb' }, rev: cur.rev + 1 }
    },
  })
  const saved = await saveRoutineTool.handler({
    name: 'Lower',
    exercises: [{ exercise: '0032', sets: 3, reps: 5, weight: 100 }],
  }, { env: ENV, fetchImpl: stub.fetchImpl })
  assert.equal(saved.saved, true)
  assert.equal(stub.puts.length, 2)
  assert.equal(stub.puts[1].state.routines[0].ex[0].weight, convertWeight(100, 'kg', 'lb'))
})

test('set_profile keeps the first-read target weight across a unit switch retry', async () => {
  _resetPlanWindow()
  const start = { unit: 'kg', targetW: 75, workouts: [], routines: [], bodyweight: [] }
  _seedStateForTests(start)
  let switched = false
  const stub = stubFetch(start, {
    uid: 'test-uid',
    onPut: (body, cur) => {
      if (switched) return null
      switched = true
      return { state: { ...cur.doc, unit: 'lb', targetW: convertWeight(75, 'kg', 'lb') }, rev: cur.rev + 1 }
    },
  })
  const saved = await setProfileTool.handler({ target_weight: 80 }, { env: ENV, fetchImpl: stub.fetchImpl })
  assert.deepEqual(saved.changed, ['target_weight'])
  assert.equal(stub.puts.at(-1).state.targetW, convertBodyWeight(80, 'kg', 'lb'))
})
