// Checks the settings of the running staging site from the outside: docs/release/STAGING-VARIABLES.md.
//
//   node cloudflare/ironvane-preview/settings.mjs            # signed out, reads public answers only
//   node cloudflare/ironvane-preview/settings.mjs --sign-in  # also signs LIVE_USER_A and _B in and out
//
// It changes no setting and prints no key, address or password. Staging only, on purpose.
import { ECDH } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { TARGETS, checkEntitlementKey, checkKey, entryOf } from './release.mjs'
import { liveEnv, STAGING_REF } from './live-env.mjs'

const { origin } = TARGETS.staging
const project = `https://${STAGING_REF}.supabase.co`

function need(ok, message) { if (!ok) throw new Error(message) }

/** The keys and projects a built script carries. */
export function bundleSettings(js) {
  const all = re => [...new Set([...js.matchAll(re)].map(m => m[0]))]
  const jwk = /\{[^{}]*"?kty"?:\s*["'`]EC["'`][^{}]*\}/.exec(js)?.[0]
  const field = name => new RegExp(`["'{,]${name}["']?:\\s*["'\`]([^"'\`]+)`).exec(jwk)?.[1]
  return {
    projects: all(/https:\/\/[a-z0-9-]+\.supabase\.co/g),
    keys: all(/sb_(?:publishable|secret)_[A-Za-z0-9_-]{8,}/g),
    entitlement: jwk ? JSON.stringify(Object.fromEntries(['kty', 'crv', 'x', 'y', 'd'].map(k => [k, field(k)]).filter(([, v]) => v))) : '',
  }
}

/** The settings of the running build. The entry only starts the app, so this goes down through the
 *  scripts it loads, one layer at a time, and stops at the first layer that carries a project or key.
 *  The deploy workflow has already checked every file of the build (release.mjs, inspectDist). */
export async function readBuild(entry, load) {
  const seen = new Set()
  let layer = [entry]
  while (layer.length) {
    layer.forEach(f => seen.add(f))
    const text = (await Promise.all(layer.map(load))).join('\n')
    const found = bundleSettings(text)
    if (found.projects.length || found.keys.length) return found
    const names = [...text.matchAll(/["'`](?:\.?\/)?(?:assets\/)?([A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8}\.js)["'`]/g)].map(m => `assets/${m[1]}`)
    layer = [...new Set(names)].filter(f => !seen.has(f))
  }
  return bundleSettings('')
}

export async function checkStaging({ env = process.env, fetchImpl = fetch, signIn = false } = {}) {
  const get = (url, init = {}) => fetchImpl(url, { redirect: 'manual', signal: AbortSignal.timeout(30_000), ...init })
  const json = async path => { const res = await get(origin + path); need(res.status === 200, `${path} answered ${res.status}`); return res.json() }
  const results = []
  const check = async (name, fix, run) => {
    try { results.push({ name, ok: true, note: (await run()) || '' }) }
    catch (e) {
      const offline = e.name === 'TimeoutError' || e.message === 'fetch failed'
      results.push({ name, ok: false, note: offline ? 'no answer. This computer or environment may not be allowed to reach that host' : `${e.message}. Look at: ${fix}` })
    }
    return results.at(-1).ok
  }
  let built

  await check('API answers and can save', 'Railway ironvane-api: DATA_DIR and its volume', async () => {
    const h = await json('/api/health')
    need(h.ok === true && h.writable === true, 'the API is not healthy or cannot write')
  })
  await check('MCP answers', 'Railway ironvane-mcp: MCP_PORT, OPENGYM_API_URL', async () => {
    need((await json('/mcp/health')).ok === true, 'the MCP server is not healthy')
  })
  await check('Push key', 'the staging API volume: vapid.json', async () => {
    const { key } = await json('/api/push/public-key')
    const point = Buffer.from(String(key || ''), 'base64url')
    need(point.length === 65 && point[0] === 4, 'the public push key is not a P-256 key')
    try { ECDH.convertKey(point, 'prime256v1') } catch { need(false, 'the public push key is not a P-256 key') }
    return 'made by the server itself; no variable to set'
  })
  await check('API sign-in goes to the staging project', 'Railway ironvane-api: OIDC_ISSUER, OIDC_CLIENT_ID, ORIGIN', async () => {
    const res = await get(`${origin}/api/oidc/start?mode=web`)
    const to = res.status === 302 ? new URL(res.headers.get('location')) : null
    need(to, `the sign-in start answered ${res.status}`)
    need(to.origin === project, 'sign-in goes to another project')
    need(to.searchParams.get('client_id'), 'there is no client id')
    need(to.searchParams.get('redirect_uri') === `${origin}/api/oidc/callback`, 'the callback is not on the staging address')
  })
  await check('Web build is for the staging project', 'GitHub variables STAGING_SUPABASE_URL, STAGING_SUPABASE_PUBLISHABLE_KEY', async () => {
    const page = await get(`${origin}/`)
    const entry = entryOf(await page.text())
    need(entry, 'the page has no entry script')
    built = await readBuild(entry, async file => {
      const res = await get(`${origin}/${file}`)
      need(res.status === 200, `${file} answered ${res.status}`)
      return res.text()
    })
    need(built.projects.length === 1 && built.projects[0] === project, 'the build points at another project')
    need(built.keys.length === 1 && built.keys[0].startsWith('sb_publishable_'), 'the build does not carry exactly one publishable key')
  })
  await check('The project accepts the key in the build', 'GitHub variable STAGING_SUPABASE_PUBLISHABLE_KEY', async () => {
    need(built?.keys.length === 1, 'the key in the build could not be read')
    await checkKey({ url: project, key: built.keys[0] }, fetchImpl)
  })
  await check('Paid plan key', 'GitHub variable STAGING_ENTITLEMENT_PUBLIC_JWK', async () => {
    need(built, 'the build could not be read')
    return checkEntitlementKey(built.entitlement)
  })

  const live = liveEnv(env)
  if (live.skip) {
    results.push({ name: 'Test users', ok: !signIn, skipped: !signIn, note: live.skip })
    return results
  }
  const usable = await check('Test user settings', 'the LIVE_ variables of the staging environment', async () => {
    need(!live.problems.length, live.problems.join('; '))
    await checkKey(live, fetchImpl)
  })
  if (!signIn || !usable) return results
  const headers = { apikey: live.key, 'Content-Type': 'application/json' }
  let entitlement
  for (const [name, user] of [['LIVE_USER_A', live.A], ['LIVE_USER_B', live.B]]) {
    await check(`${name} can sign in`, 'staging Supabase, Authentication > Users: the user exists, is confirmed and has this password', async () => {
      const res = await get(`${project}/auth/v1/token?grant_type=password`, { method: 'POST', headers, body: JSON.stringify(user) })
      const body = await res.json().catch(() => ({}))
      need(res.status === 200 && body.access_token, `sign-in answered ${res.status} ${body.error_code || ''}`.trim())
      const signed = { ...headers, Authorization: `Bearer ${body.access_token}` }
      if (built?.entitlement && !entitlement) entitlement = await get(`${project}/functions/v1/entitlement-token`, { method: 'POST', headers: signed })
      await get(`${project}/auth/v1/logout?scope=local`, { method: 'POST', headers: signed })
    })
  }
  if (entitlement) await check('Paid plan keys are a pair', 'staging Supabase function secret ENTITLEMENT_SIGNING_JWK, and GitHub variable STAGING_ENTITLEMENT_PUBLIC_JWK', async () => {
    need(entitlement.status === 200, `the function entitlement-token answered ${entitlement.status}`)
    const { token } = await entitlement.json()
    const { verifyEntitlement } = await import('../../frontend/src/lib/cloud/entitlement.js')
    try { await verifyEntitlement(token, JSON.parse(built.entitlement)) } catch { need(false, 'the build cannot verify what the function signs') }
  })
  return results
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const results = await checkStaging({ signIn: process.argv.includes('--sign-in') })
  for (const r of results) console.log(`${r.skipped ? 'SKIP' : r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.note ? `: ${r.note}` : ''}`)
  if (results.some(r => !r.ok)) process.exitCode = 1
}
