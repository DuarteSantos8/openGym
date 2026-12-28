// The profile read through the api instead of the data folder (remote.js, #880), against a stand-in
// api: which routes each kind of token reads, that the document is fetched again only when the
// revision moved, and that two profiles read at once stay apart (withProfile).
import { describe, test, expect, afterEach } from 'vitest'
import http from 'node:http'
import { createRemoteProfile } from '../src/remote.js'
import { withProfile, getState, getUser } from '../src/state.js'
import { listRoutines } from '../src/tools.js'
import { toolAllowed, ALL_TOOLS, TOOL_NEEDS } from '../src/server.js'

let srv
afterEach(() => srv?.close())
function stub(docs) {
  const hits = []
  srv = http.createServer((req, res) => {
    hits.push(req.method + ' ' + req.url)
    const send = (c, b) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)) }
    const who = docs[(req.headers.authorization || '').slice(7)]
    if (!who) return send(401, { error: 'no' })
    if (req.url === '/api/me' || req.url === '/api/token/me') return send(200, { user: { id: who.id, name: who.id }, ...(req.url.includes('token') ? { token: { scopes: { plans: 'view' } } } : {}) })
    if (req.url.endsWith('/data/rev')) return send(200, { rev: who.rev })
    if (req.url.endsWith('/data')) return send(200, { state: who.doc, rev: who.rev })
    send(404, {})
  })
  return new Promise(r => srv.listen(0, '127.0.0.1', () => r({ base: `http://127.0.0.1:${srv.address().port}`, hits })))
}
const doc = name => ({ unit: 'kg', routines: [{ id: 'r1', name, ex: [] }], _rev: 1 })

describe('remote profile', () => {
  test('a paired session reads the app routes, a scoped token its own, and only again when the revision moved', async () => {
    const docs = { 'sess.mac': { id: 'u1', doc: doc('A'), rev: 1 }, ['ogt_' + 'x'.repeat(43)]: { id: 'u2', doc: doc('B'), rev: 4 } }
    const { base, hits } = await stub(docs)
    const s = createRemoteProfile({ base, token: 'sess.mac' })
    await s.refresh()
    await s.refresh()
    expect(hits).toEqual(['GET /api/me', 'GET /api/data', 'GET /api/data/rev'])
    docs['sess.mac'].rev = 2
    docs['sess.mac'].doc = doc('A2')
    await s.refresh()
    expect(hits.slice(3)).toEqual(['GET /api/data/rev', 'GET /api/data'])
    expect(s.snapshot().state.routines[0].name).toBe('A2')
    expect(s.snapshot().scopes).toBe(null)

    hits.length = 0
    const t = createRemoteProfile({ base, token: 'ogt_' + 'x'.repeat(43) })
    await t.refresh()
    expect(hits).toEqual(['GET /api/token/me', 'GET /api/token/data'])
    expect(t.snapshot().scopes).toEqual({ plans: 'view' })
    t.invalidate()
    await t.refresh()
    expect(hits.at(-1)).toBe('GET /api/token/data')
  })

  test('the tools read the profile of the request in hand, concurrently', async () => {
    const one = { state: doc('Ana'), user: { id: 'a', name: 'Ana' } }
    const two = { state: doc('Bo'), user: { id: 'b', name: 'Bo' } }
    const slow = (p, ms) => withProfile(p, async () => { await new Promise(r => setTimeout(r, ms)); return [getUser().id, listRoutines.handler().routines[0].name] })
    expect(await Promise.all([slow(one, 30), slow(two, 5)])).toEqual([['a', 'Ana'], ['b', 'Bo']])
    expect(withProfile({ state: null, user: { id: 'c' } }, () => getState())).toBe(null)
  })
})

describe('which tools a scoped token sees', () => {
  test('every tool has a need, and the levels hold', () => {
    for (const t of ALL_TOOLS) expect(TOOL_NEEDS[t.name], t.name).toBeTruthy()
    expect(toolAllowed('list_workouts', null)).toBe(true)
    expect(toolAllowed('list_workouts', { workouts: 'view' })).toBe(true)
    expect(toolAllowed('log_workout', { workouts: 'view' })).toBe(false)
    expect(toolAllowed('log_workout', { workouts: 'apply' })).toBe(true)
    expect(toolAllowed('create_routine', { plans: 'view', workouts: 'apply' })).toBe(false)
    expect(toolAllowed('get_bodyweight', { bodyweight: 'view' })).toBe(true)
    // Measurements are their own category (#1205): body weight does not open them, nor the reverse.
    expect(toolAllowed('get_measurements', { measurements: 'view' })).toBe(true)
    expect(toolAllowed('get_measurements', { bodyweight: 'apply', workouts: 'apply' })).toBe(false)
    expect(toolAllowed('get_bodyweight', { measurements: 'apply' })).toBe(false)
    expect(toolAllowed('create_exercise', { plans: 'apply' })).toBe(true)
    expect(toolAllowed('create_exercise', { plans: 'view', workouts: 'apply' })).toBe(false)
    expect(toolAllowed('some_new_tool', { workouts: 'apply', plans: 'apply' })).toBe(false)
    expect(toolAllowed('list_routines', {})).toBe(false)
  })

  test('the calendar asks for Plans at Change directly, activities for Workouts (#116)', () => {
    for (const name of ['set_coach_week', 'set_day_plan', 'set_week_plan']) {
      expect(toolAllowed(name, { plans: 'apply' }), name).toBe(true)
      expect(toolAllowed(name, { plans: 'view', workouts: 'view' }), name).toBe(false)
      expect(toolAllowed(name, { workouts: 'apply', bodyweight: 'apply' }), name).toBe(false)
    }
    for (const name of ['log_activity', 'update_activity']) {
      expect(toolAllowed(name, { workouts: 'apply' }), name).toBe(true)
      expect(toolAllowed(name, { workouts: 'view', plans: 'view' }), name).toBe(false)
      expect(toolAllowed(name, { plans: 'apply', bodyweight: 'apply' }), name).toBe(false)
    }
    for (const name of ['list_activities', 'get_recovery']) {
      expect(toolAllowed(name, { workouts: 'view' }), name).toBe(true)
      expect(toolAllowed(name, { plans: 'apply', bodyweight: 'apply' }), name).toBe(false)
    }
  })

  test('a token holding Plans at Change directly and Workouts at See is offered what it can use', async () => {
    const { buildServer } = await import('../src/server.js')
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js')
    const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js')
    const server = buildServer({ scopes: { plans: 'apply', workouts: 'view' } })
    const client = new Client({ name: 'scope-test', version: '1' })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await Promise.all([server.connect(b), client.connect(a)])
    try {
      const tools = (await client.listTools()).tools
      const names = tools.map(x => x.name)
      for (const n of ['set_coach_week', 'set_day_plan', 'set_week_plan', 'list_activities', 'get_recovery']) expect(names).toContain(n)
      for (const n of ['log_activity', 'update_activity']) expect(names).not.toContain(n)
      expect(tools.find(x => x.name === 'set_coach_week').annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false })
      expect(tools.find(x => x.name === 'get_recovery').annotations).toMatchObject({ readOnlyHint: true })
    } finally {
      await client.close()
      await server.close()
    }
  })

  test('log_activity is not marked idempotent: the same call again is another activity (a fresh id, today\'s date)', async () => {
    const { buildServer } = await import('../src/server.js')
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js')
    const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js')
    const server = buildServer({ scopes: { workouts: 'apply' } })
    const client = new Client({ name: 'scope-test', version: '1' })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await Promise.all([server.connect(b), client.connect(a)])
    try {
      const tools = (await client.listTools()).tools
      for (const n of ['log_activity', 'update_activity']) expect(tools.find(x => x.name === n).annotations, n).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false })
    } finally {
      await client.close()
      await server.close()
    }
  })
})
