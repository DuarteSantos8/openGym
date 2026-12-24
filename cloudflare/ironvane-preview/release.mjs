// The checks around a Worker deploy made by .github/workflows/cloudflare-deploy.yml: which Worker
// and wrangler environment a target means, whether a build is the right one for it, what is live,
// and whether the live site serves the build that was meant to go out.
//
//   node release.mjs issuer  <target>                 the Supabase origin the target's own API signs in with
//   node release.mjs config  <target> <wrangler.toml> the wrangler environment that deploys the target
//   node release.mjs inspect <target> <dist>          checks a build, prints its digest (needs SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)
//   node release.mjs live    <target>                 the version Cloudflare serves (needs CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID)
//   node release.mjs entry   <target>                 the entry script the public page loads
//   node release.mjs verify  <target> <dist>          compares the public site with a build
//
// No dependencies. Nothing here writes to Cloudflare; wrangler does that in the workflow.
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'

export const TARGETS = {
  // The name is a leftover: this Worker is production (README.md).
  production: { worker: 'ironvane-preview', origin: 'https://ironvane.sorensadr.com' },
  staging: { worker: 'ironvane-staging', origin: 'https://ironvane-staging.sorensadr.workers.dev' },
}

export function targetOf(name) {
  if (!Object.hasOwn(TARGETS, name)) throw new Error(`unknown target "${name}"; use production or staging`)
  return TARGETS[name]
}

/**
 * The wrangler environment of a checkout that deploys this target. It is looked up by Worker name
 * and public origin, never by its label: up to 2026-12-11 the production Worker's environment was
 * called "preview", which now means staging.
 */
export function wranglerEnv(toml, target) {
  const { worker, origin } = targetOf(target)
  const tables = new Map([['', {}]])
  let at = ''
  for (const line of toml.split('\n')) {
    const table = /^\s*\[+\s*([^\]]+?)\s*\]+\s*(?:#.*)?$/.exec(line)
    if (table) { at = table[1]; if (!tables.has(at)) tables.set(at, {}); continue }
    const pair = /^\s*([A-Za-z0-9_-]+)\s*=\s*"([^"]*)"\s*(?:#.*)?$/.exec(line)
    if (pair) tables.get(at)[pair[1]] = pair[2]
  }
  for (const name of tables.keys())
    if (/(^|\.)build(\.|$)/.test(name)) throw new Error(`wrangler.toml has a [${name}] table: a custom build command would run next to the deploy token`)
  const envs = [...tables].flatMap(([name, values]) => {
    const env = /^env\.([A-Za-z0-9_-]+)$/.exec(name)
    return env && values.name === worker ? [env[1]] : []
  })
  if (envs.length !== 1) throw new Error(`expected one wrangler environment named "${worker}", found ${envs.length}`)
  const vars = tables.get(`env.${envs[0]}.vars`) || {}
  if (vars.PUBLIC_ORIGIN !== origin) throw new Error(`environment "${envs[0]}" is for ${vars.PUBLIC_ORIGIN || 'no origin'}, not ${origin}`)
  for (const key of ['PREVIEW_API_ORIGIN', 'PREVIEW_MCP_ORIGIN'])
    if (!/^https:\/\/[a-z0-9.-]+$/.test(vars[key] || '') || vars[key].endsWith('.invalid')) throw new Error(`environment "${envs[0]}" has no usable ${key}`)
  return envs[0]
}

const sha = body => createHash('sha256').update(body).digest('hex')
/** Read by the platform, never served. */
const CONFIG_FILES = new Set(['_headers', '_redirects', '.assetsignore'])

export function filesOf(dist) {
  return readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter(e => e.isFile())
    .map(e => relative(dist, join(e.parentPath, e.name)).split(sep).join('/'))
    .sort()
}

/** Refuses a build that is not for this target's sign-in, and gives the rest a digest to approve. */
export function inspectDist(dist, { url, key }) {
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url || '')) throw new Error('SUPABASE_URL must be https://<project-ref>.supabase.co')
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key || '') || /placeholder/i.test(key)) throw new Error('SUPABASE_PUBLISHABLE_KEY must be a real sb_publishable_ key')
  const files = filesOf(dist)
  if (!files.includes('index.html')) throw new Error('the build has no index.html')
  if (files.some(f => f.startsWith('exercise-media/'))) throw new Error('the build contains exercise-media/, which a Cloud build must not ship (ADR 0009)')
  const origins = new Set(), keys = new Set(), lines = []
  for (const file of files) {
    const body = readFileSync(join(dist, file))
    lines.push(`${sha(body)}  ${file}`)
    if (!/\.(js|mjs|html)$/.test(file)) continue
    const text = body.toString('utf8')
    for (const m of text.matchAll(/https:\/\/[a-z0-9-]+\.supabase\.co/g)) origins.add(m[0])
    for (const m of text.matchAll(/sb_(?:publishable|secret)_[A-Za-z0-9_-]{8,}/g)) keys.add(m[0])
  }
  if (origins.size !== 1 || !origins.has(url)) throw new Error(`the build points at ${[...origins].join(', ') || 'no Supabase project'}, not ${url}`)
  if (keys.size !== 1 || !keys.has(key)) throw new Error('the build does not carry exactly the expected publishable key')
  return { files: files.length, digest: sha(lines.join('\n')) }
}

export const entryOf = html => /<script\b[^>]*\bsrc="\.?\/?(assets\/index-[A-Za-z0-9_-]+\.js)"/.exec(html)?.[1] ?? null

async function get(url, init = {}, fetchImpl = fetch) {
  return fetchImpl(url, { redirect: 'manual', signal: AbortSignal.timeout(60_000), ...init })
}

/** Where the target's API sends people to sign in: the project its web app has to use too. */
export async function issuerOf(target, fetchImpl = fetch) {
  const { origin } = targetOf(target)
  const res = await get(`${origin}/api/oidc/start?mode=web`, {}, fetchImpl)
  const location = res.headers.get('location')
  if (res.status !== 302 || !location) throw new Error(`${origin}/api/oidc/start answered ${res.status}, not a redirect to the sign-in provider`)
  return new URL(location).origin
}

/** Asks the project itself: a key of another project, or a revoked one, looks right and fails at sign-in. */
export async function checkKey({ url, key }, fetchImpl = fetch) {
  const res = await get(`${url}/auth/v1/settings`, { headers: { apikey: key || '' } }, fetchImpl)
  if (res.status === 401 || res.status === 403) throw new Error(`${url} refuses this publishable key: it belongs to another project or was revoked`)
  if (res.status !== 200) throw new Error(`${url} answered ${res.status}, so the publishable key could not be checked`)
  return 'the project accepts the publishable key'
}

/** The entitlement key goes into the public bundle, so the private half must never get this far. */
export function checkEntitlementKey(text) {
  if (!text) return 'paid plan: off'
  let jwk
  try { jwk = JSON.parse(text) } catch { jwk = null }
  if (jwk && typeof jwk === 'object' && 'd' in jwk) throw new Error('ENTITLEMENT_PUBLIC_JWK is the PRIVATE key. Remove it from the variable and make a new pair')
  const coordinate = v => typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v)
  if (jwk?.kty !== 'EC' || jwk.crv !== 'P-256' || !coordinate(jwk.x) || !coordinate(jwk.y)) throw new Error('ENTITLEMENT_PUBLIC_JWK must be the public P-256 key as one line of JSON')
  return 'paid plan: on'
}

/** The one version that takes all traffic, or an error when there is no single one. */
export function activeVersion(body) {
  const versions = body?.result?.deployments?.[0]?.versions
  if (!body?.success || !Array.isArray(versions)) throw new Error('Cloudflare returned no deployment')
  if (versions.length !== 1 || versions[0].percentage !== 100) throw new Error('traffic is split between versions; settle that first')
  return versions[0].version_id
}

async function liveVersion(target, env = process.env) {
  const { worker } = targetOf(target)
  if (!env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID) throw new Error('CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are required')
  const res = await get(`https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/workers/scripts/${worker}/deployments`,
    { headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` } })
  if (!res.ok) throw new Error(`Cloudflare answered ${res.status} for ${worker}; check the token and the account id`)
  return activeVersion(await res.json())
}

async function liveEntry(target, fetchImpl = fetch) {
  const { origin } = targetOf(target)
  const res = await get(`${origin}/`, { cache: 'no-store' }, fetchImpl)
  const entry = res.ok ? entryOf(await res.text()) : null
  if (!entry) throw new Error(`${origin}/ answered ${res.status} without an entry script`)
  return entry
}

/**
 * What differs between the public site and a build. Every file is compared byte for byte except
 * index.html, which the zone may add a script to: that one has to load the build's entry script;
 * and robots.txt, which the zone's managed robots.txt prepends its own rules to: that one has to end
 * with the build's rules.
 */
export async function differences(target, dist, fetchImpl = fetch) {
  const { origin } = targetOf(target)
  const wrong = []
  const queue = filesOf(dist).filter(f => !CONFIG_FILES.has(f))
  const entry = entryOf(readFileSync(join(dist, 'index.html'), 'utf8'))
  if (!entry) throw new Error('the build has no entry script')
  const work = async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      try {
        // The page by its real address: some versions redirect /index.html to it.
        const path = file === 'index.html' ? '' : file
        const res = await get(`${origin}/${path.split('/').map(encodeURIComponent).join('/')}`, {}, fetchImpl)
        const body = Buffer.from(await res.arrayBuffer())
        const built = readFileSync(join(dist, file))
        const same = file === 'index.html' ? entryOf(body.toString('utf8')) === entry
          : file === 'robots.txt' ? body.length >= built.length && body.subarray(body.length - built.length).equals(built)
          : sha(body) === sha(built)
        if (res.status !== 200 || !same) wrong.push(`${file} (${res.status})`)
      } catch (e) { wrong.push(`${file} (${e.name})`) }
    }
  }
  await Promise.all(Array.from({ length: 12 }, work))
  for (const path of ['/api/health', '/mcp/health']) {
    try {
      const res = await get(`${origin}${path}`, {}, fetchImpl)
      if (res.status !== 200 || (await res.json()).ok !== true) wrong.push(`${path} (${res.status})`)
    } catch (e) { wrong.push(`${path} (${e.name})`) }
  }
  return wrong.sort()
}

async function main([command, target, path]) {
  targetOf(target)
  if (command === 'issuer') return issuerOf(target)
  if (command === 'key') return checkKey({ url: process.env.SUPABASE_URL, key: process.env.SUPABASE_PUBLISHABLE_KEY })
  if (command === 'entitlement') return checkEntitlementKey(process.env.ENTITLEMENT_PUBLIC_JWK)
  if (command === 'config') return wranglerEnv(readFileSync(path, 'utf8'), target)
  if (command === 'live') return liveVersion(target)
  if (command === 'entry') return liveEntry(target)
  if (command === 'inspect') return inspectDist(path, { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_PUBLISHABLE_KEY }).digest
  if (command === 'verify') {
    // A new version takes a moment to reach every location.
    let wrong = []
    for (let attempt = 0; attempt < 5; attempt++) {
      if (attempt) await sleep(15_000)
      wrong = await differences(target, path)
      if (!wrong.length) return 'the public site serves this build'
    }
    throw new Error(`the public site does not match the build: ${wrong.length} differ, first ${wrong.slice(0, 8).join(', ')}`)
  }
  throw new Error(`unknown command "${command}"`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(out => console.log(out), e => { console.error(e.message); process.exitCode = 1 })
}
