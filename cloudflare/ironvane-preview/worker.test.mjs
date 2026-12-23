// Routing-contract test for the IronVane Cloudflare preview Worker.
// Mirrors frontend/scripts/vercel.test.mjs (the production Vercel contract):
// /mcp + discovery before /api, no caching on proxied paths, cookies and
// Origin/Sec-Fetch-* preserved, SPA fallback never swallows proxied paths.
//
// Run: node --test cloudflare/ironvane-preview/worker.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { routeFor, handle, DISCOVERY_PATHS, isPlaceholderOrigin, HSTS, PROXIED_CSP } from './src/router.js'

const API = 'https://preview-api.example'
const MCP = 'https://preview-mcp.example'
const HOST = 'https://ironvane-preview.example'

function rig({ apiStatus = 200, assetStatus = 404, shellStatus = 200, upstreamHeaders = {} } = {}) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init })
    return new Response(JSON.stringify({ ok: true }), {
      status: apiStatus,
      headers: { 'content-type': 'application/json', 'set-cookie': 'session=abc; HttpOnly; SameSite=Lax', ...upstreamHeaders },
    })
  }
  const env = {
    PREVIEW_API_ORIGIN: API,
    PREVIEW_MCP_ORIGIN: MCP,
    PUBLIC_ORIGIN: HOST,
    ASSETS: {
      fetch: async req => {
        const p = new URL(req.url).pathname
        if (p === '/index.html') return new Response(shellStatus === 200 ? '<html>spa</html>' : 'shell unavailable', { status: shellStatus, headers: shellStatus === 200 ? { 'content-type': 'text/html' } : shellStatus === 307 ? { location: '/' } : {} })
        return new Response('not found', { status: assetStatus })
      },
    },
  }
  return { env, calls, fetchImpl }
}

test('route order: mcp and discovery are classified before api and assets', () => {
  assert.equal(routeFor('/mcp'), 'mcp')
  assert.equal(routeFor('/mcp/health'), 'mcp')
  for (const p of DISCOVERY_PATHS) assert.equal(routeFor(p), 'discovery', p)
  assert.equal(routeFor('/api/health'), 'api')
  assert.equal(routeFor('/api/oauth/token'), 'api')
  assert.equal(routeFor('/api'), 'api')
  assert.equal(routeFor('/'), 'assets')
  assert.equal(routeFor('/assets/index-abc.js'), 'assets')
  assert.equal(routeFor('/plan'), 'assets')
  assert.equal(routeFor('/mcpx'), 'assets')
  assert.equal(routeFor('/apiary'), 'assets')
})

test('placeholder origins are detected and never proxied to', () => {
  assert.equal(isPlaceholderOrigin('https://REPLACE-WITH-PREVIEW-API-ORIGIN.invalid'), true)
  assert.equal(isPlaceholderOrigin(''), true)
  assert.equal(isPlaceholderOrigin(undefined), true)
  assert.equal(isPlaceholderOrigin('https://preview-api.example'), false)
  assert.equal(isPlaceholderOrigin('http://127.0.0.1:10000'), false)
})

test('/api/* proxies to the preview API preserving method, cookie, Origin and Sec-Fetch-Site', async () => {
  const { env, calls, fetchImpl } = rig()
  const req = new Request(`${HOST}/api/data?x=1`, {
    method: 'PUT',
    headers: { cookie: 'session=abc', origin: HOST, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
    body: JSON.stringify({ a: 1 }),
  })
  const res = await handle(req, env, fetchImpl)
  assert.equal(res.status, 200)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, `${API}/api/data?x=1`)
  const h = new Headers(calls[0].init.headers)
  assert.equal(h.get('cookie'), 'session=abc')
  assert.equal(h.get('origin'), HOST)
  assert.equal(h.get('sec-fetch-site'), 'same-origin')
  assert.equal(calls[0].init.method, 'PUT')
  assert.equal(calls[0].init.redirect, 'manual')
  // Set-Cookie passes through unchanged; no CORS is added by the Worker.
  assert.match(res.headers.get('set-cookie') || '', /session=abc/)
  assert.equal(res.headers.get('access-control-allow-origin'), null)
})

test('/mcp proxies to the MCP origin, discovery to the API origin with no-store', async () => {
  const { env, calls, fetchImpl } = rig()
  let res = await handle(new Request(`${HOST}/mcp/health`), env, fetchImpl)
  assert.equal(calls.at(-1).url, `${MCP}/mcp/health`)
  assert.equal(res.status, 200)
  res = await handle(new Request(`${HOST}/.well-known/oauth-authorization-server`), env, fetchImpl)
  assert.equal(calls.at(-1).url, `${API}/.well-known/oauth-authorization-server`)
  assert.equal(res.headers.get('cache-control'), 'no-store')
})

test('placeholder preview origin returns an honest 503, not a production call', async () => {
  const { env, calls, fetchImpl } = rig()
  env.PREVIEW_API_ORIGIN = 'https://REPLACE-WITH-PREVIEW-API-ORIGIN.invalid'
  const res = await handle(new Request(`${HOST}/api/health`), env, fetchImpl)
  assert.equal(res.status, 503)
  assert.equal(calls.length, 0)
  const body = await res.json()
  assert.equal(body.error, 'preview-api-not-configured')
})

test('SPA fallback serves index.html for extensionless paths and 404s missing assets', async () => {
  const { env, fetchImpl } = rig()
  let res = await handle(new Request(`${HOST}/plan`), env, fetchImpl)
  assert.equal(res.status, 200)
  assert.match(await res.text(), /spa/)
  assert.match(res.headers.get('content-security-policy') || '', /default-src 'self'/)
  assert.equal(res.headers.get('x-frame-options'), 'DENY')
  res = await handle(new Request(`${HOST}/assets/missing-123.js`), env, fetchImpl)
  assert.equal(res.status, 404)
})

test('proxied paths are never answered by the SPA fallback', async () => {
  const { env, fetchImpl } = rig({ apiStatus: 401 })
  const res = await handle(new Request(`${HOST}/mcp`, { method: 'POST' }), env, fetchImpl)
  assert.equal(res.status, 401)
})

test('proxied responses carry HSTS and security headers (api, mcp, discovery)', async () => {
  const { env, fetchImpl } = rig()
  for (const path of ['/api/health', '/mcp/health', '/.well-known/openid-configuration']) {
    const res = await handle(new Request(`${HOST}${path}`), env, fetchImpl)
    assert.equal(res.headers.get('strict-transport-security'), HSTS, path)
    assert.equal(res.headers.get('x-frame-options'), 'DENY', path)
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff', path)
    assert.equal(res.headers.get('referrer-policy'), 'same-origin', path)
    assert.equal(res.headers.get('content-security-policy'), PROXIED_CSP, path)
    // Headers are additive: cookie passthrough and no-CORS still hold.
    assert.match(res.headers.get('set-cookie') || '', /session=abc/, path)
    assert.equal(res.headers.get('access-control-allow-origin'), null, path)
  }
  assert.match(HSTS, /^max-age=86400; includeSubDomains$/)
  assert.doesNotMatch(HSTS, /preload/)
})

test('upstream CSP and Referrer-Policy are preserved, never weakened', async () => {
  // Media responses send a sandbox CSP; OIDC sends Referrer-Policy:
  // no-referrer on its 302. The Worker must not overwrite either.
  const { env, fetchImpl } = rig({
    apiStatus: 302,
    upstreamHeaders: {
      'content-security-policy': "default-src 'none'; sandbox",
      'referrer-policy': 'no-referrer',
      location: 'https://idp.example/authorize',
    },
  })
  const res = await handle(new Request(`${HOST}/api/oidc/start`), env, fetchImpl)
  assert.equal(res.status, 302)
  assert.equal(res.headers.get('location'), 'https://idp.example/authorize')
  assert.equal(res.headers.get('content-security-policy'), "default-src 'none'; sandbox")
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer')
  assert.equal(res.headers.get('strict-transport-security'), HSTS)
  assert.equal(res.headers.get('x-frame-options'), 'DENY')
})

test('HSTS is https-only; Worker error responses still get security headers', async () => {
  const { env, fetchImpl } = rig()
  let res = await handle(new Request('http://127.0.0.1:8787/api/health'), env, fetchImpl)
  assert.equal(res.headers.get('strict-transport-security'), null)
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff')

  env.PREVIEW_API_ORIGIN = 'https://REPLACE-WITH-STAGING-API-ORIGIN.invalid'
  res = await handle(new Request(`${HOST}/api/health`), env, fetchImpl)
  assert.equal(res.status, 503)
  assert.equal(res.headers.get('strict-transport-security'), HSTS)
  assert.equal(res.headers.get('x-frame-options'), 'DENY')
  assert.equal(res.headers.get('content-security-policy'), PROXIED_CSP)
})

test('SPA fallback and asset 404 carry HSTS over https', async () => {
  const { env, fetchImpl } = rig()
  let res = await handle(new Request(`${HOST}/plan`), env, fetchImpl)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('strict-transport-security'), HSTS)
  res = await handle(new Request(`${HOST}/assets/missing-123.js`), env, fetchImpl)
  assert.equal(res.status, 404)
  assert.equal(res.headers.get('strict-transport-security'), HSTS)
  assert.equal(res.headers.get('x-frame-options'), 'DENY')
})

test('the web build has crawler rules instead of returning the app HTML for robots.txt', () => {
  const rules = readFileSync(new URL('../../frontend/public/robots.txt', import.meta.url), 'utf8')
  assert.match(rules, /^User-agent: \*$/m)
  assert.match(rules, /^Disallow: \/api\/$/m)
  assert.match(rules, /^Disallow: \/mcp$/m)
  assert.doesNotMatch(rules, /^Disallow: \/$/m)
})

test('_headers HSTS stays in sync with the router (asset hits bypass the Worker)', () => {
  // _headers does not cover Worker/proxied responses and the router does
  // not cover platform-served asset hits, so the two HSTS values must
  // move together at every rollout step (86400 -> 31536000).
  const headers = readFileSync(new URL('../../frontend/public/_headers', import.meta.url), 'utf8')
  assert.ok(headers.includes(`Strict-Transport-Security: ${HSTS}`), '_headers HSTS must equal router HSTS')
  assert.doesNotMatch(headers, /Strict-Transport-Security:[^\n]*preload/)
})


test('Worker aliases keep static and fallback pages out of search without hiding the custom domain', async () => {
  const { env, fetchImpl } = rig()
  for (const host of ['ironvane-staging', 'ironvane-preview']) {
    for (const path of ['/', '/index.html', '/plan']) {
      const res = await handle(new Request(`https://${host}.sorensadr.workers.dev${path}`), env, fetchImpl)
      assert.equal(res.headers.get('x-robots-tag'), 'noindex')
    }
  }
  const live = await handle(new Request('https://ironvane.sorensadr.com/plan'), env, fetchImpl)
  assert.equal(live.headers.has('x-robots-tag'), false)
  const headers = readFileSync(new URL('../../frontend/public/_headers', import.meta.url), 'utf8')
  assert.match(headers, /^https:\/\/:version\.:subdomain\.workers\.dev\/\*\r?\n +X-Robots-Tag: noindex$/m)
})

test('root, explicit index and deep links serve the real SPA shell', async () => {
  const { env, fetchImpl } = rig()
  for (const path of ['/', '/index.html', '/plan']) {
    const res = await handle(new Request(`${HOST}${path}`), env, fetchImpl)
    assert.equal(res.status, 200, path)
    assert.match(await res.text(), /<html>spa<\/html>/)
  }
})

test('a missing or redirecting SPA shell is never reported as a successful fallback', async () => {
  for (const shellStatus of [307, 404, 500]) {
    const { env, fetchImpl } = rig({ shellStatus })
    for (const path of ['/', '/plan']) {
      const res = await handle(new Request(`${HOST}${path}`), env, fetchImpl)
      assert.equal(res.status, 503, path)
      assert.equal(res.headers.get('cache-control'), 'no-store')
    }
  }
})

test('static asset configuration preserves explicit HTML requests', () => {
  const config = readFileSync(new URL('./wrangler.toml', import.meta.url), 'utf8')
  assert.match(config, /^html_handling = "none"$/m)
  assert.match(config, /^not_found_handling = "none"$/m)
})

test('mutable photo and demo indexes must revalidate', () => {
  const headers = readFileSync(new URL('../../frontend/public/_headers', import.meta.url), 'utf8').replaceAll('\r\n', '\n')
  for (const prefix of ['exercise-photos', 'exercise-demos']) {
    assert.ok(headers.includes(`/${prefix}/index.json\n  Cache-Control: no-cache, must-revalidate`))
    assert.ok(headers.includes(`/${prefix}/files/*\n  Cache-Control: public, max-age=2592000, immutable`))
    assert.ok(!headers.includes(`/${prefix}/*\n`))
  }
})

test('HTML opts out of edge payload rewrites: the zone Web Analytics beacon stays out', async () => {
  // 2026-12-22: production HTML was observed carrying an edge-injected
  // beacon.min.js + data-cf-beacon script (Cloudflare Web Analytics
  // automatic setup on the zone) — never present in any commit. The
  // enforcing CSP does not allow static.cloudflareinsights.com, so the
  // script could not run, but the markup itself violates the no-telemetry
  // charter. no-transform forbids the rewrite that injects it (Cloudflare
  // Web Analytics FAQ), Worker-served HTML here and platform-served asset
  // hits in _headers below.
  const { env, fetchImpl } = rig()
  for (const path of ['/', '/plan']) {
    const res = await handle(new Request(`${HOST}${path}`), env, fetchImpl)
    assert.equal(res.status, 200, path)
    assert.match(res.headers.get('cache-control') || '', /^no-cache, must-revalidate, no-transform$/, path)
    assert.doesNotMatch(res.headers.get('content-security-policy') || '', /cloudflareinsights\.com/)
  }
  const headers = readFileSync(new URL('../../frontend/public/_headers', import.meta.url), 'utf8').replaceAll('\r\n', '\n')
  for (const rule of ['/', '/index.html']) {
    assert.ok(headers.includes(`${rule}\n  Cache-Control: no-cache, must-revalidate, no-transform`), rule)
  }
  // The CSP is the runtime boundary: it must not allow the beacon host in
  // script-src (loading) either, and must not be empty or broad.
  const csp = /Content-Security-Policy: (.+)/.exec(headers)?.[1] || ''
  assert.ok(csp.length > 0, 'CSP is present')
  const scriptSrc = /script-src ([^;]+)/.exec(csp)?.[1] || ''
  assert.ok(scriptSrc.length > 0, 'script-src directive is present')
  assert.doesNotMatch(scriptSrc, /cloudflareinsights\.com/)
  // Broad script sources (https:, http:, *) would allow the beacon host and
  // any future tracker; only explicit hosts and hashes are acceptable.
  assert.doesNotMatch(scriptSrc, /(^|\s)(https?:|\*|\*\.)/)
})

test('proxied HTML also opts out of edge payload rewrites', async () => {
  // An upstream that answers text/html through /api or /mcp is still served
  // from IronVane's origin, so the zone would inject the Web Analytics
  // beacon into it like into any other HTML. Upstream cache-control is
  // preserved, no-transform appended.
  const htmlHeaders = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=60' }
  const { env, fetchImpl } = rig({ upstreamHeaders: htmlHeaders })
  const res = await handle(new Request(`${HOST}/api/health`), env, fetchImpl)
  assert.equal(res.headers.get('cache-control'), 'public, max-age=60, no-transform')

  const noCc = { 'content-type': 'text/html; charset=utf-8' }
  const rig2 = rig({ upstreamHeaders: noCc })
  const res2 = await handle(new Request(`${HOST}/mcp/health`), rig2.env, rig2.fetchImpl)
  // discovery/mcp default to no-store when upstream sent nothing; HTML still opts out.
  assert.equal(res2.headers.get('cache-control'), 'no-store, no-transform')

  // JSON stays untouched — the proxy contract for /api is not altered.
  const jsonRig = rig()
  const jsonRes = await handle(new Request(`${HOST}/api/health`), jsonRig.env, jsonRig.fetchImpl)
  assert.equal(jsonRes.headers.get('cache-control'), 'no-store')
})

// Sign-in throttle address (docs/next/CLOUD-SERVER.md "Known limit: sign-in throttling"):
// with TRUST_PROXY_SECRET set, the Worker vouches for Cloudflare's connecting address so the
// API counts visitors one by one instead of by the Worker's egress.
test('without TRUST_PROXY_SECRET a client X-Proxy-Secret is dropped and nothing is injected', async () => {
  const { env, calls, fetchImpl } = rig()
  const req = new Request(`${HOST}/api/oidc/start`, {
    headers: { 'x-proxy-secret': 'guess', 'x-forwarded-for': '203.0.113.9', 'cf-connecting-ip': '198.51.100.7' },
  })
  await handle(req, env, fetchImpl)
  const sent = new Headers(calls[0].init.headers)
  assert.equal(sent.get('x-proxy-secret'), null)
  assert.equal(sent.get('x-forwarded-for'), '203.0.113.9')
})

test('with TRUST_PROXY_SECRET the visitor from CF-Connecting-IP goes first in X-Forwarded-For with the secret', async () => {
  const { env, calls, fetchImpl } = rig()
  env.TRUST_PROXY_SECRET = 's'.repeat(40)
  for (const path of ['/api/oidc/start', '/mcp/health', '/.well-known/oauth-authorization-server']) {
    const req = new Request(`${HOST}${path}`, {
      headers: { 'x-proxy-secret': 'guess', 'x-forwarded-for': '203.0.113.9, 10.0.0.1', 'cf-connecting-ip': '198.51.100.7' },
    })
    await handle(req, env, fetchImpl)
    const sent = new Headers(calls.at(-1).init.headers)
    assert.equal(sent.get('x-proxy-secret'), env.TRUST_PROXY_SECRET, path)
    assert.equal(sent.get('x-forwarded-for'), '198.51.100.7', path)
  }
})

test('with TRUST_PROXY_SECRET but no CF-Connecting-IP nothing is vouched for', async () => {
  const { env, calls, fetchImpl } = rig()
  env.TRUST_PROXY_SECRET = 's'.repeat(40)
  const req = new Request(`${HOST}/api/oidc/start`, { headers: { 'x-proxy-secret': 'guess', 'x-forwarded-for': '203.0.113.9' } })
  await handle(req, env, fetchImpl)
  const sent = new Headers(calls[0].init.headers)
  assert.equal(sent.get('x-proxy-secret'), null)
  assert.equal(sent.get('x-forwarded-for'), '203.0.113.9')
})
