// The calendar and activity tools against the real api/server.js in a child process, with scoped
// tokens made through the api's own routes and read as the HTTP server reads them (remote.js, then
// withProfile with the token's own scopes): what the server refuses, what it stores and stamps when
// they write, and what a device keeps when it syncs afterwards: one on 1.4.7's merge (its own code,
// from `git archive v1.4.7`), and one on this branch's. Needs api/'s dependencies (`npm ci` in
// api/), like log-workout.e2e.test.js: without them it skips on a laptop and fails in CI.
import { describe, test, expect, beforeAll, afterAll } from 'vitest'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { mergeStates } from '../../frontend/src/lib/sync-merge.ts'
import { withProfile } from '../src/state.js'
import { createRemoteProfile } from '../src/remote.js'
import { getWeekPlan } from '../src/tools.js'
import { setCoachWeekTool, setDayPlanTool, setWeekPlanTool } from '../src/plan-tools.js'
import { logActivity, updateActivity, getRecovery } from '../src/activity-tools.js'

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const API = path.join(REPO, 'api')
// The 1.4.7 app's merge, as its own code: the tag's libs, which load under plain node as the MCP
// image loads them (frontend/package.json, src/lib, api/coach/core). Upstream CI's shallow clone has
// no tags, so that half skips there; it runs wherever the tag is.
const HAVE_147 = (() => { try { execFileSync('git', ['-C', REPO, 'rev-parse', '--verify', '-q', 'v1.4.7^{commit}'], { stdio: 'ignore', timeout: 20000 }); return true } catch { return false } })()
if (!HAVE_147 && process.env.CI) console.warn('planning.e2e: no v1.4.7 tag in this clone, so the 1.4.7 merge check was skipped')
const HAVE_API = fs.existsSync(path.join(API, 'node_modules', '@simplewebauthn', 'server'))
if (!HAVE_API && process.env.CI) throw new Error('api/node_modules is missing: run `npm ci` in api/ before the MCP tests in CI')

// Prints mergeStates(a, b) of the module and the two documents it is given.
const OLD_MERGE = `
import fs from 'node:fs'
const [lib, a, b] = process.argv.slice(1)
const { mergeStates } = await import(lib)
process.stdout.write(JSON.stringify(mergeStates(JSON.parse(fs.readFileSync(a, 'utf8')), JSON.parse(fs.readFileSync(b, 'utf8')))))
`

const SECRET = crypto.randomBytes(32).toString('hex')
const UID = 'u_mcp_plan'
const sign = payload => payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url')
// A paired session (what a device syncs with) and a page session (to make tokens in Settings).
const SESSION = sign(`${UID}:${Date.now() + 86400000}:0`)
const PAGE = { Cookie: `gymsid=${sign(`${UID}:${Date.now() + 86400000}:0:c`)}`, 'Sec-Fetch-Site': 'same-origin' }
const pad = n => String(n).padStart(2, '0')
const localIso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
const plus = n => { const d = new Date(); d.setDate(d.getDate() + n); return localIso(d) }
const D = plus(2)
const ex = [{ id: '0025', sets: 3, reps: 5, weight: 100, mode: 'reps' }]
const DOC = {
  unit: 'kg', restSec: 120, weekStart: 1,
  routines: [{ id: 'r1', name: 'Push', ex, _ts: 1000 }, { id: 'r2', name: 'Pull', ex, _ts: 1000 }],
  week: { 1: ['r1'], 4: ['r2'] }, dayPlan: {}, queue: null,
  workouts: [], customEx: [], bodyweight: [{ d: plus(-3), w: 80, t: 1000 }],
  activities: {
    a1: { d: plus(-1), sport: 'run', min: 40, src: 'manual', _ts: 1000 },
    a2: { d: plus(-2), sport: 'climb', min: 90, src: 'manual', _ts: 1000 },
  },
  deleted: {}, edited: { restSec: 900 },
  _rev: 5, _wid: 'w-seed', _ts: 1000,
}

let child, dataDir, oldDir, base, log = '', before
const tok = {}
const file = () => path.join(dataDir, `state-${UID}.json`)
const stored = () => JSON.parse(fs.readFileSync(file(), 'utf8'))
const deviceRead = async () => (await (await fetch(base + '/api/data', { headers: { authorization: 'Bearer ' + SESSION } })).json()).state
// A tool call as the HTTP server makes one (http.js): the token's profile read through the api,
// with the scopes the api says it holds, around the call.
const as = async (token, fn) => {
  const remote = createRemoteProfile({ base, token })
  await remote.refresh()
  return withProfile(remote.snapshot(), fn)
}
// Every body the tools PUT, to show what they send.
const puts = []
const fetchImpl = (url, opts = {}) => {
  if (opts.method === 'PUT') puts.push(JSON.parse(opts.body))
  return fetch(url, opts)
}

describe.skipIf(!HAVE_API)('the calendar and activity tools against the real api', () => {
  beforeAll(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-mcp-plan-'))
    fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 })
    fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: [{ id: UID, name: 'Plan', created: new Date().toISOString() }], creds: [], subs: [], invites: [] }))
    fs.writeFileSync(file(), JSON.stringify(DOC))
    child = spawn(process.execPath, ['server.js'], {
      cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost' },
    })
    child.stderr.on('data', d => { log += d })
    const port = await new Promise((resolve, reject) => {
      const give = setTimeout(() => reject(new Error('server never announced a port:\n' + log)), 20000)
      child.stdout.on('data', d => {
        log += d
        const m = /gym-api on :(\d+)/.exec(log)
        if (m) { clearTimeout(give); resolve(+m[1]) }
      })
      child.once('exit', code => { clearTimeout(give); reject(new Error(`server exited (${code}):\n${log}`)) })
    })
    base = `http://127.0.0.1:${port}`
    const mint = async scopes => {
      const r = await fetch(base + '/api/tokens', { method: 'POST', headers: { ...PAGE, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'test', scopes }) })
      const b = await r.json()
      if (!b?.token) throw new Error('no token: ' + JSON.stringify(b))
      return b.token
    }
    tok.plansApply = await mint({ plans: 'apply', workouts: 'view' })
    tok.plansOnly = await mint({ plans: 'apply' })
    tok.workoutsApply = await mint({ workouts: 'apply', plans: 'view' })
    tok.viewOnly = await mint({ plans: 'view', workouts: 'view' })
    // A device's copy, synced before any of the writes.
    before = await deviceRead()
  }, 30000)
  afterAll(() => {
    child?.kill('SIGKILL')
    if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true })
    if (oldDir) fs.rmSync(oldDir, { recursive: true, force: true })
  })

  test('a token that may only see the category, or holds the other one, is refused; nothing is stored', async () => {
    const was = fs.readFileSync(file(), 'utf8')
    const refused = { code: 'ESCOPE' }
    for (const token of [tok.viewOnly, tok.workoutsApply]) {
      await expect(as(token, () => setCoachWeekTool.handler({ sessions: ['r1'] }, { fetchImpl }))).rejects.toMatchObject(refused)
      await expect(as(token, () => setDayPlanTool.handler({ date: D, plan: 'rest' }, { fetchImpl }))).rejects.toMatchObject(refused)
      await expect(as(token, () => setWeekPlanTool.handler({ days: { sunday: ['r2'] } }, { fetchImpl }))).rejects.toMatchObject(refused)
    }
    for (const token of [tok.viewOnly, tok.plansApply]) {
      await expect(as(token, () => logActivity.handler({ sport: 'run', minutes: 30 }, { fetchImpl }))).rejects.toMatchObject(refused)
      await expect(as(token, () => updateActivity.handler({ activity_id: 'a1', minutes: 41 }, { fetchImpl }))).rejects.toMatchObject(refused)
    }
    expect(fs.readFileSync(file(), 'utf8')).toBe(was)
  })

  test('each tool reads with the scopes its token holds: what it cannot read, it says', async () => {
    expect(await as(tok.plansOnly, () => getWeekPlan.handler({}))).toMatchObject({ history: 'not_readable' })
    expect((await as(tok.plansApply, () => getWeekPlan.handler({}))).history).toBeUndefined()
    expect(await as(tok.workoutsApply, () => getRecovery.handler({}))).toMatchObject({ bodyweight: 'not_readable' })
    expect(await as(SESSION, () => getRecovery.handler({}))).toMatchObject({ bodyweight: 'last_weigh_in' })
  })

  // The three writes, made once for the tests below: the stamps they leave, and the merges of a
  // device that syncs afterwards.
  describe('after a coach week, a date and an activity correction are written', () => {
    let t0
    const saved = []
    beforeAll(async () => {
      t0 = Date.now()
      puts.length = 0
      saved.push((await as(tok.plansApply, () => setCoachWeekTool.handler({ sessions: ['r1', 'r2'], label: 'W1' }, { fetchImpl }))).saved)
      saved.push((await as(tok.plansApply, () => setDayPlanTool.handler({ date: D, plan: ['r1', 'r2'] }, { fetchImpl }))).saved)
      saved.push((await as(tok.workoutsApply, () => updateActivity.handler({ activity_id: 'a1', minutes: 50 }, { fetchImpl }))).saved)
    }, 30000)

    test('the server stamps the coach week and the date; the activity keeps the stamp it was given', () => {
      expect(saved).toEqual([true, true, true])
      expect(puts).toHaveLength(3)
      // The stamps are the server's to write: a token never reads or sends them.
      for (const b of puts) for (const k of ['edited', 'deleted']) expect(k in b.state, k).toBe(false)
      const S = stored()
      expect(S.queue).toMatchObject({ ids: ['r1', 'r2'], label: 'W1' })
      expect(S.edited.queue).toBeGreaterThanOrEqual(t0)
      expect(S.dayPlan[D]).toBe('r1')
      expect(S.dayPlanIds[D]).toEqual(['r1', 'r2'])
      expect(S.edited[`dayPlan.${D}`]).toBeGreaterThanOrEqual(t0)
      expect(S.edited[`dayPlanIds.${D}`]).toBeGreaterThanOrEqual(t0)
      expect(S.activities.a1).toMatchObject({ min: 50, src: 'manual' })
      expect(S.activities.a1._ts).toBeGreaterThanOrEqual(t0)
      expect(S.activities.a2).toEqual(DOC.activities.a2)
      expect(S.restSec).toBe(120)
      expect(S.edited.restSec).toBe(900)
    })

    const deviceAndServer = async () => {
      const server = await deviceRead()
      // The device's copy: the profile as it read it before the writes, with a change of its own
      // made since, stamped as the app stamps a setting, and newer as a whole.
      const device = structuredClone(before)
      device.restSec = 60
      device.edited = { ...device.edited, restSec: Date.now() }
      device._ts = Date.now() + 60000
      return { device, server }
    }
    const keepsAll = merged => {
      expect(merged.queue).toMatchObject({ ids: ['r1', 'r2'], label: 'W1' })
      expect(merged.dayPlan[D]).toBe('r1')
      expect(merged.dayPlanIds[D]).toEqual(['r1', 'r2'])
      expect(merged.activities.a1.min).toBe(50)
      expect(merged.activities.a2).toEqual(DOC.activities.a2)
      expect(merged.restSec).toBe(60)
    }

    test('a device on this branch\'s merge that syncs after the writes keeps them, and its own change', async () => {
      const { device, server } = await deviceAndServer()
      expect(device.queue ?? null).toBe(null)
      keepsAll(mergeStates(device, server))
      keepsAll(mergeStates(server, device))
    })

    test.skipIf(!HAVE_147)('a device on the 1.4.7 app\'s own merge keeps them too', async () => {
      oldDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-147-'))
      const tar = execFileSync('git', ['-C', REPO, 'archive', 'v1.4.7', 'frontend/package.json', 'frontend/src/lib', 'frontend/src/types', 'api/coach/core'], { maxBuffer: 1 << 28, timeout: 20000 })  // the exercise data alone is megabytes
      execFileSync('tar', ['-x', '-C', oldDir], { input: tar, timeout: 20000 })
      const { device, server } = await deviceAndServer()
      fs.writeFileSync(path.join(oldDir, 'a.json'), JSON.stringify(device))
      fs.writeFileSync(path.join(oldDir, 'b.json'), JSON.stringify(server))
      // Under plain node, as the app's code ran on its own: not through vitest's module loader.
      const merge = (a, b) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', OLD_MERGE,
        pathToFileURL(path.join(oldDir, 'frontend', 'src', 'lib', 'sync-merge.ts')).href, path.join(oldDir, a), path.join(oldDir, b)], { maxBuffer: 1 << 26, timeout: 20000 }).toString())
      keepsAll(merge('a.json', 'b.json'))
      keepsAll(merge('b.json', 'a.json'))
    })
  })

  // Saves through set_week_plan and log_activity, and the end sweep, from whatever the profile holds
  // when it starts: it ends a running coach week first, so it needs no other test before or after it.
  describe('a weekly plan, an activity, and a coach week ended over a date the user set', () => {
    const FAR = plus(20)
    const mine = []
    const spy = (url, opts = {}) => {
      if (opts.method === 'PUT') mine.push(JSON.parse(opts.body))
      return fetch(url, opts)
    }
    const plan = fn => as(tok.plansApply, fn)
    let t0, tEnd, week, logged, coach, dry, ended, pinned
    beforeAll(async () => {
      t0 = Date.now()
      if ((await plan(() => getWeekPlan.handler({}))).coach_week) {
        const r = await plan(() => setCoachWeekTool.handler({ end: true, replace: true }, { fetchImpl: spy }))
        if (!r.saved) throw new Error('could not end the running week: ' + JSON.stringify(r))
      }
      week = await plan(() => setWeekPlanTool.handler({ days: { saturday: ['r2'] } }, { fetchImpl: spy }))
      // Yesterday, so its start is in the past whatever the time now.
      logged = await as(tok.workoutsApply, () => logActivity.handler({ sport: 'swim', minutes: 25, date: plus(-1), start: '06:15' }, { fetchImpl: spy }))
      // The user's own date, set in the weekly plan before any coach week holds its routines.
      const day = await plan(() => setDayPlanTool.handler({ date: FAR, plan: ['r2', 'r1'] }, { fetchImpl: spy }))
      if (!day.saved) throw new Error('could not set ' + FAR + ': ' + JSON.stringify(day))
      coach = await plan(() => setCoachWeekTool.handler({ sessions: ['r1', 'r2'], label: 'W2' }, { fetchImpl: spy }))
      // A device synced while the date was still set.
      pinned = await deviceRead()
      dry = await plan(() => setCoachWeekTool.handler({ end: true, dry_run: true }, { fetchImpl: spy }))
      tEnd = Date.now()
      ended = await plan(() => setCoachWeekTool.handler({ end: true }, { fetchImpl: spy }))
    }, 60000)

    test('set_week_plan and log_activity save, and the server stamps what they wrote', () => {
      expect(week).toMatchObject({ saved: true })
      expect(logged).toMatchObject({ saved: true, activity: { sport: 'swim', minutes: 25 } })
      for (const b of mine) for (const k of ['edited', 'deleted']) expect(k in b.state, k).toBe(false)
      const S = stored()
      expect(S.week[6]).toEqual(['r2'])
      expect(S.edited['week.6']).toBeGreaterThanOrEqual(t0)
      const id = logged.activity.id
      expect(S.activities[id]).toMatchObject({ d: plus(-1), sport: 'swim', min: 25, src: 'manual' })
      expect(S.activities[id]._ts).toBeGreaterThanOrEqual(t0)
    }, 20000)

    test('end lists the date it sweeps in the dry run and the save, and the server stamps its removal', async () => {
      expect(coach.saved).toBe(true)
      const cleared = [{ date: FAR, routine_ids: ['r2', 'r1'], routine_names: ['Pull', 'Push'] }]
      expect(dry).toMatchObject({ saved: false, dry_run: true, would_save: { ended: { label: 'W2', cleared } } })
      expect(ended).toMatchObject({ saved: true, ended: { label: 'W2', cleared }, coach_week: null })
      const S = stored()
      expect(S.queue ?? null).toBe(null)
      expect(FAR in (S.dayPlan || {})).toBe(false)
      expect(FAR in (S.dayPlanIds || {})).toBe(false)
      expect(S.edited[`dayPlan.${FAR}`]).toBeGreaterThanOrEqual(tEnd)
      expect(S.edited[`dayPlanIds.${FAR}`]).toBeGreaterThanOrEqual(tEnd)
      // A device that synced while the date was set does not bring it back.
      const server = await deviceRead()
      for (const merged of [mergeStates(pinned, server), mergeStates(server, pinned)]) {
        expect(FAR in (merged.dayPlan || {})).toBe(false)
        expect(merged.queue ?? null).toBe(null)
      }
    }, 20000)
  })
})
