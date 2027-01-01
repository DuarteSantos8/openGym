import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { get } from 'node:https'
import { release } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { startLab } from './mtls.mjs'

test('the proxy checks both the SNI name and port against the client certificate', async t => {
  const { dir, origins, close } = await startLab()
  t.after(() => {
    close()
    assert.equal(existsSync(dir), false)
  })
  const read = name => readFileSync(join(dir, name))
  const [gym, other, second] = origins
  assert.equal(new URL(gym.url).port, new URL(other.url).port)
  assert.notEqual(new URL(gym.url).port, new URL(second.url).port)
  assert.equal(new URL(gym.url).hostname, new URL(second.url).hostname)

  function health({ url }, identity, options = {}) {
    const { host, hostname, port } = new URL(url)
    return new Promise((resolve, reject) => {
      const request = get({
        hostname: '127.0.0.1', port, servername: hostname, headers: { Host: host },
        path: '/api/health', agent: false, ca: read('ca.crt'), signal: AbortSignal.timeout(5000),
        ...(identity && { pfx: read(identity + '.p12'), passphrase: 'fixture' }), ...options,
      }, res => {
        let data = ''
        res.on('data', chunk => { data += chunk })
        res.on('end', () => resolve([res.statusCode, data]))
        res.on('error', reject)
      })
      request.on('error', reject)
    })
  }

  for (const origin of origins) {
    await assert.rejects(health(origin))
    for (const { name } of origins) {
      const expected = name === origin.name ? [200, '{"ok":true}'] : [403, '{"ok":false}']
      assert.deepEqual(await health(origin, name), expected)
    }
  }
  await assert.rejects(health(gym, gym.name, { servername: '' }))
  await assert.rejects(health(second, second.name, { servername: new URL(other.url).hostname }))
  assert.deepEqual(await health(gym, gym.name, { headers: { Host: new URL(other.url).host } }), [421, ''])
})

// An explicit path also lets us test a checkout of the iOS client before it lands on main.
const source = process.env.IOS_SERVER_IDENTITY
  ? resolve(process.env.IOS_SERVER_IDENTITY)
  : join(import.meta.dirname, '../../frontend/ios/App/App/ServerIdentity.swift')
const skip = process.platform !== 'darwin' || Number.parseInt(release()) < 24
  ? 'In-memory PKCS#12 import requires macOS 15+'
  : !process.env.IOS_SERVER_IDENTITY && !existsSync(source) && 'Requires a checkout with iOS client certificate support'

test('the iOS client selects, switches and clears certificates per origin', { skip }, async t => {
  const { dir, origins, close } = await startLab()
  t.after(close)
  const run = promisify(execFile)
  const binary = join(dir, 'check')
  await run('swiftc', [source, join(import.meta.dirname, 'mtls-origins.swift'), '-o', binary], { timeout: 60000 })
  await run(binary, origins.map(o => o.url), { cwd: dir, timeout: 30000 })
})
