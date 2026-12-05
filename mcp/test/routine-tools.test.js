import { describe, test, expect } from 'vitest'
import { z } from 'zod'
import { createRoutineTool, updateRoutineTool } from '../src/routine-tools.js'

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

describe('routine note in the routine schema', () => {
  test('create and update accept it, and refuse one past the limit', () => {
    const exercises = [{ exercise: 'squat' }]
    expect(z.object(createRoutineTool.schema).parse({ name: 'X', note: 'Max 75 min.', exercises })).toMatchObject({ note: 'Max 75 min.' })
    expect(z.object(updateRoutineTool.schema).parse({ routine_id: 'r1', note: '' })).toMatchObject({ note: '' })
    expect(z.object(createRoutineTool.schema).safeParse({ name: 'X', note: 'x'.repeat(1001), exercises }).success).toBe(false)
  })
  test('update_routine with only a note is a change', async () => {
    await expect(updateRoutineTool.handler({ routine_id: 'r1', note: 'hi' }, { env: {} })).rejects.toThrow()
  })
})

describe('update_routine stamps its write like the app', () => {
  test('clearing a note sends stamped: true and a stamp for the removed field', async () => {
    const doc = { unit: 'kg', routines: [{ id: 'r1', name: 'Push', note: 'Max 75 min.', ex: [{ id: '0025', sets: 3, reps: 5, mode: 'reps' }], _ts: 1000 }], _ts: 1000, _wid: 'w1' }
    let put
    const fetchImpl = async (url, opts) => {
      const json = body => ({ status: 200, ok: true, json: async () => body })
      if (url.endsWith('/api/me') || url.includes('/me')) return json({ user: { id: 'u1' } })
      if (opts.method === 'PUT') { put = JSON.parse(opts.body); return json({ rev: 2 }) }
      return json({ state: doc, rev: 1 })
    }
    const r = await updateRoutineTool.handler({ routine_id: 'r1', note: '' }, { env: { OPENGYM_URL: 'http://127.0.0.1:1', OPENGYM_TOKEN: 'tok.secret' }, fetchImpl })
    expect(r.saved).toBe(true)
    expect(put.stamped).toBe(true)
    expect(put.state.routines[0].note).toBeUndefined()
    expect(put.state.routines[0]._f.note).toBeGreaterThan(1000)
  })
  test('scoped token omits stamped and top-level deleted/edited while keeping _f.note', async () => {
    const doc = { unit: 'kg', routines: [{ id: 'r1', name: 'Push', note: 'Max 75 min.', ex: [{ id: '0025', sets: 3, reps: 5, mode: 'reps' }], _ts: 1000 }], deleted: { routines: {} }, edited: { unit: 1000 }, _ts: 1000, _wid: 'w1' }
    let put
    const fetchImpl = async (url, opts) => {
      const json = body => ({ status: 200, ok: true, json: async () => body })
      if (url.includes('/me')) return json({ user: { id: 'u1' } })
      if (opts.method === 'PUT') { put = JSON.parse(opts.body); return json({ rev: 2 }) }
      return json({ state: doc, rev: 1 })
    }
    const r = await updateRoutineTool.handler({ routine_id: 'r1', note: '' }, { env: { OPENGYM_URL: 'http://127.0.0.1:1', OPENGYM_TOKEN: 'ogt_' + 'a'.repeat(43) }, fetchImpl })
    expect(r.saved).toBe(true)
    expect(put.stamped).toBeUndefined()
    expect(put.state.deleted).toBeUndefined()
    expect(put.state.edited).toBeUndefined()
    expect(put.state.routines[0].note).toBeUndefined()
    expect(put.state.routines[0]._f.note).toBeGreaterThan(1000)
  })
})
