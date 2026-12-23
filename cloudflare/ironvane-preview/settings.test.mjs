// The staging settings check against a pretend staging: every wrong setting has to be named, and no
// value may be printed.
import assert from 'node:assert/strict'
import { createECDH } from 'node:crypto'
import { test } from 'node:test'
import { STAGING_REF } from './live-env.mjs'
import { bundleSettings, checkStaging, readBuild } from './settings.mjs'

const { generateKeyPair, signEntitlement } = await import('../../supabase/functions/_shared/token.js')
const origin = 'https://ironvane-staging.sorensadr.workers.dev', project = `https://${STAGING_REF}.supabase.co`
const key = 'sb_publishable_test_0123456789'
const env = { LIVE_SUPABASE_URL: project, LIVE_SUPABASE_KEY: key, LIVE_USER_A: 'a@example.test:secret-a', LIVE_USER_B: 'b@example.test:secret-b' }
const pushKey = createECDH('prime256v1').generateKeys().toString('base64url')
const pair = await generateKeyPair(), otherPair = await generateKeyPair()
const { x, y } = pair.publicJwk
const script = jwk => `var a={u:"${project}",k:"${key}"},b=${jwk}`

function site(change = {}) {
  const calls = []
  const start = `${project}/auth/v1/oauth/authorize?client_id=abc&redirect_uri=${encodeURIComponent(`${origin}/api/oidc/callback`)}`
  const answers = {
    [`${origin}/api/health`]: () => Response.json({ ok: true, writable: true }),
    [`${origin}/mcp/health`]: () => Response.json({ ok: true }),
    [`${origin}/api/push/public-key`]: () => Response.json({ key: pushKey }),
    [`${origin}/api/oidc/start?mode=web`]: () => new Response(null, { status: 302, headers: { location: start } }),
    [`${origin}/`]: () => new Response('<script type="module" src="./assets/index-AAAAAAAA.js"></script>'),
    [`${origin}/assets/index-AAAAAAAA.js`]: () => new Response('const d=["./App-BBBBBBBB.js","./App-CCCCCCCC.css"];import(`./App-BBBBBBBB.js`)'),
    [`${origin}/assets/App-BBBBBBBB.js`]: () => new Response(script(`{"kty":"EC","crv":"P-256","x":"${x}","y":"${y}"}`)),
    [`${project}/auth/v1/settings`]: init => new Response('{}', { status: init.headers.apikey === key ? 200 : 401 }),
    [`${project}/auth/v1/token?grant_type=password`]: init => JSON.parse(init.body).password.startsWith('secret-')
      ? Response.json({ access_token: 'token' }) : Response.json({ error_code: 'invalid_credentials' }, { status: 400 }),
    [`${project}/functions/v1/entitlement-token`]: async () => Response.json({ token: await signEntitlement({ sub: 'u', features: [] }, pair.privateJwk) }),
    [`${project}/auth/v1/logout?scope=local`]: () => new Response(null, { status: 204 }),
    ...change,
  }
  return { calls, fetchImpl: async (url, init) => { calls.push(`${init?.method || 'GET'} ${url}`); return answers[url](init) } }
}
const run = async (change, options = {}) => {
  const { calls, fetchImpl } = site(change)
  const results = await checkStaging({ env: {}, fetchImpl, ...options })
  return { calls, results, failed: results.filter(r => !r.ok).map(r => r.name), text: results.map(r => r.note).join('\n') }
}

test('signed out, it only reads, and passes on a right setup', async () => {
  const { calls, failed, results } = await run()
  assert.deepEqual(failed, [])
  assert.ok(calls.every(c => c.startsWith('GET ')))
  assert.equal(results.at(-1).skipped, true)
})

test('with --sign-in it signs both users in and out and matches the two paid plan keys', async () => {
  const { calls, failed, results } = await run({}, { env, signIn: true })
  assert.deepEqual(failed, [])
  assert.equal(calls.filter(c => c.includes('/logout')).length, 2)
  assert.ok(results.some(r => r.name === 'Paid plan keys are a pair'))
  assert.deepEqual((await run({}, { signIn: true })).failed, ['Test users'])
})

test('each wrong setting is named', async () => {
  const redirect = to => () => new Response(null, { status: 302, headers: { location: to } })
  const cases = [
    [{ [`${origin}/api/push/public-key`]: () => Response.json({ key: 'short' }) }, 'Push key'],
    [{ [`${origin}/api/push/public-key`]: () => Response.json({ key: Buffer.alloc(65, 4).toString('base64url') }) }, 'Push key'],
    [{ [`${origin}/api/oidc/start?mode=web`]: redirect('https://other.supabase.co/x?client_id=a') }, 'API sign-in goes to the staging project'],
    [{ [`${origin}/api/oidc/start?mode=web`]: redirect(`${project}/x?client_id=a&redirect_uri=https://ironvane.sorensadr.com/api/oidc/callback`) }, 'API sign-in goes to the staging project'],
    [{ [`${origin}/assets/App-BBBBBBBB.js`]: () => new Response(script('0').replace(project, 'https://other.supabase.co')) }, 'Web build is for the staging project'],
    [{ [`${project}/auth/v1/settings`]: () => new Response('{}', { status: 401 }) }, 'The project accepts the key in the build'],
  ]
  for (const [change, name] of cases) assert.deepEqual((await run(change)).failed, [name])
})

test('wrong test user settings are named, and no value is printed', async () => {
  const wrongKey = await run({}, { env: { ...env, LIVE_SUPABASE_KEY: 'sb_publishable_wrong_0000' }, signIn: true })
  assert.deepEqual(wrongKey.failed, ['Test user settings'])
  const wrongPassword = await run({}, { env: { ...env, LIVE_USER_B: 'b@example.test:hunter22' }, signIn: true })
  assert.deepEqual(wrongPassword.failed, ['LIVE_USER_B can sign in'])
  assert.match(wrongPassword.text, /400 invalid_credentials/)
  const signedByOther = await run({
    [`${project}/functions/v1/entitlement-token`]: async () => Response.json({ token: await signEntitlement({ sub: 'u', features: [] }, otherPair.privateJwk) }),
  }, { env, signIn: true })
  assert.deepEqual(signedByOther.failed, ['Paid plan keys are a pair'])
  for (const { text } of [wrongKey, wrongPassword, signedByOther]) assert.doesNotMatch(text, /hunter22|secret-|example\.test|sb_publishable_[a-z]+_0/)
})

test('a blocked host reads as a network limit, not a wrong key', async () => {
  const { text } = await run({ [`${project}/auth/v1/settings`]: () => { throw new TypeError('fetch failed') } })
  assert.match(text, /may not be allowed to reach that host/)
})

test('a private key in the bundle is found, however the build wrote the object', () => {
  assert.equal(JSON.parse(bundleSettings('x={kty:`EC`,crv:`P-256`,x:`a`,y:`b`,d:`c`}').entitlement).d, 'c')
  assert.equal(bundleSettings('no key here').entitlement, '')
})

test('the settings are found below the entry, and a build without any ends the search', async () => {
  const files = {
    'assets/index-AAAAAAAA.js': 'import("./App-BBBBBBBB.js")',
    'assets/App-BBBBBBBB.js': 'import"./index-AAAAAAAA.js";import("./client-CCCCCCCC.js")',
    'assets/client-CCCCCCCC.js': script('0'),
  }
  const found = await readBuild('assets/index-AAAAAAAA.js', async f => files[f])
  assert.deepEqual([found.projects, found.keys], [[project], [key]])
  files['assets/client-CCCCCCCC.js'] = ''
  assert.deepEqual((await readBuild('assets/index-AAAAAAAA.js', async f => files[f])).keys, [])
})
