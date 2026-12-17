// list_gyms, update_gyms and assign_workouts_gym against the stand-in api of write-tools.test.js
// (node:http answering /api/me and /api/data the way api/server.js does). The reads come from the
// seeded state, the writes are what the stand-in receives. The arithmetic (the split, the trophy
// recompute) is in frontend/src/lib: gym-split.test.js and record-rebuild.test.js.
import { describe, test, expect, beforeEach, afterEach } from 'vitest'
import http from 'node:http'
import { listGyms, updateGymsTool, assignWorkoutsGymTool } from '../src/gym-tools.js'
import { toolAllowed } from '../src/server.js'
import { _resetWriteWindow } from '../src/write-tools.js'
import { _seedStateForTests } from '../src/state.js'

const TOKEN = 'tok.secret-value'
const UID = 'test-uid' // the uid _seedStateForTests gives the local state

let api
function stubApi(doc) {
  const s = { doc: structuredClone(doc), rev: 7, puts: [] }
  const server = http.createServer(async (req, res) => {
    const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
    if (req.headers.authorization !== 'Bearer ' + TOKEN) return send(401, { error: 'not signed in' })
    if (req.url === '/api/me') return send(200, { user: { id: UID, name: 'Matt' } })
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
afterEach(() => api?.server.close())
beforeEach(() => _resetWriteWindow())

const CABLE = '0160'
const day = (d, gym, w = 80) => ({ id: 'w' + d, d, start: Date.parse(d + 'T10:00:00Z'), end: Date.parse(d + 'T11:00:00Z'), ...(gym ? { gym: { id: gym, name: gym === 'a' ? 'Vita Fitness' : 'B9' } } : {}), entries: [{ id: CABLE, sets: [{ w, r: 5, done: true }] }], prs: [] })
const DOC = () => ({
  unit: 'kg', routines: [], customEx: [], exWeights: {}, restSec: 120, _wid: 'w-abc', _ts: 1,
  edited: { restSec: 5 },
  equipProfiles: [{ id: 'a', name: 'Vita Fitness', equipment: ['cable', 'dumbbell'], accV: 3, machines: ['cable'], _ts: 1 }, { id: 'b', name: 'B9', equipment: ['barbell'], accV: 3, _ts: 1 }],
  activeEquipId: 'a',
  workouts: [day('2025-09-01', 'a'), day('2025-09-05', null), day('2026-08-20', null, 90)],
})
const env = () => api.env
const seed = () => _seedStateForTests({ ...DOC(), _rev: 7 })

describe('list_gyms', () => {
  beforeEach(async () => { api = await stubApi(DOC()); seed() })

  test('the gyms, which is active, the workouts per gym, and the unlabelled ones', async () => {
    const r = await listGyms.handler({})
    expect(r.gyms).toEqual([
      { id: 'a', name: 'Vita Fitness', active: true, workouts: 1 },
      { id: 'b', name: 'B9', active: false, workouts: 0 },
    ])
    expect(r.unlabelled).toEqual({ count: 2, first: '2025-09-05', last: '2026-08-20' })
    expect(r.per_gym_exercises).toEqual([])
    expect(r.equipment_filter_on).toBe(false)
  })
})

describe('update_gyms', () => {
  beforeEach(async () => { api = await stubApi(DOC()) })

  test('a new gym starts with the equipment of the active one, stamped, and says so', async () => {
    const r = await updateGymsTool.handler({ create: [{ name: 'Home' }] }, { env: env() })
    expect(r.saved).toBe(true)
    expect(r.changes.created[0]).toMatchObject({ name: 'Home', copied_equipment_from: { id: 'a', name: 'Vita Fitness' } })
    const p = api.doc.equipProfiles.find(x => x.name === 'Home')
    expect(p.equipment).toEqual(['cable', 'dumbbell'])
    expect(p.machines).toEqual(['cable'])
    expect(typeof p._ts).toBe('number')
    expect(p._ts).toBeGreaterThan(1)
  })

  test('set_active switches the gym and stamps the setting in edited, like the app', async () => {
    const before = Date.now()
    const r = await updateGymsTool.handler({ set_active: 'b' }, { env: env() })
    expect(r.saved).toBe(true)
    expect(api.doc.activeEquipId).toBe('b')
    expect(api.doc.edited.activeEquipId).toBeGreaterThanOrEqual(before)
    expect(r.gyms.find(g => g.id === 'b').active).toBe(true)
  })

  test('per_gym keeps an exercise per gym through withExGym: stamped, with the brand at that gym', async () => {
    const before = Date.now()
    const r = await updateGymsTool.handler({ per_gym: [{ exercise: CABLE, on: true, brand: 'Life Fitness', gym_id: 'b' }] }, { env: env() })
    expect(r.saved).toBe(true)
    const e = api.doc.exGym[CABLE]
    expect(e.split).toBe(true)
    expect(e.brands).toEqual({ b: 'Life Fitness' })
    expect(e._ts).toBeGreaterThanOrEqual(before)
    expect(r.per_gym_exercises).toEqual([{ id: CABLE, name: expect.any(String), brands: { B9: 'Life Fitness' } }])
  })

  test('dry_run saves nothing and shows what would be saved', async () => {
    const r = await updateGymsTool.handler({ create: [{ name: 'Home' }], dry_run: true }, { env: env() })
    expect(r.saved).toBe(false)
    expect(r.dry_run).toBe(true)
    expect(r.would_save.gyms.map(g => g.name)).toEqual(['Vita Fitness', 'B9', 'Home'])
    expect(api.puts).toHaveLength(0)
  })

  test('a name taken (any case) or too long is a problem, nothing is saved', async () => {
    const dup = await updateGymsTool.handler({ create: [{ name: ' vita FITNESS ' }] }, { env: env() })
    expect(dup.saved).toBe(false)
    expect(dup.problems[0]).toMatchObject({ field: 'name' })
    const long = await updateGymsTool.handler({ rename: [{ gym_id: 'b', name: 'x'.repeat(41) }] }, { env: env() })
    expect(long.problems[0]).toMatchObject({ field: 'rename' })
    expect(api.puts).toHaveLength(0)
  })

  test('an unknown exercise or gym id is a problem with candidates, not a guess', async () => {
    const r = await updateGymsTool.handler({ per_gym: [{ exercise: 'no such machine xyz', on: true }], set_active: 'nope' }, { env: env() })
    expect(r.saved).toBe(false)
    expect(r.problems.map(p => p.field)).toEqual(['set_active', 'per_gym'])
    expect(r.problems[0].candidates.map(c => c.id)).toEqual(['a', 'b'])
    expect(api.puts).toHaveLength(0)
  })

  test('expected_revision that moved is a conflict: nothing saved', async () => {
    const r = await updateGymsTool.handler({ set_active: 'b', expected_revision: 6 }, { env: env() })
    expect(r).toMatchObject({ saved: false, conflict: true, revision: 7 })
    expect(api.puts).toHaveLength(0)
  })

  test('nothing to change is refused without a request', async () => {
    const r = await updateGymsTool.handler({}, { env: env() })
    expect(r.saved).toBe(false)
    expect(api.puts).toHaveLength(0)
  })
})

describe('assign_workouts_gym', () => {
  beforeEach(async () => { api = await stubApi(DOC()) })

  test('assigns only the unlabelled workouts in the range, stamps them, and reports the skip', async () => {
    const r = await assignWorkoutsGymTool.handler({ gym_id: 'b', from: '2025-09-01', to: '2025-12-31' }, { env: env() })
    expect(r.saved).toBe(true)
    expect(r.assigned).toBe(1)
    expect(r.skipped_with_gym).toBe(1)
    expect(r.date_range).toEqual({ from: '2025-09-01', to: '2025-12-31' })
    const byDay = Object.fromEntries(api.doc.workouts.map(w => [w.d, w]))
    expect(byDay['2025-09-05'].gym).toEqual({ id: 'b', name: 'B9' })
    expect(typeof byDay['2025-09-05']._ts).toBe('number')
    expect(byDay['2025-09-01'].gym).toEqual({ id: 'a', name: 'Vita Fitness' })
    expect(byDay['2026-08-20'].gym).toBeUndefined()
  })

  test('only_unlabelled false moves a workout to the other gym', async () => {
    const r = await assignWorkoutsGymTool.handler({ gym_id: 'b', from: '2025-09-01', to: '2025-12-31', only_unlabelled: false }, { env: env() })
    expect(r.assigned).toBe(2)
    expect(r.skipped_with_gym).toBe(0)
    expect(api.doc.workouts.find(w => w.d === '2025-09-01').gym.id).toBe('b')
  })

  test('the trophies are recomputed after the assignment, and the answer says what changed', async () => {
    const r = await assignWorkoutsGymTool.handler({ gym_id: 'b', from: '2025-09-05', to: '2025-09-05' }, { env: env() })
    expect(r.recomputed).toBe(true)
    expect(r.trophies).toEqual({ added: expect.any(Array), removed: expect.any(Array) })
    expect(r.saved).toBe(true)
  })

  test('a dry run saves nothing and previews the counts', async () => {
    const r = await assignWorkoutsGymTool.handler({ gym_id: 'b', dry_run: true }, { env: env() })
    expect(r.saved).toBe(false)
    expect(r.would_save.assigned).toBe(2)
    expect(api.puts).toHaveLength(0)
  })

  test('a scoped dry run previews only the trophies dated inside the range, and saves nothing', async () => {
    const r = await assignWorkoutsGymTool.handler({ gym_id: 'b', from: '2025-09-05', to: '2025-09-05', dry_run: true }, { env: env() })
    expect(r.saved).toBe(false)
    expect(r.would_save.date_range).toEqual({ from: '2025-09-05', to: '2025-09-05' })
    expect(r.would_save.recomputed).toBe(true)
    const dates = [...r.would_save.trophies.added, ...r.would_save.trophies.removed].map(t => t.date)
    expect(dates.every(d => d === '2025-09-05')).toBe(true)
    expect(api.puts).toHaveLength(0)
  })

  test('recompute_trophies: false in a range changes no trophy and says so', async () => {
    const r = await assignWorkoutsGymTool.handler({ gym_id: 'b', from: '2025-09-01', to: '2025-12-31', recompute_trophies: false, dry_run: true }, { env: env() })
    expect(r.would_save).toMatchObject({ recomputed: false, trophies: { added: [], removed: [] } })
  })

  test('an expected_revision that moved is a conflict: nothing saved', async () => {
    const r = await assignWorkoutsGymTool.handler({ gym_id: 'b', expected_revision: 3 }, { env: env() })
    expect(r).toMatchObject({ saved: false, conflict: true })
    expect(api.puts).toHaveLength(0)
  })

  test('nothing in range to change saves nothing', async () => {
    const r = await assignWorkoutsGymTool.handler({ gym_id: 'a', from: '2025-09-01', to: '2025-09-01', recompute_trophies: false }, { env: env() })
    expect(r.saved).toBe(false)
    expect(r.unchanged).toBe(true)
    expect(api.puts).toHaveLength(0)
  })

  test('an unknown gym is a problem; a backwards range too', async () => {
    const a = await assignWorkoutsGymTool.handler({ gym_id: 'zz' }, { env: env() })
    expect(a.problems[0]).toMatchObject({ field: 'gym_id' })
    const b = await assignWorkoutsGymTool.handler({ gym_id: 'a', from: '2026-01-01', to: '2025-01-01' }, { env: env() })
    expect(b.problems[0]).toMatchObject({ field: 'from' })
    expect(api.puts).toHaveLength(0)
  })
})

describe('scopes', () => {
  test('a token sees list_gyms with plans to view, and needs apply for the writes', () => {
    expect(toolAllowed('list_gyms', { plans: 'view' })).toBe(true)
    expect(toolAllowed('list_gyms', { workouts: 'view' })).toBe(false)
    expect(toolAllowed('update_gyms', { plans: 'view' })).toBe(false)
    expect(toolAllowed('update_gyms', { plans: 'apply' })).toBe(true)
    expect(toolAllowed('assign_workouts_gym', { workouts: 'apply' })).toBe(true)
    expect(toolAllowed('assign_workouts_gym', { plans: 'apply' })).toBe(false)
    expect(toolAllowed('assign_workouts_gym', null)).toBe(true)
  })
})
