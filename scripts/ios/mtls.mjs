// Run with Node 22 and OpenSSL 3. See docs/MOBILE.md for the iOS Simulator steps.
// Serve just openGym's health check. Each HTTPS origin expects a different identity.
import { execFileSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSecureContext } from 'node:tls'
import { fileURLToPath } from 'node:url'

const gym = 'gym.localhost'
const other = 'other.localhost'

export async function startLab(port = 0, report) {
  const dir = mkdtempSync(join(tmpdir(), 'opengym-ios-'))
  const servers = []
  function close() {
    for (const server of servers) {
      server.close()
      server.closeAllConnections()
    }
    rmSync(dir, { recursive: true, force: true })
  }

  try {
    const run = (...args) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' })
    const read = file => readFileSync(join(dir, file))
    function issue(name, ...extensions) {
      if (name !== 'ca') extensions.push('basicConstraints=critical,CA:FALSE', 'keyUsage=critical,digitalSignature')
      run('req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-noenc',
        '-subj', '/CN=openGym test ' + name, '-days', '1', '-keyout', name + '.key', '-out', name + '.crt',
        ...(name === 'ca' ? [] : ['-CA', 'ca.crt', '-CAkey', 'ca.key']),
        ...extensions.flatMap(value => ['-addext', value]))
    }
    issue('ca', 'basicConstraints=critical,CA:TRUE,pathlen:0', 'keyUsage=critical,keyCertSign')
    run('x509', '-in', 'ca.crt', '-outform', 'DER', '-out', 'ca.cer')
    issue('server', 'extendedKeyUsage=serverAuth', 'subjectAltName=DNS:' + gym + ',DNS:' + other)
    const ca = read('ca.crt')
    const context = createSecureContext({ ca, key: read('server.key'), cert: read('server.crt') })
    const clients = new Map()
    for (const name of ['gym', 'other', 'second']) {
      issue(name, 'extendedKeyUsage=clientAuth')
      run('pkcs12', '-export', '-inkey', name + '.key', '-in', name + '.crt',
        '-out', name + '.p12', '-passout', 'pass:fixture')
      clients.set(new X509Certificate(read(name + '.crt')).fingerprint256, name)
    }
    for (const name of ['ca', 'server', ...clients.values()]) {
      rmSync(join(dir, name + '.key'))
      if (name !== 'ca') rmSync(join(dir, name + '.crt'))
    }

    const origins = []
    async function listen(port, routes) {
      const server = createServer({
        ca, requestCert: true, rejectUnauthorized: true,
        SNICallback(host, done) {
          if (routes.has(host)) done(null, context)
          else done(new Error('Unknown server name'))
        },
      }, (req, res) => {
        const host = req.socket.servername
        const expected = routes.get(host)
        const actual = clients.get(req.socket.getPeerCertificate().fingerprint256)
        const authority = host + ':' + server.address().port
        if (!expected || req.headers.host !== authority) return res.writeHead(421).end()
        if (req.method !== 'GET' || req.url !== '/api/health') return res.writeHead(404).end()
        const ok = expected === actual
        report?.(authority, 'received', actual ?? 'unknown', ok ? 'OK' : 'WRONG IDENTITY')
        res.writeHead(ok ? 200 : 403, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify({ ok }))
      })
      servers.push(server)
      server.listen(port, '127.0.0.1')
      await once(server, 'listening')
      for (const [host, name] of routes) {
        origins.push({ url: 'https://' + host + ':' + server.address().port, name })
      }
    }
    await listen(port, new Map([[gym, 'gym'], [other, 'other']]))
    await listen(0, new Map([[gym, 'second']]))
    return { dir, origins, close }
  } catch (error) {
    close()
    throw error
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const lab = await startLab(8443, console.log)
  process.once('exit', lab.close)
  process.once('SIGINT', () => process.exit(0))
  process.once('SIGTERM', () => process.exit(0))
  console.log('Disposable simulator only. Files in', lab.dir)
  console.log('Test CA: ca.cer    PKCS#12 password: fixture')
  for (const { url, name } of lab.origins) console.log(url, name + '.p12')
}
