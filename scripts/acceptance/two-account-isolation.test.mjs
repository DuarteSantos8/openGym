import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./two-account-isolation.mjs', import.meta.url))
const repo = fileURLToPath(new URL('../../', import.meta.url))
const forbidIO = 'data:text/javascript,' + encodeURIComponent(`
  import childProcess from 'node:child_process'
  import { syncBuiltinESMExports } from 'node:module'
  const reject = () => { throw new Error('Unexpected probe I/O during argument validation') }
  childProcess.spawn = reject
  syncBuiltinESMExports()
  globalThis.fetch = reject
`)

for (const [name, args, message] of [
  ['no arguments', [], /local-only/],
  ['missing API directory', ['--spawn'], /local-only/],
  ['blank API directory', ['--spawn', ' '], /local-only/],
  ['directory without server.js', ['--spawn', 'scripts'], /containing server\.js/],
  ['former hosted mode', ['--base-url', 'https://staging.invalid', '--origin', 'https://staging.invalid', '--cookie-a', 'synthetic-a', '--cookie-b', 'synthetic-b'], /local-only/],
  ['hosted URL alongside spawn', ['--spawn', 'api', '--base-url', 'https://staging.invalid'], /local-only/],
  ['hosted cookie alongside spawn', ['--spawn', 'api', '--cookie-a', 'synthetic-a'], /local-only/],
  ['hosted origin alongside spawn', ['--spawn', 'api', '--origin', 'https://staging.invalid'], /local-only/],
  ['unexpected positional argument', ['--spawn', 'api', 'extra'], /local-only/],
]) {
  test(`rejects ${name} before I/O`, () => {
    const result = spawnSync(process.execPath, ['--import', forbidIO, script, ...args], {
      cwd: repo, encoding: 'utf8', timeout: 5000,
    })
    assert.ifError(result.error)
    assert.equal(result.status, 2, result.stderr)
    assert.match(result.stderr, message)
    assert.equal(result.stdout, '')
    assert.doesNotMatch(result.stderr, /synthetic-[ab]/)
  })
}

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

function withFakeServer(t, code) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-probe-fake-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'server.js'), code)
  return dir
}

test('teardown returns promptly when the spawned server exits early', t => {
  const dir = withFakeServer(t, 'process.exit(1)\n')
  const t0 = Date.now()
  const result = spawnSync(process.execPath, [script, '--spawn', dir], {
    cwd: repo, encoding: 'utf8', timeout: 10000,
  })
  const elapsed = Date.now() - t0
  assert.ifError(result.error)
  assert.notEqual(result.status, 0)
  assert.ok(elapsed < 3000, `expected fast teardown without 5s wait, took ${elapsed}ms`)
})

function stubApiCode({ inboxAddress404 = false, silentCrossDelete = false, mediaStatus = 201, overwriteB = false } = {}) {
  return `
import http from 'node:http'
let aState = null, bState = null, aRev = 0, bRev = 0, aFile = true
const uidOf = req => (req.headers.cookie || '').includes('u_probe_a') ? 'u_probe_a' : (req.headers.cookie || '').includes('u_probe_b') ? 'u_probe_b' : null
const send = (res, code, body, ct = 'application/json') => {
  res.writeHead(code, { 'Content-Type': ct })
  res.end(typeof body === 'string' ? body : JSON.stringify(body))
}
const srv = http.createServer((req, res) => {
  let raw = ''
  req.on('data', d => { raw += d })
  req.on('end', () => {
    const u = uidOf(req)
    const p = req.url.split('?')[0]
    if (p === '/api/me') return u ? send(res, 200, { user: { id: u } }) : send(res, 401, { error: 'unauth' })
    if (p === '/api/data' && req.method === 'GET') {
      if (!u) return send(res, 401, { error: 'unauth' })
      return u === 'u_probe_a' ? send(res, 200, { rev: aRev, state: aState }) : send(res, 200, { rev: bRev, state: bState })
    }
    if (p === '/api/data' && req.method === 'PUT') {
      const b = JSON.parse(raw || '{}')
      if (u === 'u_probe_a') { aRev = 1; aState = b.state; return send(res, 200, { rev: 1, wid: 'w1' }) }
      if (${overwriteB}) { bRev = 2; bState = b.state; return send(res, 200, { rev: 2 }) }
      return send(res, 409, { error: 'conflict' })
    }
    if (p.startsWith('/api/media/') && req.method === 'PUT') return send(res, ${mediaStatus}, { ok: true, existed: ${mediaStatus === 200} })
    if (p.startsWith('/api/media/') && req.method === 'GET') {
      if (!u) return send(res, 401, { error: 'unauth' })
      return u === 'u_probe_a' ? send(res, 200, 'png', 'image/png') : send(res, 404, { error: 'missing' })
    }
    if (p === '/api/inbox/address' && req.method === 'POST') {
      if (${inboxAddress404}) return send(res, 404, { error: 'off' })
      return send(res, 200, { address: { url: 'http://127.0.0.1/api/inbox/upload/tok' } })
    }
    if (p === '/api/inbox/upload/tok' && req.method === 'POST') { aFile = true; return send(res, 200, { id: 'f1' }) }
    if (p === '/api/inbox' && req.method === 'GET') return send(res, 200, { files: u === 'u_probe_a' && aFile ? [{ id: 'f1' }] : [] })
    if (p === '/api/inbox/files/f1' && req.method === 'GET') return send(res, 404, { error: 'missing' })
    if (p === '/api/inbox/files/f1' && req.method === 'DELETE') {
      if (u === 'u_probe_b') { if (${silentCrossDelete}) aFile = false; return send(res, 200, { removed: false }) }
      aFile = false; return send(res, 200, { removed: true })
    }
    if (p === '/api/inbox/clear' && req.method === 'POST') return send(res, 200, { removed: 0 })
    if (p === '/api/tokens' && req.method === 'POST') return send(res, 200, { id: 't_' + u, token: 'tok_' + u })
    if (p === '/api/tokens' && req.method === 'GET') return send(res, 200, { tokens: [{ id: 't_' + u }] })
    if (p === '/api/tokens/revoke' && req.method === 'POST') return send(res, 200, { revoked: 0 })
    if (p === '/api/token/me') return send(res, 200, { ok: true })
    if (p === '/api/token/data') {
      const a = (req.headers.authorization || '').includes('tok_u_probe_a')
      return send(res, 200, { state: a ? aState : bState })
    }
    if (p.startsWith('/api/admin/')) return send(res, 403, { error: 'forbidden' })
    send(res, 404, { error: 'not found' })
  })
})
srv.listen(0, '127.0.0.1', () => console.log('gym-api on :' + srv.address().port))
`
}

test('fails instead of skipping when /api/inbox/address returns 404', t => {
  const dir = withFakeServer(t, stubApiCode({ inboxAddress404: true }))
  const result = spawnSync(process.execPath, [script, '--spawn', dir], { cwd: repo, encoding: 'utf8', timeout: 15000 })
  assert.ifError(result.error)
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.match(result.stdout, /FAIL\s+B cannot reach A's activity file/)
})

test('fails when B deletes A activity file while reporting removed: false', t => {
  const dir = withFakeServer(t, stubApiCode({ silentCrossDelete: true }))
  const result = spawnSync(process.execPath, [script, '--spawn', dir], { cwd: repo, encoding: 'utf8', timeout: 15000 })
  assert.ifError(result.error)
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.match(result.stdout, /FAIL\s+B cannot list, read, delete or clear A's activity file/)
})

test('fails when B conflicting PUT overwrites B own state', t => {
  const dir = withFakeServer(t, stubApiCode({ overwriteB: true }))
  const result = spawnSync(process.execPath, [script, '--spawn', dir], { cwd: repo, encoding: 'utf8', timeout: 15000 })
  assert.ifError(result.error)
  assert.equal(result.status, 1, result.stdout + result.stderr)
  assert.match(result.stdout, /FAIL\s+B's write cannot change A's state/)
})

test('accepts idempotent 200 on media upload', t => {
  const dir = withFakeServer(t, stubApiCode({ mediaStatus: 200 }))
  const result = spawnSync(process.execPath, [script, '--spawn', dir], { cwd: repo, encoding: 'utf8', timeout: 15000 })
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stdout + result.stderr)
})
