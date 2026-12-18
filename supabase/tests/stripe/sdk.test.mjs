import { test } from 'node:test'
import assert from 'node:assert/strict'
import Stripe from 'stripe'
import { randomBytes } from 'node:crypto'
import { hostedStripe } from '../../functions/_shared/hosted-stripe.js'
import { createCheckoutSession, createPortalSession, stripeWebhook } from '../../functions/_shared/handlers.js'
import { edgeResponse } from '../../functions/_shared/observability.js'
import { makeWorld, post } from '../world.mjs'

test('official SDK emits the existing hosted Checkout and Portal contract without network access', async () => {
  const w = makeWorld({ users: { test: { id: crypto.randomUUID() } } })
  const calls = []
  const sdk = hostedStripe(Stripe, w.env.STRIPE_SECRET_KEY, (url, init) => {
    const path = new URL(url).pathname
    assert.equal(new URL(url).origin, 'https://api.stripe.com')
    const headers = new Headers(init.headers)
    if (path === '/v1/checkout/sessions') assert.ok(headers.has('idempotency-key'))
    calls.push({ path, params: new URLSearchParams(init.body) })
    return Promise.resolve(Response.json({ id: 'synthetic', url: 'https://provider.example/' }))
  })
  const req = () => post('p', { token: 'test', body: { priceId: 'price_month', returnToBilling: true } })
  const checkout = await createCheckoutSession(req(), w.env, w.fetchImpl, Date.now(), sdk)
  assert.equal(checkout.status, 200)
  const portal = await createPortalSession(req(), w.env, w.fetchImpl, sdk)
  assert.equal(portal.status, 200)
  assert.deepEqual(calls.map(c => c.path), ['/v1/checkout/sessions', '/v1/billing_portal/sessions'])
  assert.equal(calls[0].params.get('line_items[0][price]'), 'price_month')
  assert.equal(calls[0].params.get('customer'), calls[1].params.get('customer'))
  assert.match(calls[0].params.get('cancel_url'), /billing=cancelled$/)
})

test('SDK validates raw signed events, mode and time before any database write', async () => {
  const secret = randomBytes(24).toString('hex')
  const w = makeWorld({ env: { STRIPE_WEBHOOK_SECRET: secret } })
  const sdk = hostedStripe(Stripe, w.env.STRIPE_SECRET_KEY)
  const now = Math.floor(Date.now() / 1000)
  const send = async (id, { change = false, timestamp = now, livemode = false } = {}) => {
    const payload = JSON.stringify({ id, type: 'customer.created', livemode, object: 'event', data: { object: {} } })
    const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret, timestamp })
    const req = new Request('https://local.test', { method: 'POST', body: payload + (change ? ' ' : ''), headers: { 'stripe-signature': signature } })
    return (await stripeWebhook(req, w.env, w.fetchImpl, now, sdk.verify)).status
  }
  assert.equal(await send('evt_good'), 200)
  assert.equal(await send('evt_changed', { change: true }), 400)
  assert.equal(await send('evt_other', { livemode: true }), 400)
  assert.equal(await send('evt_stale', { timestamp: now - 301 }), 400)
  assert.equal(await send('evt_future', { timestamp: now + 301 }), 400)
  assert.equal(w.table('webhook_events').length, 1)
})

test('provider exceptions and response payloads are never logged', async () => {
  const events = []
  const log = entry => events.push(entry)
  const res = await edgeResponse('checkout', {}, () => { throw new Error('sensitive') }, log)
  assert.equal(res.status, 503)
  assert.deepEqual(await res.json(), { error: 'billing_unavailable' })
  await edgeResponse('portal', {}, () => Response.json({ url: 'sensitive' }), log)
  assert.deepEqual(events.map(e => e.status), [503, 200])
  assert.ok(!JSON.stringify(events).includes('sensitive'))
})

test('sandbox configuration requires explicit opt-in, test-only credentials and existing price references', async () => {
  const { sandboxConfig } = await import('./config.mjs')
  const env = { IRONVANE_STRIPE_SANDBOX: '1', STRIPE_SECRET_KEY: 'sk_test_fixture', STRIPE_PRICE_IDS: 'price_A,price_B' }
  assert.throws(() => sandboxConfig({ ...env, IRONVANE_STRIPE_SANDBOX: '' }))
  assert.throws(() => sandboxConfig({ ...env, STRIPE_TEST_SECRET_KEY: 'sk_live_' + 'fixture' }))
  assert.throws(() => sandboxConfig({ ...env, STRIPE_SECRET_KEY: '' }))
  assert.throws(() => sandboxConfig({ ...env, STRIPE_PRICE_IDS: '' }))
  assert.deepEqual(sandboxConfig(env).ids, ['price_A', 'price_B'])
})

test('SDK delivery reconciles an invoice once and reports bounded database measurements', async () => {
  const user = crypto.randomUUID()
  const secret = randomBytes(24).toString('hex')
  const w = makeWorld({ env: { STRIPE_WEBHOOK_SECRET: secret } })
  const sdk = hostedStripe(Stripe, w.env.STRIPE_SECRET_KEY)
  const now = Math.floor(Date.now() / 1000)
  w.stripe.subscriptions.sub_paid = {
    id: 'sub_paid', customer: 'cus_synthetic', status: 'active', metadata: { supabase_user_id: user },
    latest_invoice: { status: 'paid' }, items: { data: [{ current_period_end: now + 3600, price: { id: 'price_month' } }] },
  }
  const payload = JSON.stringify({ id: 'evt_paid', type: 'invoice.paid', livemode: false, object: 'event',
    data: { object: { customer: 'cus_synthetic', parent: { subscription_details: { subscription: 'sub_paid' } } } } })
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret })
  const logs = []
  const send = () => edgeResponse('webhook', w.env, () => stripeWebhook(
    post('hook', { body: payload, headers: { 'stripe-signature': signature } }), w.env, w.fetchImpl, now, sdk.verify
  ), item => logs.push(item))
  assert.equal((await send()).status, 200)
  assert.equal((await send()).status, 200)
  assert.equal(w.table('entitlements').length, 1)
  assert.deepEqual(logs.map(l => l.result), ['synced', 'duplicate'])
  assert.ok(logs[0].dbCalls > 0 && logs[0].dbMs >= 0 && logs[1].dbCalls === 2)
  assert.ok(!JSON.stringify(logs).includes(user))
})
