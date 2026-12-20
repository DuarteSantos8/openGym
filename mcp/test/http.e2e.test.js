// MCP over HTTP (http.js) against the real api/server.js in a child process: an official MCP
// client signs in with scoped tokens made through the api's own routes, and what it may list, read
// and write is exactly what each token holds, for its own profile only, until it is revoked.
// Needs api/'s dependencies, like log-workout.e2e.test.js.
import { describe, test, expect, vi, beforeAll, afterAll } from 'vitest'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import net from 'node:net'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createToken } from '../../api/tokens.js'

const listenOnLoopback = async srv => {
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${srv.address().port}`
}
const closeServer = srv => new Promise((resolve, reject) => srv.close(err => err ? reject(err) : resolve()))
// A fresh socket proves the listener is gone, rather than hitting a pooled HTTP connection.
const checkPort = base => new Promise((resolve, reject) => {
  const { hostname, port } = new URL(base)
  const socket = net.connect({ host: hostname, port: Number(port) })
  socket.once('error', reject)
  socket.once('connect', () => { socket.destroy(); resolve() })
})

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'api')
const HAVE_API = fs.existsSync(path.join(API, 'node_modules', '@simplewebauthn', 'server'))
if (!HAVE_API && process.env.CI) throw new Error('api/node_modules is missing: run `npm ci` in api/ before the MCP tests in CI')

const SECRET = crypto.randomBytes(32).toString('hex')
const A = 'u_http_a', B = 'u_http_b'
const cookie = (uid, sv = 0) => {
  const payload = `${uid}:${Date.now() + 86400000}:${sv}:c`
  return 'gymsid=' + payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url')
}
const session = uid => { const c = cookie(uid); return c.slice('gymsid='.length) }
const DOC = name => ({
  unit: 'kg', restSec: 120,
  routines: [{ id: 'r1', name: name + ' push', ex: [{ id: '0025', sets: 3, reps: 5, weight: 100, mode: 'reps', restSec: 180 }], _ts: 1000 }],
  week: { 1: ['r1'] },
  workouts: [{ id: 'w-old', d: '2026-10-13', start: 1760371200000, end: 1760374800000, routineIds: ['r1'], routineId: 'r1', name: name + ' day', prs: [], entries: [{ id: '0025', sets: [{ w: 100, r: 5, done: true }], topW: 100, target: null }] }],
  exWeights: {}, customEx: [], bodyweight: [{ d: '2026-10-13', w: 80, t: 1000 }],
  // `coach`: a leftover from the removed AI Coach (its conversation). No token may ever read or write it.
  coach: { chat: [{ text: 'private' }] }, _rev: 5, _wid: 'w-seed', _ts: 1000,
})

function seedData(dir) {
  fs.writeFileSync(path.join(dir, 'secret'), SECRET, { mode: 0o600 })
  const db = { users: [A, B].map(id => ({ id, name: id, created: new Date().toISOString() })), creds: [], subs: [], invites: [] }
  const now = Date.now()
  const grant = aexp => {
    const { row, token } = createToken(db, db.users[0], { scopes: { plans: 'view' }, days: 0 }, now)
    row.aexp = aexp
    return { id: row.id, token }
  }
  // Same owner, format, scope and grant lifetime; only the access windows differ.
  const expiredGrant = grant(now - 1000)
  const liveGrant = grant(now + 60000)
  fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify(db))
  fs.writeFileSync(path.join(dir, `state-${A}.json`), JSON.stringify(DOC('Ana')))
  fs.writeFileSync(path.join(dir, `state-${B}.json`), JSON.stringify(DOC('Bo')))
  return { expiredGrant, liveGrant }
}

function startApi(dir, extraEnv = {}) {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', MCP: 'on', ...extraEnv },
  })
  let log = ''
  child.stderr.on('data', d => { log += d })
  const ready = new Promise((resolve, reject) => {
    const give = setTimeout(() => reject(new Error('server never announced a port:\n' + log)), 20000)
    child.stdout.on('data', d => { log += d; const m = /gym-api on :(\d+)/.exec(log); if (m) { clearTimeout(give); resolve(`http://127.0.0.1:${m[1]}`) } })
    child.once('error', error => { clearTimeout(give); reject(error) })
    child.once('exit', code => { clearTimeout(give); reject(new Error(`server exited (${code}):\n${log}`)) })
  })
  return { child, ready }
}

let child, dataDir, apiBase, mcp, mcpUrl, grantsFixture
const stored = uid => JSON.parse(fs.readFileSync(path.join(dataDir, `state-${uid}.json`), 'utf8'))
async function makeToken(uid, scopes) {
  const r = await fetch(apiBase + '/api/tokens', { method: 'POST', headers: { Cookie: cookie(uid), 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'test', scopes }) })
  return r.json()
}
async function connect(token, url = mcpUrl) {
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: 'Bearer ' + token } } }))
  return client
}
const call = async (client, name, args = {}) => {
  const r = await client.callTool({ name, arguments: args })
  const text = r.content[0].text
  return r.isError ? { error: text } : JSON.parse(text)
}
const post = (headers, url = mcpUrl) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })

describe.skipIf(!HAVE_API)('MCP over HTTP with scoped tokens', () => {
  beforeAll(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-mcp-http-'))
    grantsFixture = seedData(dataDir)
    const started = startApi(dataDir)
    child = started.child
    apiBase = await started.ready
    delete process.env.OPENGYM_DATA
    const { createMcpHandler } = await import('../src/http.js')
    const handle = createMcpHandler({ apiUrl: apiBase, allowedOrigins: ['https://gym.example.com'] })
    mcp = http.createServer((req, res) => handle(req, res))
    await new Promise(r => mcp.listen(0, '127.0.0.1', r))
    mcpUrl = `http://127.0.0.1:${mcp.address().port}/mcp`
  }, 30000)
  afterAll(() => {
    child?.kill('SIGKILL')
    mcp?.close()
    if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true })
  })

  test('no token, a junk one or a paired session: 401 with a Bearer challenge', async () => {
    for (const h of [{}, { Authorization: 'Bearer ogt_nope' }, { Authorization: 'Bearer ' + session(A) }, { Authorization: 'Bearer ogt_' + 'a'.repeat(43) }]) {
      const r = await post(h)
      expect(r.status).toBe(401)
      expect(r.headers.get('www-authenticate')).toMatch(/^Bearer /)
    }
    const { token } = await makeToken(A, { workouts: 'view' })
    expect((await post({ Authorization: 'Bearer ' + token, Origin: 'https://evil.example' })).status).toBe(403)
    expect((await fetch(mcpUrl, { headers: { Authorization: 'Bearer ' + token } })).status).toBe(405)
    expect((await fetch(mcpUrl.replace('/mcp', '/mcp/health'))).status).toBe(200)
  })

  test('with the public origin known, the 401 points Claude and ChatGPT at the OAuth discovery (coach-146)', async () => {
    const { createMcpHandler } = await import('../src/http.js')
    const handle = createMcpHandler({ apiUrl: apiBase, allowedOrigins: [], publicOrigin: 'https://gym.example.com' })
    const srv = http.createServer((req, res) => handle(req, res))
    await new Promise(r => srv.listen(0, '127.0.0.1', r))
    try {
      const r = await fetch(`http://127.0.0.1:${srv.address().port}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      expect(r.status).toBe(401)
      expect(r.headers.get('www-authenticate')).toContain('resource_metadata="https://gym.example.com/.well-known/oauth-protected-resource/mcp"')
    } finally { srv.close() }
  })

  test('invalid connector addresses cannot appear in a discovery challenge', async () => {
    const { createMcpHandler } = await import('../src/http.js')
    try {
      for (const invalid of ['invalid', 'http://connector.example', 'https://user@localhost', 'https://connector.example/path', 'https://connector.example?', 'https://connector.example#']) {
        vi.stubEnv('MCP_PUBLIC_ORIGIN', invalid)
        expect(() => createMcpHandler()).toThrow('MCP_PUBLIC_ORIGIN must be an HTTPS origin')
      }
    } finally { vi.unstubAllEnvs() }
  })

  test('the discovery challenge uses the configured connector origin', async () => {
    vi.stubEnv('ORIGIN', 'https://web.example')
    vi.stubEnv('MCP_PUBLIC_ORIGIN', 'https://connector.example/')
    vi.stubEnv('BASE_PATH', '/gym')
    const { createMcpHandler } = await import('../src/http.js')
    const srv = http.createServer(createMcpHandler({ apiUrl: apiBase }))
    try {
      await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve))
      const response = await fetch(`http://127.0.0.1:${srv.address().port}/mcp`, { method: 'POST' })
      expect(response.status).toBe(401)
      expect(response.headers.get('www-authenticate')).toContain('resource_metadata="https://connector.example/.well-known/oauth-protected-resource/gym/mcp"')
    } finally { srv.close(); vi.unstubAllEnvs() }
  })

  test('a read-only token lists read tools of its categories and reads its own profile', async () => {
    const { token } = await makeToken(A, { workouts: 'view' })
    const client = await connect(token)
    const names = (await client.listTools()).tools.map(t => t.name).sort()
    expect(names).toEqual(['estimate_1rm', 'get_access', 'get_recovery', 'get_training_summary', 'get_workout', 'list_gear', 'list_workouts', 'muscle_balance', 'search_exercises'])
    const w = await call(client, 'list_workouts')
    expect(JSON.stringify(w)).toContain('Ana day')
    expect(JSON.stringify(w)).not.toContain('Bo day')
    // A tool it was not given is not there to call.
    const r = await client.callTool({ name: 'log_workout', arguments: { exercises: [{ exercise: 'squat', sets: [{ reps: 5 }] }] } }).catch(e => ({ thrown: e.message }))
    expect(JSON.stringify(r)).toMatch(/not found|Tool log_workout/i)
    await client.close()
  })

  test('a plans:view grant cannot log workouts for either profile and can be revoked', async () => {
    const { id, token } = await makeToken(A, { plans: 'view' })
    const client = await connect(token)
    try {
      const plans = await call(client, 'list_routines')
      expect(plans.routines.map(r => r.name)).toEqual(['Ana push'])
      const names = (await client.listTools()).tools.map(t => t.name).sort()
      expect(names).toEqual(['draft_plan', 'get_access', 'get_programme', 'get_routine', 'get_week_plan', 'list_routines', 'preview_session', 'search_exercises'])

      const workoutsBefore = [stored(A).workouts, stored(B).workouts]
      const denied = await client.callTool({
        name: 'log_workout',
        arguments: { exercises: [{ exercise: 'dumbbell curl', sets: [{ reps: 12, weight: 12 }] }] },
      }).then(reply => reply.isError ? reply.content[0].text : '', err => err.message)
      expect(denied).toMatch(/tool log_workout not found/i)
      expect([stored(A).workouts, stored(B).workouts]).toEqual(workoutsBefore)

      const revoked = await fetch(apiBase + '/api/tokens/revoke', {
        method: 'POST', headers: { Cookie: cookie(A), 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      })
      expect((await revoked.json()).revoked).toBe(1)
      expect((await post({ Authorization: 'Bearer ' + token })).status).toBe(401)
    } finally { await client.close() }
  })

  test('two tokens, two profiles, never crossed', async () => {
    const a = await connect((await makeToken(A, { plans: 'view' })).token)
    const b = await connect((await makeToken(B, { plans: 'view' })).token)
    const [ra, rb] = await Promise.all([call(a, 'list_routines'), call(b, 'list_routines')])
    expect(ra.routines[0].name).toBe('Ana push')
    expect(rb.routines[0].name).toBe('Bo push')
    await a.close(); await b.close()
  })

  test('plans at apply: create, update over the exact revision, delete with confirm, and nothing else', async () => {
    const { token } = await makeToken(A, { plans: 'apply', workouts: 'view' })
    const client = await connect(token)
    const names = (await client.listTools()).tools.map(t => t.name)
    expect(names).toEqual(expect.arrayContaining(['create_routine', 'update_routine', 'delete_routine', 'list_routines']))
    expect(names).not.toContain('log_workout')

    const made = await call(client, 'create_routine', { name: 'Legs', exercises: [{ exercise: 'squat', sets: 5, reps: 5, weight: 100 }, { exercise: 'plank', seconds: 60 }], weekdays: ['thursday'] })
    expect(made.saved).toBe(true)
    const id = made.routine.id
    expect(made.routine.weekdays).toEqual(['thursday'])
    let S = stored(A)
    expect(S.routines.map(r => r.name)).toEqual(['Ana push', 'Legs'])
    expect(S.week[4]).toEqual([id])
    expect(S.coach.chat[0].text).toBe('private')
    expect(S.workouts).toHaveLength(1)

    const got = await call(client, 'get_routine', { routine_id: 'r1' })
    expect(got.revision).toBe(S._rev)
    // Something else writes in between: the confirmed edit is refused, not retried.
    const put = await fetch(apiBase + '/api/data', { method: 'PUT', headers: { Cookie: cookie(A), 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' }, body: JSON.stringify({ state: { ...S, restSec: 90 }, baseRev: S._rev }) })
    expect(put.status).toBe(200)
    const stale = await call(client, 'update_routine', { routine_id: 'r1', exercises: [{ exercise: '0025', sets: 5 }], expected_revision: got.revision })
    expect(stale).toMatchObject({ saved: false, conflict: true })
    expect(stored(A).routines[0].ex[0].sets).toBe(3)
    const fresh = await call(client, 'get_routine', { routine_id: 'r1' })
    const ok = await call(client, 'update_routine', { routine_id: 'r1', exercises: [{ exercise: '0025', sets: 5 }], expected_revision: fresh.revision })
    expect(ok.saved).toBe(true)
    expect(stored(A).routines[0].ex[0]).toMatchObject({ id: '0025', sets: 5, reps: 5, weight: 100, restSec: 180 })

    const del = await call(client, 'delete_routine', { routine_id: id, confirm: true, expected_revision: ok.revision })
    expect(del.saved).toBe(true)
    S = stored(A)
    expect(S.routines.map(r => r.id)).toEqual(['r1'])
    expect(S.week[4]).toBeUndefined()
    // The other profile never moved.
    expect(stored(B).routines).toHaveLength(1)
    await client.close()
  })

  test('workouts at apply: log_workout goes through the token route', async () => {
    const { token } = await makeToken(B, { workouts: 'apply' })
    const client = await connect(token)
    const r = await call(client, 'log_workout', { date: '2026-10-20', exercises: [{ exercise: 'dumbbell curl', sets: [{ reps: 12, weight: 12 }] }] })
    expect(r.logged).toBe(true)
    const S = stored(B)
    expect(S.workouts).toHaveLength(2)
    expect(S.routines[0].name).toBe('Bo push')
    expect(S.coach.chat[0].text).toBe('private')
    await client.close()
  })

  test('workouts at view: recovery and the weekly summary, from what was logged', async () => {
    const { token } = await makeToken(A, { workouts: 'view' })
    const client = await connect(token)
    try {
      const rec = await call(client, 'get_recovery')
      expect(rec.muscles.length).toBeGreaterThan(10)
      expect(rec.muscles.every(m => ['ready', 'recovering', 'fatigued'].includes(m.state) && m.fatigue >= 0 && m.fatigue < 1)).toBe(true)
      expect(rec.workouts_logged).toBeGreaterThan(0)
      const sum = await call(client, 'get_training_summary', { weeks: 4 })
      expect(sum.by_week).toHaveLength(4)
      expect(sum.by_week[0].to).toBe(sum.today)
      expect(sum.totals.sessions).toBe(sum.by_week.reduce((n, w) => n + w.sessions, 0))
      expect(sum.streak).toMatchObject({ weeks: expect.any(Number), best: expect.any(Number) })
      // The plan is not this token's to see: no number of planned days is claimed for it.
      expect(sum.planned_training_days_per_week).toBeNull()
      expect(JSON.stringify([rec, sum])).not.toContain('private')
    } finally { await client.close() }
  })

  test('body weight at apply: a weigh-in and the goal, and nothing else', async () => {
    const { token } = await makeToken(A, { bodyweight: 'apply' })
    const client = await connect(token)
    try {
      expect((await client.listTools()).tools.map(t => t.name).sort()).toEqual(['get_access', 'get_bodyweight', 'log_bodyweight', 'set_weight_goal'])
      const before = stored(A)
      // The profile says no time zone: without the user's date nothing is saved, and the answer asks for it.
      expect(await call(client, 'log_bodyweight', { weight: 81.4 })).toMatchObject({ saved: false, problems: [{ field: 'date' }] })
      const dry = await call(client, 'log_bodyweight', { weight: 81.4, date: '2026-10-19', dry_run: true })
      expect(dry).toMatchObject({ saved: false, dry_run: true, would_save: { weigh_in: { weight: 81.4, unit: 'kg' } } })
      expect(stored(A).bodyweight).toEqual(before.bodyweight)
      const bad = await call(client, 'log_bodyweight', { weight: 5, date: '2026-10-19' })
      expect(bad).toMatchObject({ saved: false, problems: [{ field: 'weight' }] })
      const made = await call(client, 'log_bodyweight', { weight: 180, unit: 'lb', date: '2026-10-20', time: '07:30' })
      expect(made).toMatchObject({ saved: true, weigh_in: { date: '2026-10-20', time: '07:30', weight: 81.6, unit: 'kg', readings: 1 } })
      const again = await call(client, 'log_bodyweight', { weight: 81.2, date: '2026-10-20', time: '07:30' })
      expect(again.weigh_in).toMatchObject({ weight: 81.2, readings: 1 })
      // The same untimed weigh-in said twice is stored once; the profile has no time zone, so none is claimed.
      const untimed = await call(client, 'log_bodyweight', { weight: 79.5, date: '2026-10-21' })
      expect(untimed).toMatchObject({ saved: true, again: false, time_zone: null, weigh_in: { time: null, readings: 1 } })
      expect(await call(client, 'log_bodyweight', { weight: 79.5, date: '2026-10-21' })).toMatchObject({ again: true, weigh_in: { readings: 1 } })
      expect(stored(A).bodyweight.find(b => b.d === '2026-10-21').ins).toHaveLength(1)
      let S = stored(A)
      expect(S.bodyweight.map(b => [b.d, b.w])).toEqual([['2026-10-13', 80], ['2026-10-20', 81.2], ['2026-10-21', 79.5]])
      const goal = await call(client, 'set_weight_goal', { weight: 78 })
      expect(goal).toMatchObject({ saved: true, goal: 78, unit: 'kg', previous_goal: null })
      expect(stored(A).targetW).toBe(78)
      expect(await call(client, 'set_weight_goal', {})).toMatchObject({ saved: false })
      expect(await call(client, 'set_weight_goal', { clear: true })).toMatchObject({ saved: true, goal: null, previous_goal: 78 })
      S = stored(A)
      expect(S.targetW).toBeNull()
      // What the token does not hold is as it was: the plan, the history, the leftover `coach` chat.
      expect(S.routines).toEqual(before.routines)
      expect(S.workouts).toEqual(before.workouts)
      expect(S.coach.chat[0].text).toBe('private')
      expect((await call(client, 'get_bodyweight')).latest).toMatchObject({ date: '2026-10-21', weight: 79.5 })
    } finally { await client.close() }
  })

  test('measurements at apply: a check-in, merged on the same day, read back, labelled in the activity log, and nothing else', async () => {
    // Profile B: A is near the ten tokens a profile may hold by this point of the file.
    const { token, id } = await makeToken(B, { measurements: 'apply' })
    const client = await connect(token)
    try {
      expect((await client.listTools()).tools.map(t => t.name).sort()).toEqual(['get_access', 'get_measurements', 'log_measurement'])
      const before = stored(B)
      const made = await call(client, 'log_measurement', { date: '2026-10-20', values: [{ field: 'waist', value: 32, unit: 'in' }, { field: 'bodyFat', value: 18.25 }] })
      expect(made).toMatchObject({ saved: true, merged: false, check_in: { date: '2026-10-20', readings: [{ field: 'waist', value: 81.3, unit: 'cm' }, { field: 'bodyFat', value: 18.3, unit: '%' }] } })
      const merged = await call(client, 'log_measurement', { date: '2026-10-20', values: [{ field: 'neck', value: 38 }], note: 'after the holidays' })
      expect(merged).toMatchObject({ saved: true, merged: true, updated: ['Neck'], kept: ['Waist', 'Body fat'] })
      const S = stored(B)
      expect(S.measurements.filter(e => e.d === '2026-10-20')).toHaveLength(1)
      expect(S.measurements[0]).toMatchObject({ d: '2026-10-20', waist: 81.3, bodyFat: 18.3, neck: 38, note: 'after the holidays' })
      // A unit of another type is refused here, before anything is sent.
      expect(await call(client, 'log_measurement', { date: '2026-10-21', values: [{ field: 'waist', value: 80, unit: 'kg' }] })).toMatchObject({ saved: false, problems: [{ field: 'waist' }] })
      const read = await call(client, 'get_measurements')
      expect(read.check_ins[0]).toMatchObject({ date: '2026-10-20', note: 'after the holidays' })
      expect(read.check_ins[0].readings.map(r => r.field)).toEqual(['neck', 'waist', 'bodyFat'])
      // What the token does not hold is as it was.
      expect(S.workouts).toEqual(before.workouts)
      expect(S.bodyweight).toEqual(before.bodyweight)
      expect(S.coach.chat[0].text).toBe('private')
      // The app's activity log names the tool and the category of each write.
      const log = await (await fetch(apiBase + '/api/tokens/activity?id=' + id, { headers: { Cookie: cookie(B) } })).json()
      const writes = log.entries.filter(e => e.ev === 'write')
      expect(writes.map(e => e.tool)).toEqual(['log_measurement', 'log_measurement'])
      expect(writes.every(e => JSON.stringify(e.categories) === '["measurements"]' && JSON.stringify(e.keys) === '["measurements"]')).toBe(true)
    } finally { await client.close() }
  })

  test('measurements only, on a kg profile that measures in inches: a number without a unit is inches, and reads back so', async () => {
    const setLengthUnit = async measureUnit => {
      const S = stored(B)
      const put = await fetch(apiBase + '/api/data', { method: 'PUT', headers: { Cookie: cookie(B), 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' }, body: JSON.stringify({ state: { ...S, measureUnit }, baseRev: S._rev }) })
      expect(put.status).toBe(200)
      expect(stored(B).measureUnit).toBe(measureUnit)
    }
    const { token } = await makeToken(B, { measurements: 'apply' })
    const client = await connect(token)
    try {
      await setLengthUnit('in')
      expect(stored(B).unit).toBe('kg')
      const made = await call(client, 'log_measurement', { date: '2026-10-22', values: [{ field: 'waist', value: 32 }] })
      expect(made).toMatchObject({ saved: true, length_unit: 'in', given: [{ field: 'waist', value: 32, unit: 'in' }] })
      expect(stored(B).measurements.find(e => e.d === '2026-10-22').waist).toBe(81.3)
      const read = await call(client, 'get_measurements', { from: '2026-10-22', to: '2026-10-22' })
      expect(read).toMatchObject({ length_unit: 'in', check_ins: [{ date: '2026-10-22', readings: [{ field: 'waist', value: 32, unit: 'in' }] }] })
      // Reading it is not being able to change it.
      const doc = await (await fetch(apiBase + '/api/token/data', { headers: { Authorization: 'Bearer ' + token } })).json()
      expect(doc.state.measureUnit).toBe('in')
      expect(doc.state).not.toHaveProperty('restSec')
      const refused = await fetch(apiBase + '/api/token/data', { method: 'PUT', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ state: { ...doc.state, measureUnit: 'cm' }, baseRev: doc.rev }) })
      expect(refused.status).toBe(403)
      expect(stored(B).measureUnit).toBe('in')
    } finally {
      await setLengthUnit(null)
      await client.close()
    }
  })

  test('plans at apply: a progression rule and a programme over the plan', async () => {
    const { token } = await makeToken(A, { plans: 'apply' })
    const client = await connect(token)
    try {
      const names = (await client.listTools()).tools.map(t => t.name)
      expect(names).toEqual(expect.arrayContaining(['set_progression', 'create_programme', 'get_programme']))
      expect(names).not.toContain('log_bodyweight')
      const before = stored(A)
      const rule = await call(client, 'set_progression', { routine_id: 'r1', rule: 'double' })
      expect(rule).toMatchObject({ saved: true, routine: { id: 'r1', rule: 'double' } })
      expect(rule.exercises[0]).toMatchObject({ exercise_id: '0025', rule: 'double', set_on: 'routine' })
      expect(stored(A).routines.find(r => r.id === 'r1').prog).toBe('double')
      expect(await call(client, 'set_progression', { routine_id: 'r1', rule: 'time', exercise_id: '0025' })).toMatchObject({ saved: false, problems: [{ field: 'rule' }] })
      const own = await call(client, 'set_progression', { routine_id: 'r1', rule: 'greyskull', exercise_id: '0025' })
      expect(own.exercises[0]).toMatchObject({ rule: 'greyskull', set_on: 'exercise' })
      // A reset has to stick through the api, which puts back a key an unstamped write left out:
      // the exercise's own rule, then the routine's, each read back from storage and from the tool.
      expect((await call(client, 'set_progression', { routine_id: 'r1', rule: 'default', position: 1 })).exercises[0]).toMatchObject({ rule: 'double', set_on: 'routine' })
      expect(stored(A).routines.find(r => r.id === 'r1').ex[0].prog).toBeUndefined()
      expect((await call(client, 'set_progression', { routine_id: 'r1', rule: 'default' })).exercises[0]).toMatchObject({ rule: 'linear', set_on: 'profile default' })
      expect(stored(A).routines.find(r => r.id === 'r1').prog ?? null).toBeNull()
      expect((await call(client, 'get_routine', { routine_id: 'r1' })).policy).toBe('linear')
      expect((await call(client, 'set_progression', { routine_id: 'r1', rule: 'double' })).saved).toBe(true)

      const weeks = [{ targets: [{ exercise_id: '0025', pct_1rm: 70 }] }, { rpe: 8, targets: [{ exercise_id: '0025', pct_1rm: 80, rpe: 8.5 }] }, { deload: true }]
      const dry = await call(client, 'create_programme', { name: 'Winter block', weeks, dry_run: true })
      expect(dry).toMatchObject({ saved: false, dry_run: true, would_save: { programme: { name: 'Winter block', weeks: 3 }, started: false } })
      expect(stored(A).programmes).toBeUndefined()
      expect(await call(client, 'create_programme', { name: 'Bad', weeks: [{ targets: [{ exercise_id: 'not-planned', pct_1rm: 70 }] }] })).toMatchObject({ saved: false, problems: [{ field: 'weeks[0].targets[0].exercise_id' }] })
      // The profile says no time zone, so a start needs the user's own date.
      expect(await call(client, 'create_programme', { name: 'Winter block', weeks, start: true })).toMatchObject({ saved: false, problems: [{ field: 'start_date' }] })
      const d = new Date(), today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      const made = await call(client, 'create_programme', { name: 'Winter block', weeks, start: true, start_date: today })
      expect(made).toMatchObject({ saved: true, started: true, programme: { name: 'Winter block', weeks: 3 }, running: { week: 1, weeks: 3 } })
      const S = stored(A)
      expect(Object.values(S.programmes)).toHaveLength(1)
      expect(Object.values(S.programmes)[0].weeks).toEqual([{ t: { '0025': { pct: 70 } } }, { rpe: 8, t: { '0025': { pct: 80, rpe: 8.5 } } }, { deload: true }])
      expect(S.programme).toMatchObject({ id: made.programme.id })
      const read = await call(client, 'get_programme')
      expect(read.running).toMatchObject({ name: 'Winter block', week: 1, weeks: 3 })
      // Outside the plan nothing moved.
      expect(S.workouts).toEqual(before.workouts)
      expect(S.bodyweight).toEqual(before.bodyweight)
      expect(S.coach.chat[0].text).toBe('private')
    } finally { await client.close() }
  })

  test('a body over 1 MB gets its 413, not a reset connection', async () => {
    const r = await fetch(mcpUrl, { method: 'POST', headers: { Authorization: 'Bearer ogt_' + 'a'.repeat(43), 'Content-Type': 'application/json' }, body: JSON.stringify({ pad: 'x'.repeat(1.5 * 1024 * 1024) }) })
    expect(r.status).toBe(413)
  })

  test('a revoked token is turned away on its next request', async () => {
    const { token, id } = await makeToken(A, { workouts: 'view' })
    const client = await connect(token)
    expect((await call(client, 'list_workouts')).workouts).toBeTruthy()
    const rv = await fetch(apiBase + '/api/tokens/revoke', { method: 'POST', headers: { Cookie: cookie(A), 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
    expect((await rv.json()).revoked).toBe(1)
    expect((await post({ Authorization: 'Bearer ' + token })).status).toBe(401)
    await client.close().catch(() => {})
  })

  test('an elapsed access lifetime returns 401 even when its grant still exists', async () => {
    const { expiredGrant, liveGrant } = grantsFixture
    const grants = await fetch(apiBase + '/api/tokens', { headers: { Cookie: cookie(A) } })
    expect(grants.status).toBe(200)
    expect((await grants.json()).tokens).toEqual(expect.arrayContaining([expiredGrant, liveGrant]
      .map(({ id }) => expect.objectContaining({ id, exp: null, scopes: expect.objectContaining({ plans: 'view' }) }))))

    const client = await connect(liveGrant.token)
    try {
      expect((await client.listTools()).tools.map(t => t.name)).toContain('list_routines')
    } finally { await client.close() }

    const r = await post({ Authorization: 'Bearer ' + expiredGrant.token })
    expect(r.status).toBe(401)
    expect(r.headers.get('www-authenticate')).toContain('error="invalid_token"')
    expect(await r.json()).toMatchObject({ jsonrpc: '2.0', error: { code: -32000 } })
  })

  test('an unavailable backend returns a 502 RPC error, not an auth challenge', async () => {
    // Model the backend's maintenance response using a real loopback HTTP connection.
    // This well-formed synthetic token needn't exist: both fault paths occur before validation.
    const token = 'ogt_' + crypto.randomBytes(32).toString('base64url')
    const unavailable = http.createServer((req, res) => { res.writeHead(503); res.end() })
    const base = await listenOnLoopback(unavailable)
    const { createMcpHandler } = await import('../src/http.js')
    const bridge = http.createServer(createMcpHandler({ apiUrl: base }))
    try {
      const url = await listenOnLoopback(bridge)
      const expectUnavailable = async () => {
        const r = await post({ Authorization: 'Bearer ' + token }, `${url}/mcp`)
        expect(r.status).toBe(502)
        expect(r.headers.has('www-authenticate')).toBe(false)
        expect(await r.json()).toMatchObject({
          jsonrpc: '2.0', error: { code: -32000, message: expect.stringMatching(/could not be reached/i) },
        })
      }
      await expectUnavailable()
      await closeServer(unavailable)
      await expect(checkPort(base)).rejects.toMatchObject({ code: 'ECONNREFUSED' })
      await expectUnavailable()
    } finally {
      await Promise.all([bridge, unavailable].filter(srv => srv.listening).map(closeServer))
    }
  })

  test('the signed-in app can read and save /api/data with its MCP listener stopped', async () => {
    const { createMcpHandler } = await import('../src/http.js')
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-mcp-outage-'))
    let handle, outageApi
    const bridge = http.createServer((req, res) => handle(req, res))
    try {
      const { liveGrant } = seedData(dir)
      const base = await listenOnLoopback(bridge)
      // Simulate TLS termination: advertise HTTPS on the actual transport's loopback port;
      // talk directly to the transport over HTTP, without relying on an external TLS proxy.
      const publicOrigin = base.replace(/^http:/, 'https:')
      const started = startApi(dir, { MCP_PUBLIC_ORIGIN: publicOrigin })
      outageApi = started.child
      const origin = await started.ready
      handle = createMcpHandler({ apiUrl: origin, publicOrigin })
      const health = `${base}/mcp/health`
      const available = await fetch(health)
      expect(available.status).toBe(200)
      await available.text()
      const client = await connect(liveGrant.token, `${base}/mcp`)
      try {
        expect((await call(client, 'list_routines')).routines[0].name).toBe('Ana push')
      } finally { await client.close() }

      await closeServer(bridge)
      await expect(checkPort(base)).rejects.toMatchObject({ code: 'ECONNREFUSED' })

      const sessionHeaders = { Cookie: cookie(B), 'Sec-Fetch-Site': 'same-origin' }
      const settings = await fetch(origin + '/api/config', { headers: sessionHeaders })
      expect(settings.status).toBe(200)
      expect(await settings.json()).toMatchObject({ signed_in: true, api_tokens: true, mcp: true, mcpAddress: `${publicOrigin}/mcp` })
      const tokens = await fetch(origin + '/api/tokens', { headers: sessionHeaders })
      expect(tokens.status).toBe(200)
      expect(await tokens.json()).toMatchObject({ tokens: [], mcp: true, mcpAddress: `${publicOrigin}/mcp` })

      const url = origin + '/api/data'
      const first = await fetch(url, { headers: sessionHeaders })
      expect(first.status).toBe(200)
      const { state, rev } = await first.json()
      expect(state.workouts).toEqual([expect.objectContaining({ name: 'Bo day' })])
      const restSec = state.restSec + 15
      const put = await fetch(url, {
        method: 'PUT', headers: { ...sessionHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: { ...state, restSec }, baseRev: rev, baseWid: state._wid }),
      })
      expect(put.status).toBe(200)
      const again = await fetch(url, { headers: sessionHeaders })
      expect(again.status).toBe(200)
      expect(await again.json()).toMatchObject({ rev: rev + 1, state: { restSec, workouts: state.workouts } })
    } finally {
      outageApi?.kill('SIGKILL')
      if (bridge.listening) await closeServer(bridge)
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }, 30000)

  test('settings at apply: get, change (labelled in the activity log), switch a module, read the resources', async () => {
    const { token, id } = await makeToken(B, { settings: 'apply' })
    const client = await connect(token)
    try {
      const names = (await client.listTools()).tools.map(t => t.name)
      expect(names).toEqual(expect.arrayContaining(['get_settings', 'update_settings', 'list_modules', 'set_module', 'get_access']))
      expect(names).not.toContain('list_workouts')
      const got = await call(client, 'get_settings')
      expect(got.settings.restSec.value).toBe(120)
      expect(got.settings.unit).toMatchObject({ value: 'kg', writable: false })
      const dry = await call(client, 'update_settings', { changes: { restSec: 150 }, dry_run: true })
      expect(dry).toMatchObject({ dry_run: true, would_save: { changes: [{ key: 'restSec', before: 120, after: 150 }] } })
      expect(stored(B).restSec).toBe(120)
      const saved = await call(client, 'update_settings', { changes: { restSec: 150, theme: 'light' }, expected_revision: got.revision })
      expect(saved).toMatchObject({ saved: true, changes: [{ key: 'restSec', before: 120, after: 150 }, { key: 'theme', after: 'light' }] })
      expect(stored(B)).toMatchObject({ restSec: 150, theme: 'light', unit: 'kg' })
      const bad = await call(client, 'update_settings', { changes: { restSec: 99999 } })
      expect(bad).toMatchObject({ saved: false, problems: [{ field: 'restSec' }] })
      const mod = await call(client, 'set_module', { module: 'seasonal', on: false })
      expect(mod).toMatchObject({ saved: true, module: 'seasonal', after: false })
      expect(stored(B).modules).toMatchObject({ seasonal: false })
      expect((await client.listResources()).resources.map(r => r.uri)).toContain('opengym://settings/current')
      const cur = JSON.parse((await client.readResource({ uri: 'opengym://settings/current' })).contents[0].text)
      expect(cur.settings.theme.value).toBe('light')
      const access = await call(client, 'get_access')
      expect(access).toMatchObject({ kind: 'scoped token', token_name: 'test', scopes: { settings: 'apply' } })
      // The app's activity log names the tool that made each write.
      const log = await (await fetch(apiBase + '/api/tokens/activity?id=' + id, { headers: { Cookie: cookie(B) } })).json()
      expect(log.entries.filter(e => e.ev === 'write').map(e => e.tool)).toEqual(['set_module', 'update_settings'])
      expect(log.entries.find(e => e.tool === 'update_settings').keys).toEqual(['restSec', 'theme'])
    } finally { await client.close() }
  })

  test('settings at view only: no change tools, and a token without settings sees neither tools nor resources', async () => {
    const view = await connect((await makeToken(B, { settings: 'view' })).token)
    try {
      const names = (await view.listTools()).tools.map(t => t.name)
      expect(names).toEqual(expect.arrayContaining(['get_settings', 'list_modules']))
      expect(names).not.toContain('update_settings')
      expect(names).not.toContain('set_module')
    } finally { await view.close() }
    const plans = await connect((await makeToken(B, { plans: 'view' })).token)
    try {
      const names = (await plans.listTools()).tools.map(t => t.name)
      expect(names).toContain('get_access')
      expect(names).not.toContain('get_settings')
      expect((await plans.listResources()).resources.map(r => r.uri)).toEqual(['opengym://access'])
    } finally { await plans.close() }
  })

  test('revoked mid-session: the next tool call in the same session is refused (401), over HTTP and through the api client', async () => {
    const { token, id } = await makeToken(B, { settings: 'apply', workouts: 'view' })
    const client = await connect(token)
    expect((await call(client, 'get_settings')).settings).toBeTruthy()
    // The stdio server reads through the same remote profile (remote.js): a revision check before every call.
    const { createRemoteProfile } = await import('../src/remote.js')
    const remote = createRemoteProfile({ base: apiBase, token })
    await remote.refresh()
    const rv = await fetch(apiBase + '/api/tokens/revoke', { method: 'POST', headers: { Cookie: cookie(B), 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
    expect((await rv.json()).revoked).toBe(1)
    const after = await client.callTool({ name: 'get_settings', arguments: {} }).then(r => ({ isError: r.isError, text: r.content?.[0]?.text }), e => ({ thrown: String(e?.message || e) }))
    expect(after.thrown || after.text).toMatch(/did not accept this token|401|EAUTH/i)
    await expect(remote.refresh()).rejects.toMatchObject({ code: 'EAUTH' })
    await client.close().catch(() => {})
  })
})
