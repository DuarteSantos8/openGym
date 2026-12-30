// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { release, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { boundPort, sampleState, softPasskey } from '../../api/test/helpers.mjs'
import { mp4, webp, sha } from '../../api/test/media-samples.mjs'

// The only stand-in is the phone's Capacitor runtime. Node performs real TLS on loopback.
const native = vi.hoisted(() => ({}))
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'ios', isNativePlatform: () => true, isPluginAvailable: name => name === 'ClientCertificate' },
  registerPlugin: name => name === 'ClientCertificate' ? native : {},
}))
const phoneFiles = vi.hoisted(() => new Map())
vi.mock('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA', Documents: 'DOCUMENTS', Cache: 'CACHE' }, Encoding: { UTF8: 'utf8' },
  Filesystem: {
    readFile: async ({ path }) => {
      if (!phoneFiles.has(path)) throw new Error('File does not exist')
      return { data: phoneFiles.get(path) }
    },
    writeFile: async ({ path, data }) => { phoneFiles.set(path, data); return { uri: 'file://' + path } },
  },
}))
vi.mock('@aparajita/capacitor-secure-storage', () => ({ SecureStorage: {
  get: async key => phoneFiles.get('secure/' + key),
  set: async (key, value) => { phoneFiles.set('secure/' + key, value) },
} }))
vi.mock('@capacitor/app', () => ({ App: { addListener: () => ({ remove() {} }) } }))
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: {
  cancel: async () => {}, checkPermissions: async () => ({ display: 'granted' }), schedule: async () => {},
} }))

function certificates(dir) {
  const run = (...args) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' })
  const read = name => readFileSync(join(dir, name))
  // OpenSSL 3.0 can set both validity dates with ca, but not with x509.
  writeFileSync(join(dir, 'index'), '')
  writeFileSync(join(dir, 'ca.conf'), [
    '[lab]', 'database=index', 'serial=serial', 'new_certs_dir=.', 'policy=names',
    'default_md=sha256', '[names]', 'commonName=supplied', '',
  ].join('\n'))
  for (const name of ['ca', 'other']) {
    run('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=' + name,
      '-addext', 'basicConstraints=critical,CA:TRUE', '-keyout', name + '.key', '-out', name + '.crt')
  }
  const issue = (name, ca = 'ca', expired = false) => {
    run('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=' + name,
      '-keyout', name + '.key', '-out', name + '.csr')
    writeFileSync(join(dir, 'ext'), name === 'server'
      ? 'subjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\n' : 'extendedKeyUsage=clientAuth\n')
    run('ca', '-config', 'ca.conf', '-name', 'lab', '-batch', '-notext', '-rand_serial',
      '-in', name + '.csr', '-cert', ca + '.crt', '-keyfile', ca + '.key', '-extfile', 'ext',
      ...(expired ? ['-startdate', '200101000000Z', '-enddate', '200102000000Z'] : ['-days', '1']), '-out', name + '.crt')
    return { key: read(name + '.key'), cert: read(name + '.crt') }
  }
  return {
    ca: read('ca.crt'), other: read('other.crt'), server: issue('server'), client: issue('phone'),
    replacement: issue('replacement'), wrong: issue('wrong', 'other'), expired: issue('expired', 'ca', true),
  }
}

async function appleHandshake(dir, base) {
  const run = (tool, ...args) => execFileSync(tool, args, { cwd: dir, stdio: 'pipe' })
  run('openssl', 'pkcs12', '-export', '-inkey', 'phone.key', '-in', 'phone.crt', '-out', 'phone.p12', '-passout', 'pass:fixture')
  run('openssl', 'x509', '-in', 'ca.crt', '-outform', 'DER', '-out', 'ca.der')
  const source = path => join(import.meta.dirname, path)
  run('swiftc', source('../ios/App/App/ServerIdentity.swift'), source('mtls-apple.swift'), '-o', 'check')
  await promisify(execFile)('./check', [base], { cwd: dir, timeout: 20000 })
}

it.runIf(process.env.MTLS_TEST === '1')('pairs and syncs through a proxy requiring a valid client certificate', async ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), 'opengym-mtls-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const tls = certificates(dir)
  let redirected = false
  let offline = false
  const destination = https.createServer({ ...tls.server, ca: tls.ca, requestCert: true }, (_, res) => res.end())
  destination.on('connection', () => { redirected = true })
  destination.listen(0, '127.0.0.1')
  await once(destination, 'listening')
  onTestFinished(() => destination.close())
  let port
  let encoding
  const proxy = https.createServer({ ...tls.server, ca: tls.ca, requestCert: true, rejectUnauthorized: true }, (req, res) => {
    if (offline) return req.socket.destroy()
    if (req.url === '/api/redirect') return res.writeHead(307, { Location: 'https://localhost:' + destination.address().port + '/' }).end()
    if (req.headers['cf-access-client-id'] !== 'lab' || req.headers['cf-access-client-secret'] !== 'fixture') {
      return res.writeHead(403).end()
    }
    // A fast, chunked download exercises URLSession without an expected byte count.
    if (req.url === '/lab/download') return res.writeHead(200).end(Buffer.alloc(4 * 1024 * 1024))
    if (req.url === '/api/data' && req.method === 'PUT') encoding = req.headers['content-encoding']
    const upstream = http.request({ host: '127.0.0.1', port, path: req.url, method: req.method, headers: req.headers }, response => {
      res.writeHead(response.statusCode, response.headers)
      response.pipe(res)
    })
    upstream.on('error', () => res.destroy())
    req.pipe(upstream)
  })
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  onTestFinished(() => proxy.close())
  const base = 'https://localhost:' + proxy.address().port
  const passkey = softPasskey(base)
  const id = 'u_test_1'
  writeFileSync(join(dir, 'db.json'), JSON.stringify({
    users: [{ id, name: 'Lab', created: new Date().toISOString() }], creds: [passkey.row(id)], subs: [], invites: [],
  }))
  const child = spawn(process.execPath, ['server.js'], {
    cwd: join(import.meta.dirname, '../../api'), stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dir, ORIGIN: base, RP_ID: 'localhost', MEDIA_MIN_FREE_MB: '1' },
  })
  onTestFinished(async () => { if (child.kill()) await once(child, 'exit') })
  let log = ''
  child.stdout.on('data', chunk => { log += chunk })
  child.stderr.on('data', chunk => { log += chunk })
  port = await boundPort(child, () => log)

  let client = tls.client
  const send = ({ url = base + '/api/health', method = 'GET', headers, body, binary }, options = {}) =>
    new Promise((resolve, reject) => {
      const request = https.request(url, { method, headers, family: 4, agent: false, ca: tls.ca, ...client, ...options }, res => {
        const chunks = []
        res.on('data', chunk => chunks.push(chunk))
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('base64') }))
        res.on('error', reject)
      })
      request.on('error', reject)
      request.end(binary ? Buffer.from(binary, 'base64') : body)
    })
  for (const identity of [{}, tls.wrong, tls.expired]) {
    client = identity
    await expect(send({})).rejects.toThrow()
  }
  client = tls.client
  await expect(send({}, { ca: tls.other })).rejects.toThrow()
  await expect(send({}, { servername: 'different.test' })).rejects.toMatchObject({ code: 'ERR_TLS_CERT_ALTNAME_INVALID' })
  expect((await send({})).status).toBe(403)

  const access = { 'CF-Access-Client-Id': 'lab', 'CF-Access-Client-Secret': 'fixture' }
  const post = async (path, data = {}, headers = {}) => {
    const response = await send({ url: base + path, method: 'POST', body: JSON.stringify(data),
      headers: { ...access, Origin: base, 'Content-Type': 'application/json', ...headers } })
    expect(response.status).toBe(200)
    return { headers: response.headers, ...JSON.parse(Buffer.from(response.body, 'base64')) }
  }
  const proof = async () => {
    const { cid, options } = await post('/api/login/options')
    return { cid, credential: passkey.assertion(options.challenge) }
  }
  const login = await post('/api/login/verify', await proof())
  const Cookie = login.headers['set-cookie'][0].split(';')[0]
  const pairCode = async () => (await post('/api/pair/create', await proof(), { Cookie })).code
  // In-memory PKCS#12 import without touching the login Keychain requires macOS 15.
  if (process.platform === 'darwin' && parseInt(release()) >= 24) {
    writeFileSync(join(dir, 'pair.json'), JSON.stringify({ code: await pairCode() }), { mode: 0o600 })
    await appleHandshake(dir, base)
  }
  const code = await pairCode()
  // Model the Capacitor message limit in both directions. The proxy still sees one HTTP body.
  const limit = 3 * 1024 * 1024
  const uploads = new Map()
  const responses = new Map()
  const read = ({ id }) => {
    const remainder = responses.get(id)
    const body = remainder.slice(0, limit / 3 * 4)
    responses.set(id, remainder.slice(body.length))
    return { body, more: body.length < remainder.length }
  }
  Object.assign(native, {
    status: async ({ server }) => ({ revision: 'original', configured: server === base }),
    addListener: async () => ({ remove() {} }),
    append: async ({ id, data }) => {
      const chunk = Buffer.from(data, 'base64')
      if (chunk.length > limit) throw new Error('Oversized bridge message')
      if (!uploads.has(id)) uploads.set(id, [])
      uploads.get(id).push(chunk)
    },
    cancel: async ({ id }) => { uploads.delete(id); responses.delete(id) },
    request: async args => {
      const upload = uploads.get(args.id)
      const result = await send(upload ? { ...args, binary: Buffer.concat(upload).toString('base64') } : args)
        .catch(error => {
          if (error.code === 'ECONNRESET') error.code = 'network'
          throw error
        })
      responses.set(args.id, result.body)
      return { ...result, ...read(args) }
    },
    read: async args => read(args),
  })
  vi.stubEnv('VITE_MOBILE', '1')
  onTestFinished(() => vi.unstubAllEnvs())
  const { api, apiUpload, apiBlob, pairRedeem, setRemoteAuth, setAccessHeaders, testClientCertificate } = await import('../src/lib/api.js')
  setAccessHeaders(access, base)
  await testClientCertificate(base)
  const paired = await pairRedeem(base, code)
  expect(paired.user.id).toBe(id)
  setRemoteAuth(base, paired.token)
  await expect(api('/api/redirect')).rejects.toMatchObject({ status: 307 })
  expect(redirected).toBe(false)
  const state = sampleState()
  await api('/api/data', { method: 'PUT', body: JSON.stringify({ state }), gzip: true })
  expect(encoding).toBe('gzip')
  client = tls.replacement
  expect((await api('/api/data')).state.workouts).toEqual(state.workouts)
  for (const [mime, bytes] of [['image/webp', webp(5000)], ['video/mp4', mp4({ mdatBytes: limit + 12345 })]]) {
    const path = '/api/media/' + sha(bytes)
    await apiUpload(path, new Blob([bytes]), mime)
    const downloaded = await apiBlob(path, { expectSize: bytes.length })
    expect(Buffer.from(await downloaded.arrayBuffer()).equals(bytes)).toBe(true)
  }
  // Boot the paired phone and interrupt a push at the proxy. The saved
  // workout stays owed until the next successful sync.
  phoneFiles.set('opengym-remote.json', JSON.stringify({ mode: 'remote', base, token: paired.token, user: paired.user }))
  phoneFiles.set('secure/cfAccess', JSON.stringify({ clientId: 'lab', clientSecret: 'fixture', origin: base }))
  const { useStore } = await import('../src/store/useStore.js')
  onTestFinished(() => { useStore.setState({ ready: false, user: null }); localStorage.clear(); phoneFiles.clear() })
  await useStore.getState().boot()
  expect(useStore.getState().S.workouts.map(w => w.id)).toContain('w1')
  offline = true
  useStore.getState().update(s => { s.workouts.push({ ...state.workouts[0], id: 'w-offline' }) }, false)
  await useStore.getState().pushState()
  expect(useStore.getState().sync).toMatchObject({ status: 'offline', pending: true })
  offline = false
  expect((await api('/api/data')).state.workouts.map(w => w.id)).not.toContain('w-offline')
  await useStore.getState().pushState()
  expect(useStore.getState().sync).toMatchObject({ status: 'ok', pending: false })
  expect((await api('/api/data')).state.workouts.map(w => w.id)).toEqual(['w1', 'w-offline'])
}, 60000)
