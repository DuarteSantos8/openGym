import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadRegistries, validate } from './build-capabilities.mjs'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

// A minimal entry that passes: every reference below exists in the registries
// (routes from App.jsx, MODULES, openapi.yaml, TOOL_NEEDS) and on disk.
const validEntry = () => ({
  id: 'fixture.ok',
  title: 'Fixture entry',
  group: 'quality',
  routes: ['/home'],
  modules: ['body'],
  edition: 'all',
  serverFlags: [],
  api: ['GET /api/health'],
  mcpTools: ['list_routines'],
  dataOwner: 'server:db.json',
  tests: ['scripts/build-capabilities.test.mjs'],
  status: 'VERIFIED_LOCAL',
  gate: '',
  notes: 'test fixture only'
})

describe('build-capabilities', () => {
  it('--check passes on the committed file', () => {
    // execFileSync throws when the script exits non-zero: the check failing fails this test.
    assert.doesNotThrow(() => execFileSync(process.execPath, ['scripts/build-capabilities.mjs', '--check'], { cwd: root, stdio: 'pipe' }))
  })

  it('a list field that is not a list is reported, not thrown', async () => {
    const registries = await loadRegistries()
    for (const k of ['routes', 'modules', 'serverFlags', 'api', 'mcpTools', 'tests']) {
      for (const bad of [5, true, { length: 1 }, 'abc']) {
        const e = validEntry()
        e[k] = bad
        let r
        assert.doesNotThrow(() => { r = validate([e], registries) }, `${k}: ${JSON.stringify(bad)}`)
        assert.equal(r.ok, false)
        assert.match(r.errors.join('\n'), new RegExp(`${k} must be an array of strings`))
      }
    }
  })

  it('a valid entry passes validation', async () => {
    const registries = await loadRegistries()
    const r = validate([validEntry()], registries)
    assert.equal(r.ok, true, r.errors.join('\n'))
  })

  it('an unknown route fails validation', async () => {
    const registries = await loadRegistries()
    const e = validEntry()
    e.routes = ['/no-such-screen']
    const r = validate([e], registries)
    assert.equal(r.ok, false)
    assert.match(r.errors.join('\n'), /\/no-such-screen/)
  })

  it('an unknown api op fails validation', async () => {
    const registries = await loadRegistries()
    const e = validEntry()
    e.api = ['GET /api/no-such-op']
    const r = validate([e], registries)
    assert.equal(r.ok, false)
    assert.match(r.errors.join('\n'), /GET \/api\/no-such-op/)
  })

  it('an unknown test path fails validation', async () => {
    const registries = await loadRegistries()
    const e = validEntry()
    e.tests = ['frontend/src/lib/no-such.test.js']
    const r = validate([e], registries)
    assert.equal(r.ok, false)
    assert.match(r.errors.join('\n'), /no-such\.test\.js/)
  })

  it('an unknown module fails validation', async () => {
    const registries = await loadRegistries()
    const e = validEntry()
    e.modules = ['no-such-module']
    const r = validate([e], registries)
    assert.equal(r.ok, false)
    assert.match(r.errors.join('\n'), /no-such-module/)
  })

  it('an unknown mcp tool fails validation', async () => {
    const registries = await loadRegistries()
    const e = validEntry()
    e.mcpTools = ['no_such_tool']
    const r = validate([e], registries)
    assert.equal(r.ok, false)
    assert.match(r.errors.join('\n'), /no_such_tool/)
  })
})

it('lists connection metadata without requiring a category grant', async () => {
  const { mcpTools } = await loadRegistries()
  assert.deepEqual(mcpTools.find(t => t.name === 'get_access'), { name: 'get_access', scopes: [], write: false })
})
