#!/usr/bin/env node
// Two-account isolation probe.
//
// A black-box check that one signed-in account cannot reach another account's data through the
// API. It writes synthetic data to account A, then tries to read, change and delete it as
// account B. Every identity and every byte it writes is synthetic; it never prints a cookie or
// a token, and it refuses to run against a production host.
//
//   Local: a throwaway data directory and two synthetic accounts, on the API in this repository.
//     node scripts/acceptance/two-account-isolation.mjs --spawn api
//
//   Staging: two sessions the tester signed in on the staging origin and copied out of the
//   browser. Needs the owner's approval of synthetic hosted tests first.
//     node scripts/acceptance/two-account-isolation.mjs --base-url https://<staging-host> \
//       --origin https://<staging-host> --cookie-a "gymsid=..." --cookie-b "gymsid=..."
//
// Exit code 0 when every check passed or was skipped because a feature is off, 1 otherwise.
import { spawn } from 'node:child_process'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const PRODUCTION_HOSTS = new Set(['ironvane.sorensadr.com', 'www.ironvane.sorensadr.com', 'opengym.ch', 'www.opengym.ch'])
const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const opt = {}
for (let i = 2; i < process.argv.length; i++) {
  if (!process.argv[i].startsWith('--')) continue
  const next = process.argv[i + 1]
  if (next === undefined || next.startsWith('--')) opt[process.argv[i].slice(2)] = true
  else { opt[process.argv[i].slice(2)] = next; i++ }
}
if (!!opt.spawn === !!opt['base-url']) {
  console.error('Pass either --spawn <api directory> or --base-url <https url> with --cookie-a and --cookie-b.')
  process.exit(2)
}
if (opt.spawn === true) { console.error('--spawn needs the api directory.'); process.exit(2) }

// ---------------------------------------------------------------- local mode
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
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', ACTIVITY_UPLOADS: 'on' },
  })
  let log = ''
  child.stdout.on('data', d => { log += d })
  child.stderr.on('data', d => { log += d })
  const stop = async () => {
    const exited = new Promise(resolve => child.once('exit', resolve))
    child.kill()
    await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 5000))])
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
    local: true,
    base: `http://127.0.0.1:${port}`,
    origin: 'http://localhost:8080',
    cookieA: `gymsid=${mint(UA)}`,
    cookieB: `gymsid=${mint(UB)}`,
    stop,
  }
}

// ---------------------------------------------------------------- hosted mode
function startHosted() {
  const base = String(opt['base-url']).replace(/\/+$/, '')
  const url = new URL(base)
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '::1'
  if (PRODUCTION_HOSTS.has(url.hostname)) { console.error(`Refusing to write synthetic data to the production host ${url.hostname}.`); process.exit(2) }
  if (url.protocol !== 'https:' && !loopback) { console.error('A hosted run needs https.'); process.exit(2) }
  if (typeof opt['cookie-a'] !== 'string' || typeof opt['cookie-b'] !== 'string') { console.error('Pass --cookie-a and --cookie-b.'); process.exit(2) }
  return { local: false, base, origin: String(opt.origin || base).replace(/\/+$/, ''), cookieA: opt['cookie-a'], cookieB: opt['cookie-b'], async stop() {} }
}

const target = opt.spawn ? await startLocal(path.resolve(String(opt.spawn))) : startHosted()
const { base, origin, cookieA: A, cookieB: B } = target

async function call(who, method, p, { body } = {}) {
  const headers = { Origin: origin, 'Sec-Fetch-Site': 'same-origin' }
  if (who) headers.Cookie = who
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const r = await fetch(base + p, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) })
  const text = await r.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* not JSON */ }
  return { status: r.status, text, json }
}
const bearer = async (token, p) => {
  const r = await fetch(base + p, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(15000) })
  return { status: r.status, text: await r.text() }
}

// ---------------------------------------------------------------- checks
const results = []
const record = (name, ok, detail) => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  (${detail})`) }
const skip = (name, why) => { results.push({ name, ok: null }); console.log(`SKIP  ${name}  (${why})`) }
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

  // B writes while naming A's revision. Whatever the API answers, A's state must not change.
  const bw = await call(B, 'PUT', '/api/data', { body: { stamped: true, baseRev: saved.json?.rev, baseWid: saved.json?.wid, state: { unit: 'lb', routines: [], workouts: [{ id: 'probe-b', d: '2026-01-02', entries: [] }] } } })
  const a2 = await call(A, 'GET', '/api/data')
  record("B's write cannot change A's state", a2.status === 200 && a2.text.includes(marker) && !a2.text.includes('probe-b') && a2.json?.rev === saved.json?.rev,
    `B's PUT -> ${bw.status}; A's rev ${a2.json?.rev} (was ${saved.json?.rev})`)

  // A's uploaded image, by its hash.
  const png = Buffer.from(PNG_1X1, 'base64')
  const hash = createHash('sha256').update(png).digest('hex')
  const put = await fetch(base + '/api/media/' + hash, { method: 'PUT', headers: { Cookie: A, Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'image/png' }, body: png, signal: AbortSignal.timeout(15000) })
  const own = await fetch(base + '/api/media/' + hash, { headers: { Cookie: A, Origin: origin, 'Sec-Fetch-Site': 'same-origin' }, signal: AbortSignal.timeout(15000) })
  const other = await call(B, 'GET', '/api/media/' + hash)
  const unknown = await call(B, 'GET', '/api/media/' + 'f'.repeat(64))
  const anon = await call(null, 'GET', '/api/media/' + hash)
  record("A's image is invisible to B", put.status === 201 && own.status === 200 && other.status === 404 && other.text === unknown.text && anon.status === 401,
    `PUT as A -> ${put.status}; GET as A -> ${own.status}; GET as B -> ${other.status}; GET signed out -> ${anon.status}`)

  // A's activity file, when this instance takes uploads.
  const address = await call(A, 'POST', '/api/inbox/address', { body: {} })
  if (address.status === 404) skip("B cannot reach A's activity file", 'activity uploads are off on this instance')
  else {
    const uploadPath = new URL(address.json?.address?.url ?? 'http://invalid/').pathname
    const gpx = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><gpx version="1.1" creator="probe" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Probe</name><type>running</type><trkseg><trkpt lat="47.1" lon="8.5"><time>2026-01-01T07:00:00Z</time></trkpt></trkseg></trk></gpx>`
    const file = await fetch(base + uploadPath, { method: 'POST', headers: { 'Content-Type': 'application/gpx+xml' }, body: gpx, signal: AbortSignal.timeout(15000) })
    const fileId = (await file.json().catch(() => ({}))).id
    if (!fileId) { record("B cannot reach A's activity file", false, `upload -> ${file.status}`) }
    else {
      const listA = await call(A, 'GET', '/api/inbox')
      const listB = await call(B, 'GET', '/api/inbox')
      const readB = await call(B, 'GET', `/api/inbox/files/${fileId}`)
      const delB = await call(B, 'DELETE', `/api/inbox/files/${fileId}`)
      const clearB = await call(B, 'POST', '/api/inbox/clear', { body: {} })
      record("B cannot list, read, delete or clear A's activity file",
        listA.json?.files?.length === 1 && listB.json?.files?.length === 0 && readB.status === 404 && delB.json?.removed === false && clearB.json?.removed === 0,
        `A lists ${listA.json?.files?.length}; B lists ${listB.json?.files?.length}; B's read -> ${readB.status}; B's delete removed ${delB.json?.removed}; B's clear removed ${clearB.json?.removed}`)
      await call(A, 'DELETE', `/api/inbox/files/${fileId}`) // A tidies up its own file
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
if (!target.local) console.log('Left behind on the hosted instance: one synthetic workout and one 1x1 image in account A. The tokens and the activity file were removed.')
process.exit(failed ? 1 : 0)
