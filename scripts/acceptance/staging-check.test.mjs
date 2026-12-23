import assert from 'node:assert/strict'
import { test } from 'node:test'
import { freeDays, parseArgs, parseUser, redact, reporter } from './staging-check.mjs'

const commit = 'a'.repeat(40)
const users = { LIVE_USER_A: 'a@example.com:one:two', LIVE_USER_B: 'b@example.com:three' }

test('a password may hold a colon', () => {
  assert.deepEqual(parseUser('LIVE_USER_A', users.LIVE_USER_A), { email: 'a@example.com', password: 'one:two' })
})
test('a missing or half-set user names the variable, not its value', () => {
  for (const value of [undefined, '', 'a@example.com', 'a@example.com:', ':secret', 'not-an-email:secret']) {
    assert.throws(() => parseUser('LIVE_USER_A', value), e => /LIVE_USER_A/.test(e.message) && !/secret/.test(e.message))
  }
})
test('only the two modes with a full commit are accepted, and never an address', () => {
  assert.equal(parseArgs(['public', '--commit', commit], {}).mode, 'public')
  assert.equal(parseArgs(['accounts', '--commit', commit], users).b.email, 'b@example.com')
  for (const args of [[], ['public'], ['public', '--commit', 'abc123'], ['all', '--commit', commit],
    ['public', '--commit', commit, '--base', 'https://example.com']]) assert.throws(() => parseArgs(args, users), /Usage/)
})
test('the two users must differ', () => {
  assert.throws(() => parseArgs(['accounts', '--commit', commit], { ...users, LIVE_USER_B: 'A@example.com:x' }), /two different/)
})
test('a failure is reported without the typed password', async () => {
  const lines = []
  const { check, results } = reporter(l => lines.push(l), ['hunter2'])
  assert.equal(await check('signs in', () => { throw new Error('fill("hunter2") timed out') }), false)
  assert.equal(results[0].ok, false)
  assert.match(lines[0], /^FAIL .*\[hidden\]/)
  assert.equal(redact('hunter2 hunter2', ['hunter2', '']), '[hidden] [hidden]')
})
test('a day an earlier run used is not picked again', () => {
  const picks = [1990, 5, 10, 1990, 5, 14]
  assert.deepEqual(freeDays(['1990-05-13'], () => picks.shift()), [['1990-05-14', '1990-05-15'], ['1990-05-16', '1990-05-17']])
  assert.throws(() => freeDays(['1990-05-13'], (from) => ({ 1980: 1990, 1: 5, 10: 10 })[from]), /new test user/)
})
