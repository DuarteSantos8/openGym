// IronVane preview Worker: static SPA + same-origin proxy.
//
// Replicates the production Vercel routing contract (frontend/vercel.json)
// on Cloudflare Workers + Static Assets, so the SPA, the API, the MCP
// transport and OAuth discovery share one public origin — the invariant
// passkeys (RP_ID), the API session cookie, CSRF/origin checks and MCP
// discovery all depend on. Design: docs in the migration package
// (worker-proxy-design.md); summary in ../README.md.
//
// Route order (first match wins):
//   1. /mcp, /mcp/health                       -> PREVIEW_MCP_ORIGIN
//   2. /.well-known/* discovery (4 paths)      -> PREVIEW_API_ORIGIN, no-store
//   3. /api, /api/*                            -> PREVIEW_API_ORIGIN
//   4. everything else                         -> Static Assets, SPA fallback
//
// The preview origins are configuration, never production hosts: until a
// preview API/MCP exists they hold REPLACE-WITH placeholders and proxied
// paths answer an honest 503 instead of calling production.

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

function notConfigured(kind) {
  return new Response(
    JSON.stringify({
      error: kind === 'mcp' ? 'preview-mcp-not-configured' : 'preview-api-not-configured',
      detail: 'No isolated preview API/MCP origin is configured for this preview yet. Production is deliberately not used as a fallback.',
    }),
    { status: 503, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } },
  )
}

async function proxy(request, origin, kind, fetchImpl) {
  if (isPlaceholderOrigin(origin)) return notConfigured(kind)
  const url = new URL(request.url)
  const target = new URL(url.pathname + url.search, origin)
  const headers = new Headers(request.headers)
  headers.delete('host')
  // Content-Length is recomputed by fetch from the streamed body.
  headers.delete('content-length')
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
    return new Response(JSON.stringify({ error: 'preview-upstream-unreachable' }), {
      status: 502,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    })
  }
  const resHeaders = new Headers(upstream.headers)
  // Discovery is always no-store (upstream already sends it; enforce anyway).
  // Other proxied responses keep upstream cache headers; if upstream sent
  // none, default to no-store so nothing proxied is edge-cached.
  if (kind === 'discovery' || !resHeaders.has('cache-control')) resHeaders.set('cache-control', 'no-store')
  // Set-Cookie passes through unchanged (host-only session cookie).
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: resHeaders })
}

function withSecurityHeaders(res, { html = false } = {}) {
  const headers = new Headers(res.headers)
  headers.set('x-frame-options', 'DENY')
  headers.set('x-content-type-options', 'nosniff')
  headers.set('referrer-policy', 'same-origin')
  if (html) headers.set('content-security-policy', CSP)
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
}

async function serveAssets(request, env) {
  const url = new URL(request.url)
  const assetRes = await env.ASSETS.fetch(request)
  if (assetRes.status !== 404) {
    const isHtml = (assetRes.headers.get('content-type') || '').includes('text/html')
    return withSecurityHeaders(assetRes, { html: isHtml })
  }
  // SPA fallback: extensionless paths are client routes (the app itself
  // uses hash routes, so this mainly covers refreshes/deep links).
  // A missing file with an extension is a real 404, not the SPA shell.
  if (/\.[a-z0-9]+$/i.test(url.pathname)) {
    return withSecurityHeaders(new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } }))
  }
  const indexRes = await env.ASSETS.fetch(new Request(new URL('/index.html', url.origin), { method: 'GET' }))
  const res = withSecurityHeaders(indexRes, { html: true })
  const headers = new Headers(res.headers)
  headers.set('cache-control', 'no-cache, must-revalidate')
  return new Response(res.body, { status: 200, headers })
}

export async function handle(request, env, fetchImpl = fetch) {
  const { pathname } = new URL(request.url)
  switch (routeFor(pathname)) {
    case 'mcp':
      return proxy(request, env.PREVIEW_MCP_ORIGIN, 'mcp', fetchImpl)
    case 'discovery':
      return proxy(request, env.PREVIEW_API_ORIGIN, 'discovery', fetchImpl)
    case 'api':
      return proxy(request, env.PREVIEW_API_ORIGIN, 'api', fetchImpl)
    default:
      return serveAssets(request, env)
  }
}
