#!/usr/bin/env node
/* End-to-end smoke test of the MCP connection, by hand (not part of `npm test`).

   It seeds a throwaway profile in a fresh temporary DATA_DIR, starts the real api (api/server.js)
   and the HTTP MCP server (mcp/src/http.js), makes scoped tokens through POST /api/tokens with a
   session cookie, and then drives both transports with the official SDK client:

   - stdio: node mcp/src/index.js with OPENGYM_URL and OPENGYM_TOKEN (the local bridge);
   - Streamable HTTP: POST /mcp with Authorization: Bearer ogt_….

   For each one: the handshake, tools/list and resources/list, reads, a settings write read back
   through get_settings and through GET /api/tokens/activity, a body measurement check-in
   (log_measurement) read back through get_measurements, on disk and in the activity log, then
   revoke and one more call. Then a
   scope check (a token without Settings), and a misnamed variable (OPENGYM_API_URL on stdio).
   It never touches ./data or any client config. Needs api/node_modules and mcp/node_modules.

     node mcp/scripts/e2e-smoke.mjs [--api-port 3917] [--mcp-port 3918] [--data-root <dir>]
                                    [--out <file.json>] [--keep]

   Ports default to free ones. --data-root is where the temporary DATA_DIR is made (default the
   OS temp folder); it is deleted at the end unless --keep. Exit code 0 only when every check passed. */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(HERE, '..', '..')
const API_DIR = path.join(ROOT, 'api')
const STDIO = path.join(ROOT, 'mcp', 'src', 'index.js')
const HTTP = path.join(ROOT, 'mcp', 'src', 'http.js')

const args = process.argv.slice(2)
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt }
const API_PORT = opt('--api-port', '0')
const MCP_PORT = opt('--mcp-port', '0')
const DATA_ROOT = opt('--data-root', os.tmpdir())
const OUT = opt('--out', '')
const KEEP = args.includes('--keep')

const UID = 'u_smoke'
const SECRET = crypto.randomBytes(32).toString('hex')
const FULL = { workouts: 'apply', plans: 'apply', bodyweight: 'apply', measurements: 'apply', notes: 'view', settings: 'apply' }

const results = []
const pids = []
const record = (step, ok, detail) => {
  results.push({ step, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${step}${detail !== undefined ? '  ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`)
}

// A session cookie, signed the way api/server.js signs one (the e2e tests do the same).
const cookie = () => {
  const payload = `${UID}:${Date.now() + 86400000}:0:c`
  return 'gymsid=' + payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url')
}

function seed(dir) {
  fs.writeFileSync(path.join(dir, 'secret'), SECRET, { mode: 0o600 })
  fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify({ users: [{ id: UID, name: 'Smoke', created: new Date().toISOString() }], creds: [], subs: [], invites: [] }))
  fs.writeFileSync(path.join(dir, `state-${UID}.json`), JSON.stringify({
    unit: 'kg', restSec: 120,
    routines: [{ id: 'r1', name: 'Smoke push', ex: [{ id: '0025', sets: 3, reps: 5, weight: 100, mode: 'reps', restSec: 180 }], _ts: 1000 }],
    week: { 1: ['r1'] },
    workouts: [], exWeights: {}, customEx: [], bodyweight: [{ d: '2026-12-01', w: 80, t: 1000 }],
    _rev: 1, _wid: 'w-seed', _ts: 1000,
  }))
}

function startChild(label, file, cwd, env, readyRe) {
  const child = spawn(process.execPath, [file], { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  pids.push({ label, pid: child.pid, child })
  let log = ''
  const ready = new Promise((resolve, reject) => {
    const give = setTimeout(() => reject(new Error(`${label} did not start:\n${log}`)), 20000)
    const look = d => { log += d; const m = readyRe.exec(log); if (m) { clearTimeout(give); resolve(m[1]) } }
    child.stdout.on('data', look)
    child.stderr.on('data', look)
    child.once('exit', code => { clearTimeout(give); reject(new Error(`${label} exited (${code}):\n${log}`)) })
  })
  return { child, ready, log: () => log }
}

// Records the protocol version the server answered the handshake with, for either transport.
function tap(inner, seen) {
  return {
    start: () => inner.start(),
    send: (m, o) => inner.send(m, o),
    close: () => inner.close(),
    get sessionId() { return inner.sessionId },
    setProtocolVersion: v => inner.setProtocolVersion?.(v),
    get onmessage() { return inner.onmessage },
    set onmessage(fn) { inner.onmessage = (m, extra) => { if (m?.result?.protocolVersion) seen.protocolVersion = m.result.protocolVersion; fn?.(m, extra) } },
    get onclose() { return inner.onclose }, set onclose(fn) { inner.onclose = fn },
    get onerror() { return inner.onerror }, set onerror(fn) { inner.onerror = fn },
  }
}

const restOf = d => { const v = d?.settings?.restSec; return v && typeof v === 'object' ? v.value : v }
const textOf = r => r?.content?.[0]?.text ?? ''
async function call(client, name, args = {}) {
  try {
    const r = await client.callTool({ name, arguments: args })
    const text = textOf(r)
    if (r.isError) return { error: text }
    try { return { data: JSON.parse(text) } } catch { return { data: text } }
  } catch (e) { return { thrown: e.message } }
}

let apiBase, mcpUrl
const api = (p, init = {}) => fetch(apiBase + p, { ...init, headers: { Cookie: cookie(), 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json', ...(init.headers || {}) } })
async function makeToken(name, scopes) {
  const r = await api('/api/tokens', { method: 'POST', body: JSON.stringify({ name, scopes, days: 7 }) })
  const body = await r.json()
  const row = body.tokens?.find(t => t.id === body.id)
  return { status: r.status, id: body.id, token: body.token, scopes: row?.scopes }
}
const revoke = async id => { const r = await api('/api/tokens/revoke', { method: 'POST', body: JSON.stringify({ id }) }); return { status: r.status, body: await r.json() } }
const activity = async id => (await (await api('/api/tokens/activity?id=' + encodeURIComponent(id))).json()).entries
const storedRest = dir => JSON.parse(fs.readFileSync(path.join(dir, `state-${UID}.json`), 'utf8')).restSec
const storedMeasurements = dir => JSON.parse(fs.readFileSync(path.join(dir, `state-${UID}.json`), 'utf8')).measurements || []
const MEASURED_ON = '2026-12-01'

function stdioClient(env, cwd) {
  const transport = new StdioClientTransport({ command: process.execPath, args: [STDIO], env: { ...getDefaultEnvironment(), ...env }, cwd, stderr: 'pipe' })
  let stderr = ''
  transport.stderr?.on('data', d => { stderr += d })
  return { transport, stderr: () => stderr }
}
const httpClient = token => ({ transport: new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers: { Authorization: 'Bearer ' + token } } }), stderr: () => '' })

async function runTransport(kind, dataDir, restTo, waistTo) {
  const tk = await makeToken(`smoke ${kind} full`, FULL)
  record(`${kind}: POST /api/tokens (full access)`, tk.status === 200 && JSON.stringify(tk.scopes) === JSON.stringify(FULL), { status: tk.status, id: tk.id, scopes: tk.scopes })
  const seen = {}
  const made = kind === 'stdio' ? stdioClient({ OPENGYM_URL: apiBase, OPENGYM_TOKEN: tk.token }) : httpClient(tk.token)
  const client = new Client({ name: 'opengym-e2e-smoke', version: '1' })
  try {
    await client.connect(tap(made.transport, seen))
    if (kind === 'stdio') pids.push({ label: 'stdio server (spawned by the SDK)', pid: made.transport.pid })
    const sv = client.getServerVersion()
    record(`${kind}: initialize`, sv?.name === 'opengym' && !!seen.protocolVersion, { server: sv, protocolVersion: seen.protocolVersion, stderr: made.stderr().trim() || undefined })

    const tools = (await client.listTools()).tools.map(t => t.name).sort()
    const resources = (await client.listResources()).resources.map(r => r.uri).sort()
    record(`${kind}: tools/list`, tools.includes('get_settings') && tools.includes('update_settings'), { count: tools.length, names: tools })
    record(`${kind}: resources/list`, resources.length > 0, { count: resources.length, uris: resources })

    const access = await call(client, 'get_access')
    record(`${kind}: get_access`, !!access.data, access.data ?? access)
    const settings = await call(client, 'get_settings')
    const before = restOf(settings.data)
    record(`${kind}: get_settings`, !!settings.data, { revision: settings.data?.revision, restSec: settings.data?.settings?.restSec })
    const routines = await call(client, 'list_routines')
    record(`${kind}: list_routines`, JSON.stringify(routines.data ?? '').includes('Smoke push'), routines.data ?? routines)
    const week = await call(client, 'get_week_plan')
    record(`${kind}: get_week_plan`, !!week.data, week.data ?? week)

    const upd = await call(client, 'update_settings', { changes: { restSec: restTo } })
    record(`${kind}: update_settings restSec ${before} -> ${restTo}`, !!upd.data && upd.data.saved !== false, upd.data ?? upd)
    const after = await call(client, 'get_settings')
    const readBack = restOf(after.data)
    record(`${kind}: get_settings read-back`, readBack === restTo, { restSec: readBack })
    record(`${kind}: state file on the server`, storedRest(dataDir) === restTo, { restSec: storedRest(dataDir) })
    const log = await activity(tk.id)
    const line = log.find(e => e.ev === 'write' && e.tool === 'update_settings')
    record(`${kind}: GET /api/tokens/activity shows update_settings`, !!line, line ?? log)

    // A check-in: the second transport logs the same day again, which merges into it.
    const lm = await call(client, 'log_measurement', { date: MEASURED_ON, values: [{ field: 'waist', value: waistTo }] })
    record(`${kind}: log_measurement waist ${waistTo} cm on ${MEASURED_ON}`, lm.data?.saved === true, lm.data ?? lm)
    const gm = await call(client, 'get_measurements')
    const day = gm.data?.check_ins?.find(c => c.date === MEASURED_ON)
    const waist = day?.readings?.find(r => r.field === 'waist')
    record(`${kind}: get_measurements read-back`, waist?.value === waistTo && waist?.unit === 'cm', day ?? gm)
    const rows = storedMeasurements(dataDir).filter(e => e.d === MEASURED_ON)
    record(`${kind}: one check-in for the day on the server`, rows.length === 1 && rows[0].waist === waistTo, rows)
    const mline = (await activity(tk.id)).find(e => e.ev === 'write' && e.tool === 'log_measurement')
    record(`${kind}: activity shows log_measurement in measurements`, !!mline && JSON.stringify(mline.categories) === '["measurements"]', mline)

    const rv = await revoke(tk.id)
    record(`${kind}: POST /api/tokens/revoke`, rv.status === 200 && rv.body.revoked === 1, { status: rv.status, revoked: rv.body.revoked })
    const denied = await call(client, 'get_settings')
    record(`${kind}: call after revoke is refused`, !denied.data, denied)
    const endLine = (await activity(tk.id)).find(e => e.ev === 'revoke')
    record(`${kind}: activity shows the revoke`, !!endLine, endLine)
  } catch (e) {
    record(`${kind}: unexpected error`, false, e.stack || e.message)
  } finally {
    await client.close().catch(() => {})
  }
}

async function scopeCheck(kind) {
  const tk = await makeToken(`smoke ${kind} no settings`, { workouts: 'view', plans: 'view' })
  const made = kind === 'stdio' ? stdioClient({ OPENGYM_URL: apiBase, OPENGYM_TOKEN: tk.token }) : httpClient(tk.token)
  const client = new Client({ name: 'opengym-e2e-smoke', version: '1' })
  try {
    await client.connect(made.transport)
    const tools = (await client.listTools()).tools.map(t => t.name).sort()
    record(`${kind} scope: settings off hides get_settings and update_settings`, !tools.includes('get_settings') && !tools.includes('update_settings'), { count: tools.length, names: tools })
    const upd = await call(client, 'update_settings', { changes: { restSec: 30 } })
    record(`${kind} scope: update_settings refused`, !upd.data, upd)
  } catch (e) {
    record(`${kind} scope: unexpected error`, false, e.stack || e.message)
  } finally {
    await client.close().catch(() => {})
    await revoke(tk.id)
  }
}

// OPENGYM_API_URL is the HTTP server's variable. On stdio it is not read: the bridge then looks
// for a data folder in its working directory (an empty one here) and has nothing to serve.
async function misnamedVariable(emptyDir) {
  const tk = await makeToken('smoke misnamed', { settings: 'view' })
  const made = stdioClient({ OPENGYM_API_URL: apiBase, OPENGYM_TOKEN: tk.token }, emptyDir)
  const client = new Client({ name: 'opengym-e2e-smoke', version: '1' })
  try {
    await client.connect(made.transport)
    const r = await call(client, 'get_settings')
    record('stdio with OPENGYM_API_URL instead of OPENGYM_URL does not reach the api', restOf(r.data) === undefined, { reply: r, stderr: made.stderr().trim() })
  } catch (e) {
    record('stdio misnamed variable: unexpected error', false, e.message)
  } finally {
    await client.close().catch(() => {})
    await revoke(tk.id)
  }
}

let dataDir, emptyDir
try {
  fs.mkdirSync(DATA_ROOT, { recursive: true })
  dataDir = fs.mkdtempSync(path.join(DATA_ROOT, 'opengym-smoke-'))
  emptyDir = fs.mkdtempSync(path.join(DATA_ROOT, 'opengym-smoke-empty-'))
  seed(dataDir)
  record('seed temporary DATA_DIR', true, dataDir)

  const a = startChild('api', 'server.js', API_DIR, { PORT: API_PORT, DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', MCP: 'on', API_TOKENS: 'on' }, /gym-api on :(\d+)/)
  apiBase = `http://127.0.0.1:${await a.ready}`
  record('api started', true, { url: apiBase, pid: a.child.pid })
  const cfg = await (await api('/api/config')).json().catch(() => ({}))
  record('api config: api_tokens and mcp on', cfg.api_tokens === true && cfg.mcp === true, { api_tokens: cfg.api_tokens, mcp: cfg.mcp })

  const m = startChild('mcp http', HTTP, path.join(ROOT, 'mcp'), { MCP_PORT, OPENGYM_API_URL: apiBase }, /http on :(\d+)/)
  mcpUrl = `http://127.0.0.1:${await m.ready}/mcp`
  const health = await (await fetch(mcpUrl + '/health')).json()
  record('mcp http started', health.ok === true, { url: mcpUrl, pid: m.child.pid, health })

  await runTransport('stdio', dataDir, 95, 82.5)
  await runTransport('http', dataDir, 105, 81)
  await scopeCheck('stdio')
  await scopeCheck('http')
  await misnamedVariable(emptyDir)
} catch (e) {
  record('setup', false, e.stack || e.message)
} finally {
  for (const p of pids) if (p.child && p.child.exitCode === null) p.child.kill()
  await new Promise(r => setTimeout(r, 300))
  if (!KEEP) for (const d of [dataDir, emptyDir]) if (d) fs.rmSync(d, { recursive: true, force: true })
  const failed = results.filter(r => !r.ok).length
  const summary = { passed: results.length - failed, failed, pids: pids.map(({ label, pid }) => ({ label, pid })), dataDir: KEEP ? dataDir : `${dataDir} (deleted)` }
  console.log(JSON.stringify(summary))
  if (OUT) fs.writeFileSync(OUT, JSON.stringify({ summary, results }, null, 2))
  process.exitCode = failed ? 1 : 0
}
