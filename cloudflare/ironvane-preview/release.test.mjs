// The checks around a Worker deploy (release.mjs) and the rules the deploy workflow has to keep.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { activeVersion, checkEntitlementKey, checkKey, differences, entryOf, inspectDist, issuerOf, targetOf, wranglerEnv } from './release.mjs'

const toml = readFileSync(new URL('wrangler.toml', import.meta.url), 'utf8')
const workflow = readFileSync(new URL('../../.github/workflows/cloudflare-deploy.yml', import.meta.url), 'utf8')
const url = 'https://abcdefghijklmnopqrst.supabase.co', key = 'sb_publishable_test_0123456789'

function build(t, files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'release-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const all = {
    'index.html': '<script type="module" crossorigin src="./assets/index-AAAAAAAA.js"></script>',
    'assets/index-AAAAAAAA.js': `const e={u:"${url}",k:"${key}"}`, '_headers': '/*', 'robots.txt': 'User-agent: *\nDisallow: /api/\n', ...files,
  }
  for (const [name, body] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), body)
  }
  return dir
}

test('each target maps to its own environment of the current wrangler.toml', () => {
  assert.equal(wranglerEnv(toml, 'production'), 'production')
  assert.equal(wranglerEnv(toml, 'staging'), 'preview')
  assert.throws(() => targetOf('preview'), /unknown target/)
  assert.throws(() => targetOf('constructor'), /unknown target/)
})

test('a checkout from before the rename still finds production, and never offers staging', () => {
  const old = `name = "ironvane-preview"\n[env.preview]\nname = "ironvane-preview"\n[env.preview.vars]\n` +
    `PREVIEW_API_ORIGIN = "https://api.example"\nPREVIEW_MCP_ORIGIN = "https://mcp.example"\nPUBLIC_ORIGIN = "https://ironvane.sorensadr.com"\n`
  assert.equal(wranglerEnv(old, 'production'), 'preview')
  assert.throws(() => wranglerEnv(old, 'staging'), /found 0/)
  assert.throws(() => wranglerEnv(old.replace('ironvane.sorensadr.com', 'other.example'), 'production'), /not https/)
  assert.throws(() => wranglerEnv(old.replace('https://api.example', 'https://api.invalid'), 'production'), /PREVIEW_API_ORIGIN/)
  assert.throws(() => wranglerEnv(`${old}[build]\ncommand = "x"\n`, 'production'), /custom build command/)
})

test('a build has to carry exactly the expected project and key', t => {
  const good = inspectDist(build(t), { url, key })
  assert.equal(good.files, 4)
  assert.match(good.digest, /^[0-9a-f]{64}$/)
  assert.equal(inspectDist(build(t), { url, key }).digest, good.digest)
  assert.notEqual(inspectDist(build(t, { 'a.txt': 'x' }), { url, key }).digest, good.digest)
  const placeholder = 'https://preview-placeholder.supabase.co'
  assert.throws(() => inspectDist(build(t, { 'assets/index-AAAAAAAA.js': `"${placeholder}","${key}"` }), { url, key }), /points at https:\/\/preview-placeholder/)
  assert.throws(() => inspectDist(build(t, { 'assets/b.js': `"${placeholder}"` }), { url, key }), /points at/)
  assert.throws(() => inspectDist(build(t, { 'assets/b.js': '"sb_secret_0123456789"' }), { url, key }), /publishable key/)
  assert.throws(() => inspectDist(build(t, { 'exercise-media/still/1.webp': 'x' }), { url, key }), /exercise-media/)
  assert.throws(() => inspectDist(build(t), { url: placeholder, key }), /SUPABASE_URL/)
  assert.throws(() => inspectDist(build(t), { url, key: 'sb_publishable_preview_placeholder' }), /SUPABASE_PUBLISHABLE_KEY/)
})

test('the project comes from the redirect of the target\'s own API', async () => {
  const answer = (status, location) => async () => new Response(null, { status, headers: location ? { location } : {} })
  assert.equal(await issuerOf('staging', answer(302, `${url}/auth/v1/oauth/authorize?x=1`)), url)
  await assert.rejects(issuerOf('staging', answer(404)), /answered 404/)
})

test('the project itself has to accept the publishable key', async () => {
  const project = async (href, init) => new Response('{}', { status: href === `${url}/auth/v1/settings` && init.headers.apikey === key ? 200 : 401 })
  assert.match(await checkKey({ url, key }, project), /accepts/)
  await assert.rejects(checkKey({ url, key: 'sb_publishable_other_project' }, project), e => /another project or was revoked/.test(e.message) && !/other_project/.test(e.message))
  await assert.rejects(checkKey({ url, key }, async () => new Response('', { status: 503 })), /answered 503/)
  assert.match(workflow, /release\.mjs key "\$TARGET"/)
})

test('the private entitlement key never gets into a build', () => {
  const jwk = { kty: 'EC', crv: 'P-256', x: 'x'.repeat(43), y: 'y'.repeat(43) }
  assert.equal(checkEntitlementKey(''), 'paid plan: off')
  assert.equal(checkEntitlementKey(JSON.stringify(jwk)), 'paid plan: on')
  assert.throws(() => checkEntitlementKey(JSON.stringify({ ...jwk, d: 'hidden' })), e => /PRIVATE/.test(e.message) && !/hidden/.test(e.message))
  for (const bad of ['{', 'null', '"x"', JSON.stringify({ ...jwk, crv: 'P-384' }), JSON.stringify({ ...jwk, x: 'short' })])
    assert.throws(() => checkEntitlementKey(bad), /public P-256 key/)
  // Before the build, which would write it into the bundle.
  assert.ok(workflow.indexOf('release.mjs entitlement') < workflow.indexOf('npm run build'))
})

test('only one version with all the traffic counts as live', () => {
  const body = versions => ({ success: true, result: { deployments: [{ versions }] } })
  assert.equal(activeVersion(body([{ version_id: 'a', percentage: 100 }])), 'a')
  assert.throws(() => activeVersion(body([{ version_id: 'a', percentage: 50 }, { version_id: 'b', percentage: 50 }])), /split/)
  assert.throws(() => activeVersion({ success: false }), /no deployment/)
})

test('verify reports a stale file, a stale page and a failing API, and ignores platform files', async t => {
  const dir = build(t)
  const site = changed => async href => {
    const path = new URL(href).pathname
    if (path in changed) return changed[path]
    if (path.endsWith('/health')) return Response.json({ ok: true })
    return new Response(readFileSync(join(dir, path === '/' ? 'index.html' : path)))
  }
  assert.deepEqual(await differences('staging', dir, site({})), [])
  const injected = readFileSync(join(dir, 'index.html'), 'utf8') + '<script src="https://static.example/beacon.js"></script>'
  assert.deepEqual(await differences('staging', dir, site({ '/': new Response(injected) })), [])
  const managed = '# BEGIN Cloudflare Managed content\nUser-agent: GPTBot\nDisallow: /\n# END Cloudflare Managed Content\n\n' + readFileSync(join(dir, 'robots.txt'), 'utf8')
  assert.deepEqual(await differences('staging', dir, site({ '/robots.txt': new Response(managed) })), [])
  assert.deepEqual(await differences('staging', dir, site({ '/robots.txt': new Response('User-agent: *\nAllow: /\n') })), ['robots.txt (200)'])
  assert.deepEqual(await differences('staging', dir, site({
    '/': new Response('<script src="./assets/index-BBBBBBBB.js"></script>'),
    '/assets/index-AAAAAAAA.js': new Response('old'),
    '/api/health': Response.json({}, { status: 503 }),
  })), ['/api/health (503)', 'assets/index-AAAAAAAA.js (200)', 'index.html (200)'])
  assert.equal(entryOf('<p>nothing</p>'), null)
})

test('the workflow keeps production behind main, an approved version and its own environment', () => {
  assert.match(workflow, /environment: cloudflare-\$\{\{ env\.|environment: cloudflare-\$\{\{ needs\.plan\.outputs\.target \}\}/)
  assert.match(workflow, /"\$GITHUB_REF" = refs\/heads\/main/)
  assert.match(workflow, /EXPECTED_LIVE_VERSION/)
  // Only a person starts it.
  assert.match(workflow, /^on:\n {2}workflow_dispatch:\n(?: {4,}.*\n)+\npermissions:/m)
  // Inputs reach the shell through env only, where they cannot become code.
  for (const [, script] of workflow.matchAll(/^ +run: \|\n((?: {10,}.*\n|\n)+)/gm)) assert.doesNotMatch(script, /\$\{\{/)
  // The staging token is limited to the staging Worker, so nothing may ask the API about production.
  assert.doesNotMatch(workflow, /" live production/)
  // `wrangler deploy` would also set the custom domain, which the per-Worker token may not do.
  assert.doesNotMatch(workflow, /wrangler" deploy /)
  assert.match(workflow, /versions upload [\s\S]*versions deploy "\$version@100%"/)
  // The token is on steps that need it, never on a job, the build or the package install.
  const jobs = workflow.split(/\n(?= {2}[a-z-]+:\n)/)
  const buildJob = jobs.find(j => j.startsWith('  build:'))
  assert.ok(buildJob)
  assert.doesNotMatch(buildJob, /secrets\./)
  assert.doesNotMatch(workflow, /^ {4}env:\n(?: {6}.*\n)*? {6}.*secrets\./m)
})
