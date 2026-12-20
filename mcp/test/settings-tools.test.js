// The settings, modules and access tools and resources (settings-tools.js): listed only for a token
// whose scopes allow them, checked against api/settings-schema.js before anything is sent, saved
// through the api over the revision read, with dry_run, and each answer saying what changed.
import { describe, test, expect, beforeEach } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { buildServer, toolAllowed, TOOL_NEEDS, ALL_TOOLS, INSTRUCTIONS } from '../src/server.js'
import { getSettingsTool, updateSettingsTool, listModulesTool, setModuleTool, getAccessTool, RESOURCES } from '../src/settings-tools.js'
import { apiFetch, withTool } from '../src/api-client.js'
import { _resetWriteWindow } from '../src/write-tools.js'
import { _seedStateForTests, withProfile } from '../src/state.js'
import { MODULE_IDS } from '../../frontend/src/lib/modules.js'

const ENV = { OPENGYM_URL: 'https://example.invalid', OPENGYM_TOKEN: 'ogt_' + 'a'.repeat(43) }
const DOC = () => ({ _rev: 7, unit: 'kg', theme: 'dark', restSec: 90, lang: 'en', langAuto: true, reminder: { on: false, time: '08:00', tz: null, nudge: false, tone: 'friendly' }, modules: { seasonal: false }, gymCards: [{ id: 'g', code: 'secret-code' }], workouts: [] })

// A fake api: GET /api/token/me and /api/token/data answer from `doc`; a PUT is recorded.
function fakeApi(doc = DOC(), { putStatus = 200, putBody } = {}) {
  const puts = []
  const headers = []
  const fetchImpl = async (url, opts) => {
    headers.push({ url, method: opts.method, tool: opts.headers['x-opengym-tool'] })
    if (url.endsWith('/api/token/me')) return new Response(JSON.stringify({ user: { id: 'test-uid', name: 'Ana' }, token: { id: 't1', name: 'Claude', scopes: { settings: 'apply' }, exp: null } }))
    if (opts.method === 'GET') return new Response(JSON.stringify({ state: doc, rev: doc._rev }))
    puts.push(JSON.parse(opts.body))
    return new Response(JSON.stringify(putBody || { ok: true, rev: doc._rev + 1 }), { status: putStatus })
  }
  return { fetchImpl, puts, headers }
}

describe('which tools a token gets', () => {
  test('settings at view: read the settings and modules; at apply: change them; get_access for every token', () => {
    for (const name of ['get_settings', 'update_settings', 'list_modules', 'set_module', 'get_access']) expect(TOOL_NEEDS[name], name).toBeTruthy()
    expect(['get_settings', 'list_modules', 'get_access'].every(n => toolAllowed(n, { settings: 'view' }))).toBe(true)
    expect(toolAllowed('update_settings', { settings: 'view' })).toBe(false)
    expect(toolAllowed('set_module', { settings: 'view' })).toBe(false)
    expect(['get_settings', 'update_settings', 'list_modules', 'set_module'].every(n => toolAllowed(n, { settings: 'apply' }))).toBe(true)
    for (const n of ['get_settings', 'update_settings', 'list_modules', 'set_module']) expect(toolAllowed(n, { workouts: 'apply', plans: 'apply' }), n).toBe(false)
    expect(toolAllowed('get_access', { workouts: 'view' })).toBe(true)
    expect(toolAllowed('get_access', { bodyweight: 'view' })).toBe(true)
    expect(toolAllowed('update_settings', null)).toBe(true)
    expect(ALL_TOOLS.map(t => t.name)).toEqual(expect.arrayContaining(['get_settings', 'update_settings', 'list_modules', 'set_module', 'get_access']))
    expect(INSTRUCTIONS).toMatch(/update_settings/)
    expect(INSTRUCTIONS).toMatch(/Settings > API tokens/)
  })

  async function connected(scopes) {
    _seedStateForTests(DOC())
    const server = buildServer({ scopes })
    const client = new Client({ name: 't', version: '1' })
    const [ct, st] = InMemoryTransport.createLinkedPair()
    await Promise.all([server.connect(st), client.connect(ct)])
    return client
  }

  test('the tool list and the resource list follow the scopes; annotations say a settings change is idempotent and not destructive', async () => {
    const view = await connected({ settings: 'view' })
    const names = (await view.listTools()).tools.map(t => t.name)
    expect(names).toEqual(expect.arrayContaining(['get_settings', 'list_modules', 'get_access']))
    expect(names).not.toContain('update_settings')
    expect((await view.listResources()).resources.map(r => r.uri).sort()).toEqual(['opengym://access', 'opengym://modules', 'opengym://settings/current', 'opengym://settings/schema'])
    const workouts = await connected({ workouts: 'view' })
    expect((await workouts.listResources()).resources.map(r => r.uri)).toEqual(['opengym://access'])
    expect((await workouts.listTools()).tools.map(t => t.name)).not.toContain('get_settings')
    const apply = await connected({ settings: 'apply' })
    const tools = (await apply.listTools()).tools
    for (const n of ['update_settings', 'set_module']) {
      expect(tools.find(t => t.name === n).annotations).toMatchObject({ readOnlyHint: false, idempotentHint: true, destructiveHint: false })
    }
    expect(tools.find(t => t.name === 'get_settings').annotations).toMatchObject({ readOnlyHint: true })
  })

  test('the resources read what the tools read, and never media', async () => {
    const client = await connected({ settings: 'view' })
    const schema = JSON.parse((await client.readResource({ uri: 'opengym://settings/schema' })).contents[0].text)
    expect(schema.writable.restSec).toMatchObject({ type: 'integer', min: 0 })
    expect(schema.readOnly.unit).toBeTruthy()
    const current = JSON.parse((await client.readResource({ uri: 'opengym://settings/current' })).contents[0].text)
    expect(current.settings.theme.value).toBe('dark')
    const mods = JSON.parse((await client.readResource({ uri: 'opengym://modules' })).contents[0].text)
    expect(mods.modules.find(m => m.id === 'seasonal').on).toBe(false)
    const access = JSON.parse((await client.readResource({ uri: 'opengym://access' })).contents[0].text)
    expect(access.where_to_see_activity).toMatch(/Settings > API tokens/)
    for (const r of (await client.listResources()).resources) expect(r.mimeType).toBe('application/json')
    const workouts = await connected({ workouts: 'view' })
    await expect(workouts.readResource({ uri: 'opengym://settings/current' })).rejects.toThrow()
    expect(RESOURCES.map(r => r.uri)).not.toContain(expect.stringMatching(/media|photo|video/))
  })
})

describe('get_settings and list_modules', () => {
  test('every known setting with its value, label and whether a token may change it; read-only lists stay out', () => {
    _seedStateForTests(DOC())
    const r = getSettingsTool.handler({})
    expect(r.revision).toBe(7)
    expect(r.settings.theme).toMatchObject({ value: 'dark', writable: true, group: 'look' })
    expect(r.settings.restSec).toMatchObject({ value: 90, writable: true })
    expect(r.settings.unit).toMatchObject({ value: 'kg', writable: false })
    expect(r.settings.unit.why).toMatch(/converts/)
    // Membership codes are personal data no token reads (security review L1): not even named.
    expect('gymCards' in r.settings).toBe(false)
    expect('lastGymCardId' in r.settings).toBe(false)
    expect(JSON.stringify(r)).not.toContain('secret-code')
    // A key the app reads as on when absent says so.
    expect(r.settings.setTrend).toMatchObject({ value: true, set: false })
    const g = getSettingsTool.handler({ group: 'look' })
    expect(Object.values(g.settings).every(s => s.group === 'look')).toBe(true)
  })

  test('list_modules: every module with its state; the removed Coach is never one', () => {
    _seedStateForTests(DOC())
    const r = listModulesTool.handler({})
    expect(r.modules.map(m => m.id)).toEqual(MODULE_IDS)
    expect(r.modules.map(m => m.id)).not.toContain('coach')
    expect(r.modules.find(m => m.id === 'seasonal').on).toBe(false)
    expect(r.modules.find(m => m.id === 'nutrition')).toMatchObject({ on: false, opt_in: true })
    expect(r.modules.find(m => m.id === 'body').on).toBe(true)
  })

  // Security review M3: the modules that decide what leaves the server or who sees the data are
  // shown as locked, with why, and the descriptions no longer say off "only hides".
  test('list_modules: integrations, nutrition and community are locked, with the reason', () => {
    _seedStateForTests(DOC())
    const r = listModulesTool.handler({})
    for (const id of ['integrations', 'nutrition', 'community']) {
      const m = r.modules.find(x => x.id === id)
      expect(m.locked, id).toBe(true)
      expect(m.why_locked, id).toMatch(/in the app/)
    }
    for (const m of r.modules.filter(x => !['integrations', 'nutrition', 'community'].includes(x.id))) expect('locked' in m, m.id).toBe(false)
    for (const text of [listModulesTool.description, setModuleTool.description, INSTRUCTIONS]) {
      expect(text).not.toMatch(/only hides|off only hides/i)
      for (const id of ['integrations', 'nutrition', 'community']) expect(text).toContain(id)
    }
  })
})

describe('update_settings', () => {
  beforeEach(() => _resetWriteWindow())

  test('saves the patch over the revision read and answers before and after per key', async () => {
    const api = fakeApi()
    const r = await updateSettingsTool.handler({ changes: { theme: 'light', restSec: 120, reminder: { on: true, time: '07:15' } } }, { env: ENV, fetchImpl: api.fetchImpl })
    expect(r.saved).toBe(true)
    expect(r.changes).toEqual([
      { key: 'theme', before: 'dark', after: 'light' },
      { key: 'restSec', before: 90, after: 120 },
      // An object setting is merged: the fields not named stay as they were.
      { key: 'reminder', before: DOC().reminder, after: { ...DOC().reminder, on: true, time: '07:15' } },
    ])
    expect(api.puts).toHaveLength(1)
    expect(api.puts[0].baseRev).toBe(7)
    expect(api.puts[0].state).toMatchObject({ theme: 'light', restSec: 120, unit: 'kg' })
  })

  test('picking a language fixes it, as the app does', async () => {
    const api = fakeApi()
    const r = await updateSettingsTool.handler({ changes: { lang: 'de' } }, { env: ENV, fetchImpl: api.fetchImpl })
    expect(r.saved).toBe(true)
    expect(api.puts[0].state).toMatchObject({ lang: 'de', langAuto: false })
  })

  test('an invalid value, a read-only or unknown key: problems, nothing sent', async () => {
    const api = fakeApi()
    let r = await updateSettingsTool.handler({ changes: { restSec: 5000 } }, { env: ENV, fetchImpl: api.fetchImpl })
    expect(r.saved).toBe(false)
    expect(r.problems[0]).toMatchObject({ field: 'restSec' })
    r = await updateSettingsTool.handler({ changes: { unit: 'lb', made_up: 1 } }, { env: ENV, fetchImpl: api.fetchImpl })
    expect(r.saved).toBe(false)
    expect(r.problems.map(p => p.field)).toEqual(['unit', 'made_up'])
    expect(r.problems[0].problem).toMatch(/read-only/)
    r = await updateSettingsTool.handler({ changes: {} }, { env: ENV, fetchImpl: api.fetchImpl })
    expect(r.saved).toBe(false)
    expect(api.puts).toHaveLength(0)
    // The two key-only refusals never reached the network at all.
    expect(api.headers.filter(h => h.method === 'PUT')).toHaveLength(0)
  })

  test('dry_run shows the change and saves nothing; expected_revision that moved is a conflict', async () => {
    const api = fakeApi()
    const d = await updateSettingsTool.handler({ changes: { theme: 'light' }, dry_run: true }, { env: ENV, fetchImpl: api.fetchImpl })
    expect(d).toMatchObject({ saved: false, dry_run: true, would_save: { changes: [{ key: 'theme', before: 'dark', after: 'light' }] }, revision: 7 })
    const c = await updateSettingsTool.handler({ changes: { theme: 'light' }, expected_revision: 6 }, { env: ENV, fetchImpl: api.fetchImpl })
    expect(c).toMatchObject({ saved: false, conflict: true, revision: 7 })
    expect(api.puts).toHaveLength(0)
  })

  test('refused by the server: the scope and the schema each say so, nothing saved', async () => {
    const scope = fakeApi(DOC(), { putStatus: 403, putBody: { error: 'this token may not change "theme"', code: 'scope' } })
    await expect(updateSettingsTool.handler({ changes: { theme: 'light' } }, { env: ENV, fetchImpl: scope.fetchImpl })).rejects.toMatchObject({ code: 'ESCOPE' })
    const bad = fakeApi(DOC(), { putStatus: 400, putBody: { error: 'bad-setting', key: 'theme', reason: 'theme must be one of dark, light, system' } })
    await expect(updateSettingsTool.handler({ changes: { theme: 'light' } }, { env: ENV, fetchImpl: bad.fetchImpl })).rejects.toMatchObject({ code: 'ESETTING', message: expect.stringContaining('theme') })
  })
})

describe('set_module', () => {
  beforeEach(() => _resetWriteWindow())

  test('switches one module and says before and after; dry_run saves nothing; never the Coach', async () => {
    const api = fakeApi()
    const r = await setModuleTool.handler({ module: 'plates', on: false }, { env: ENV, fetchImpl: api.fetchImpl })
    expect(r).toMatchObject({ saved: true, module: 'plates', before: true, after: false })
    expect(api.puts[0].state.modules).toEqual({ seasonal: false, plates: false })
    const d = await setModuleTool.handler({ module: 'seasonal', on: true, dry_run: true }, { env: ENV, fetchImpl: api.fetchImpl })
    expect(d).toMatchObject({ dry_run: true, would_save: { module: 'seasonal', before: false, after: true } })
    expect(api.puts).toHaveLength(1)
    const coach = await setModuleTool.handler({ module: 'coach', on: true }, { env: ENV, fetchImpl: api.fetchImpl })
    expect(coach.saved).toBe(false)
    expect(api.puts).toHaveLength(1)
    expect(setModuleTool.schema.module.safeParse('coach').success).toBe(false)
  })

  test('a locked module is refused here, with the reason, and nothing is sent', async () => {
    for (const id of ['integrations', 'nutrition', 'community']) {
      for (const on of [true, false]) {
        const api = fakeApi()
        const r = await setModuleTool.handler({ module: id, on }, { env: ENV, fetchImpl: api.fetchImpl })
        expect(r.saved, id).toBe(false)
        expect(r.problems[0].problem, id).toMatch(/in the app/)
        expect(api.puts, id).toHaveLength(0)
        expect(api.headers.filter(x => x.method === 'PUT'), id).toHaveLength(0)
      }
    }
    // update_settings with a modules patch is refused the same way.
    const api = fakeApi()
    const u = await updateSettingsTool.handler({ changes: { modules: { integrations: false } } }, { env: ENV, fetchImpl: api.fetchImpl })
    expect(u.saved).toBe(false)
    expect(JSON.stringify(u.problems)).toMatch(/integrations .*in the app/)
    expect(api.puts).toHaveLength(0)
  })

  test('a token without settings:apply is refused by the server', async () => {
    const scope = fakeApi(DOC(), { putStatus: 403, putBody: { code: 'scope', error: 'no' } })
    await expect(setModuleTool.handler({ module: 'body', on: false }, { env: ENV, fetchImpl: scope.fetchImpl })).rejects.toMatchObject({ code: 'ESCOPE' })
  })
})

describe('get_access and the tool label', () => {
  test('scopes, expiry and the token name; never the activity log, which is in the app', () => {
    const r = withProfile({ state: DOC(), user: { id: 'u1', name: 'Ana' }, scopes: { settings: 'view', workouts: 'off' }, api: { base: 'https://x', token: ENV.OPENGYM_TOKEN }, access: { name: 'Claude (connector)', exp: Date.UTC(2027, 0, 1) } }, () => getAccessTool.handler({}))
    expect(r).toMatchObject({ kind: 'scoped token', token_name: 'Claude (connector)', expires: '2027-01-01T00:00:00.000Z', scopes: { settings: 'view' } })
    expect(r.where_to_see_activity).toMatch(/Settings > API tokens/)
    expect(JSON.stringify(r)).not.toMatch(/"entries"|activity log:/)
    // The place the app shows it, and no claim that reads are listed (security review M2).
    const said = INSTRUCTIONS.split(/(?<=\.) /).filter(x => /activity|API tokens/.test(x)).join(' ')
    for (const text of [r.where_to_see_activity, said, getAccessTool.description]) {
      expect(text).toMatch(/Settings > API tokens > .*Recent activity/)
      expect(text).not.toMatch(/\bread\b|reads/)
    }
    _seedStateForTests(DOC())
    expect(getAccessTool.handler({}).kind).toBe('data folder')
  })

  test('a write carries X-OpenGym-Tool with the tool name; a read and a bad name do not', async () => {
    const seen = []
    const fetchImpl = async (url, opts) => { seen.push([opts.method, opts.headers['x-opengym-tool']]); return new Response('{}') }
    const cfg = { base: 'https://x', token: ENV.OPENGYM_TOKEN }
    await withTool('update_settings', () => apiFetch(cfg, '/api/token/data', { method: 'PUT', body: {}, fetchImpl }))
    await withTool('update_settings', () => apiFetch(cfg, '/api/token/data', { fetchImpl }))
    await withTool('Bad Name', () => apiFetch(cfg, '/api/token/data', { method: 'PUT', body: {}, fetchImpl }))
    await apiFetch(cfg, '/api/token/data', { method: 'PUT', body: {}, fetchImpl })
    expect(seen).toEqual([['PUT', 'update_settings'], ['GET', undefined], ['PUT', undefined], ['PUT', undefined]])
  })
})
