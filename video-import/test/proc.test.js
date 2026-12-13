import { test } from 'node:test'
import assert from 'node:assert/strict'
import { run } from '../src/proc.js'

test('an aborted run rejects as cancelled once the process has exited', async () => {
  const ac = new AbortController()
  const started = Date.now()
  const p = run('node', ['-e', 'setTimeout(() => {}, 5000)'], { signal: ac.signal })
  setTimeout(() => ac.abort(), 50)
  await assert.rejects(p, e => e.cancelled === true)
  assert.ok(Date.now() - started < 4000)
})
