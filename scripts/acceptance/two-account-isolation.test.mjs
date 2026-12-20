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
