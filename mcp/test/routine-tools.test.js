import { describe, test, expect, beforeEach } from 'vitest'
import { z } from 'zod'
import { createRoutineTool, updateRoutineTool } from '../src/routine-tools.js'
import { _resetWriteWindow } from '../src/write-tools.js'
import { exOr } from '../../frontend/src/lib/exercises.ts'

describe('routine cardio target contract', () => {
  test('create and update accept minutes, speed and incline for cardio slots', () => {
    const exercise = { exercise: 'treadmill', minutes: 10, speed: 3.5, incline: 7 }
    expect(z.object(createRoutineTool.schema).parse({ name: 'Warm-up', exercises: [exercise], speed_unit: 'mph' })).toMatchObject({
      exercises: [exercise], speed_unit: 'mph'
    })
    expect(z.object(updateRoutineTool.schema).parse({ routine_id: 'r1', exercises: [exercise], speed_unit: 'kmh' })).toMatchObject({
      exercises: [exercise], speed_unit: 'kmh'
    })
    expect(z.object(createRoutineTool.schema).safeParse({ name: 'Warm-up', exercises: [{ exercise: 'treadmill', minutes: 10, speed: 0 }] }).success).toBe(false)
  })
})

test('published MCP tool descriptions expose the cardio fields to clients', async () => {
  const { buildServer } = await import('../src/server.js')
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js')
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js')
  const server = buildServer()
  const client = new Client({ name: 'routine-schema-test', version: '1' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  try {
    const tools = (await client.listTools()).tools
    for (const name of ['create_routine', 'update_routine']) {
      const tool = tools.find(item => item.name === name)
      const props = tool.inputSchema.properties
      expect(props.speed_unit).toBeDefined()
      expect(props.exercises.items.properties.minutes.description).toContain('whole')
      expect(props.exercises.items.properties.speed.description).toContain('Positive')
      expect(props.exercises.items.properties.incline.description).toContain('Distance-mode')
      expect(tool.description).toContain('numeric targets')
    }
    expect(tools.find(item => item.name === 'get_routine').description).toContain('minutes')
  } finally {
    await client.close()
    await server.close()
  }
})

describe('rep range, policy, supersets and bands in the routine schema (#1257, #1258, #1371)', () => {
  test('create and update accept them, and refuse what is not a rule', () => {
    const exercises = [
      { exercise: 'bench press', reps_min: 8, reps: 12, policy: 'double', superset: 'A' },
      { exercise: '0784', bands: ['Red'], superset: 'A' },
    ]
    expect(z.object(createRoutineTool.schema).parse({ name: 'Home', policy: 'triple', exercises })).toMatchObject({ policy: 'triple', exercises })
    expect(z.object(updateRoutineTool.schema).parse({ routine_id: 'r1', policy: 'default', exercises })).toMatchObject({ policy: 'default', exercises })
    expect(z.object(createRoutineTool.schema).safeParse({ name: 'X', exercises: [{ exercise: 'squat', policy: 'sometimes' }] }).success).toBe(false)
    expect(z.object(createRoutineTool.schema).safeParse({ name: 'X', policy: 'time', exercises: [{ exercise: 'squat' }] }).success).toBe(false)
  })
  test('update_routine with only a policy is a change', async () => {
    // No api configured: anything past the "nothing to change" guard fails on the missing token.
    await expect(updateRoutineTool.handler({ routine_id: 'r1', policy: 'double' }, { env: {} })).rejects.toThrow()
    expect(await updateRoutineTool.handler({ routine_id: 'r1' }, { env: {} })).toMatchObject({ saved: false })
  })
})

describe('custom exercises in create_routine and update_routine', () => {
  beforeEach(() => _resetWriteWindow())

  function stubFetch(doc) {
    const s = { doc: structuredClone(doc), rev: 1, puts: [] }
    const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
    const fetchImpl = async (url, opts = {}) => {
      const path = new URL(url).pathname
      if (path === '/api/me') return json(200, { user: { id: 'u1', name: 'Test' } })
      if (path === '/api/data' && (!opts.method || opts.method === 'GET')) return json(200, { state: s.doc, rev: s.rev })
      if (path === '/api/data' && opts.method === 'PUT') {
        const body = JSON.parse(opts.body)
        s.puts.push(body)
        s.doc = body.state
        s.rev++
        return json(200, { ok: true, rev: s.rev })
      }
      return json(404, { error: 'not found' })
    }
    return { s, env: { OPENGYM_URL: 'http://127.0.0.1:3000', OPENGYM_TOKEN: 'tok.secret' }, fetchImpl }
  }

  test('create_routine resolves custom cardio, hold, and bodyweight exercises from S.customEx', async () => {
    const { s, env, fetchImpl } = stubFetch({
      unit: 'kg',
      workouts: [],
      routines: [],
      customEx: [
        { id: 'c-run', n: 'Hill Sprint', custom: true, bp: 'cardio' },
        { id: 'c-hold', n: 'L-Sit Hold', custom: true, bp: 'waist', hd: true },
        { id: 'c-bw', n: 'Ring Dip', custom: true, bp: 'chest', eq: 'body weight' },
      ],
    })
    const res = await createRoutineTool.handler({
      name: 'Mixed Custom',
      exercises: [
        { exercise: 'c-run', minutes: 20, speed: 10 },
        { exercise: 'c-hold' },
        { exercise: 'c-bw', reps: 12 },
      ],
    }, { env, fetchImpl })

    expect(res.saved).toBe(true)
    const savedEx = s.puts[0].state.routines[0].ex
    expect(savedEx[0]).toMatchObject({ id: 'c-run', sets: 1, min: 20, speed: 10 })
    expect(savedEx[0].mode).toBeUndefined()
    expect(savedEx[1]).toMatchObject({ id: 'c-hold', mode: 'time', sets: 3, sec: 45 })
    expect(savedEx[2]).toMatchObject({ id: 'c-bw', mode: 'reps', reps: 12, bodyweight: true })
    expect(res.routine.exercises[0]).toMatchObject({ mode: 'cardio', min: 20, speed: 10 })
    expect(exOr('c-run').missing).toBe(true)
  })

  test('create_routine enforces the band weight guard for custom band exercises', async () => {
    const { s, env, fetchImpl } = stubFetch({
      unit: 'kg',
      workouts: [],
      routines: [],
      customEx: [{ id: 'c-band', n: 'Band Pull-Apart', custom: true, bp: 'back', eq: 'band' }],
    })
    const res = await createRoutineTool.handler({
      name: 'Bands',
      exercises: [{ exercise: 'c-band', weight: 15 }],
    }, { env, fetchImpl })

    expect(res.saved).toBe(false)
    expect(res.problems[0].field).toBe('exercises[0].weight')
    expect(res.problems[0].problem).toMatch(/bands/)
    expect(s.puts).toHaveLength(0)
    expect(exOr('c-band').missing).toBe(true)
  })

  test('update_routine indexes S.customEx for custom cardio, hold, and band checks', async () => {
    const { s, env, fetchImpl } = stubFetch({
      unit: 'kg',
      workouts: [],
      routines: [{ id: 'r1', name: 'Base', ex: [{ id: '0025', sets: 3, reps: 8, weight: 60 }] }],
      customEx: [
        { id: 'c-run', n: 'Hill Sprint', custom: true, bp: 'cardio' },
        { id: 'c-band', n: 'Band Row', custom: true, bp: 'back', eq: 'band' },
      ],
    })
    const bad = await updateRoutineTool.handler({
      routine_id: 'r1',
      add_exercises: [{ exercise: 'c-band', weight: 10 }],
    }, { env, fetchImpl })
    expect(bad.saved).toBe(false)
    expect(bad.problems[0].field).toBe('add_exercises[0].weight')
    expect(s.puts).toHaveLength(0)

    const ok = await updateRoutineTool.handler({
      routine_id: 'r1',
      add_exercises: [{ exercise: 'c-run', minutes: 15, speed: 9 }],
    }, { env, fetchImpl })
    expect(ok.saved).toBe(true)
    const added = s.puts[0].state.routines[0].ex[1]
    expect(added).toMatchObject({ id: 'c-run', sets: 1, min: 15, speed: 9 })
    expect(ok.routine.exercises[1]).toMatchObject({ mode: 'cardio', min: 15, speed: 9 })
    expect(exOr('c-run').missing).toBe(true)
  })
})

test('per side, bodyweight and increment are routine parameters, not ignored fields (#1614)', async () => {
  const { ignoredFields } = await import('../src/ignored-fields.js')
  const p = { name: 'A', exercises: [{ exercise: 'one arm dumbbell row', side: true, reps: 16, bodyweight: false, increment: 2.5 }] }
  expect(z.looseObject(createRoutineTool.schema).safeParse(p).success).toBe(true)
  expect(ignoredFields(createRoutineTool.schema, p)).toEqual([])
  expect(z.looseObject(createRoutineTool.schema).safeParse({ name: 'A', exercises: [{ exercise: 'x', increment: 0 }] }).success).toBe(false)
})

describe('folders through create_routine and update_routine (#1740)', () => {
  beforeEach(() => _resetWriteWindow())
  const stub = doc => {
    const s = { doc: structuredClone(doc), rev: 1, puts: [] }
    const json = (status, body) => ({ ok: status < 300, status, json: async () => body })
    const fetchImpl = async (url, opts = {}) => {
      const path = new URL(url).pathname
      if (path === '/api/me') return json(200, { user: { id: 'u1' } })
      if (opts.method === 'PUT') { const b = JSON.parse(opts.body); s.puts.push(b); s.doc = b.state; s.rev++; return json(200, { ok: true, rev: s.rev }) }
      return json(200, { state: s.doc, rev: s.rev })
    }
    return { s, env: { OPENGYM_URL: 'http://127.0.0.1:3000', OPENGYM_TOKEN: 'tok.secret' }, fetchImpl }
  }
  test('filed in an existing folder\'s spelling, then taken out as folder ""', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', workouts: [], routines: [{ id: 'r1', name: 'Pull', folder: 'ABF', ex: [{ id: '0025', sets: 3, reps: 8 }] }] })
    const made = await createRoutineTool.handler({ name: 'Push', folder: 'abf', exercises: [{ exercise: '0025' }] }, { env, fetchImpl })
    expect(made.saved).toBe(true)
    expect(made.routine.folder).toBe('ABF')
    const out = await updateRoutineTool.handler({ routine_id: 'r1', folder: '' }, { env, fetchImpl })
    expect(out.saved).toBe(true)
    expect(out.routine.folder).toBeNull()
    expect(s.doc.routines[0].folder).toBe('')
  })
})

test('warmups: a list of rows or auto / none in the schema (#1631)', async () => {
  const { ignoredFields } = await import('../src/ignored-fields.js')
  const s = z.looseObject(createRoutineTool.schema)
  const rows = [{ bar: true, reps: 10 }, { percent: 50, reps: 5 }, { weight: 60, reps: 3 }]
  expect(s.safeParse({ name: 'A', exercises: [{ exercise: 'squat', warmups: rows }] }).success).toBe(true)
  expect(s.safeParse({ name: 'A', exercises: [{ exercise: 'squat', warmups: 'auto' }] }).success).toBe(true)
  expect(s.safeParse({ name: 'A', exercises: [{ exercise: 'squat', warmups: 'sometimes' }] }).success).toBe(false)
  expect(s.safeParse({ name: 'A', exercises: [{ exercise: 'squat', warmups: [{ percent: 50, reps: 99 }] }] }).success).toBe(false)
  expect(ignoredFields(createRoutineTool.schema, { name: 'A', exercises: [{ exercise: 'squat', warmups: [{ percent: 50, reps: 5, tempo: 'slow' }] }] })).toEqual(['exercises[0].warmups[0].tempo'])
})

describe('training max, back-off, sets to failure and the routine note (#823-#825, #1742)', () => {
  beforeEach(() => _resetWriteWindow())
  const stub = doc => {
    const s = { doc: structuredClone(doc), rev: 1 }
    const json = (status, body) => ({ ok: status < 300, status, json: async () => body })
    const fetchImpl = async (url, opts = {}) => {
      const path = new URL(url).pathname
      if (path === '/api/me') return json(200, { user: { id: 'u1' } })
      if (opts.method === 'PUT') { s.doc = JSON.parse(opts.body).state; s.rev++; return json(200, { ok: true, rev: s.rev }) }
      return json(200, { state: s.doc, rev: s.rev })
    }
    return { s, env: { OPENGYM_URL: 'http://127.0.0.1:3000', OPENGYM_TOKEN: 'tok.secret' }, fetchImpl }
  }

  test('the routine policy takes no training-max rule, an exercise does', () => {
    const create = z.object(createRoutineTool.schema)
    expect(create.safeParse({ name: 'X', policy: 'wendler', exercises: [{ exercise: 'squat' }] }).success).toBe(false)
    expect(create.safeParse({ name: 'X', policy: 'accumulation', exercises: [{ exercise: 'squat' }] }).success).toBe(false)
    expect(create.safeParse({ name: 'X', exercises: [{ exercise: 'squat', policy: 'wendler', training_max: 140, training_max_increment: 5 }] }).success).toBe(true)
    expect(create.safeParse({ name: 'X', exercises: [{ exercise: 'squat', sets_to_failure: 'some' }] }).success).toBe(false)
    expect(create.safeParse({ name: 'X', exercises: [{ exercise: 'squat', sets_to_failure: [1, 3] }] }).success).toBe(true)
    expect(create.safeParse({ name: 'X', exercises: [{ exercise: 'squat', back_off_percent: 120 }] }).success).toBe(false)
  })

  test('none of the new fields is reported as ignored', async () => {
    const { ignoredFields } = await import('../src/ignored-fields.js')
    const ex = { exercise: 'squat', policy: 'accumulation', training_max: 100, training_max_increment: 5, accumulation_percent: 65, intensification_sets: 3, intensification_reps: 4, intensification_percent: 80, intensification_sessions: 4, back_off_percent: 90, back_off_reps: 8, sets_to_failure: 'all' }
    expect(ignoredFields(createRoutineTool.schema, { name: 'X', note: 'Hi', exercises: [ex] })).toEqual([])
  })

  test('saved through create_routine and read back by get_routine under the same names', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', workouts: [], routines: [] })
    const out = await createRoutineTool.handler({ name: 'Strength', note: 'Rest 3 min on the big lifts.', exercises: [
      { exercise: 'squat', policy: 'wendler', training_max: 140, training_max_increment: 5 },
      { exercise: 'bench press', policy: 'accumulation', reps_min: 6, reps: 10, training_max: 90, intensification_sets: 4 },
      { exercise: 'deadlift', sets: 4, reps: 5, back_off_percent: 85, back_off_reps: 8, sets_to_failure: [4] },
    ] }, { env, fetchImpl })
    expect(out.saved).toBe(true)
    expect(out.routine.note).toBe('Rest 3 min on the big lifts.')
    const [sq, bp, dl] = out.routine.exercises
    expect(sq).toMatchObject({ policy: 'wendler', training_max: 140, training_max_increment: 5 })
    expect(bp).toMatchObject({ policy: 'accumulation', training_max: 90, accumulation_percent: 65, intensification_sets: 4, intensification_reps: 4, intensification_percent: 80, intensification_sessions: 4 })
    expect(dl).toMatchObject({ back_off: true, back_off_percent: 85, back_off_reps: 8, sets_to_failure: [4] })
    expect(sq.sets_to_failure).toBeUndefined()
    expect(s.doc.routines[0].ex[0]).toMatchObject({ prog: 'wendler', tm: 140, tmU: 'kg', tmInc: 5 })
    expect(s.doc.routines[0].ex[2]).toMatchObject({ backoff: true, backoffPct: 85, backoffReps: 8, failureSets: [4] })
  })

  test('update_routine with only a note is a change, and note "" clears it by value', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', workouts: [], routines: [{ id: 'r1', name: 'Pull', note: 'Old', ex: [{ id: '0025', sets: 3, reps: 8 }] }] })
    const out = await updateRoutineTool.handler({ routine_id: 'r1', note: '' }, { env, fetchImpl })
    expect(out.saved).toBe(true)
    expect(out.routine.note).toBeNull()
    expect(s.doc.routines[0].note).toBe('')
  })

  test('backups are accepted by schema, not ignored, and round-trip through create, update and get_routine', async () => {
    const { ignoredFields } = await import('../src/ignored-fields.js')
    const p = { name: 'Push', exercises: [{ exercise: '0025', backups: ['0289', '0047'] }] }
    expect(z.looseObject(createRoutineTool.schema).safeParse(p).success).toBe(true)
    expect(ignoredFields(createRoutineTool.schema, p)).toEqual([])
    expect(z.object(createRoutineTool.schema).safeParse({ name: 'Push', exercises: [{ exercise: '0025', backups: ['1', '2', '3', '4', '5', '6'] }] }).success).toBe(false)

    const { s, env, fetchImpl } = stub({ unit: 'kg', workouts: [], routines: [] })
    const made = await createRoutineTool.handler(p, { env, fetchImpl })
    expect(made.saved).toBe(true)
    expect(made.routine.exercises[0].backups).toEqual([
      { id: '0289', name: expect.stringContaining('dumbbell') },
      { id: '0047', name: expect.stringContaining('incline') },
    ])
    expect(s.doc.routines[0].ex[0].subs).toEqual(['0289', '0047'])

    // Omitting backups on update keeps them
    const kept = await updateRoutineTool.handler({ routine_id: made.routine.id, exercises: [{ exercise: '0025', sets: 4 }] }, { env, fetchImpl })
    expect(kept.saved).toBe(true)
    expect(kept.routine.exercises[0].backups).toHaveLength(2)

    // Forwarding {id, name} objects straight from get_routine also passes schema and ignoredFields
    const roundTrip = { routine_id: made.routine.id, exercises: [{ exercise: '0025', sets: 5, backups: made.routine.exercises[0].backups }] }
    expect(z.looseObject(updateRoutineTool.schema).safeParse(roundTrip).success).toBe(true)
    expect(ignoredFields(updateRoutineTool.schema, roundTrip)).toEqual([])
    const echoed = await updateRoutineTool.handler(roundTrip, { env, fetchImpl })
    expect(echoed.saved).toBe(true)
    expect(echoed.routine.exercises[0].backups).toEqual(made.routine.exercises[0].backups)

    // Passing [] clears them by value
    const cleared = await updateRoutineTool.handler({ routine_id: made.routine.id, exercises: [{ exercise: '0025', backups: [] }] }, { env, fetchImpl })
    expect(cleared.saved).toBe(true)
    expect(cleared.routine.exercises[0].backups).toBeUndefined()
    expect(s.doc.routines[0].ex[0].subs).toEqual([])
  })
})
