#!/usr/bin/env node
// Two-account isolation probe.
//
// Checks account isolation using only synthetic accounts and a disposable local API.
//   node scripts/acceptance/two-account-isolation.mjs --spawn api
// Exit 0 on success, 1 on check failure, 2 on invalid usage.
import { spawn } from 'node:child_process'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const [mode, apiDir, ...extra] = process.argv.slice(2)
if (mode !== '--spawn' || !apiDir?.trim() || apiDir.startsWith('-') || extra.length) {
  console.error('Usage: --spawn <api-directory>. This probe is local-only.')
  process.exit(2)
}
const apiPath = path.resolve(apiDir)
if (!fs.statSync(path.join(apiPath, 'server.js'), { throwIfNoEntry: false })?.isFile()) {
  console.error('--spawn requires an API directory containing server.js.')
  process.exit(2)
}

const SECRET = randomBytes(32).toString('hex')
const UA = 'u_probe_a'
const UB = 'u_probe_b'
const mint = uid => {
  const payload = `${uid}:${Date.now() + 86400000}:0:c`
  return payload + '.' + createHmac('sha256', SECRET).update(payload).digest('base64url')
}

async function startLocal(apiDir) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-isolation-'))
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 })
  const created = new Date().toISOString()
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({
    users: [{ id: UA, name: 'Probe A', created }, { id: UB, name: 'Probe B', created }],
    creds: [], subs: [], invites: [],
  }))
  const child = spawn(process.execPath, ['server.js'], {
    cwd: apiDir, stdio: ['ignore', 'pipe', 'pipe'],
    env: { SystemRoot: process.env.SystemRoot, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', ACTIVITY_UPLOADS: 'on' },
  })
  let log = ''
  child.stdout.on('data', d => { log += d })
  child.stderr.on('data', d => { log += d })
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise(resolve => {
        const done = () => { clearTimeout(timer); resolve() }
        const timer = setTimeout(() => { child.off('exit', done); resolve() }, 5000)
        timer.unref?.()
        child.once('exit', done)
        child.kill()
      })
    }
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
  let port
  try {
    port = await new Promise((resolve, reject) => {
      const give = setTimeout(() => reject(new Error('server never announced a port:\n' + log)), 20000)
      const look = () => {
        const m = /gym-api on :(\d+)/.exec(log)
        if (!m) return
        clearTimeout(give)
        child.stdout.off('data', look)
        resolve(+m[1])
      }
      child.stdout.on('data', look)
      child.once('exit', code => { clearTimeout(give); reject(new Error(`server exited (${code}):\n${log}`)) })
    })
  } catch (err) {
    await stop()
    throw err
  }
  return {
    base: `http://127.0.0.1:${port}`,
    origin: 'http://localhost:8080',
    cookieA: `gymsid=${mint(UA)}`,
    cookieB: `gymsid=${mint(UB)}`,
    stop,
  }
}

const target = await startLocal(apiPath)
const { base, origin, cookieA: A, cookieB: B } = target
const localFetch = (pathname, options) => fetch(base + pathname, {
  ...options, redirect: 'error', signal: AbortSignal.timeout(15000),
})

async function call(who, method, p, { body } = {}) {
  const headers = { Origin: origin, 'Sec-Fetch-Site': 'same-origin' }
  if (who) headers.Cookie = who
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const r = await localFetch(p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined })
  const text = await r.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* not JSON */ }
  return { status: r.status, text, json }
}
const bearer = async (token, p) => {
  const r = await localFetch(p, { headers: { Authorization: 'Bearer ' + token } })
  return { status: r.status, text: await r.text() }
}

// ---------------------------------------------------------------- checks
const results = []
const record = (name, ok, detail) => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  (${detail})`) }
const idOf = j => j?.user?.id ?? j?.id ?? j?.uid ?? null

try {
  // The two sessions are two different accounts.
  const meA = await call(A, 'GET', '/api/me')
  const meB = await call(B, 'GET', '/api/me')
  const idA = idOf(meA.json)
  const idB = idOf(meB.json)
  if (meA.status !== 200 || meB.status !== 200 || !idA || !idB || idA === idB) {
    record('the two sessions are two different accounts', false, `/api/me as A -> ${meA.status}, as B -> ${meB.status}`)
    throw new Error('cannot continue without two distinct accounts')
  }
  record('the two sessions are two different accounts', true, `A ${idA}, B ${idB}`)

  const out = await call(null, 'GET', '/api/data')
  record('a signed-out request is refused', out.status === 401, `GET /api/data -> ${out.status}`)

  // A writes one synthetic workout.
  const marker = 'probe-' + randomBytes(6).toString('hex')
  const saved = await call(A, 'PUT', '/api/data', { body: { stamped: true, baseRev: 0, state: { unit: 'kg', routines: [], workouts: [{ id: marker, d: '2026-01-01', entries: [] }] } } })
  if (saved.status !== 200) { record('A saves its own state', false, `PUT /api/data -> ${saved.status}`); throw new Error('cannot continue without A\'s state') }
  record('A saves its own state', true, `rev ${saved.json?.rev}`)

  const b1 = await call(B, 'GET', '/api/data')
  const a1 = await call(A, 'GET', '/api/data')
  record("B's state does not carry A's workout", b1.status === 200 && !b1.text.includes(marker), `GET /api/data as B -> ${b1.status}, marker ${b1.text.includes(marker) ? 'present' : 'absent'}`)
  record('A reads back its own workout', a1.status === 200 && a1.text.includes(marker), `GET /api/data as A -> ${a1.status}`)

  // B writes while naming A's revision. It must be refused with 409, and neither A nor B may change.
  const bw = await call(B, 'PUT', '/api/data', { body: { stamped: true, baseRev: saved.json?.rev, baseWid: saved.json?.wid, state: { unit: 'lb', routines: [], workouts: [{ id: 'probe-b', d: '2026-01-02', entries: [] }] } } })
  const a2 = await call(A, 'GET', '/api/data')
  const b2 = await call(B, 'GET', '/api/data')
  record("B's write cannot change A's state",
    bw.status === 409 && a2.status === 200 && a2.text.includes(marker) && !a2.text.includes('probe-b') && a2.json?.rev === saved.json?.rev && b2.status === 200 && !b2.text.includes('probe-b') && b2.json?.rev === b1.json?.rev,
    `B's PUT -> ${bw.status}; A's rev ${a2.json?.rev} (was ${saved.json?.rev}); B's rev ${b2.json?.rev} (was ${b1.json?.rev})`)

  // A's uploaded image, by its hash (accepts 201 created or 200 idempotent).
  const png = Buffer.from(PNG_1X1, 'base64')
  const hash = createHash('sha256').update(png).digest('hex')
  const put = await localFetch('/api/media/' + hash, { method: 'PUT', headers: { Cookie: A, Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'image/png' }, body: png })
  const own = await localFetch('/api/media/' + hash, { headers: { Cookie: A, Origin: origin, 'Sec-Fetch-Site': 'same-origin' } })
  const other = await call(B, 'GET', '/api/media/' + hash)
  const unknown = await call(B, 'GET', '/api/media/' + 'f'.repeat(64))
  const anon = await call(null, 'GET', '/api/media/' + hash)
  record("A's image is invisible to B", (put.status === 201 || put.status === 200) && own.status === 200 && other.status === 404 && other.text === unknown.text && anon.status === 401,
    `PUT as A -> ${put.status}; GET as A -> ${own.status}; GET as B -> ${other.status}; GET signed out -> ${anon.status}`)

  // A's activity file: the local API is spawned with ACTIVITY_UPLOADS=on, so a missing route is a failure.
  const address = await call(A, 'POST', '/api/inbox/address', { body: {} })
  if (address.status !== 200 || !address.json?.address?.url) {
    record("B cannot reach A's activity file", false, `POST /api/inbox/address -> ${address.status}`)
  } else {
    const uploadPath = new URL(address.json.address.url).pathname
    const gpx = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><gpx version="1.1" creator="probe" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Probe</name><type>running</type><trkseg><trkpt lat="47.1" lon="8.5"><time>2026-01-01T07:00:00Z</time></trkpt></trkseg></trk></gpx>`
    const file = await localFetch(uploadPath, { method: 'POST', headers: { 'Content-Type': 'application/gpx+xml' }, body: gpx })
    const fileId = (await file.json().catch(() => ({}))).id
    if (!fileId) { record("B cannot reach A's activity file", false, `upload -> ${file.status}`) }
    else {
      const listA = await call(A, 'GET', '/api/inbox')
      const listB = await call(B, 'GET', '/api/inbox')
      const readB = await call(B, 'GET', `/api/inbox/files/${fileId}`)
      const delB = await call(B, 'DELETE', `/api/inbox/files/${fileId}`)
      const clearB = listB.json?.files?.length === 0 ? await call(B, 'POST', '/api/inbox/clear', { body: {} }) : { status: 0, json: { removed: -1 } }
      const listAAfter = await call(A, 'GET', '/api/inbox')
      const aSurvived = listAAfter.status === 200 && Array.isArray(listAAfter.json?.files) && listAAfter.json.files.some(f => f.id === fileId)
      const delA = await call(A, 'DELETE', `/api/inbox/files/${fileId}`)
      record("B cannot list, read, delete or clear A's activity file",
        listA.json?.files?.length === 1 && listB.json?.files?.length === 0 && readB.status === 404 && delB.json?.removed === false && clearB.json?.removed === 0 && aSurvived && delA.json?.removed === true,
        `A lists ${listA.json?.files?.length}; B lists ${listB.json?.files?.length}; B's read -> ${readB.status}; B's delete removed ${delB.json?.removed}; B's clear removed ${clearB.json?.removed}; A survived ${aSurvived}; A cleanup ${delA.json?.removed}`)
    }
  }

  // API tokens: B must not see or revoke A's, and a token reads only its own account.
  const mkA = await call(A, 'POST', '/api/tokens', { body: { name: 'isolation-probe', scopes: { workouts: 'view' } } })
  const mkB = await call(B, 'POST', '/api/tokens', { body: { name: 'isolation-probe', scopes: { workouts: 'view' } } })
  if (mkA.status !== 200 || mkB.status !== 200) { record('both accounts mint a read-only token', false, `A -> ${mkA.status} ${mkA.json?.code ?? ''}, B -> ${mkB.status} ${mkB.json?.code ?? ''}`) }
  else {
    const idTokenA = mkA.json.id
    const listB = await call(B, 'GET', '/api/tokens')
    const revokeB = await call(B, 'POST', '/api/tokens/revoke', { body: { id: idTokenA } })
    const still = await bearer(mkA.json.token, '/api/token/me')
    record("B cannot see or revoke A's token", !JSON.stringify(listB.json).includes(idTokenA) && revokeB.json?.revoked === 0 && still.status === 200,
      `B's list names it: ${JSON.stringify(listB.json).includes(idTokenA)}; B's revoke removed ${revokeB.json?.revoked}; A's token afterwards -> ${still.status}`)
    const dataA = await bearer(mkA.json.token, '/api/token/data')
    const dataB = await bearer(mkB.json.token, '/api/token/data')
    record("a token reads only its own account's workouts", dataA.status === 200 && dataA.text.includes(marker) && dataB.status === 200 && !dataB.text.includes(marker),
      `A's token -> ${dataA.status} (marker ${dataA.text.includes(marker) ? 'present' : 'absent'}); B's token -> ${dataB.status} (marker ${dataB.text.includes(marker) ? 'present' : 'absent'})`)
    const asSession = await bearer(mkA.json.token, '/api/me')
    record("A's token is not a session", asSession.status === 401, `GET /api/me with the token -> ${asSession.status}`)
    await call(A, 'POST', '/api/tokens/revoke', { body: { id: idTokenA } })
    await call(B, 'POST', '/api/tokens/revoke', { body: { id: mkB.json.id } })
  }

  // The admin views.
  const users = await call(B, 'GET', '/api/admin/users')
  const drill = await call(B, 'GET', '/api/admin/user?id=' + encodeURIComponent(idA))
  record('B is refused the admin views', users.status === 403 && drill.status === 403, `GET /api/admin/users -> ${users.status}; GET /api/admin/user?id=<A> -> ${drill.status}`)
} catch (err) {
  console.error(`STOP  ${err.message}`)
  results.push({ name: 'probe ran to the end', ok: false })
} finally {
  await target.stop()
}

const failed = results.filter(r => r.ok === false).length
const skipped = results.filter(r => r.ok === null).length
const passed = results.length - failed - skipped
console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`)
process.exit(failed || skipped ? 1 : 0)
