// Streamable HTTP MCP endpoint for the single-owner Cloudflare runtime.
// The Cloudflare MCP Portal owns user-facing OAuth. The Worker trusts only its
// separately provisioned, high-entropy upstream Bearer and never passes it to openGym.
// The tool set is the shared one (mcp/src/server.js buildServer): reads from the owner's
// ProfileDO, writes saved back to it in-process (no network hop, same baseRev/409 rules).
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { buildServer } from '../../mcp/src/server.js'
import { withProfile } from '../../mcp/src/state.js'
import { createRemoteProfile } from '../../mcp/src/remote.js'

const headers = {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'}
const failure = (message, status) => new Response(JSON.stringify({error: message}), {
  status, headers: {...headers, 'Content-Type': 'application/json'}
})

async function authorized(presented, secret) {
  if (!presented?.startsWith('Bearer ') || typeof secret !== 'string' || secret.length < 32) return false
  const token = presented.slice(7)
  const enc = new TextEncoder()
  const [a, b] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(token)), crypto.subtle.digest('SHA-256', enc.encode(secret))])
  const left = new Uint8Array(a), right = new Uint8Array(b)
  let mismatch = 0
  for (let i = 0; i < left.length; i++) mismatch |= left[i] ^ right[i]
  return mismatch === 0
}

// The profile api the shared write tools expect, answered by the owner's ProfileDO. Nothing
// else is routed and nothing reaches the network.
const INTERNAL = 'https://profile.internal'
function profileFetch(profile, id, requestUrl) {
  return async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url)
    const method = init.method || 'GET'
    if (url.origin === INTERNAL) {
      if (method === 'GET' && url.pathname === '/api/me') return Response.json({user: {id, name: ''}})
      if ((method === 'GET' && (url.pathname === '/api/data' || url.pathname === '/api/data/rev')) ||
          (method === 'PUT' && url.pathname === '/api/data'))
        return profile.fetch(new Request(new URL(url.pathname, requestUrl), {
          method, headers: init.body !== undefined ? {'content-type': 'application/json'} : {}, body: init.body}))
    }
    return Response.json({error: 'not found'}, {status: 404})
  }
}

export async function handleMcp(request, env) {
  if (!(await authorized(request.headers.get('authorization'), env.MCP_UPSTREAM_TOKEN)))
    return failure('unauthorized', 401)
  let response
  try {
    const identity = await env.ACCOUNTS.getByName('accounts').fetch(new Request(new URL('/_internal/mcp-owner', request.url)))
    if (!identity.ok) return failure('MCP profile unavailable', 503)
    const {id} = await identity.json()
    if (typeof id !== 'string' || !id) return failure('MCP profile unavailable', 503)
    const profile = env.PROFILES.getByName('profile:' + id)
    const fetchImpl = profileFetch(profile, id, request.url)
    const remote = createRemoteProfile({base: INTERNAL, token: 'worker-owner'}, {fetchImpl})
    // Fail closed if the profile is unreadable or has no synced state yet.
    await remote.refresh()
    if (!remote.snapshot().state) return failure('MCP profile unavailable', 503)
    // Internal DO route is unavailable on the public app hostname. Fail closed
    // if the live view cannot be read rather than returning an incomplete list.
    const live = await profile.fetch(new Request(new URL('/_internal/mcp-live-workouts', request.url)))
    if (!live.ok) return failure('MCP live view unavailable', 503)
    const {workouts} = await live.json()
    const liveWorkouts = Array.isArray(workouts) ? workouts : []
    // Stateless, like mcp/src/http.js: a fresh server per request, JSON answers. Each tool call
    // sees the profile as it is now (a write bumps the revision and drops the cached copy).
    const server = buildServer({
      scopes: null,
      callOptions: {fetchImpl},
      around: async fn => {
        await remote.refresh()
        const snap = remote.snapshot()
        return withProfile({...snap, state: {...snap.state, _liveWorkouts: liveWorkouts}}, fn)
      },
    })
    const transport = new WebStandardStreamableHTTPServerTransport({sessionIdGenerator: undefined, enableJsonResponse: true})
    await server.connect(transport)
    response = await transport.handleRequest(request)
  } catch (err) {
    console.error('MCP internal request failed:', err?.name || 'error')
    return failure('MCP unavailable', 503)
  }
  const out = new Response(response.body, response)
  for (const [k,v] of Object.entries(headers)) out.headers.set(k,v)
  return out
}
