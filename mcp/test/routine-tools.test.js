import { describe, test, expect, beforeEach, afterEach } from 'vitest'
import http from 'node:http'
import { z } from 'zod'
import { createRoutineTool, updateRoutineTool, updateRoutineSlotBackupsTool } from '../src/routine-tools.js'
import { toolAllowed, TOOL_NEEDS, buildServer } from '../src/server.js'
import { _resetWriteWindow } from '../src/write-tools.js'

// The write tools save through the api. This stand-in answers the routes the tools call and
// records each PUT. Each test reads the saved document from `api.doc`.
const TOKEN = 'tok.routine-plan'
let api

const PLAN_DOC = () => ({
  unit: 'kg',
  routines: [{
    id: 'r1',
    name: 'Push',
    ex: [
      { id: '0025', sets: 5, reps: 5, restSec: 120, mode: 'reps', note: 'bench note', prog: 'linear' },
      { id: '0043', sets: 3, reps: 8, restSec: 90, mode: 'reps' },
    ],
  }],
  customEx: [],
  exWeights: {},
  _wid: 'w-plan',
  _ts: 1,
})

function stubApi(doc, rev = 7) {
  const s = { doc: structuredClone(doc), rev, puts: [], server: null, env: null }
  const server = http.createServer(async (req, res) => {
    const send = (code, body) => {
      res.writeHead(code, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (req.url === '/api/me') return send(200, { user: { id: 'u-routine', name: 'Routine user' } })
    if (req.url === '/api/data' && req.method === 'GET') return send(200, { state: s.doc, rev: s.rev })
    if (req.url === '/api/data' && req.method === 'PUT') {
      let raw = ''
      for await (const c of req) raw += c
      const body = JSON.parse(raw)
      s.puts.push(body)
      if (body.baseRev !== s.rev) return send(409, { error: 'conflict', rev: s.rev, state: s.doc })
      s.doc = body.state
      s.rev++
      return send(200, { ok: true, rev: s.rev })
    }
    send(404, { error: 'not found' })
  })
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
    s.server = server
    s.env = { OPENGYM_URL: `http://127.0.0.1:${server.address().port}`, OPENGYM_TOKEN: TOKEN }
    resolve(s)
  }))
}

async function fresh(doc = PLAN_DOC()) {
  api?.server.close()
  api = await stubApi(doc)
  return api
}

afterEach(() => {
  api?.server.close()
  api = null
})
beforeEach(() => _resetWriteWindow())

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

describe('backups in the routine schema and handlers', () => {
  test('the schema accepts string backups, object overrides and a clear list', () => {
    const parsed = z.object(createRoutineTool.schema).parse({
      name: 'Push',
      exercises: [{
        exercise: 'bench press',
        backups: ['squat', '0043', { exercise: 'plank', sets: 4, seconds: 45 }],
      }],
    })
    expect(parsed.exercises[0].backups).toEqual(['squat', '0043', { exercise: 'plank', sets: 4, seconds: 45 }])
    const updated = z.object(updateRoutineTool.schema).parse({
      routine_id: 'r1',
      exercises: [{ exercise: 'bench press', backups: [] }],
    })
    expect(updated.exercises[0].backups).toEqual([])
    expect(z.object(createRoutineTool.schema).safeParse({
      name: 'Push',
      exercises: [{ exercise: 'bench press', backups: [{ exercise: 5 }] }],
    }).success).toBe(false)
  })

  test('create_routine previews string backups and saves them', async () => {
    await fresh()
    const params = {
      name: 'Push with backups',
      exercises: [{ exercise: 'bench press', sets: 4, reps: 6, backups: ['squat'] }],
    }
    const dry = await createRoutineTool.handler({ ...params, dry_run: true }, { env: api.env })
    expect(dry).toMatchObject({ saved: false, dry_run: true })
    expect(dry.would_save.routine.name).toBe('Push with backups')
    expect(api.puts).toHaveLength(0)

    const r = await createRoutineTool.handler(params, { env: api.env })
    expect(r.saved).toBe(true)
    const saved = api.doc.routines.find(x => x.name === 'Push with backups')
    expect(saved.ex[0].subs).toEqual(['0043'])
    expect(saved.ex[0].subCfg).toBeUndefined()
  })

  test('create_routine saves a backup with its own plan', async () => {
    await fresh()
    const r = await createRoutineTool.handler({
      name: 'Push with a backup plan',
      exercises: [{
        exercise: 'bench press',
        sets: 4,
        backups: [{ exercise: 'squat', sets: 5, reps: 5, weight: 100, rest_sec: 120 }],
      }],
    }, { env: api.env })
    expect(r.saved).toBe(true)
    const slot = api.doc.routines.find(x => x.name === 'Push with a backup plan').ex[0]
    expect(slot.subs).toEqual(['0043'])
    expect(slot.subCfg['0043']).toMatchObject({ sets: 5, reps: 5, weight: 100, restSec: 120, mode: 'reps' })
  })

  test('update_routine keeps backups when the exercise leaves the field out', async () => {
    const doc = PLAN_DOC()
    doc.routines[0].ex[0].subs = ['0043', '0463']
    doc.routines[0].ex[0].subCfg = { '0043': { sets: 5, reps: 5, weight: 90, mode: 'reps' } }
    await fresh(doc)
    const r = await updateRoutineTool.handler({
      routine_id: 'r1',
      exercises: [{ exercise: '0025', sets: 4 }, { exercise: '0043' }],
    }, { env: api.env })
    expect(r.saved).toBe(true)
    const slot = api.doc.routines[0].ex[0]
    expect(slot.subs).toEqual(['0043', '0463'])
    expect(slot.subCfg).toEqual({ '0043': { sets: 5, reps: 5, weight: 90, mode: 'reps' } })
  })

  test('update_routine clears backups with an empty list', async () => {
    const doc = PLAN_DOC()
    doc.routines[0].ex[0].subs = ['0043']
    doc.routines[0].ex[0].subCfg = { '0043': { sets: 5, reps: 5, mode: 'reps' } }
    await fresh(doc)
    const r = await updateRoutineTool.handler({
      routine_id: 'r1',
      exercises: [{ exercise: '0025', backups: [] }, { exercise: '0043' }],
    }, { env: api.env })
    expect(r.saved).toBe(true)
    const slot = api.doc.routines[0].ex[0]
    expect(slot.subs).toBeUndefined()
    expect(slot.subCfg).toBeUndefined()
  })

  test('update_routine sets a backup plan', async () => {
    await fresh()
    const r = await updateRoutineTool.handler({
      routine_id: 'r1',
      exercises: [
        { exercise: '0025', backups: [{ exercise: 'squat', sets: 5, reps: 5, weight: 100, rest_sec: 120 }] },
        { exercise: '0043' },
      ],
    }, { env: api.env })
    expect(r.saved).toBe(true)
    const slot = api.doc.routines[0].ex[0]
    expect(slot.subs).toEqual(['0043'])
    expect(slot.subCfg['0043']).toMatchObject({ sets: 5, reps: 5, weight: 100, restSec: 120, mode: 'reps' })
  })

  test('update_routine returns a problem for an unknown backup and writes nothing', async () => {
    await fresh()
    const r = await updateRoutineTool.handler({
      routine_id: 'r1',
      exercises: [
        { exercise: '0025', backups: ['ez barbell spider curl'] },
        { exercise: '0043' },
      ],
    }, { env: api.env })
    expect(r.saved).toBe(false)
    expect(r.problems[0].candidates.length).toBeGreaterThan(1)
    expect(api.puts).toHaveLength(0)
  })

  test('update_routine returns a conflict on a stale expected_revision', async () => {
    await fresh()
    const r = await updateRoutineTool.handler({
      routine_id: 'r1',
      exercises: [{ exercise: '0025', backups: ['0043'] }, { exercise: '0043' }],
      expected_revision: 1,
    }, { env: api.env })
    expect(r).toMatchObject({ saved: false, conflict: true, revision: 7 })
    expect(api.puts).toHaveLength(0)
  })
})

describe('update_routine_slot_backups', () => {
  const call = params => updateRoutineSlotBackupsTool.handler(params, { env: api.env })

  // Three slots show a removed slot and a shift in the list.
  const threeSlotDoc = () => {
    const doc = PLAN_DOC()
    doc.routines[0].ex = [
      { id: '0025', sets: 5, reps: 5, mode: 'reps' },
      { id: '0043', sets: 3, reps: 8, mode: 'reps' },
      { id: '0294', sets: 3, reps: 10, mode: 'reps' },
    ]
    return doc
  }

  // Start the api on startDoc. The first PUT answers 409 with conflictDoc at conflictRev.
  // Later PUT requests succeed. This simulates a concurrent save from another device.
  const freshConflict = (conflictDoc, conflictRev = 8, startDoc = threeSlotDoc()) => {
    api?.server.close()
    const s = { doc: structuredClone(startDoc), rev: 7, puts: [], server: null, env: null, strike: true }
    const server = http.createServer(async (req, res) => {
      const send = (code, body) => {
        res.writeHead(code, { 'content-type': 'application/json' })
        res.end(JSON.stringify(body))
      }
      if (req.url === '/api/me') return send(200, { user: { id: 'u-routine', name: 'Routine user' } })
      if (req.url === '/api/data' && req.method === 'GET') return send(200, { state: s.doc, rev: s.rev })
      if (req.url === '/api/data' && req.method === 'PUT') {
        let raw = ''
        for await (const c of req) raw += c
        const body = JSON.parse(raw)
        s.puts.push(body)
        if (s.strike) {
          s.strike = false
          s.doc = structuredClone(conflictDoc)
          s.rev = conflictRev
          return send(409, { error: 'conflict', rev: s.rev, state: s.doc })
        }
        if (body.baseRev !== s.rev) return send(409, { error: 'conflict', rev: s.rev, state: s.doc })
        s.doc = body.state
        s.rev++
        return send(200, { ok: true, rev: s.rev })
      }
      send(404, { error: 'not found' })
    })
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
      s.server = server
      s.env = { OPENGYM_URL: `http://127.0.0.1:${server.address().port}`, OPENGYM_TOKEN: TOKEN }
      api = s
      resolve(s)
    }))
  }

  // A routine with one slot on the custom exercise c1 ("My row").
  const rowDoc = customEx => ({
    ...PLAN_DOC(),
    routines: [{ id: 'r1', name: 'Pull', ex: [{ id: 'c1', sets: 3, reps: 10, mode: 'reps' }] }],
    customEx,
  })

  test('adds a backup to one slot by name, keeps its fields and leaves the other slot as it was', async () => {
    await fresh()
    const before = structuredClone(api.doc.routines[0].ex[0])
    const r = await call({ routine_id: 'r1', exercise: 'squat', backups: ['0294'] })
    expect(r.saved).toBe(true)
    expect(api.doc.routines[0].ex[1]).toMatchObject({
      id: '0043',
      sets: 3,
      reps: 8,
      restSec: 90,
      mode: 'reps',
      subs: ['0294'],
    })
    expect(api.doc.routines[0].ex[0]).toEqual(before)
  })

  test('finds the slot by 1-based position and by numeric exercise', async () => {
    await fresh()
    let r = await call({ routine_id: 'r1', position: 2, backups: ['0294'] })
    expect(r.saved).toBe(true)
    expect(api.doc.routines[0].ex[1].subs).toEqual(['0294'])

    await fresh()
    r = await call({ routine_id: 'r1', exercise: 1, backups: ['0294'] })
    expect(r.saved).toBe(true)
    expect(api.doc.routines[0].ex[0].subs).toEqual(['0294'])
  })

  test('replaces the backup list on one slot', async () => {
    const doc = PLAN_DOC()
    doc.routines[0].ex[0].subs = ['0294']
    doc.routines[0].ex[0].subCfg = { '0294': { sets: 3, reps: 12, mode: 'reps' } }
    await fresh(doc)
    const r = await call({
      routine_id: 'r1',
      position: 1,
      backups: [{ exercise: 'plank', sets: 3, seconds: 45 }],
    })
    expect(r.saved).toBe(true)
    const slot = api.doc.routines[0].ex[0]
    expect(slot.subs).toEqual(['0463'])
    expect(slot.subCfg['0463']).toMatchObject({ sets: 3, sec: 45, mode: 'time' })
    expect(slot.subCfg['0294']).toBeUndefined()
  })

  test('clears the list on one slot with an empty list', async () => {
    const doc = PLAN_DOC()
    doc.routines[0].ex[1].subs = ['0294']
    doc.routines[0].ex[1].subCfg = { '0294': { sets: 3, reps: 12, mode: 'reps' } }
    await fresh(doc)
    const r = await call({ routine_id: 'r1', position: 2, backups: [] })
    expect(r.saved).toBe(true)
    const slot = api.doc.routines[0].ex[1]
    expect(slot.subs).toBeUndefined()
    expect(slot.subCfg).toBeUndefined()
  })

  test('returns a problem for a position outside the routine and writes nothing', async () => {
    await fresh()
    const r = await call({ routine_id: 'r1', position: 3, backups: ['0294'] })
    expect(r.saved).toBe(false)
    expect(r.problems.length).toBeGreaterThan(0)
    expect(api.puts).toHaveLength(0)
  })

  test('returns a problem for an unknown routine and writes nothing', async () => {
    await fresh()
    const r = await call({ routine_id: 'nope', position: 1, backups: ['0294'] })
    expect(r.saved).toBe(false)
    expect(r.problems[0].field).toBe('routine_id')
    expect(api.puts).toHaveLength(0)
  })

  test('returns the candidate positions when the exercise repeats in the routine', async () => {
    const doc = PLAN_DOC()
    doc.routines[0].ex = [
      { id: '0025', sets: 5, reps: 5, mode: 'reps' },
      { id: '0025', sets: 3, reps: 8, mode: 'reps' },
    ]
    await fresh(doc)
    const r = await call({ routine_id: 'r1', exercise: '0025', backups: ['0294'] })
    expect(r.saved).toBe(false)
    expect(r.problems[0].candidates).toEqual([1, 2])
    expect(api.puts).toHaveLength(0)
  })

  test('returns a problem when position and exercise name different slots', async () => {
    await fresh()
    const r = await call({ routine_id: 'r1', position: 1, exercise: '0043', backups: ['0294'] })
    expect(r.saved).toBe(false)
    expect(r.problems.length).toBeGreaterThan(0)
    expect(api.puts).toHaveLength(0)
  })

  test('dry_run returns would_save and writes nothing', async () => {
    await fresh()
    const r = await call({ routine_id: 'r1', position: 1, backups: ['0294'], dry_run: true })
    expect(r).toMatchObject({ saved: false, dry_run: true })
    expect(r.would_save.routine.id).toBe('r1')
    expect(api.puts).toHaveLength(0)
  })

  test('returns a conflict on a stale expected_revision and writes nothing', async () => {
    await fresh()
    const r = await call({ routine_id: 'r1', position: 1, backups: ['0294'], expected_revision: 1 })
    expect(r).toMatchObject({ saved: false, conflict: true, revision: 7 })
    expect(api.puts).toHaveLength(0)
  })

  test('a name that moves to another exercise between the read and the write returns a conflict and writes once', async () => {
    const c1 = { id: 'c1', n: 'My row', bp: 'back' }
    await freshConflict(
      rowDoc([{ ...c1, n: 'My row old' }, { id: 'c2', n: 'My row', bp: 'back' }]),
      8,
      rowDoc([c1]),
    )
    const r = await call({ routine_id: 'r1', exercise: 'My row', backups: ['0294'] })
    expect(r).toMatchObject({ saved: false, conflict: true })
    expect(api.puts).toHaveLength(1)
  })

  test('a name that moves from one custom exercise to another returns a conflict and writes once', async () => {
    const c1 = { id: 'c1', n: 'My row', bp: 'back' }
    const c2 = { id: 'c2', n: 'Other row', bp: 'back' }
    const startDoc = {
      ...PLAN_DOC(),
      routines: [{
        id: 'r1',
        name: 'Pull',
        ex: [
          { id: 'c1', sets: 3, reps: 10, mode: 'reps' },
          { id: 'c2', sets: 3, reps: 10, mode: 'reps' },
        ],
      }],
      customEx: [c1, c2],
    }
    await freshConflict({
      ...startDoc,
      customEx: [{ ...c1, n: 'Old row' }, { ...c2, n: 'My row' }],
    }, 8, startDoc)
    const r = await call({ routine_id: 'r1', exercise: 'My row', backups: ['0294'] })
    expect(r).toMatchObject({ saved: false, conflict: true })
    expect(api.puts).toHaveLength(1)
  })

  test('a name that no longer resolves after a concurrent delete returns a conflict and writes once', async () => {
    // Another device deletes the custom exercise c1. The name "My row" no longer resolves.
    const c1 = { id: 'c1', n: 'My row', bp: 'back' }
    await freshConflict(rowDoc([]), 8, rowDoc([c1]))
    const r = await call({ routine_id: 'r1', exercise: 'My row', backups: ['0294'] })
    expect(r).toMatchObject({ saved: false, conflict: true })
    expect(api.puts).toHaveLength(1)
  })

  test('a name that stays on the same exercise retries after a conflict and updates its backups', async () => {
    const c1 = { id: 'c1', n: 'My row', bp: 'back' }
    await freshConflict(rowDoc([c1]), 8, rowDoc([c1]))
    const r = await call({ routine_id: 'r1', exercise: 'My row', backups: ['0294'] })
    expect(r.saved).toBe(true)
    expect(api.puts).toHaveLength(2)
    expect(api.doc.routines[0].ex[0].subs).toEqual(['0294'])
  })

  test('a scoped token needs plans:apply', () => {
    expect(TOOL_NEEDS.update_routine_slot_backups).toEqual(['plans', 'apply'])
    expect(toolAllowed('update_routine_slot_backups', { plans: 'apply' })).toBe(true)
    expect(toolAllowed('update_routine_slot_backups', { plans: 'view' })).toBe(false)
  })

  test('the server marks the tool as a write in listTools', async () => {
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js')
    const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js')
    const server = buildServer()
    const client = new Client({ name: 'routine-slot-test', version: '1' })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
    try {
      const tool = (await client.listTools()).tools.find(item => item.name === 'update_routine_slot_backups')
      expect(tool).toBeTruthy()
      expect(tool.annotations.readOnlyHint).toBe(false)
    } finally {
      await client.close()
      await server.close()
    }
  })

  test('returns a problem for an unknown backup and writes nothing', async () => {
    await fresh()
    const r = await call({ routine_id: 'r1', position: 1, backups: ['ez barbell spider curl'] })
    expect(r.saved).toBe(false)
    expect(r.problems[0].candidates.length).toBeGreaterThan(1)
    expect(api.puts).toHaveLength(0)
  })

  test('returns a problem when no slot in the routine holds the exercise', async () => {
    const doc = PLAN_DOC()
    doc.routines[0].ex = [{ id: '0025', sets: 5, reps: 5, mode: 'reps' }]
    await fresh(doc)
    const r = await call({ routine_id: 'r1', exercise: '0043', backups: ['0294'] })
    expect(r.saved).toBe(false)
    expect(r.problems.length).toBeGreaterThan(0)
    expect(api.puts).toHaveLength(0)
  })

  test('returns a problem when neither exercise nor position is given', async () => {
    await fresh()
    const r = await call({ routine_id: 'r1', backups: ['0294'] })
    expect(r.saved).toBe(false)
    expect(r.problems.length).toBeGreaterThan(0)
    expect(api.puts).toHaveLength(0)
  })

  test('a backup plan converts its weight by unit and its speed by speed_unit', async () => {
    await fresh()
    const params = z.object(updateRoutineSlotBackupsTool.schema).parse({
      routine_id: 'r1',
      position: 1,
      unit: 'lb',
      speed_unit: 'mph',
      backups: [
        { exercise: 'squat', sets: 4, reps: 5, weight: 225, rest_sec: 90 },
        { exercise: 'treadmill', sets: 1, minutes: 10, speed: 3.5 },
      ],
    })
    const r = await call(params)
    expect(r.saved).toBe(true)
    const slot = api.doc.routines[0].ex[0]
    expect(slot.subs).toEqual(['0043', '3666'])
    expect(slot.subCfg['0043']).toMatchObject({ sets: 4, reps: 5, weight: 102.1, restSec: 90, mode: 'reps' })
    expect(slot.subCfg['3666']).toMatchObject({ sets: 1, min: 10, speed: 5.63 })
  })

  test('returns candidates for an unknown or ambiguous exercise name', async () => {
    await fresh()
    const r = await call({ routine_id: 'r1', exercise: 'ez barbell spider curl', backups: ['0294'] })
    expect(r.saved).toBe(false)
    expect(r.problems[0].candidates.length).toBeGreaterThan(1)
    expect(api.puts).toHaveLength(0)
  })

  test('the schema accepts an id or a position, and refuses bad input', () => {
    const schema = z.object(updateRoutineSlotBackupsTool.schema)
    expect(schema.parse({ routine_id: 'r1', exercise: 'squat', backups: ['0294'], unit: 'lb', speed_unit: 'mph' }))
      .toMatchObject({ exercise: 'squat', unit: 'lb', speed_unit: 'mph' })
    expect(schema.parse({ routine_id: 'r1', exercise: 2, position: 2, backups: [] }).exercise).toBe(2)
    expect(schema.safeParse({ routine_id: 'r1', position: 0, backups: ['0294'] }).success).toBe(false)
    expect(schema.safeParse({ routine_id: 'r1', position: 1, backups: ['0294'], unit: 'stone' }).success).toBe(false)
    expect(schema.safeParse({ routine_id: 'r1', exercise: 1.5, backups: ['0294'] }).success).toBe(false)
    expect(schema.safeParse({ routine_id: 'r1', position: 1, backups: [{ exercise: 5 }] }).success).toBe(false)
  })

  test('custom cardio backups save cardio mode and read back as cardio', async () => {
    const doc = PLAN_DOC()
    doc.customEx = [{ id: 'cwalk', n: 'Custom Walk', bp: 'cardio' }]
    await fresh(doc)
    const made = await createRoutineTool.handler({
      name: 'Custom cardio backup',
      exercises: [{ exercise: 'bench press', backups: [{ exercise: 'cwalk', minutes: 10, speed: 5 }] }],
    }, { env: api.env })
    expect(made.saved).toBe(true)
    const created = api.doc.routines.find(x => x.name === 'Custom cardio backup')
    expect(created.ex[0].subCfg.cwalk.mode).toBe('cardio')
    expect(made.routine.exercises[0].backups.find(b => b.id === 'cwalk').mode).toBe('cardio')

    await fresh(doc)
    const r = await call({ routine_id: 'r1', position: 1, backups: [{ exercise: 'cwalk', minutes: 10, speed: 5 }] })
    expect(r.saved).toBe(true)
    expect(api.doc.routines[0].ex[0].subCfg.cwalk.mode).toBe('cardio')
    expect(r.routine.exercises[0].backups.find(b => b.id === 'cwalk').mode).toBe('cardio')
  })

  test('returns a conflict when a removed slot moves a positional target', async () => {
    // The first device sees [A, B, C]. Another device removes A before the first PUT lands.
    const original = threeSlotDoc()
    const shifted = threeSlotDoc()
    shifted.routines[0].ex = [original.routines[0].ex[1], original.routines[0].ex[2]]
    await freshConflict(shifted)
    const r = await call({ routine_id: 'r1', position: 2, backups: ['0463'] })
    expect(r).toMatchObject({ saved: false, conflict: true })
    expect(r.revision).toBe(8)
    expect(api.puts).toHaveLength(1)
  })

  test('returns a conflict when a removed slot moves a numeric exercise target', async () => {
    // Exercise 2 is B before the removal and C after the removal.
    const original = threeSlotDoc()
    const shifted = threeSlotDoc()
    shifted.routines[0].ex = [original.routines[0].ex[1], original.routines[0].ex[2]]
    await freshConflict(shifted)
    const r = await call({ routine_id: 'r1', exercise: 2, backups: ['0463'] })
    expect(r).toMatchObject({ saved: false, conflict: true })
    expect(r.revision).toBe(8)
    expect(api.puts).toHaveLength(1)
  })

  test('returns a conflict when another device swaps the slot order', async () => {
    // The first device sees [A, B, C]. Another device swaps the first two slots to [B, A, C].
    const original = threeSlotDoc()
    const swapped = threeSlotDoc()
    swapped.routines[0].ex = [original.routines[0].ex[1], original.routines[0].ex[0], original.routines[0].ex[2]]
    await freshConflict(swapped)
    const r = await call({ routine_id: 'r1', position: 2, backups: ['0463'] })
    expect(r).toMatchObject({ saved: false, conflict: true })
    expect(api.puts).toHaveLength(1)
  })

  test('retries a positional target when the slot ids stay in place', async () => {
    // Another device edits the routine name and leaves every slot id where it was.
    const edited = threeSlotDoc()
    edited.routines[0].name = 'Push (renamed)'
    await freshConflict(edited)
    const r = await call({ routine_id: 'r1', position: 2, backups: ['0463'] })
    expect(r.saved).toBe(true)
    expect(api.puts).toHaveLength(2)
    expect(api.doc.routines[0].ex[1]).toMatchObject({ id: '0043', subs: ['0463'] })
  })

  test('retries a unique string exercise after a shift and updates that exercise', async () => {
    // The new list starts at B. The id '0043' still names B, so the retry is safe.
    const original = threeSlotDoc()
    const shifted = threeSlotDoc()
    shifted.routines[0].ex = [original.routines[0].ex[1], original.routines[0].ex[2]]
    await freshConflict(shifted)
    const r = await call({ routine_id: 'r1', exercise: '0043', backups: ['0463'] })
    expect(r.saved).toBe(true)
    expect(api.puts).toHaveLength(2)
    expect(api.doc.routines[0].ex).toHaveLength(2)
    expect(api.doc.routines[0].ex[0]).toMatchObject({ id: '0043', subs: ['0463'] })
  })
})
