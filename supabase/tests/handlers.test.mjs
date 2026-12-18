// node --test supabase/tests/*.test.mjs
// Every path of the four Edge Functions, against a pretend project and a pretend Stripe (world.mjs).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCheckoutSession, createPortalSession, entitlementToken, stripeWebhook, exportAccount, deleteAccount } from '../functions/_shared/handlers.js'
import { generateKeyPair } from '../functions/_shared/token.js'
import { verifyEntitlement } from '../../frontend/src/lib/cloud/entitlement.js'
import { makeWorld, signStripe, post } from './world.mjs'

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', G = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const users = { 'tok-a': { id: A, email: 'a@example.test' }, 'tok-b': { id: B, email: 'b@example.test' }, 'tok-guest': { id: G, is_anonymous: true } }
const NOW = 1_800_000_000
const iso = s => new Date(s * 1000).toISOString()
const world = extra => makeWorld({ users, env: extra })
const stripeSub = (id, status, { user = A, customer = 'cus_1', end = NOW + 2_000_000, meta = true } = {}) => ({
  id, status, customer, cancel_at_period_end: false, metadata: meta ? { supabase_user_id: user } : {},
  items: { data: [{ price: { id: 'price_month' }, current_period_end: end }] },
})
const hook = async (w, event, { secret = w.env.STRIPE_WEBHOOK_SECRET, t = NOW, now = NOW } = {}) => {
  w.stripe.nowSec = now
  const body = JSON.stringify(event)
  return stripeWebhook(post('stripe-webhook', { body, headers: { 'stripe-signature': await signStripe(body, secret, t) } }), w.env, w.fetchImpl, now)
}
const subEvent = (id, type, subId) => ({ id, type, data: { object: { id: subId } } })

// ───────────────────────────── checkout ─────────────────────────────

test('checkout: a signed-in user gets a Stripe page for an allowed price', async () => {
  const w = world()
  const res = await createCheckoutSession(post('c', { token: 'tok-a', body: { priceId: 'price_year' } }), w.env, w.fetchImpl, NOW * 1000)
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { url: 'https://checkout.stripe.test/c/1' })
  assert.equal(res.headers.get('access-control-allow-origin'), 'https://app.example')
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.deepEqual(w.table('customers'), [{ user_id: A, stripe_customer_id: 'cus_1' }])
  const p = w.stripe.sessions[0].params
  assert.equal(p.mode, 'subscription')
  assert.equal(p.customer, 'cus_1')
  assert.equal(p.client_reference_id, A)
  assert.equal(p['line_items[0][price]'], 'price_year')
  assert.equal(p['line_items[0][quantity]'], '1')
  assert.equal(p['subscription_data[metadata][supabase_user_id]'], A)
  assert.match(p.success_url, /^https:\/\/app\.example\/#\/settings\?checkout=done$/)
  assert.equal(w.stripe.customers[0].email, 'a@example.test')
})

test('checkout: nobody signed in, a guest, a bad price and a wrong method are all turned away before Stripe', async () => {
  const w = world()
  const none = await createCheckoutSession(post('c', { body: { priceId: 'price_month' } }), w.env, w.fetchImpl)
  assert.equal(none.status, 401)
  const bad = await createCheckoutSession(post('c', { token: 'tok-nobody', body: { priceId: 'price_month' } }), w.env, w.fetchImpl)
  assert.equal(bad.status, 401)
  const guest = await createCheckoutSession(post('c', { token: 'tok-guest', body: { priceId: 'price_month' } }), w.env, w.fetchImpl)
  assert.equal(guest.status, 403)
  assert.deepEqual(await guest.json(), { error: 'account-required' })
  for (const body of [{ priceId: 'price_other' }, { priceId: 42 }, {}, 'not json']) {
    const res = await createCheckoutSession(post('c', { token: 'tok-a', body }), w.env, w.fetchImpl)
    assert.equal(res.status, 400)
  }
  const get = await createCheckoutSession(new Request('https://fn.example/c', { method: 'GET' }), w.env, w.fetchImpl)
  assert.equal(get.status, 405)
  const pre = await createCheckoutSession(new Request('https://fn.example/c', { method: 'OPTIONS' }), w.env, w.fetchImpl)
  assert.equal(pre.status, 204)
  assert.equal(pre.headers.get('access-control-allow-origin'), 'https://app.example')
  assert.equal(w.calls.filter(c => c.url.startsWith('https://api.stripe.com')).length, 0)
})

test('checkout: the same tap twice gives the same page and one customer', async () => {
  const w = world()
  const one = await (await createCheckoutSession(post('c', { token: 'tok-a', body: { priceId: 'price_month' } }), w.env, w.fetchImpl, NOW * 1000)).json()
  const two = await (await createCheckoutSession(post('c', { token: 'tok-a', body: { priceId: 'price_month' } }), w.env, w.fetchImpl, NOW * 1000 + 5000)).json()
  assert.equal(one.url, two.url)
  assert.equal(w.stripe.sessions.length, 1)
  assert.equal(w.stripe.customers.length, 1)
  // An expired Stripe session can be replaced without making a second customer.
  w.stripe.sessions[0].status = 'expired'
  await createCheckoutSession(post('c', { token: 'tok-a', body: { priceId: 'price_month' } }), w.env, w.fetchImpl, NOW * 1000 + 3_600_000)
  assert.equal(w.stripe.sessions.length, 2)
  assert.equal(w.stripe.customers.length, 1)
})

test('checkout serializes plans, and account deletion refuses an open or just completed session', async () => {
  const w = world()
  const start = priceId => createCheckoutSession(post('c', { token: 'tok-a', body: { priceId } }), w.env, w.fetchImpl)
  const remove = () => deleteAccount(post('d', { token: 'tok-a', body: { confirm: 'delete' } }), w.env, w.fetchImpl)
  const responses = await Promise.all([start('price_month'), start('price_year')])
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409])
  assert.equal(w.stripe.sessions.length, 1)
  const first = w.stripe.sessions[0]
  const other = first.metadata.ironvane_price_id === 'price_month' ? 'price_year' : 'price_month'
  assert.deepEqual(await (await start(other)).json(), { error: 'checkout_pending' })
  assert.deepEqual(await (await remove()).json(), { error: 'checkout_pending' })
  first.status = 'complete'
  w.stripe.subscriptions.sub_1 = stripeSub('sub_1', 'active')
  assert.deepEqual(await (await start(other)).json(), { error: 'already-subscribed' })
  assert.deepEqual(await (await remove()).json(), { error: 'subscription_active' })
  assert.deepEqual(w.admin.deleted, [])
})

test('checkout: a canceled Account checkout can switch prices without reopening an expired session', async () => {
  const w = world()
  const start = (priceId, replaceCanceledCheckout = false) => createCheckoutSession(post('c', {
    token: 'tok-a', body: { priceId, returnToBilling: true, replaceCanceledCheckout },
  }), w.env, w.fetchImpl, NOW * 1000)
  assert.equal((await start('price_month')).status, 200)
  assert.equal((await start('price_year')).status, 409)
  assert.equal((await start('price_year', true)).status, 200)
  assert.equal((await start('price_month', true)).status, 200)
  assert.deepEqual(w.stripe.sessions.map(s => s.status), ['expired', 'expired', 'open'])
  assert.deepEqual(await (await start('price_month', true)).json(), { url: w.stripe.sessions[2].url })
})

test('checkout: deletion preparation blocks checkout across requests until deletion completes', async () => {
  const w = world()
  const remove = (confirm, intent) => deleteAccount(post('d', { token: 'tok-a', body: { confirm, subject: A, intent } }), w.env, w.fetchImpl)
  const checkout = token => createCheckoutSession(post('c', { token, body: { priceId: 'price_month' } }), w.env, w.fetchImpl)
  assert.equal((await remove('check')).status, 200)
  assert.deepEqual(w.table('billing_deletion_intents'), [])
  const prior = await (await remove('prepare')).json()
  const current = await (await remove('prepare')).json()
  assert.equal(prior.allowed, true)
  assert.equal(current.allowed, true)
  assert.equal((await remove('abort', prior.intent)).status, 200)
  assert.deepEqual(await (await checkout('tok-a')).json(), { error: 'deletion_pending' })
  assert.equal((await remove('abort', current.intent)).status, 200)
  assert.deepEqual(w.table('billing_deletion_intents'), [])
  assert.equal((await remove('prepare')).status, 200)
  assert.equal((await checkout('tok-b')).status, 200)
  assert.equal((await remove('delete')).status, 200)
  assert.deepEqual(w.table('billing_deletion_intents'), [])
})

test('checkout: someone already subscribed is sent to the portal instead of paying twice', async () => {
  const w = world()
  w.table('subscriptions').push({ id: 'sub_1', user_id: A, status: 'active', current_period_end: iso(NOW + 99) })
  const res = await createCheckoutSession(post('c', { token: 'tok-a', body: { priceId: 'price_month' } }), w.env, w.fetchImpl)
  assert.equal(res.status, 409)
  assert.deepEqual(await res.json(), { error: 'already-subscribed' })
  assert.equal(w.stripe.sessions.length, 0)
  // someone else's subscription does not count
  const other = await createCheckoutSession(post('c', { token: 'tok-b', body: { priceId: 'price_month' } }), w.env, w.fetchImpl)
  assert.equal(other.status, 200)
})

test('checkout checks later Stripe history pages before offering another subscription', async () => {
  const w = world()
  w.table('customers').push({ user_id: A, stripe_customer_id: 'cus_1' })
  for (let i = 0; i < 100; i++) w.stripe.subscriptions['sub_' + i] = stripeSub('sub_' + i, 'canceled')
  w.stripe.subscriptions.sub_active = stripeSub('sub_active', 'active')
  const res = await createCheckoutSession(post('c', { token: 'tok-a', body: { priceId: 'price_month' } }), w.env, w.fetchImpl)
  assert.equal(res.status, 409)
  assert.deepEqual(await res.json(), { error: 'already-subscribed' })
  assert.equal(w.stripe.sessions.length, 0)
})

test('no response ever carries a secret', async () => {
  const w = world()
  const texts = []
  for (const res of [
    await createCheckoutSession(post('c', { token: 'tok-a', body: { priceId: 'price_month' } }), w.env, w.fetchImpl),
    await createCheckoutSession(post('c', { token: 'tok-guest', body: { priceId: 'price_month' } }), w.env, w.fetchImpl),
    await createPortalSession(post('p', { token: 'tok-a' }), w.env, w.fetchImpl),
  ]) texts.push(await res.text(), JSON.stringify([...res.headers]))
  for (const t of texts) for (const secret of [w.env.SUPABASE_SECRET_KEY, w.env.STRIPE_SECRET_KEY, w.env.STRIPE_WEBHOOK_SECRET]) assert.ok(!t.includes(secret))
})

// ───────────────────────────── portal ─────────────────────────────

test('portal: opens for the caller\'s own customer only', async () => {
  const w = world()
  w.table('customers').push({ user_id: A, stripe_customer_id: 'cus_A' }, { user_id: B, stripe_customer_id: 'cus_B' })
  const res = await createPortalSession(post('p', { token: 'tok-b' }), w.env, w.fetchImpl)
  assert.equal(res.status, 200)
  assert.equal(w.stripe.portals[0].params.customer, 'cus_B')
  assert.equal(w.stripe.portals[0].params.return_url, 'https://app.example/#/settings')
  assert.equal((await createPortalSession(post('p', {}), w.env, w.fetchImpl)).status, 401)
  const guest = await createPortalSession(post('p', { token: 'tok-guest' }), w.env, w.fetchImpl)
  assert.equal(guest.status, 404)
})

// ───────────────────────────── entitlement token ─────────────────────────────

test('billing view returns configured prices, the caller’s subscription and a verified entitlement', async () => {
  const { privateJwk, publicJwk } = await generateKeyPair()
  const w = world({ ENTITLEMENT_SIGNING_JWK: JSON.stringify(privateJwk) })
  w.stripe.prices.price_month = { id: 'price_month', active: true, recurring: { interval: 'month', interval_count: 1 }, currency: 'usd', unit_amount: 500, billing_scheme: 'per_unit' }
  w.stripe.prices.price_year = { ...w.stripe.prices.price_month, id: 'price_year', active: false }
  w.table('subscriptions').push(
    { id: 'sub_a', user_id: A, status: 'past_due', current_period_end: iso(NOW + 1), cancel_at_period_end: false },
    { id: 'sub_b', user_id: B, status: 'active' },
  )
  w.table('customers').push({ user_id: A, stripe_customer_id: 'cus_a' })
  w.table('entitlements').push({ user_id: A, feature: 'pro', expires_at: iso(NOW + 1) })
  const response = await entitlementToken(post('t', { token: 'tok-a', body: { billing: true } }), w.env, w.fetchImpl, NOW)
  assert.equal(response.status, 200)
  const data = await response.json()
  assert.deepEqual(data.billing.plans, [{ id: 'price_month', amount: 500, currency: 'usd', interval: 'month', count: 1 }])
  assert.deepEqual(data.billing.subscriptions.map(s => s.status), ['past_due'])
  assert.equal(data.billing.hasCustomer, true)
  assert.deepEqual((await verifyEntitlement(data.token, publicJwk)).features, ['pro'])
  w.stripe.down = true
  const failed = await (await entitlementToken(post('t', { token: 'tok-a', body: { billing: true } }), w.env, w.fetchImpl, NOW)).json()
  assert.deepEqual(failed.billing.plans, [])
  assert.equal(failed.billing.pricingUnavailable, true)
  assert.equal(failed.billing.hasCustomer, true)
})

test('billing checkout and portal return to the account subscription panel', async () => {
  const w = world()
  const checkout = await createCheckoutSession(post('c', { token: 'tok-a', body: { priceId: 'price_month', returnToBilling: true } }), w.env, w.fetchImpl, NOW)
  assert.equal(checkout.status, 200)
  assert.equal(w.stripe.sessions[0].params.success_url, 'https://app.example/#/account?billing=done')
  assert.equal(w.stripe.sessions[0].params.cancel_url, 'https://app.example/#/account?billing=cancelled')
  const portal = await createPortalSession(post('p', { token: 'tok-a', body: { returnToBilling: true } }), w.env, w.fetchImpl)
  assert.equal(portal.status, 200)
  assert.equal(w.stripe.portals[0].params.return_url, 'https://app.example/#/account?billing=portal')
  w.table('subscriptions').push({ id: 'sub_a', user_id: A, status: 'active', cancel_at_period_end: false })
  w.stripe.subscriptions.sub_a = stripeSub('sub_a', 'active')
  const cancel = await createPortalSession(post('p', { token: 'tok-a', body: { action: 'subscription_cancel', subscription: 'sub_other' } }), w.env, w.fetchImpl)
  assert.equal(cancel.status, 200)
  assert.equal(w.stripe.portals[1].params['flow_data[subscription_cancel][subscription]'], 'sub_a')
  w.stripe.subscriptions.sub_a.cancel_at = NOW + 2_000_000
  const repeat = await createPortalSession(post('p', { token: 'tok-a', body: { action: 'subscription_cancel' } }), w.env, w.fetchImpl)
  assert.deepEqual(await repeat.json(), { error: 'cancellation_synced' })
  assert.equal(w.table('subscriptions')[0].cancel_at_period_end, true)
  assert.equal(w.table('subscriptions')[0].cancel_at, iso(NOW + 2_000_000))
  const update = await createPortalSession(post('p', { token: 'tok-a', body: { action: 'payment_method_update' } }), w.env, w.fetchImpl)
  assert.equal(update.status, 200)
  assert.equal(w.stripe.portals[2].params['flow_data[type]'], 'payment_method_update')
})

test('invoice recovery links only the caller’s open Stripe invoice', async () => {
  const w = world()
  w.table('customers').push({ user_id: A, stripe_customer_id: 'cus_1' })
  w.table('subscriptions').push({ id: 'sub_a', user_id: A, status: 'past_due' })
  const invoice = { id: 'in_open', customer: 'cus_1', status: 'open', amount_remaining: 500, hosted_invoice_url: 'https://invoice.stripe.com/i/test' }
  w.stripe.subscriptions.sub_a = { ...stripeSub('sub_a', 'past_due'), latest_invoice: 'in_newer_draft' }
  w.stripe.openInvoices.sub_a = [invoice]
  const pay = () => createPortalSession(post('p', { token: 'tok-a', body: { action: 'pay_open_invoice' } }), w.env, w.fetchImpl)
  assert.deepEqual(await (await pay()).json(), { url: invoice.hosted_invoice_url })
  invoice.customer = 'cus_2'
  assert.equal((await pay()).status, 409)
  invoice.customer = 'cus_1'
  invoice.status = 'paid'
  assert.equal((await pay()).status, 409)
})

test('entitlement token: signs what is live for the caller, and only the caller', async () => {
  const { privateJwk, publicJwk } = await generateKeyPair()
  const w = world({ ENTITLEMENT_SIGNING_JWK: JSON.stringify(privateJwk) })
  w.table('entitlements').push(
    { user_id: A, feature: 'pro', source: 'stripe', expires_at: iso(NOW + 500) },
    { user_id: A, feature: 'old', source: 'promo', expires_at: iso(NOW - 500) },
    { user_id: B, feature: 'demos', source: 'promo', expires_at: null },
  )
  const res = await entitlementToken(post('t', { token: 'tok-a' }), w.env, w.fetchImpl, NOW)
  assert.equal(res.status, 200)
  const out = await res.json()
  assert.deepEqual(out.features, ['pro'])
  const claims = await verifyEntitlement(out.token, publicJwk)
  assert.equal(claims.sub, A)
  assert.deepEqual(claims.features, ['pro'])
  assert.equal(claims.exp, out.exp)
  assert.ok(!JSON.stringify(out).includes(privateJwk.d))
  const guest = await (await entitlementToken(post('t', { token: 'tok-guest' }), w.env, w.fetchImpl, NOW)).json()
  assert.deepEqual(guest.features, [])
  assert.equal((await entitlementToken(post('t', {}), w.env, w.fetchImpl, NOW)).status, 401)
})

test('billing snapshot orders subscriptions by verified access, not an unpaid period', async () => {
  const { privateJwk } = await generateKeyPair()
  const w = world({ ENTITLEMENT_SIGNING_JWK: JSON.stringify(privateJwk) })
  w.table('subscriptions').push(
    { user_id: A, status: 'past_due', current_period_end: iso(NOW + 7200), paid_through: iso(NOW + 60) },
    { user_id: A, status: 'active', current_period_end: iso(NOW + 3600) },
  )
  const result = await entitlementToken(post('t', { token: 'tok-a', body: { billing: true } }), w.env, w.fetchImpl, NOW)
  assert.deepEqual((await result.json()).billing.subscriptions.map(s => s.status), ['active', 'past_due'])
})

// ───────────────────────────── webhook ─────────────────────────────

test('webhook: an unsigned, wrongly signed or stale request is refused and touches nothing', async () => {
  const w = world()
  const event = subEvent('evt_1', 'customer.subscription.updated', 'sub_1')
  assert.equal((await stripeWebhook(post('w', { body: event }), w.env, w.fetchImpl, NOW)).status, 400)
  assert.equal((await hook(w, event, { secret: 'whsec_wrong' })).status, 400)
  assert.equal((await hook(w, event, { t: NOW - 10_000 })).status, 400)
  assert.equal((await stripeWebhook(new Request('https://fn.example/w'), w.env, w.fetchImpl, NOW)).status, 405)
  assert.equal(w.calls.length, 0)
  assert.deepEqual(w.table('webhook_events'), [])
})

test('webhook: a new subscription makes the account Pro', async () => {
  const w = world()
  w.stripe.subscriptions.sub_1 = stripeSub('sub_1', 'active')
  const res = await hook(w, subEvent('evt_1', 'customer.subscription.created', 'sub_1'))
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { received: true, outcome: 'synced' })
  assert.deepEqual(w.table('customers'), [{ user_id: A, stripe_customer_id: 'cus_1' }])
  assert.equal(w.table('subscriptions')[0].status, 'active')
  assert.equal(w.table('subscriptions')[0].price_id, 'price_month')
  assert.deepEqual(w.table('entitlements'), [{ user_id: A, feature: 'pro', source: 'stripe', expires_at: iso(NOW + 2_000_000) }])
  assert.equal(w.table('webhook_events')[0].processed_at, iso(NOW))
})

test('webhook: the same event twice is acted on once', async () => {
  const w = world()
  w.stripe.subscriptions.sub_1 = stripeSub('sub_1', 'active')
  await hook(w, subEvent('evt_1', 'customer.subscription.created', 'sub_1'))
  const before = w.calls.length
  const again = await hook(w, subEvent('evt_1', 'customer.subscription.created', 'sub_1'))
  assert.deepEqual(await again.json(), { received: true, duplicate: true })
  assert.equal(w.calls.slice(before).filter(c => c.url.startsWith('https://api.stripe.com')).length, 0)
  assert.equal(w.table('webhook_events').length, 1)
  assert.equal(w.table('entitlements').length, 1)
})

test('webhook: events out of order still end where Stripe is now', async () => {
  const w = world()
  // Stripe already says cancelled; the "updated" and "created" events arrive late, after "deleted".
  w.stripe.subscriptions.sub_1 = stripeSub('sub_1', 'canceled', { end: NOW - 10 })
  await hook(w, subEvent('evt_3', 'customer.subscription.deleted', 'sub_1'))
  await hook(w, subEvent('evt_2', 'customer.subscription.updated', 'sub_1'))
  await hook(w, subEvent('evt_1', 'customer.subscription.created', 'sub_1'))
  assert.equal(w.table('subscriptions').length, 1)
  assert.equal(w.table('subscriptions')[0].status, 'canceled')
  assert.deepEqual(w.table('entitlements'), [])
})

test('webhook: cancelling takes Pro away, and only the Stripe-granted part', async () => {
  const w = world()
  w.table('entitlements').push({ user_id: A, feature: 'demos', source: 'promo', expires_at: null })
  w.stripe.subscriptions.sub_1 = stripeSub('sub_1', 'active')
  await hook(w, subEvent('evt_1', 'customer.subscription.created', 'sub_1'))
  assert.equal(w.table('entitlements').length, 2)
  w.stripe.subscriptions.sub_1 = stripeSub('sub_1', 'canceled', { end: NOW - 1 })
  await hook(w, subEvent('evt_2', 'customer.subscription.deleted', 'sub_1'))
  assert.deepEqual(w.table('entitlements'), [{ user_id: A, feature: 'demos', source: 'promo', expires_at: null }])
})

test('webhook: a failed payment keeps Pro until the paid period ends, then not', async () => {
  const w = world()
  const paidLine = end => ({ parent: { type: 'subscription_item_details', subscription_item_details: { proration: false } }, period: { end } })
  w.stripe.subscriptions.sub_1 = stripeSub('sub_1', 'past_due', { end: NOW + 2_000_000 })
  w.stripe.paidInvoices.sub_1 = [{
    id: 'in_paid', lines: { data: [
      paidLine(NOW + 3600),
      { type: 'subscription', proration: true, period: { end: NOW + 2_000_000 } },
      { type: 'invoiceitem', proration: false, period: { end: NOW + 2_000_000 } },
    ] },
  }]
  await hook(w, { id: 'evt_1', type: 'invoice.payment_failed', data: { object: { id: 'in_1', subscription: 'sub_1' } } })
  assert.equal(w.table('entitlements')[0].expires_at, iso(NOW + 3600))
  // Stripe still reports the newer, unpaid period. The paid period has expired.
  const later = NOW + 3601
  // the newer invoice shape names the subscription under parent
  await hook(w, { id: 'evt_2', type: 'invoice.payment_failed', data: { object: { id: 'in_2', parent: { subscription_details: { subscription: 'sub_1' } } } } }, { now: later, t: later })
  assert.equal(w.table('entitlements').length, 0)
  assert.equal(w.table('subscriptions')[0].current_period_end, iso(NOW + 2_000_000))
  assert.equal(w.table('subscriptions')[0].paid_through, iso(NOW + 3600))
})

test('webhook: a finished checkout links the customer and grants Pro', async () => {
  const w = world()
  w.stripe.subscriptions.sub_9 = stripeSub('sub_9', 'trialing', { user: B, customer: 'cus_77' })
  const res = await hook(w, { id: 'evt_c', type: 'checkout.session.completed', data: { object: { id: 'cs_1', client_reference_id: B, customer: 'cus_77', subscription: 'sub_9' } } })
  assert.equal(res.status, 200)
  assert.deepEqual(w.table('customers'), [{ user_id: B, stripe_customer_id: 'cus_77' }])
  assert.equal(w.table('entitlements')[0].user_id, B)
})

test('webhook: a subscription without the user in its metadata is found through its customer', async () => {
  const w = world()
  w.table('customers').push({ user_id: A, stripe_customer_id: 'cus_1' })
  w.stripe.subscriptions.sub_1 = stripeSub('sub_1', 'active', { meta: false })
  await hook(w, subEvent('evt_1', 'customer.subscription.updated', 'sub_1'))
  assert.equal(w.table('entitlements')[0].user_id, A)
})

test('webhook: a subscription that belongs to nobody here is noted and granted to nobody', async () => {
  const w = world()
  w.stripe.subscriptions.sub_x = stripeSub('sub_x', 'active', { meta: false, customer: 'cus_unknown' })
  const res = await hook(w, subEvent('evt_1', 'customer.subscription.created', 'sub_x'))
  assert.deepEqual(await res.json(), { received: true, outcome: 'orphan' })
  assert.deepEqual(w.table('entitlements'), [])
  assert.deepEqual(w.table('subscriptions'), [])
})

test('webhook: an event it has no use for is acknowledged and changes nothing', async () => {
  const w = world()
  const res = await hook(w, { id: 'evt_1', type: 'charge.refunded', data: { object: { id: 'ch_1' } } })
  assert.deepEqual(await res.json(), { received: true, outcome: 'ignored' })
  assert.equal(w.calls.filter(c => c.url.startsWith('https://api.stripe.com')).length, 0)
  assert.equal(w.table('webhook_events').length, 1)
})

test('webhook: when Stripe cannot be reached the event stays open and the retry finishes it', async () => {
  const w = world()
  w.stripe.subscriptions.sub_1 = stripeSub('sub_1', 'active')
  w.stripe.down = true
  await assert.rejects(hook(w, subEvent('evt_1', 'customer.subscription.created', 'sub_1')))
  assert.equal(w.table('webhook_events')[0].processed_at, null)
  assert.deepEqual(w.table('entitlements'), [])
  w.stripe.down = false
  const retry = await hook(w, subEvent('evt_1', 'customer.subscription.created', 'sub_1'))
  assert.deepEqual(await retry.json(), { received: true, outcome: 'synced' })
  assert.equal(w.table('entitlements').length, 1)
  assert.equal(w.table('webhook_events').length, 1)
})

test('webhook: two subscriptions, one cancelled: still Pro', async () => {
  const w = world()
  w.stripe.subscriptions.sub_1 = stripeSub('sub_1', 'active', { end: NOW + 100 })
  w.stripe.subscriptions.sub_2 = stripeSub('sub_2', 'active', { end: NOW + 900 })
  await hook(w, subEvent('evt_1', 'customer.subscription.created', 'sub_1'))
  await hook(w, subEvent('evt_2', 'customer.subscription.created', 'sub_2'))
  w.stripe.subscriptions.sub_2 = stripeSub('sub_2', 'canceled', { end: NOW - 1 })
  await hook(w, subEvent('evt_3', 'customer.subscription.deleted', 'sub_2'))
  assert.deepEqual(w.table('entitlements'), [{ user_id: A, feature: 'pro', source: 'stripe', expires_at: iso(NOW + 100) }])
})

test('nothing in any path talks to a host other than the project and Stripe', async () => {
  const w = world()
  w.stripe.subscriptions.sub_1 = stripeSub('sub_1', 'active')
  await createCheckoutSession(post('c', { token: 'tok-a', body: { priceId: 'price_month' } }), w.env, w.fetchImpl)
  await hook(w, subEvent('evt_1', 'customer.subscription.created', 'sub_1'))
  const hosts = new Set(w.calls.map(c => new URL(c.url).origin))
  assert.deepEqual([...hosts].sort(), ['https://api.stripe.com', 'https://proj.example'])
})

// ───────────────────────────── the account: take it with you, or take it away ─────────────────────────────

test('export: a signed-in user gets their own rows and nobody else\'s', async () => {
  const w = world()
  w.table('profiles').push({ id: A, display_name: 'Sam', experience: 'beginner', node_uid: 'n-1', created_at: iso(NOW), updated_at: iso(NOW) }, { id: B, display_name: 'Other', experience: null, node_uid: null })
  w.table('subscriptions').push({ id: 'sub_a', user_id: A, status: 'active', price_id: 'price_month', current_period_end: iso(NOW + 100), cancel_at_period_end: false, source: 'stripe' }, { id: 'sub_b', user_id: B, status: 'active' })
  w.table('entitlements').push({ user_id: A, feature: 'pro', source: 'stripe', expires_at: null }, { user_id: B, feature: 'pro', source: 'promo', expires_at: null })
  w.table('customers').push({ user_id: A, stripe_customer_id: 'cus_secretish' })
  const res = await exportAccount(post('export-account', { token: 'tok-a' }), w.env, w.fetchImpl, NOW)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  const out = await res.json()
  assert.equal(out.exported_at, iso(NOW))
  assert.deepEqual(out.account, { id: A, email: 'a@example.test' })
  assert.equal(out.profile.display_name, 'Sam')
  assert.deepEqual(out.subscriptions.map(x => x.id), ['sub_a'])
  assert.deepEqual(out.entitlements.map(x => x.feature), ['pro'])
  const text = JSON.stringify(out)
  assert.ok(!text.includes(B) && !text.includes('Other'))
  // the payment provider's own id for the customer is not the person's data to carry around
  assert.ok(!text.includes('cus_secretish'))
  assert.ok(!text.includes(w.env.SUPABASE_SECRET_KEY))
})

test('export and delete: nobody signed in is refused, and only POST is answered', async () => {
  const w = world()
  for (const fn of [exportAccount, deleteAccount]) {
    assert.equal((await fn(post('x', { body: { confirm: 'delete' } }), w.env, w.fetchImpl, NOW)).status, 401)
    assert.equal((await fn(post('x', { token: 'nope', body: { confirm: 'delete' } }), w.env, w.fetchImpl, NOW)).status, 401)
    assert.equal((await fn(new Request('https://fn.example/x', { method: 'GET', headers: { authorization: 'Bearer tok-a' } }), w.env, w.fetchImpl, NOW)).status, 405)
    const pre = await fn(new Request('https://fn.example/x', { method: 'OPTIONS' }), w.env, w.fetchImpl, NOW)
    assert.equal(pre.status, 204)
    assert.equal(pre.headers.get('access-control-allow-origin'), 'https://app.example')
  }
  assert.deepEqual(w.admin.deleted, [])
})

test('delete: needs the word, then removes the account and everything that hangs off it', async () => {
  const w = world()
  w.table('profiles').push({ id: A, display_name: 'Sam' }, { id: B, display_name: 'Other' })
  w.table('entitlements').push({ user_id: A, feature: 'pro', source: 'promo', expires_at: null }, { user_id: B, feature: 'pro', source: 'promo', expires_at: null })
  for (const body of [undefined, {}, { confirm: true }, { confirm: 'DELETE' }, { confirm: 'yes' }]) {
    const no = await deleteAccount(post('delete-account', { token: 'tok-a', body }), w.env, w.fetchImpl, NOW)
    assert.equal(no.status, 400)
    assert.deepEqual(await no.json(), { error: 'confirm' })
  }
  assert.deepEqual(w.admin.deleted, [])
  const res = await deleteAccount(post('delete-account', { token: 'tok-a', body: { confirm: 'delete' } }), w.env, w.fetchImpl, NOW)
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { deleted: true })
  assert.deepEqual(w.admin.deleted, [A])
  assert.deepEqual(w.table('profiles').map(r => r.id), [B])
  assert.deepEqual(w.table('entitlements').map(r => r.user_id), [B])
  // the token no longer names anyone
  assert.equal((await exportAccount(post('export-account', { token: 'tok-a' }), w.env, w.fetchImpl, NOW)).status, 401)
})

test('delete: only ever the caller, whatever the body says', async () => {
  const w = world()
  const res = await deleteAccount(post('delete-account', { token: 'tok-a', body: { confirm: 'delete', id: B, user_id: B } }), w.env, w.fetchImpl, NOW)
  assert.equal(res.status, 200)
  assert.deepEqual(w.admin.deleted, [A])
})

test('delete preflight: authenticates and checks the subscription without deleting the account', async () => {
  const w = world()
  const check = token => deleteAccount(post('delete-account', { token, body: { confirm: 'check' } }), w.env, w.fetchImpl, NOW)
  assert.equal((await check()).status, 401)

  w.table('subscriptions').push({ id: 'sub_1', user_id: A, status: 'active', source: 'stripe' })
  const refused = await check('tok-a')
  assert.equal(refused.status, 409)
  assert.deepEqual(await refused.json(), { error: 'subscription_active' })

  w.table('subscriptions')[0].status = 'canceled'
  const allowed = await check('tok-a')
  assert.equal(allowed.status, 200)
  assert.deepEqual(await allowed.json(), { allowed: true })
  assert.deepEqual(w.admin.deleted, [])
})

test('delete: an expected subject must match the verified caller before either mode proceeds', async () => {
  const w = world()
  const requests = []
  const fetchImpl = (url, ...args) => {
    requests.push(new URL(url).pathname)
    return w.fetchImpl(url, ...args)
  }
  const request = (confirm, subject) => deleteAccount(post('delete-account', { token: 'tok-a', body: { confirm, subject } }), w.env, fetchImpl)
  for (const confirm of ['check', 'delete']) {
    for (const subject of [B, null, { id: A }]) {
      const refused = await request(confirm, subject)
      assert.equal(refused.status, 403)
      assert.deepEqual(await refused.json(), { error: 'subject_mismatch' })
    }
  }
  assert.deepEqual(requests, Array(6).fill('/auth/v1/user'))
  assert.deepEqual(w.admin.deleted, [])
  assert.deepEqual(await (await request('check', A)).json(), { allowed: true })
  assert.deepEqual(await (await request('delete', A)).json(), { deleted: true })
  assert.deepEqual(w.admin.deleted, [A])
})

test('delete: refused while a subscription is still being paid for, so nobody is billed for an account that is gone', async () => {
  const w = world()
  for (const status of ['active', 'trialing', 'past_due']) {
    w.table('subscriptions').length = 0
    w.table('subscriptions').push({ id: 'sub_1', user_id: A, status, source: 'stripe' })
    const res = await deleteAccount(post('delete-account', { token: 'tok-a', body: { confirm: 'delete' } }), w.env, w.fetchImpl, NOW)
    assert.equal(res.status, 409, status)
    assert.deepEqual(await res.json(), { error: 'subscription_active' })
  }
  assert.deepEqual(w.admin.deleted, [])
  // one that has ended, or someone else's, does not stand in the way
  w.table('subscriptions').length = 0
  w.table('subscriptions').push({ id: 'sub_old', user_id: A, status: 'canceled', source: 'stripe' }, { id: 'sub_b', user_id: B, status: 'active', source: 'stripe' })
  assert.equal((await deleteAccount(post('delete-account', { token: 'tok-a', body: { confirm: 'delete' } }), w.env, w.fetchImpl, NOW)).status, 200)
})

test('delete: says so when the account could not be removed, and removes nothing by halves', async () => {
  const w = world()
  w.table('profiles').push({ id: A, display_name: 'Sam' })
  w.admin.down = true
  const res = await deleteAccount(post('delete-account', { token: 'tok-a', body: { confirm: 'delete' } }), w.env, w.fetchImpl, NOW)
  assert.equal(res.status, 502)
  assert.deepEqual(await res.json(), { error: 'upstream' })
  assert.equal(w.table('profiles').length, 1)
})

test('provider outages are retryable, expired sessions require sign-in and guests cannot open billing', async () => {
  const w = world()
  const call = (token, send) => createPortalSession(post('p', { token }), w.env, send)
  for (const send of [async () => new Response('', { status: 503 }), async () => new Response('', { status: 429 }),
    async () => new Response('invalid'), async () => { throw new Error('offline') }]) {
    const res = await call('tok-a', send)
    assert.equal(res.status, 503)
    assert.deepEqual(await res.json(), { error: 'auth_unavailable' })
  }
  assert.equal((await call('expired', w.fetchImpl)).status, 401)
  assert.equal((await call('tok-guest', w.fetchImpl)).status, 404)
  assert.ok(w.calls.every(c => c.url.endsWith('/auth/v1/user')))
})

test('delayed Checkout resolves from Stripe, including failures and stale events', async () => {
  const w = world()
  const sub = w.stripe.subscriptions.sub_1 = { ...stripeSub('sub_1', 'active'), latest_invoice: { status: 'open', amount_remaining: 500 } }
  const checkout = (id, type) => hook(w, { id, type: 'checkout.session.' + type, data: { object: { subscription: sub.id, customer: sub.customer } } })
  await checkout('evt_wait', 'completed')
  assert.equal(w.table('entitlements').length, 0)
  assert.equal(w.table('subscriptions')[0].payment_pending, true)
  sub.latest_invoice.status = 'paid'
  await checkout('evt_settle', 'async_payment_succeeded')
  assert.equal(w.table('entitlements').length, 1)
  assert.equal(w.table('subscriptions')[0].payment_pending, false)
  await checkout('evt_old', 'async_payment_failed')
  assert.equal(w.table('entitlements').length, 1)
  sub.latest_invoice = { status: 'void' }
  await checkout('evt_fail', 'async_payment_failed')
  assert.equal(w.table('entitlements').length, 0)
})

test('overlapping Stripe deliveries finish on their first request and read the latest paid state', { timeout: 10_000 }, async () => {
  const w = world()
  const sub = w.stripe.subscriptions.sub_1 = stripeSub('sub_1', 'active')
  w.table('customers').push({ user_id: A, stripe_customer_id: sub.customer })
  const link = { customer: sub.customer, subscription: sub.id }
  const events = [
    { id: 'evt_sub', type: 'customer.subscription.created', data: { object: structuredClone(sub) } },
    { id: 'evt_invoice', type: 'invoice.paid', data: { object: link } },
    { id: 'evt_checkout', type: 'checkout.session.completed', data: { object: link } },
  ]
  // Hold the first Stripe read until both other handlers have actually lost a lease race.
  const provider = w.fetchImpl
  let collisions = 0, release
  const blocked = new Promise(resolve => { release = resolve })
  w.fetchImpl = async (url, init) => {
    if (String(url).includes('/v1/subscriptions/sub_1')) await blocked
    const res = await provider(url, init)
    if (String(url).endsWith('/billing_operations') && init.method === 'POST' && res.status === 409) {
      if (++collisions === 2) {
        sub.cancel_at_period_end = true
        release()
      }
    }
    return res
  }
  const results = await Promise.all(events.map(e => hook(w, e)))
  assert.ok(collisions >= 2)
  assert.deepEqual(results.map(r => r.status), [200, 200, 200])
  assert.equal(w.table('webhook_events').filter(e => e.processed_at).length, 3)
  assert.equal(w.table('subscriptions').length, 1)
  assert.equal(w.table('subscriptions')[0].cancel_at_period_end, true)
  assert.equal(w.table('entitlements').length, 1)
  assert.equal(w.table('billing_operations').length, 0)
  assert.equal((await (await hook(w, events[2])).json()).duplicate, true)
})

test('a webhook can claim a lease that expires after its first conflict', async () => {
  const w = world()
  w.stripe.subscriptions.sub_1 = stripeSub('sub_1', 'active')
  w.table('billing_operations').push({ user_id: A, operation_id: 'busy', expires_at: iso(Date.now() / 1000 + 60) })
  const provider = w.fetchImpl
  let conflicts = 0
  w.fetchImpl = async (url, init) => {
    const res = await provider(url, init)
    if (String(url).endsWith('/billing_operations') && init.method === 'POST' && res.status === 409) {
      conflicts++
      w.table('billing_operations')[0].expires_at = iso(0)
    }
    return res
  }
  const res = await hook(w, subEvent('evt_expiring', 'customer.subscription.updated', 'sub_1'))
  assert.equal(res.status, 200)
  assert.equal(conflicts, 1)
  assert.equal(w.table('billing_operations').length, 0)
  assert.equal(w.table('entitlements').length, 1)
})

test('a late insert after the webhook deadline cannot leave a long-lived lock', { timeout: 10_000 }, async t => {
  const w = world()
  w.stripe.subscriptions.sub_1 = stripeSub('sub_1', 'active')
  const event = subEvent('evt_stalled', 'customer.subscription.updated', 'sub_1')
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  t.mock.method(AbortSignal, 'timeout', ms => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(), ms)
    return controller.signal
  })
  const pending = Promise.withResolvers()
  const provider = w.fetchImpl
  w.fetchImpl = async (url, init) => {
    if (String(url).endsWith('/billing_operations') && init.method === 'POST') {
      pending.resolve({ signal: init.signal, commit: () => provider(url, { ...init, signal: undefined }) })
      return new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true }))
    }
    return provider(url, init)
  }
  const delivery = hook(w, event)
  const { signal, commit } = await pending.promise
  t.mock.timers.tick(4499)
  assert.equal(signal.aborted, false)
  t.mock.timers.tick(1)
  assert.equal(signal.aborted, true)
  const busy = await delivery
  assert.equal(busy.status, 503)
  assert.deepEqual(await busy.json(), { error: 'billing_in_progress' })
  assert.equal(w.table('webhook_events')[0].processed_at, null)
  assert.equal(w.table('subscriptions').length, 0)
  assert.equal(w.table('billing_operations').length, 0)
  // The server accepts the abandoned write only after cleanup has returned.
  await commit()
  assert.ok(Date.parse(w.table('billing_operations')[0].expires_at) <= Date.now())
  t.mock.timers.tick(1)
  w.fetchImpl = provider
  assert.equal((await hook(w, event)).status, 200)
  assert.equal(w.table('entitlements').length, 1)
})

test('lost lock replies release only this attempt and preserve the transport error', async () => {
  for (const method of ['POST', 'PATCH']) {
    const w = world()
    w.stripe.subscriptions.sub_1 = stripeSub('sub_1', 'active')
    const provider = w.fetchImpl
    w.fetchImpl = async (url, init) => {
      const res = await provider(url, init)
      if (String(url).includes('/billing_operations') && init.method === method) throw new Error('lost reply')
      return res
    }
    await assert.rejects(hook(w, subEvent('evt_lost', 'customer.subscription.updated', 'sub_1')), /lost reply/)
    assert.equal(w.table('billing_operations').length, 0)
    assert.equal(w.table('webhook_events')[0].processed_at, null)
    assert.equal(w.table('entitlements').length, 0)
  }
})

test('a webhook cannot confirm or release a replacement lease', async () => {
  const w = world()
  w.stripe.subscriptions.sub_1 = stripeSub('sub_1', 'active')
  const provider = w.fetchImpl
  const other = { user_id: A, operation_id: 'next-owner', expires_at: iso(Date.now() / 1000 + 60) }
  w.fetchImpl = async (url, init) => {
    if (String(url).includes('/billing_operations') && init.method === 'PATCH') {
      const [reservation] = w.table('billing_operations')
      assert.ok(reservation, 'the POST acquired a reservation before confirmation')
      assert.equal(reservation.user_id, A)
      assert.equal(new URL(url).searchParams.get('operation_id'), 'eq.' + reservation.operation_id)
      assert.notEqual(reservation.operation_id, other.operation_id)
      w.table('billing_operations')[0] = { ...other }
    }
    return provider(url, init)
  }
  const res = await hook(w, subEvent('evt_replaced', 'customer.subscription.updated', 'sub_1'))
  assert.equal(res.status, 503)
  assert.deepEqual(w.table('billing_operations'), [other])
  assert.equal(w.table('webhook_events')[0].processed_at, null)
  assert.equal(w.table('subscriptions').length, 0)
})

test('a persistent lock remains retryable and cannot apply a stale snapshot', async () => {
  const w = world()
  w.stripe.subscriptions.sub_1 = stripeSub('sub_1', 'active')
  w.table('billing_operations').push({ user_id: A, operation_id: 'busy', expires_at: iso(Date.now() / 1000 + 60) })
  const event = subEvent('evt_busy', 'customer.subscription.updated', 'sub_1')
  const busy = await hook(w, event)
  assert.equal(busy.status, 503)
  assert.deepEqual(await busy.json(), { error: 'billing_in_progress' })
  assert.equal(w.table('billing_operations')[0].operation_id, 'busy')
  assert.equal(w.table('webhook_events').length, 1)
  assert.equal(w.table('webhook_events')[0].processed_at, null)
  assert.deepEqual(w.table('subscriptions'), [])
  w.table('billing_operations').pop()
  w.stripe.subscriptions.sub_1.status = 'canceled'
  assert.equal((await hook(w, event)).status, 200)
  assert.equal(w.table('subscriptions')[0].status, 'canceled')
  assert.deepEqual(w.table('entitlements'), [])
})

test('identity conflicts stay open for review and unrelated products never grant Pro', async () => {
  const w = world()
  const sub = w.stripe.subscriptions.sub_1 = stripeSub('sub_1', 'active')
  w.table('customers').push({ user_id: B, stripe_customer_id: sub.customer })
  const event = subEvent('evt_owner', 'customer.subscription.updated', sub.id)
  assert.equal((await hook(w, event)).status, 503)
  assert.equal(w.table('webhook_events')[0].processed_at, null)
  assert.deepEqual(w.table('customers').map(c => c.user_id), [B])
  assert.equal(w.table('entitlements').length, 0)
  sub.metadata.supabase_user_id = B
  sub.items.data[0].price.id = 'price_unrelated'
  assert.equal((await hook(w, event)).status, 200)
  assert.equal(w.table('subscriptions').length, 0)
  assert.equal(w.table('entitlements').length, 0)
})

test('billing refresh repairs missed events only for the verified customer and caps offline expiry', async () => {
  const { privateJwk, publicJwk } = await generateKeyPair()
  const w = world({ ENTITLEMENT_SIGNING_JWK: JSON.stringify(privateJwk) })
  w.stripe.nowSec = NOW
  w.table('customers').push({ user_id: A, stripe_customer_id: 'cus_1' })
  w.stripe.subscriptions.sub_1 = stripeSub('sub_1', 'active', { end: NOW + 120 })
  w.stripe.subscriptions.sub_2 = stripeSub('sub_2', 'active', { user: B, customer: 'cus_2' })
  const refresh = () => entitlementToken(post('t', { token: 'tok-a', body: { billing: true, reconcile: true, customer: 'cus_2' } }), w.env, w.fetchImpl, NOW)
  const data = await (await refresh()).json()
  assert.deepEqual(data.features, ['pro'])
  assert.equal(data.exp, NOW + 120)
  assert.equal((await verifyEntitlement(data.token, publicJwk)).exp, data.exp)
  assert.deepEqual(w.table('subscriptions').map(s => s.id), ['sub_1'])
  assert.equal(data.billing.reconciliation, 'synced')
  assert.equal(data.billing.subscriptions[0].price_id, 'price_month')
  w.stripe.subscriptions.sub_1.status = 'canceled'
  assert.deepEqual((await (await refresh()).json()).features, [])
  w.stripe.down = true
  const failed = await refresh()
  assert.equal(failed.status, 503)
  assert.deepEqual(await failed.json(), { error: 'billing_unavailable' })
})

test('a stale plan-change shortcut cannot start a single-price Portal update or block cancellation', async () => {
  const w = world({ STRIPE_PRICE_IDS: 'price_month, price_month' })
  w.table('customers').push({ user_id: A, stripe_customer_id: 'cus_1' })
  w.table('subscriptions').push({ user_id: A, id: 'sub_a', status: 'active', cancel_at_period_end: false })
  w.stripe.subscriptions.sub_a = stripeSub('sub_a', 'active')
  const open = action => createPortalSession(post('p', { token: 'tok-a', body: { action } }), w.env, w.fetchImpl)
  const change = await open('subscription_update')
  assert.equal(change.status, 409)
  assert.deepEqual(await change.json(), { error: 'select-in-portal' })
  assert.equal(w.stripe.portals.length, 0)
  assert.equal((await open('subscription_cancel')).status, 200)
  assert.equal((await open('payment_method_update')).status, 200)
  assert.equal((await open()).status, 200)
})

test('plan changes retry inconclusive price reads without blocking confirmed choices', async () => {
  const w = world({ STRIPE_PRICE_IDS: 'price_month,price_year,price_other' })
  w.table('customers').push({ user_id: A, stripe_customer_id: 'cus_1' })
  w.table('subscriptions').push({ user_id: A, id: 'sub_a', status: 'active', cancel_at_period_end: false })
  w.stripe.subscriptions.sub_a = stripeSub('sub_a', 'active')
  const month = w.stripe.prices.price_month = { id: 'price_month', active: true, recurring: { interval: 'month', interval_count: 1 }, currency: 'usd', unit_amount: 500, billing_scheme: 'per_unit' }
  w.stripe.prices.price_year = { ...month, id: 'price_year', recurring: { interval: 'year', interval_count: 1 } }
  const change = failed => createPortalSession(post('p', { token: 'tok-a', body: { action: 'subscription_update' } }), w.env,
    (url, init) => url.endsWith('/v1/prices/' + failed) ? Response.json({}, { status: 503 }) : w.fetchImpl(url, init))
  for (const id of ['price_year', 'price_month']) {
    const retry = await change(id)
    assert.equal(retry.status, 503)
    assert.deepEqual(await retry.json(), { error: 'billing_unavailable' })
  }
  assert.equal(w.stripe.portals.length, 0)
  assert.equal((await change('price_other')).status, 200)
  month.active = false
  assert.equal((await change('price_other')).status, 409)
  assert.equal(w.stripe.portals.length, 1)
})

test('portal plan changes use the single eligible subscription from Stripe', async () => {
  const w = world()
  w.table('customers').push({ user_id: A, stripe_customer_id: 'cus_1' })
  w.table('subscriptions').push({ user_id: A, id: 'sub_a', status: 'active', cancel_at_period_end: false })
  const sub = w.stripe.subscriptions.sub_a = stripeSub('sub_a', 'active')
  const change = () => createPortalSession(post('p', { token: 'tok-a', body: { action: 'subscription_update', subscription: 'sub_b' } }), w.env, w.fetchImpl)
  const prices = w.stripe.prices
  prices.price_month = { id: 'price_month', active: true, recurring: { interval: 'month', interval_count: 1 }, currency: 'usd', unit_amount: 500, billing_scheme: 'per_unit' }
  // A missing or archived alternative must leave the regular Portal available.
  assert.equal((await change()).status, 409)
  prices.price_year = { ...prices.price_month, id: 'price_year', recurring: { interval: 'year', interval_count: 1 }, active: false }
  const archived = await change()
  assert.equal(archived.status, 409)
  assert.deepEqual(await archived.json(), { error: 'select-in-portal' })
  prices.price_year.active = true
  sub.items.data[0].price.id = 'price_retired'
  assert.equal((await change()).status, 409)
  assert.equal(w.stripe.portals.length, 0)
  sub.items.data[0].price.id = 'price_month'
  assert.equal((await change()).status, 200)
  assert.equal(w.stripe.portals[0].params['flow_data[subscription_update][subscription]'], sub.id)
  sub.customer = 'cus_other'
  assert.equal((await change()).status, 409)
  assert.equal(w.stripe.portals.length, 1)
})

