// Tests for mcp/src/state.js — the uid/config resolution and what a read failure looks like.
// state.js reads OPENGYM_DATA at module load and caches module-globally, so each case stubs the
// env and imports a fresh copy. Temp dirs only; nothing here touches a real profile.
import { describe, test, expect, afterEach, afterAll, vi } from 'vitest'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const DB = JSON.stringify({
  users: [{ id: 'alex', name: 'Alex', created: '2026-01-01' }],
  creds: [], subs: [], invites: []
})
const DB_MANY = JSON.stringify({
  users: [
    { id: 'alex', name: 'Alex', created: '2026-01-01' },
    { id: 'secret-partner-uid', name: 'Someone Else', created: '2026-02-02' },
    { id: 'third-account', name: 'Third', created: '2026-03-03' }
  ],
  creds: [], subs: [], invites: []
})

const dirs = []
function mk(files) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-state-'))
  dirs.push(d)
  for (const [f, body] of Object.entries(files)) {
    if (body === null) fs.mkdirSync(path.join(d, f))            // a directory where a file belongs
    else fs.writeFileSync(path.join(d, f), body)
  }
  return d
}

// A fresh state.js bound to `dir`.
async function load(dir, uid = 'alex') {
  vi.resetModules()
  vi.stubEnv('OPENGYM_DATA', dir)
  vi.stubEnv('OPENGYM_UID', uid)
  return import('../src/state.js')
}

afterEach(() => { vi.unstubAllEnvs() })
afterAll(() => { dirs.forEach(d => fs.rmSync(d, { recursive: true, force: true })) })

describe('a read failure is not "you never signed in"', () => {
  test('without a watcher, a state file that goes away stops being served from the cache (#653)', async () => {
    const dir = mk({ 'db.json': DB, 'state-alex.json': JSON.stringify({ unit: 'lb' }) })
    const watch = vi.spyOn(fs, 'watch').mockImplementation(() => { throw new Error('no fs.watch here') })
    try {
      const { getState } = await load(dir)
      expect(getState().unit).toBe('lb')
      fs.rmSync(path.join(dir, 'state-alex.json'))
      expect(getState()).toBeNull()
      fs.writeFileSync(path.join(dir, 'state-alex.json'), JSON.stringify({ unit: 'kg' }))
      expect(getState().unit).toBe('kg')
    } finally { watch.mockRestore() }
  })

  test('the disk reader survives a watched data directory being removed and restored', () => {
    const dir = mk({ 'db.json': DB, 'state-alex.json': '{"unit":"lb"}' })
    const stateModule = new URL('../src/state.js', import.meta.url)
    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', `
      import assert from 'node:assert/strict'
      import fs from 'node:fs'
      import path from 'node:path'
      import { setTimeout } from 'node:timers/promises'
      import { getState } from ${JSON.stringify(stateModule.href)}

      const dir = process.env.OPENGYM_DATA
      const stateFile = path.join(dir, 'state-alex.json')
      const dbFile = path.join(dir, 'db.json')
      const db = fs.readFileSync(dbFile)
      assert.equal(getState().unit, 'lb')
      fs.unlinkSync(stateFile)
      fs.unlinkSync(dbFile)
      fs.rmdirSync(dir)
      // Keep the subprocess alive long enough for the unref'd watcher to report the deletion.
      await setTimeout(250)
      assert.equal(getState(), null)
      fs.mkdirSync(dir)
      fs.writeFileSync(dbFile, db)
      fs.writeFileSync(stateFile, '{"unit":"kg"}')
      assert.equal(getState().unit, 'kg')
    `], { env: { ...process.env, OPENGYM_DATA: dir, OPENGYM_UID: 'alex' }, encoding: 'utf8', timeout: 5000 })
    expect(result.error).toBeUndefined()
    expect(result.status, result.stderr).toBe(0)
  })

  test('no state file at all is still null — that account really has never synced', async () => {
    const { getState } = await load(mk({ 'db.json': DB }))
    expect(getState()).toBeNull()
  })

  test('a corrupt state file throws EIO naming the parse failure', async () => {
    const { getState } = await load(mk({ 'db.json': DB, 'state-alex.json': '{ not json' }))
    let err = null
    try { getState() } catch (e) { err = e }
    expect(err).toBeTruthy()
    expect(err.code).toBe('EIO')
    expect(err.message).toMatch(/state-alex\.json is not valid JSON/)
    expect(err.message).not.toMatch(/sign in/i)
  })

  test('a state file that cannot be read throws EIO naming the failure, not null', async () => {
    const { getState } = await load(mk({ 'db.json': DB, 'state-alex.json': null }))
    let err = null
    try { getState() } catch (e) { err = e }
    expect(err).toBeTruthy()
    expect(err.code).toBe('EIO')
    expect(err.message).toMatch(/cannot read state-alex\.json: EISDIR/)
  })

  test('a permission failure names the file, not the server\'s path', async () => {
    const dir = mk({ 'db.json': DB, 'state-alex.json': '{}' })
    const file = path.join(dir, 'state-alex.json')
    const { getState } = await load(dir)
    const readFile = fs.readFileSync
    const read = vi.spyOn(fs, 'readFileSync').mockImplementation((requested, ...options) => {
      if (requested === file) {
        throw Object.assign(new Error(`permission denied, open '${file}'`), { code: 'EACCES' })
      }
      return readFile(requested, ...options)
    })
    let err
    try { getState() } catch (e) { err = e } finally { read.mockRestore() }
    expect(err).toBeInstanceOf(Error)
    expect(err.code).toBe('EIO')
    expect(err.message).toMatch(/cannot read state-alex\.json: EACCES/)
    expect(err.message).not.toContain(dir)
  })

  test('a good state file still loads, with the app defaults merged in', async () => {
    const { getState } = await load(mk({ 'db.json': DB, 'state-alex.json': JSON.stringify({ unit: 'lb', routines: [{ id: 'r1', name: 'R', ex: [] }] }) }))
    const S = getState()
    expect(S.unit).toBe('lb')
    expect(S.routines.length).toBe(1)
    expect(S.dayPlan).toEqual({})     // a default the snapshot did not carry
  })
})

describe('the "which profile?" error is a config message, not a roster', () => {
  const uids = ['alex', 'secret-partner-uid', 'third-account']

  // Several state files, and several users with no state file, resolve the uid the same way.
  for (const [label, files] of [
    ['several state files', Object.fromEntries([['db.json', DB_MANY], ...uids.map(u => [`state-${u}.json`, '{}'])])],
    ['several users, none synced yet', { 'db.json': DB_MANY }]
  ]) {
    test(`${label}: names no uid and no absolute path`, async () => {
      const logs = []
      const spy = vi.spyOn(console, 'error').mockImplementation((...a) => logs.push(a.join(' ')))
      const dir = mk(files)
      const { getState } = await load(dir, '')       // no OPENGYM_UID pinned
      let err = null
      try { getState() } catch (e) { err = e }
      spy.mockRestore()
      expect(err).toBeTruthy()
      expect(err.code).toBe('EINVAL')
      expect(err.message).toMatch(/holds 3 profiles/)
      expect(err.message).toMatch(/set OPENGYM_UID/)
      for (const u of uids) expect(err.message).not.toContain(u)
      expect(err.message).not.toContain(dir)
      expect(err.message).not.toContain('/')
      // the operator still gets the detail, on the server's own log
      expect(logs.join('\n')).toContain(dir)
      for (const u of uids) expect(logs.join('\n')).toContain(u)
    })
  }
})

// #656: an exercise merged into another in the app. A workout still logged against the source (a
// device that synced it before it heard of the merge) reads as the exercise it went into.
describe('merged exercises', () => {
  test('anything still named by a merged-away exercise reads as its target', async () => {
    const state = {
      workouts: [{ id: 'w1', d: '2026-10-01', entries: [{ id: 'cfn', sets: [{ w: 70, r: 8, done: true }] }] }],
      routines: [{ id: 'r1', name: 'Push', ex: [{ id: 'cfn', sets: 3 }] }],
      customEx: [],
      exMerged: { cfn: { into: '0025', _ts: 5 }, gone: { into: null, _ts: 6 } },
    }
    const s = await load(mk({ 'db.json': DB, 'state-alex.json': JSON.stringify(state) }))
    const st = s.getState()
    expect(st.workouts[0].entries[0].id).toBe('0025')
    expect(st.routines[0].ex[0].id).toBe('0025')
  })
})
