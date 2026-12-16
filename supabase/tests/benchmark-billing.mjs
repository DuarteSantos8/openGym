// Run with Node 26. Optionally pass an extracted baseline directory containing
// supabase/functions/_shared and supabase/tests/world.mjs. No network access.
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'

const root = process.argv[2] ? pathToFileURL(resolve(process.argv[2]) + '/') : new URL('../../', import.meta.url)
if (root.protocol !== 'file:') throw new Error('local sources required')
const load = path => import(new URL('supabase/' + path, root).href)
const { makeWorld, post } = await load('tests/world.mjs')
const { entitlementToken } = await load('functions/_shared/handlers.js')
const { generateKeyPair } = await load('functions/_shared/token.js')
const { privateJwk } = await generateKeyPair()
const world = makeWorld({ users: { test: { id: crypto.randomUUID() } }, env: { ENTITLEMENT_SIGNING_JWK: JSON.stringify(privateJwk) } })
for (const interval of ['month', 'year']) {
  const id = 'price_' + interval
  world.stripe.prices[id] = { id, active: true, recurring: { interval, interval_count: 1 },
    unit_amount: 100, currency: 'usd', billing_scheme: 'per_unit' }
}
let running = 0, peak = 0
const send = async (...args) => {
  peak = Math.max(peak, ++running)
  await delay(15)
  try { return await world.fetchImpl(...args) }
  finally { --running }
}
const times = []
for (let i = 0; i < 22; i++) {
  const start = performance.now()
  const response = await entitlementToken(post('t', { token: 'test', body: { billing: true } }), world.env, send)
  if (i >= 2) times.push(performance.now() - start)
  assert.equal(response.status, 200)
  assert.equal((await response.json()).billing.plans.length, 2)
}
times.sort((a, b) => a - b)
console.log({ samples: times.length, p50ms: times[9].toFixed(1), p95ms: times[18].toFixed(1),
  peak, callsPerRead: world.calls.length / 22 })
