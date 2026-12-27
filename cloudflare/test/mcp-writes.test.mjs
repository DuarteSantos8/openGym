// The Worker serves what buildServer() serves, and the write tools save to the owner's
// ProfileDO in-process. The DO is a small stateful fake with the same revision rules as
// src/profile.js (baseRev / baseWid, 409 with the current state).
import {test, beforeEach} from 'node:test'
import assert from 'node:assert/strict'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js'
import worker from '../src/index.js'
import {buildServer, INSTRUCTIONS} from '../../mcp/src/server.js'
import {_resetWriteWindow} from '../../mcp/src/write-tools.js'

const url = 'https://opengym-mcp.janw.eu/mcp'
const active = {MCP_HOSTNAME:'opengym-mcp.janw.eu', MCP_UPSTREAM_TOKEN:'a'.repeat(64)}
const uid = 'owner-1'
beforeEach(() => _resetWriteWindow())

const baseDoc = () => ({unit:'kg', workouts:[], routines:[{id:'r1', name:'Push', ex:[]}], customEx:[], exWeights:{},
  edited:{restSec:5}, restSec:120, _wid:'w-1', _ts:1})

// before(put): runs before the n-th PUT is judged, to play another device writing in between.
function makeEnv({doc = baseDoc(), rev = 7, before = {}} = {}) {
  const db = {doc, rev, puts: [], gets: 0}
  const profile = {fetch: async req => {
    const u = new URL(req.url)
    if (u.pathname === '/_internal/mcp-live-workouts') return Response.json({workouts: []})
    if (req.method === 'GET' && u.pathname === '/api/data/rev') return Response.json({rev: db.rev, wid: db.doc._wid})
    if (req.method === 'GET' && u.pathname === '/api/data') { db.gets++; return Response.json({state: structuredClone(db.doc), rev: db.rev}) }
    if (req.method === 'PUT' && u.pathname === '/api/data') {
      const body = await req.json()
      db.puts.push(body)
      before[db.puts.length]?.(db)
      if (body.baseRev !== db.rev || (body.baseWid && body.baseWid !== db.doc._wid))
        return Response.json({error:'conflict', rev: db.rev, state: structuredClone(db.doc)}, {status: 409})
      db.doc = {...body.state, _wid: 'w-' + (db.rev + 1)}
      db.rev++
      return Response.json({ok: true, rev: db.rev, wid: db.doc._wid})
    }
    return new Response('nope', {status: 404})
  }}
  const env = {...active,
    ACCOUNTS: {getByName: () => ({fetch: async () => Response.json({id: uid})})},
    PROFILES: {getByName: name => { assert.equal(name, 'profile:' + uid); return profile }}}
  return {env, db}
}

let nextId = 1
async function rpc(env, method, params = {}, token = 'a'.repeat(64)) {
  const res = await worker.fetch(new Request(url, {method:'POST', headers:{
    authorization:'Bearer ' + token, 'content-type':'application/json', accept:'application/json, text/event-stream'},
    body: JSON.stringify({jsonrpc:'2.0', id: nextId++, method, params})}), env, {})
  const text = await res.text()
  assert.equal(res.status, 200, text)
  return JSON.parse(text.startsWith('event:') ? text.split('\n').find(x => x.startsWith('data:')).slice(5).trim() : text).result
}
const callTool = async (env, name, args) => {
  const r = await rpc(env, 'tools/call', {name, arguments: args})
  return {isError: r.isError, ...JSON.parse(r.content[0].text.startsWith('{') ? r.content[0].text : '{"text":' + JSON.stringify(r.content[0].text) + '}')}
}
const PUSH = {name:'Legs', exercises:[{exercise:'barbell squat', sets:5, reps:5, weight:100}], weekdays:['tuesday','friday']}

test('tools/list and instructions match buildServer()', async () => {
  const [a, b] = InMemoryTransport.createLinkedPair()
  const server = buildServer()
  const client = new Client({name:'parity', version:'1'})
  await Promise.all([server.connect(b), client.connect(a)])
  const expected = (await client.listTools()).tools.map(t => ({name:t.name, annotations:t.annotations, description:t.description}))
  await client.close()
  const {env} = makeEnv()
  const got = (await rpc(env, 'tools/list')).tools.map(t => ({name:t.name, annotations:t.annotations, description:t.description}))
  assert.deepEqual(got, expected)
  for (const n of ['create_routine', 'update_routine', 'delete_routine', 'log_workout', 'update_workout', 'update_gyms', 'assign_workouts_gym'])
    assert.ok(got.some(t => t.name === n && t.annotations.readOnlyHint === false), n)
  assert.equal(got.find(t => t.name === 'delete_routine').annotations.destructiveHint, true)
  const init = await rpc(env, 'initialize', {protocolVersion:'2025-06-18', capabilities:{}, clientInfo:{name:'t', version:'1'}})
  assert.equal(init.instructions, INSTRUCTIONS)
})

test('create_routine dry_run previews and writes nothing', async () => {
  const {env, db} = makeEnv()
  const r = await callTool(env, 'create_routine', {...PUSH, dry_run: true})
  assert.equal(r.saved, false)
  assert.equal(r.dry_run, true)
  assert.equal(db.puts.length, 0)
  assert.equal(db.rev, 7)
})

test('create_routine saves to the ProfileDO, bumps the revision, and the next read sees it', async () => {
  const {env, db} = makeEnv()
  const r = await callTool(env, 'create_routine', PUSH)
  assert.equal(r.saved, true, JSON.stringify(r))
  assert.equal(r.revision, 8)
  assert.equal(db.puts.length, 1)
  assert.deepEqual([db.puts[0].baseRev, db.puts[0].baseWid], [7, 'w-1'])
  assert.equal(db.doc.routines.length, 2)
  const list = await callTool(env, 'list_routines', {})
  assert.ok(JSON.stringify(list).includes('Legs'))
})

test('a write that loses a race is merged onto the newer document, never lost', async () => {
  const {env, db} = makeEnv({before: {1: d => { d.doc.routines.push({id:'rX', name:'Other device', ex:[]}); d.doc._wid = 'w-x'; d.rev = 8 }}})
  const r = await callTool(env, 'create_routine', PUSH)
  assert.equal(r.saved, true, JSON.stringify(r))
  assert.equal(db.puts.length, 2)
  assert.equal(db.puts[1].baseRev, 8)
  const names = db.doc.routines.map(x => x.name).sort()
  assert.deepEqual(names, ['Legs', 'Other device', 'Push'])
})

test('expected_revision turns a concurrent change into a conflict and saves nothing', async () => {
  const {env, db} = makeEnv()
  const r = await callTool(env, 'update_routine', {routine_id:'r1', name:'Pull', expected_revision: 3})
  assert.equal(r.saved, false)
  assert.equal(r.conflict, true)
  assert.equal(db.puts.length, 0)
  assert.equal(db.doc.routines[0].name, 'Push')
  const raced = makeEnv({before: {1: d => { d.doc._wid = 'w-x'; d.rev = 8 }}})
  const r2 = await callTool(raced.env, 'update_routine', {routine_id:'r1', name:'Pull', expected_revision: 7})
  assert.equal(r2.conflict, true)
  assert.equal(raced.db.doc.routines[0].name, 'Push')
})

test('delete_routine refuses without confirm and expected_revision, deletes with both', async () => {
  const {env, db} = makeEnv()
  const noConfirm = await rpc(env, 'tools/call', {name:'delete_routine', arguments:{routine_id:'r1', expected_revision: 7}})
  assert.equal(noConfirm.isError, true)
  const noRev = await rpc(env, 'tools/call', {name:'delete_routine', arguments:{routine_id:'r1', confirm: true}})
  assert.equal(noRev.isError, true)
  assert.equal(db.puts.length, 0)
  const ok = await callTool(env, 'delete_routine', {routine_id:'r1', confirm: true, expected_revision: 7})
  assert.equal(ok.saved, true, JSON.stringify(ok))
  assert.equal(db.doc.routines.length, 0)
})

test('the gym tools are listed; one assign and one update round trip through the ProfileDO', async () => {
  const {env, db} = makeEnv({doc: {...baseDoc(), activeEquipId: 'a', equipProfiles: [
    {id: 'a', name: 'Vita Fitness', equipment: ['cable'], accV: 3, _ts: 1},
    {id: 'b', name: 'B9', equipment: [], accV: 3, _ts: 1}],
    workouts: [{id: 'w1', d: '2025-09-01', start: Date.parse('2025-09-01T10:00:00Z'), entries: [], prs: []}]}})
  const names = (await rpc(env, 'tools/list')).tools.map(t => t.name)
  for (const n of ['list_gyms', 'update_gyms', 'assign_workouts_gym']) assert.ok(names.includes(n), n)
  const gyms = await callTool(env, 'list_gyms', {})
  assert.deepEqual(gyms.gyms.map(g => [g.id, g.active, g.workouts]), [['a', true, 0], ['b', false, 0]])
  const dry = await callTool(env, 'assign_workouts_gym', {gym_id: 'b', from: '2025-09-01', to: '2025-09-01', dry_run: true})
  assert.equal(dry.saved, false)
  assert.equal(db.puts.length, 0)
  const assigned = await callTool(env, 'assign_workouts_gym', {gym_id: 'b', from: '2025-09-01', to: '2025-09-01'})
  assert.equal(assigned.saved, true, JSON.stringify(assigned))
  assert.equal(assigned.assigned, 1)
  assert.deepEqual(db.doc.workouts[0].gym, {id: 'b', name: 'B9'})
  const active = await callTool(env, 'update_gyms', {set_active: 'b'})
  assert.equal(active.saved, true, JSON.stringify(active))
  assert.equal(db.doc.activeEquipId, 'b')
  assert.equal(db.puts.length, 2)
})

test('log_workout dry_run writes nothing, a real call saves the workout', async () => {
  const {env, db} = makeEnv()
  const args = {exercises:[{exercise:'dumbbell curl', sets:[{reps:12, weight:12}, {reps:12, weight:12}]}]}
  const dry = await callTool(env, 'log_workout', {...args, dry_run: true})
  assert.equal(dry.dry_run, true)
  assert.equal(db.puts.length, 0)
  const r = await callTool(env, 'log_workout', args)
  assert.equal(r.logged, true, JSON.stringify(r))
  assert.equal(r.revision, 8)
  assert.equal(db.doc.workouts.length, 1)
  assert.equal(db.puts[0].baseRev, 7)
})

test('the in-process api reaches nothing but the profile', async () => {
  const {env} = makeEnv()
  env.PROFILES = {getByName: () => ({fetch: async req => {
    if (new URL(req.url).pathname === '/_internal/mcp-live-workouts') return Response.json({workouts: []})
    return Response.json({state: baseDoc(), rev: 1})
  }})}
  const realFetch = globalThis.fetch
  globalThis.fetch = () => { throw new Error('network used') }
  try { assert.equal((await callTool(env, 'create_routine', {...PUSH, dry_run: true})).dry_run, true) }
  finally { globalThis.fetch = realFetch }
})

test('auth and owner failures are unchanged for write tools', async () => {
  const {env} = makeEnv()
  const call = (e, headers) => worker.fetch(new Request(url, {method:'POST', headers:{'content-type':'application/json', ...headers},
    body: JSON.stringify({jsonrpc:'2.0', id:1, method:'tools/call', params:{name:'log_workout', arguments:{}}})}), e, {})
  assert.equal((await call(env, {})).status, 401)
  assert.equal((await call(env, {authorization:'Bearer ' + 'b'.repeat(64)})).status, 401)
  const noOwner = {...env, ACCOUNTS: {getByName: () => ({fetch: async () => Response.json({error:'x'}, {status: 503})})}}
  assert.equal((await call(noOwner, {authorization:'Bearer ' + 'a'.repeat(64)})).status, 503)
  const empty = {...env, PROFILES: {getByName: () => ({fetch: async req => new URL(req.url).pathname === '/api/data' ? Response.json({state: null, rev: 0}) : Response.json({workouts: []})})}}
  assert.equal((await call(empty, {authorization:'Bearer ' + 'a'.repeat(64)})).status, 503)
  const app = await worker.fetch(new Request('https://gym.example/mcp', {method:'POST'}), active, {})
  assert.equal(app.status, 404)
})
