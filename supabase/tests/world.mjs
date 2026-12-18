// A pretend Supabase project and a pretend Stripe, behind one fetch. Just enough of each for
// the handlers: PostgREST's eq / in / not.in filters, upsert by on_conflict, PATCH, DELETE, the
// auth /user endpoint, and Stripe's customers, checkout sessions, portal sessions and
// subscriptions. Every request is recorded so a test can say what was, and was not, sent.
import { entitlementRows } from '../functions/_shared/entitlements.js'

const PK = { customers: ['user_id'], subscriptions: ['id'], entitlements: ['user_id', 'feature', 'source'], webhook_events: ['id'], profiles: ['id'], billing_operations: ['user_id'], billing_deletion_intents: ['user_id'] }

export function makeWorld({ users: seed = {}, env: extra = {} } = {}) {
  // A copy: deleting an account in one test must not delete it for the next.
  const users = { ...seed }
  const tables = Object.fromEntries(Object.keys(PK).map(name => [name, []]))
  // What deleting an auth user takes with it (every table's `on delete cascade`).
  const OWNED = { profiles: 'id', customers: 'user_id', subscriptions: 'user_id', entitlements: 'user_id', billing_operations: 'user_id', billing_deletion_intents: 'user_id' }
  const admin = { down: false, deleted: [] }
  const stripe = { customers: [], sessions: [], portals: [], subscriptions: {}, paidInvoices: {}, openInvoices: {}, prices: {}, idempotency: new Map(), down: false }
  const calls = []
  const env = {
    SUPABASE_URL: 'https://proj.example', SUPABASE_SECRET_KEY: 'secret-key', STRIPE_SECRET_KEY: 'sk_test_x',
    STRIPE_WEBHOOK_SECRET: 'whsec_test', STRIPE_PRICE_IDS: 'price_month, price_year', APP_ORIGIN: 'https://app.example', ...extra,
  }
  const reply = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

  const matcher = params => {
    const tests = []
    for (const [k, v] of params) {
      if (['select', 'on_conflict', 'order', 'limit'].includes(k)) continue
      let m
      if ((m = /^eq\.(.*)$/.exec(v))) tests.push(r => String(k === 'source' ? r[k] ?? 'stripe' : r[k]) === m[1])
      else if ((m = /^lt\.(.*)$/.exec(v))) tests.push(r => String(r[k]) < m[1])
      else if (v === 'gt.now') tests.push(r => Date.parse(r[k]) > Date.now())
      else if ((m = /^in\.\((.*)\)$/.exec(v))) { const set = m[1].split(','); tests.push(r => set.includes(String(r[k]))) }
      else if ((m = /^not\.in\.\((.*)\)$/.exec(v))) { const set = m[1].split(','); tests.push(r => !set.includes(String(r[k]))) }
      else throw new Error('world: filter not supported: ' + k + '=' + v)
    }
    return r => tests.every(t => t(r))
  }

  async function rest(url, init) {
    if (init.headers.apikey !== env.SUPABASE_SECRET_KEY || init.headers.Authorization !== 'Bearer ' + env.SUPABASE_SECRET_KEY) return reply(401, { message: 'bad key' })
    const table = url.pathname.split('/').pop()
    if (table === 'apply_stripe_snapshot' && init.method === 'POST') {
      const { p_user: user, p_operation: operation, p_customer: customer, p_rows: changes } = JSON.parse(init.body)
      if (!tables.billing_operations.some(r => r.operation_id === operation && r.user_id === user)) return reply(409)
      if (tables.customers.some(r => (r.user_id === user) !== (r.stripe_customer_id === customer))) return reply(409)
      const rows = new Map(tables.subscriptions.map(r => [r.id, r]))
      for (const change of changes) {
        const previous = rows.get(change.id)
        if (previous && (previous.user_id !== user || previous.source === 'revenuecat')) return reply(409)
        rows.set(change.id, change)
      }
      if (!tables.customers.some(r => r.user_id === user)) tables.customers.push({ user_id: user, stripe_customer_id: customer })
      tables.subscriptions = [...rows.values()]
      const grants = entitlementRows(tables.subscriptions.filter(r => r.source === 'stripe'), user, { nowSec: stripe.nowSec })
      tables.entitlements = tables.entitlements.filter(r => r.user_id !== user || r.source !== 'stripe' || r.feature !== 'pro').concat(grants)
      return reply(204)
    }
    if (!tables[table]) return reply(404, {})
    const rows = tables[table], match = matcher(url.searchParams)
    const body = init.body ? JSON.parse(init.body) : null
    if (init.method === 'GET') {
      const out = rows.filter(match).map(r => ({ ...r }))
      if (url.searchParams.get('order') === 'current_period_end.desc.nullslast') out.sort((a, b) => (b.current_period_end || '').localeCompare(a.current_period_end || ''))
      return reply(200, out.slice(0, Number(url.searchParams.get('limit') || out.length)))
    }
    if (init.method === 'POST') {
      const merge = /resolution=merge-duplicates/.test(init.headers.Prefer || '')
      const keys = (url.searchParams.get('on_conflict') || PK[table].join(',')).split(',')
      for (const row of [].concat(body)) {
        const at = rows.findIndex(r => keys.every(k => r[k] === row[k]))
        if (at >= 0) { if (!merge) return reply(409, { code: '23505' }); rows[at] = { ...rows[at], ...row } }
        else rows.push({ ...(table === 'webhook_events' ? { processed_at: null } : {}), ...row })
      }
      return reply(201)
    }
    if (init.method === 'PATCH') {
      const updated = rows.filter(match)
      for (const r of updated) Object.assign(r, body)
      return init.headers.Prefer === 'return=representation' ? reply(200, updated) : reply(204)
    }
    if (init.method === 'DELETE') { tables[table] = rows.filter(r => !match(r)); return reply(204) }
    return reply(405, {})
  }

  const form = text => Object.fromEntries(new URLSearchParams(text))
  async function stripeApi(url, init) {
    if (stripe.down) return reply(503, { error: { message: 'down', type: 'api_error' } })
    if (init.headers.Authorization !== 'Bearer ' + env.STRIPE_SECRET_KEY) return reply(401, { error: { message: 'bad key' } })
    const idem = init.headers['Idempotency-Key']
    if (idem && stripe.idempotency.has(idem)) return reply(200, stripe.idempotency.get(idem))
    const keep = obj => { if (idem) stripe.idempotency.set(idem, obj); return reply(200, obj) }
    const p = init.body ? form(init.body) : {}
    if (init.method === 'POST' && url.pathname === '/v1/customers') {
      const c = { id: 'cus_' + (stripe.customers.length + 1), email: p.email || null, metadata: { supabase_user_id: p['metadata[supabase_user_id]'] } }
      stripe.customers.push(c); return keep(c)
    }
    if (init.method === 'POST' && url.pathname === '/v1/checkout/sessions') {
      if (p['payment_method_types[0]'] || p['allowed_payment_method_types[0]']) {
        return reply(400, { error: { message: 'Expected Checkout to use Stripe dashboard payment methods' } })
      }
      const s = { id: 'cs_' + (stripe.sessions.length + 1), url: 'https://checkout.stripe.test/c/' + (stripe.sessions.length + 1), params: p, status: 'open', mode: p.mode,
        metadata: { ironvane_price_id: p['metadata[ironvane_price_id]'], ironvane_return: p['metadata[ironvane_return]'] } }
      stripe.sessions.push(s); return keep(s)
    }
    if (init.method === 'POST' && url.pathname === '/v1/billing_portal/sessions') {
      const s = { id: 'bps_' + (stripe.portals.length + 1), url: 'https://billing.stripe.test/p/' + (stripe.portals.length + 1), params: p }
      stripe.portals.push(s); return keep(s)
    }
    const expiry = /^\/v1\/checkout\/sessions\/([^/]+)\/expire$/.exec(url.pathname)
    if (init.method === 'POST' && expiry) {
      const session = stripe.sessions.find(s => s.id === expiry[1])
      if (session?.status !== 'open') return reply(400, { error: { message: 'Session is not open' } })
      session.status = 'expired'
      return reply(200, session)
    }
    const m = /^\/v1\/subscriptions\/(.+)$/.exec(url.pathname)
    if (init.method === 'GET' && m) return stripe.subscriptions[m[1]] ? reply(200, stripe.subscriptions[m[1]]) : reply(404, { error: { message: 'No such subscription' } })
    const page = rows => {
      const start = rows.findIndex(row => row.id === url.searchParams.get('starting_after')) + 1
      const limit = Number(url.searchParams.get('limit') || 10)
      return reply(200, { data: rows.slice(start, start + limit), has_more: rows.length > start + limit })
    }
    if (init.method === 'GET' && url.pathname === '/v1/checkout/sessions') return page(
      stripe.sessions.filter(s => s.status === url.searchParams.get('status') && s.params.customer === url.searchParams.get('customer')).reverse())
    if (init.method === 'GET' && url.pathname === '/v1/subscriptions') return page(
      Object.values(stripe.subscriptions).filter(s => s.customer === url.searchParams.get('customer')))
    if (init.method === 'GET' && url.pathname === '/v1/invoices' && url.searchParams.get('status') === 'paid') {
      return reply(200, { data: stripe.paidInvoices[url.searchParams.get('subscription')] || [], has_more: false })
    }
    if (init.method === 'GET' && url.pathname === '/v1/invoices' && url.searchParams.get('status') === 'open') {
      return page(stripe.openInvoices[url.searchParams.get('subscription')] || [])
    }
    if (init.method === 'GET' && url.pathname.startsWith('/v1/prices/')) {
      const price = stripe.prices[url.pathname.split('/').at(-1)]
      return price ? reply(200, price) : reply(404, { error: { message: 'No such price' } })
    }
    return reply(404, { error: { message: 'world: no such Stripe route ' + init.method + ' ' + url.pathname } })
  }

  const fetchImpl = async (input, init = {}) => {
    const url = new URL(input)
    const req = { method: init.method || 'GET', headers: init.headers || {}, body: init.body }
    calls.push({ method: req.method, url: url.origin + url.pathname + url.search, headers: req.headers, body: req.body })
    if (url.origin === env.SUPABASE_URL && url.pathname === '/auth/v1/user') {
      const u = users[(req.headers.Authorization || '').replace(/^Bearer\s+/i, '')]
      return u ? reply(200, u) : reply(401, { message: 'invalid token' })
    }
    const del = url.origin === env.SUPABASE_URL && req.method === 'DELETE' && /^\/auth\/v1\/admin\/users\/([^/]+)$/.exec(url.pathname)
    if (del) {
      if (req.headers.apikey !== env.SUPABASE_SECRET_KEY || req.headers.Authorization !== 'Bearer ' + env.SUPABASE_SECRET_KEY) return reply(401, { message: 'bad key' })
      if (admin.down) return reply(500, { message: 'down' })
      const id = decodeURIComponent(del[1])
      const token = Object.keys(users).find(t => users[t].id === id)
      if (!token) return reply(404, { message: 'User not found' })
      delete users[token]
      for (const [t, col] of Object.entries(OWNED)) tables[t] = tables[t].filter(r => r[col] !== id)
      admin.deleted.push(id)
      return reply(200, {})
    }
    if (url.origin === env.SUPABASE_URL && url.pathname.startsWith('/rest/v1/')) return rest(url, req)
    if (url.origin === 'https://api.stripe.com') return stripeApi(url, req)
    throw new Error('world: a request left for ' + url.origin)
  }
  return { env, tables: () => tables, table: n => tables[n], stripe, admin, calls, fetchImpl }
}

const enc = new TextEncoder()
/** A `Stripe-Signature` header for `body`, as Stripe would make it. */
export async function signStripe(body, secret, t = Math.floor(Date.now() / 1000)) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(t + '.' + body)))].map(b => b.toString(16).padStart(2, '0')).join('')
  return `t=${t},v1=${sig}`
}

export const post = (path, { token, body, headers = {} } = {}) => new Request('https://fn.example/' + path, {
  method: 'POST',
  headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), 'content-type': 'application/json', ...headers },
  body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
})
