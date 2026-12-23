// IronVane Worker: static SPA + same-origin proxy. PRODUCTION since
// 2026-12-11: deployed as --env production (Worker "ironvane-preview",
// https://ironvane.sorensadr.com); see ../README.md and ../wrangler.toml
// for the env layout. The staging envs run this same code against
// placeholder origins.
//
// Implements the routing contract frontend/vercel.json used to provide,
// on Cloudflare Workers + Static Assets, so the SPA, the API, the MCP
// transport and OAuth discovery share one public origin — the invariant
// passkeys (RP_ID), the API session cookie, CSRF/origin checks and MCP
// discovery all depend on.
//
// Route order (first match wins):
//   1. /mcp, /mcp/health                       -> PREVIEW_MCP_ORIGIN
//   2. /.well-known/* discovery (4 paths)      -> PREVIEW_API_ORIGIN, no-store
//   3. /api, /api/*                            -> PREVIEW_API_ORIGIN
//   4. everything else                         -> Static Assets, SPA fallback
//
// PREVIEW_* var names are historical. In production their values are
// the production Render origins; in staging they hold REPLACE-WITH
// placeholders and proxied paths answer an honest 503 instead of
// calling production.

export const DISCOVERY_PATHS = [
  '/.well-known/oauth-protected-resource/mcp',
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-authorization-server',
  '/.well-known/openid-configuration',
]

// Copied verbatim from web/Dockerfile (CONTENT_SECURITY_POLICY), the same
// value frontend/vercel.json sends as Content-Security-Policy-Report-Only.
// The inline-script hash was re-verified against the built index.html.
export const CSP = "default-src 'self'; script-src 'self' 'sha256-OUK6dHvh5Q1gdM6i79uVScdmnlIShIbs7qM60Q5tsxc=' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' blob: https:; font-src 'self' data:; connect-src 'self' https: http:; worker-src 'self'; manifest-src 'self'; frame-src https://www.youtube-nocookie.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"

// HSTS rollout step 1 of 2: max-age=86400 (one day), subdomains
// included, NO preload. First production rollout deliberately starts
// short: browsers cache HSTS for max-age and a Worker rollback cannot
// un-send it, so verify https + sign-in for at least a day, then raise
// to max-age=31536000 here AND in frontend/public/_headers in the same
// change (step 2). Preload stays off at both steps (one-way door via a
// browser-shipped list). Sent only on https responses — browsers
// ignore HSTS over plain http, and local dev stays clean. Static-asset
// hits never invoke this Worker, so frontend/public/_headers carries
// the same value for them; keep the two in sync. Rationale, deploy
// verification and rollback caveats: ../SECURITY-HEADERS.md.
export const HSTS = 'max-age=86400; includeSubDomains'

// CSP for proxied (API/MCP/discovery) responses, applied only when the
// upstream sent none: frame-ancestors alone, so nothing about how a
// JSON/OAuth/MCP response is fetched or parsed changes — it only
// forbids framing it, matching X-Frame-Options: DENY for modern
// browsers. Upstream CSPs (e.g. media's "default-src 'none'; sandbox")
// are never overwritten.
export const PROXIED_CSP = "frame-ancestors 'none'"

export function routeFor(pathname) {
  if (pathname === '/mcp' || pathname === '/mcp/health') return 'mcp'
  if (DISCOVERY_PATHS.includes(pathname)) return 'discovery'
  if (pathname === '/api' || pathname.startsWith('/api/')) return 'api'
  return 'assets'
}

export function isPlaceholderOrigin(origin) {
  if (!origin || typeof origin !== 'string') return true
  if (origin.includes('REPLACE-WITH')) return true
  try {
    const u = new URL(origin)
    if (u.hostname.endsWith('.invalid')) return true
    // Plain http is only ever a local-dev preview origin.
    if (u.protocol === 'http:' && !['127.0.0.1', 'localhost'].includes(u.hostname)) return true
    return u.protocol !== 'https:' && u.protocol !== 'http:'
  } catch {
    return true
  }
}

// Security headers for a proxied response, mutated in place. Upstream
// values that are stricter or load-bearing win: an upstream CSP (media
// sandbox) and an upstream Referrer-Policy (OIDC's no-referrer) are
// preserved, never weakened. X-Frame-Options/nosniff are set outright —
// API/MCP/discovery responses are never meant to be framed or sniffed.
function applyProxiedSecurityHeaders(headers, { https }) {
  if (https) headers.set('strict-transport-security', HSTS)
  headers.set('x-frame-options', 'DENY')
  headers.set('x-content-type-options', 'nosniff')
  if (!headers.has('referrer-policy')) headers.set('referrer-policy', 'same-origin')
  if (!headers.has('content-security-policy')) headers.set('content-security-policy', PROXIED_CSP)
  // Proxied HTML is still IronVane's own response: without no-transform the
  // zone's edge rewrites it (the Web Analytics beacon injection). JSON and
  // media pass through untouched. Appended to any upstream cache-control so
  // upstream cache semantics are preserved.
  if ((headers.get('content-type') || '').includes('text/html')) {
    const cc = headers.get('cache-control') || 'no-store'
    if (!cc.includes('no-transform')) headers.set('cache-control', `${cc}, no-transform`)
  }
  return headers
}

function workerError(status, body, https) {
  const headers = applyProxiedSecurityHeaders(
    new Headers({ 'content-type': 'application/json', 'cache-control': 'no-store' }),
    { https },
  )
  return new Response(JSON.stringify(body), { status, headers })
}

function notConfigured(kind, https) {
  return workerError(
    503,
    {
      error: kind === 'mcp' ? 'preview-mcp-not-configured' : 'preview-api-not-configured',
      detail: 'No isolated staging API/MCP origin is configured for this environment yet. Production is deliberately not used as a fallback.',
    },
    https,
  )
}

// The visitor's address for the API's sign-in throttle (api/client-address.js, the
// TRUST_PROXY_SECRET mode; docs/next/CLOUD-SERVER.md "Known limit: sign-in throttling").
// Without this the API sees only this Worker's egress and every visitor shares a few
// throttle buckets, so one anonymous client can pause sign-in for everyone. A client's own
// X-Proxy-Secret is always dropped. When the secret is set (wrangler secret, never a var)
// and Cloudflare named the connecting address, the visitor goes first in X-Forwarded-For
// and the secret vouches for it; without that address nothing is vouched for, so a request
// that did not come through Cloudflare's edge is counted by the API as before.
function forwardVisitor(headers, request, env) {
  headers.delete('x-proxy-secret')
  const secret = env?.TRUST_PROXY_SECRET
  const visitor = request.headers.get('cf-connecting-ip')
  if (!secret || !visitor) return
  headers.set('x-forwarded-for', visitor)
  headers.set('x-proxy-secret', secret)
}

async function proxy(request, origin, kind, fetchImpl, env) {
  const url = new URL(request.url)
  const https = url.protocol === 'https:'
  if (isPlaceholderOrigin(origin)) return notConfigured(kind, https)
  const target = new URL(url.pathname + url.search, origin)
  const headers = new Headers(request.headers)
  headers.delete('host')
  // Content-Length is recomputed by fetch from the streamed body.
  headers.delete('content-length')
  forwardVisitor(headers, request, env)
  // Everything else passes untouched — Cookie, Authorization, Origin,
  // Referer, Sec-Fetch-* — the API's CSRF/origin checks compare them
  // against its configured ORIGIN, which is this Worker's public origin.
  // No CORS headers are added here: the API owns CORS.
  const init = { method: request.method, headers, redirect: 'manual' }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = request.body
    init.duplex = 'half'
  }
  let upstream
  try {
    upstream = await fetchImpl(target.toString(), init)
  } catch {
    return workerError(502, { error: 'upstream-unreachable' }, https)
  }
  const resHeaders = new Headers(upstream.headers)
  // Discovery is always no-store (upstream already sends it; enforce anyway).
  // Other proxied responses keep upstream cache headers; if upstream sent
  // none, default to no-store so nothing proxied is edge-cached.
  if (kind === 'discovery' || !resHeaders.has('cache-control')) resHeaders.set('cache-control', 'no-store')
  applyProxiedSecurityHeaders(resHeaders, { https })
  // Set-Cookie passes through unchanged (host-only session cookie).
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: resHeaders })
}

function withSecurityHeaders(res, { html = false, https = false } = {}) {
  const headers = new Headers(res.headers)
  if (https) headers.set('strict-transport-security', HSTS)
  headers.set('x-frame-options', 'DENY')
  headers.set('x-content-type-options', 'nosniff')
  headers.set('referrer-policy', 'same-origin')
  if (html) headers.set('content-security-policy', CSP)
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
}

async function serveAssets(request, env) {
  const url = new URL(request.url)
  const https = url.protocol === 'https:'
  const assetRes = await env.ASSETS.fetch(request)
  if (assetRes.status !== 404) {
    const isHtml = (assetRes.headers.get('content-type') || '').includes('text/html')
    return withSecurityHeaders(assetRes, { html: isHtml, https })
  }
  // SPA fallback: extensionless paths are client routes (the app itself
  // uses hash routes, so this mainly covers refreshes/deep links).
  // A missing file with an extension is a real 404, not the SPA shell.
  if (/\.[a-z0-9]+$/i.test(url.pathname)) {
    return withSecurityHeaders(new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } }), { https })
  }
  const indexRes = await env.ASSETS.fetch(new Request(new URL('/index.html', url.origin), { method: 'GET' }))
  if (indexRes.status !== 200) {
    return withSecurityHeaders(new Response('SPA shell unavailable', {
      status: 503,
      headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' },
    }), { https })
  }
  const res = withSecurityHeaders(indexRes, { html: true, https })
  const headers = new Headers(res.headers)
  // no-transform forbids the zone's edge from rewriting the payload, which is
  // what injects the Cloudflare Web Analytics beacon into HTML. The charter
  // is no telemetry (AGENTS.md); the CSP below blocks that beacon script
  // too, and this keeps its markup out of IronVane pages entirely. The same
  // opt-out lives in frontend/public/_headers for platform-served asset
  // hits — keep the two in sync (../SECURITY-HEADERS.md).
  headers.set('cache-control', 'no-cache, must-revalidate, no-transform')
  return new Response(res.body, { status: 200, headers })
}

export async function handle(request, env, fetchImpl = fetch) {
  const { pathname } = new URL(request.url)
  switch (routeFor(pathname)) {
    case 'mcp':
      return proxy(request, env.PREVIEW_MCP_ORIGIN, 'mcp', fetchImpl, env)
    case 'discovery':
      return proxy(request, env.PREVIEW_API_ORIGIN, 'discovery', fetchImpl, env)
    case 'api':
      return proxy(request, env.PREVIEW_API_ORIGIN, 'api', fetchImpl, env)
    default: {
      const response = await serveAssets(request, env)
      // Static hits use _headers, but a Worker-served shell can bypass those rules.
      if (new URL(request.url).hostname.endsWith('.workers.dev')) response.headers.set('x-robots-tag', 'noindex')
      return response
    }
  }
}
