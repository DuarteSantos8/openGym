// update_workout and delete_workout against the real api/server.js in a child process: what the
// server stores, and that the removal is on record for the other devices.
// Needs api/'s dependencies (`npm ci` in api/). Without them it skips on a laptop and fails in CI,
// so a green run there always means it ran.
import { describe, test, expect, beforeAll, afterAll } from 'vitest'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'api')
const HAVE_API = fs.existsSync(path.join(API, 'node_modules', '@simplewebauthn', 'server'))
if (!HAVE_API && process.env.CI) throw new Error('api/node_modules is missing: run `npm ci` in api/ before the MCP tests in CI')

const SECRET = crypto.randomBytes(32).toString('hex')
const UID = 'u_mcp_edit'
const mint = uid => {
  const payload = `${uid}:${Date.now() + 86400000}:0`
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url')
}
const TOKEN = mint(UID)
const at = (d, hh) => new Date(`${d}T${hh}:00`).getTime()
// A document the way a device leaves it: settings, a routine, a workout, the records of edits.
const DOC = {
  unit: 'kg', restSec: 120, effort: 'rir', targetW: 80,
  routines: [{ id: 'r1', name: 'Push', ex: [{ id: '0025', sets: 3, reps: 5, weight: 100, mode: 'reps' }], _ts: 1000 }],
  week: { 1: ['r1'] },
  workouts: [{ id: 'w-old', d: '2026-10-13', start: at('2026-10-13', '18:00'), end: at('2026-10-13', '19:00'), routineIds: ['r1'], routineId: 'r1', name: 'Push', prs: [], entries: [{ id: '0025', sets: [{ w: 100, r: 5, done: true }], topW: 100, target: null }] }],
  exWeights: { '0025': { w: 100, d: '2026-10-13' } },
  customEx: [], bodyweight: [{ d: '2026-10-13', w: 80, t: 1000 }],
  deleted: {}, edited: { restSec: 900, effort: 900 },
  _rev: 5, _wid: 'w-seed', _ts: 1000,
}

let child, dataDir, base, log = ''
const get = async p => (await fetch(base + p, { headers: { authorization: 'Bearer ' + TOKEN } })).json()
const stored = () => JSON.parse(fs.readFileSync(path.join(dataDir, `state-${UID}.json`), 'utf8'))

describe.skipIf(!HAVE_API)('update_workout and delete_workout against the real api', () => {
  let tools
  beforeAll(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-mcp-edit-'))
    fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 })
    fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ users: [{ id: UID, name: 'Matt', created: new Date().toISOString() }], creds: [], subs: [], invites: [] }))
    fs.writeFileSync(path.join(dataDir, `state-${UID}.json`), JSON.stringify(DOC))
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
    process.env.OPENGYM_DATA = dataDir
    process.env.OPENGYM_UID = UID
    tools = await import('../src/workout-edit-tools.js')
  }, 30000)
  afterAll(() => {
    child?.kill('SIGKILL')
    if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true })
  })

  const env = () => ({ OPENGYM_URL: base, OPENGYM_TOKEN: TOKEN })

  test('an edit is stored as the app stores one, over the revision it read', async () => {
    const dry = await tools.updateWorkoutTool.handler({ workout_id: 'w-old', exercises: [{ position: 1, sets: [{ reps: 5, weight: 100 }, { reps: 3, weight: 100 }] }], dry_run: true }, { env: env() })
    expect(dry).toMatchObject({ saved: false, dry_run: true })
    expect(stored()._rev).toBe(5)
    const r = await tools.updateWorkoutTool.handler({ workout_id: 'w-old', expected_revision: 5, exercises: [{ position: 1, sets: [{ reps: 5, weight: 100 }, { reps: 3, weight: 100 }] }] }, { env: env() })
    expect(r.saved).toBe(true)
    const w = stored().workouts.find(x => x.id === 'w-old')
    expect(w.entries[0].sets.map(s => [s.w, s.r])).toEqual([[100, 5], [100, 3]])
    expect(stored().routines).toEqual(DOC.routines)
  })

  test('a stale revision saves nothing', async () => {
    const rev = stored()._rev
    const r = await tools.deleteWorkoutTool.handler({ workout_id: 'w-old', confirm: true, expected_revision: rev - 1 }, { env: env() })
    expect(r).toMatchObject({ saved: false, conflict: true })
    expect(r.message).toContain('get_workout')
    expect(stored().workouts).toHaveLength(1)
  })

  test('a delete is on record, which is how the other devices learn to drop it (lib/sync-merge.js)', async () => {
    const r = await tools.deleteWorkoutTool.handler({ workout_id: 'w-old', confirm: true, expected_revision: stored()._rev }, { env: env() })
    expect(r).toMatchObject({ saved: true, deleted: { workout_id: 'w-old' } })
    const after = stored()
    expect(after.workouts).toEqual([])
    expect(Object.keys(after.deleted?.workouts || {})).toContain('w-old')
  })
})
