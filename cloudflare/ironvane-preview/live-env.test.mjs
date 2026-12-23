import { test } from 'node:test'
import assert from 'node:assert/strict'
import { liveEnv, STAGING_REF } from './live-env.mjs'

const good = {
  LIVE_SUPABASE_URL: `https://${STAGING_REF}.supabase.co`, LIVE_SUPABASE_KEY: 'sb_publishable_abc_DEF-1',
  LIVE_USER_A: 'a@example.test:pass:word', LIVE_USER_B: 'b@example.test:hunter22',
}
const problems = change => liveEnv({ ...good, ...change }).problems.join('\n')

test('nothing set skips; a complete set runs, and a password may contain a colon', () => {
  assert.match(liveEnv({ PATH: '/bin' }).skip, /^set LIVE_SUPABASE_URL/)
  const live = liveEnv(good)
  assert.deepEqual(live.problems, [])
  assert.equal(live.skip, false)
  assert.deepEqual(live.A, { email: 'a@example.test', password: 'pass:word' })
  assert.equal(live.D, undefined)
})

test('a missing or mistyped name fails instead of skipping', () => {
  assert.match(problems({ LIVE_USER_B: '' }), /^LIVE_USER_B is not set$/)
  assert.match(problems({ LIVE_SUPABASE_KEY: undefined, LIVE_SUPABASE_PUBLISHABLE_KEY: 'x' }), /LIVE_SUPABASE_PUBLISHABLE_KEY is not a name[^]*LIVE_SUPABASE_KEY is not set/)
  assert.match(liveEnv({ LIVE_USER_A: good.LIVE_USER_A }).problems.join(), /LIVE_SUPABASE_URL is not set/)
})

test('a wrong value is named, and never printed', () => {
  assert.match(problems({ LIVE_SUPABASE_URL: good.LIVE_SUPABASE_URL + '/auth/v1' }), /nothing after it/)
  assert.match(problems({ LIVE_SUPABASE_KEY: 'sb_secret_0123456789' }), /never a secret/)
  assert.match(problems({ LIVE_USER_A: 'hunter22' }), /LIVE_USER_A must be email:password/)
  assert.match(problems({ LIVE_USER_B: good.LIVE_USER_A }), /different people/)
  assert.doesNotMatch(problems({ LIVE_SUPABASE_KEY: 'sb_secret_0123456789', LIVE_USER_A: 'hunter22' }), /0123456789|hunter22/)
})

test('only the staging project', () => {
  assert.match(problems({ LIVE_SUPABASE_URL: 'https://otherproject.supabase.co' }), /not the staging project/)
})
