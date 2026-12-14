import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const run = (script, args = [], opts = {}) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, script), ...args], {
    cwd: ROOT, encoding: 'utf8', timeout: 120000, ...opts,
  })
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') }
}

// A main-module guard that never matches makes the script exit 0 in silence. Each case below
// runs a script the way CI does and asserts it did real work, which fails while the guard is
// the non-portable `import.meta.url === `file://${process.argv[1]}`` form on Windows.

test('media-hashes --check reports on the catalogue hashes', () => {
  const { code, out } = run('scripts/catalogue/media-hashes.mjs', ['--check'])
  assert.ok(out.length > 0, 'script printed nothing: its main-module guard did not match')
  assert.ok(code === 0 || code === 1, `unexpected exit code ${code}: ${out}`)
  assert.match(out, /catalogue hashes|out of date/)
})

test('routines validate reports on routines/', () => {
  const { code, out } = run('scripts/routines/validate.mjs')
  assert.ok(out.length > 0, 'script printed nothing: its main-module guard did not match')
  assert.ok(code === 0 || code === 1, `unexpected exit code ${code}: ${out}`)
  assert.match(out, /routines:|problem/)
})

test('routines build without --out fails loudly', () => {
  const { code, out } = run('scripts/routines/build.mjs')
  assert.equal(code, 1, `expected exit 1, got ${code} with output: ${out}`)
  assert.match(out, /--out <dir> is required/)
})

test('split-delts --check reports on shoulder heads', () => {
  const { code, out } = run('scripts/catalogue/split-delts.mjs', ['--check'])
  assert.ok(out.length > 0, 'script printed nothing: its main-module guard did not match')
  assert.ok(code === 0 || code === 1, `unexpected exit code ${code}: ${out}`)
})

test('everkinetic-pictures runs its main (fails fast without sharp)', async t => {
  let hasSharp = false
  try { await import('sharp'); hasSharp = true } catch { /* not installed */ }
  if (hasSharp) return t.skip('sharp is installed, the script would fetch from the network')
  const { code, out } = run('scripts/catalogue/everkinetic-pictures.mjs')
  assert.equal(code, 1, `expected exit 1, got ${code} with output: ${out}`)
  assert.match(out, /needs sharp/)
})

test('mcp http server starts when run directly', async t => {
  if (!fs.existsSync(path.join(ROOT, 'mcp/node_modules/@modelcontextprotocol'))) {
    return t.skip('mcp dependencies are not installed')
  }
  const child = spawn(process.execPath, [path.join(ROOT, 'mcp/src/http.js')], {
    cwd: ROOT, encoding: 'utf8', env: { ...process.env, MCP_PORT: '0' },
  })
  let out = ''
  child.stdout.on('data', d => { out += d })
  child.stderr.on('data', d => { out += d })
  const result = await new Promise(resolve => {
    const timer = setTimeout(() => resolve('timeout'), 20000)
    const onData = () => { if (/\[opengym-mcp\] http on/.test(out)) { clearTimeout(timer); resolve('started') } }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('exit', code => { clearTimeout(timer); resolve('exit:' + code) })
  })
  child.kill()
  if (child.exitCode == null) await new Promise(resolve => child.once('exit', resolve))
  assert.ok(mcpMainRan(result, out), `server did nothing: ${result}, output was: ${out}`)
})

// Started and listening, or main ran and the listen itself failed (a sandbox refusing the
// socket still proves the guard matched: only main calls listen). Any other error that names a
// line of http.js (an import that threw, a typo at the top) is not proof that main ran.
function mcpMainRan(result, out) {
  return result === 'started' || /\blisten E[A-Z]+\b/.test(out)
}

test('the mcp start check counts a listen failure, never any error in http.js', () => {
  assert.equal(mcpMainRan('started', ''), true)
  assert.equal(mcpMainRan('exit:1', 'Error: listen EPERM: operation not permitted 0.0.0.0:0\n    at Server.setupListenHandle'), true)
  assert.equal(mcpMainRan('exit:1', 'Error: listen EADDRINUSE: address already in use :::3100'), true)
  // An import-time failure names http.js too, without main having run.
  assert.equal(mcpMainRan('exit:1', 'SyntaxError: Unexpected token\n    at file:///app/mcp/src/http.js:12:3'), false)
  assert.equal(mcpMainRan('exit:1', 'Error: Cannot find module x\n    at mcp/src/http.js:5:1'), false)
  assert.equal(mcpMainRan('timeout', ''), false)
})
