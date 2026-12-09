// Routing-contract test for the IronVane Cloudflare preview Worker.
// Mirrors frontend/scripts/vercel.test.mjs (the production Vercel contract):
// /mcp + discovery before /api, no caching on proxied paths, cookies and
// Origin/Sec-Fetch-* preserved, SPA fallback never swallows proxied paths.
//
// Run: node --test cloudflare/ironvane-preview/worker.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { routeFor, handle, DISCOVERY_PATHS, isPlaceholderOrigin } from './src/router.js'

const API = 'https://preview-api.example'
const MCP = 'https://preview-mcp.example'
const HOST = 'https://ironvane-preview.example'

function rig({ apiStatus = 200, assetStatus = 404 } = {}) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init })
    return new Response(JSON.stringify({ ok: true }), {
      status: apiStatus,
      headers: { 'content-type': 'application/json', 'set-cookie': 'session=abc; HttpOnly; SameSite=Lax' },
    })
  }
  const env = {
    PREVIEW_API_ORIGIN: API,
    PREVIEW_MCP_ORIGIN: MCP,
    PUBLIC_ORIGIN: HOST,
    ASSETS: {
      fetch: async req => {
        const p = new URL(req.url).pathname
        if (p === '/index.html' || p === '/') return new Response('<html>spa</html>', { status: 200, headers: { 'content-type': 'text/html' } })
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
