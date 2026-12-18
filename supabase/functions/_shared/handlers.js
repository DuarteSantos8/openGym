// The Edge adapters supply provider SDK verification, safe error reporting
// and the runtime fetch. The same handlers run under Node with isolated providers.
//
// env:
//   SUPABASE_URL                 the project URL
//   SUPABASE_SECRET_KEY          the secret (service role) key; SUPABASE_SERVICE_ROLE_KEY is read too
//   STRIPE_SECRET_KEY            sk_…
//   STRIPE_WEBHOOK_SECRET        whsec_… of this endpoint
//   STRIPE_PRICE_IDS             the price ids checkout may sell, comma-separated
//   APP_ORIGIN                   the web app's origin, e.g. https://app.example: CORS and return URLs
//   ENTITLEMENT_SIGNING_JWK      the private P-256 JWK that signs entitlement tokens
//
// Nothing secret is ever put in a response, a URL or a log line.
import { verifyStripeEvent, stripeRequest, StripeApiError, StripeSignatureError } from './stripe.js'
import { liveFeatures, scheduledCancellation, userIdOf, endSecOf, rowIsLive } from './entitlements.js'
import { priceIds, customerOf, syncSubscription, reconcileCustomer } from './reconcile.js'
import { checkoutState, guardBilling, latestExpiredCheckout, liveBilling } from './billing-guard.js'
import { signEntitlement, TOKEN_TTL_SEC } from './token.js'

import { json, fail, database, q, enter } from './http.js'

const priceAllowed = (env, id) => typeof id === 'string' && priceIds(env).includes(id)
const appUrl = (env, hash) => String(env.APP_ORIGIN).replace(/\/+$/, '') + '/#' + hash

/** POST { priceId } → { url }: a Stripe Checkout page for a subscription to one of the allowed prices. */
/** @param {ReturnType<typeof import('./hosted-stripe.js').hostedStripe> | null} [sdk] */
export async function createCheckoutSession(req, env, fetchImpl = fetch, nowMs = Date.now(), sdk = null) {
  const { response, user } = await enter(req, env, fetchImpl)
  if (response) return response
  // A guest session has no email to bill and nothing to restore a purchase to.
  if (user.anonymous) return fail(env, 403, 'account-required')
  const body = await req.json().catch(() => null)
  const priceId = body?.priceId
  if (!priceAllowed(env, priceId)) return fail(env, 400, 'price')
  const db = database(env, fetchImpl)
  return guardBilling(db, env, user.id, () => startCheckout(user, body, env, fetchImpl, db, nowMs, sdk))
}

async function startCheckout(user, body, env, fetchImpl, db, nowMs, sdk) {
  const { priceId } = body
  const returnTo = body.returnToBilling === true ? 'account' : 'settings'
  const stripeOptions = { key: env.STRIPE_SECRET_KEY, fetchImpl }
  const deletion = await db.select('billing_deletion_intents', `select=user_id&user_id=eq.${q(user.id)}`)
  if (deletion.length) return fail(env, 409, 'deletion_pending')
  const live = await db.select('subscriptions', `select=id,status&user_id=eq.${q(user.id)}&status=in.(${liveBilling.join(',')})`)
  if (live.length) return fail(env, 409, 'already-subscribed')

  let customerId = (await db.select('customers', `select=stripe_customer_id&user_id=eq.${q(user.id)}`))[0]?.stripe_customer_id
  let expired
  if (!customerId) {
    const customer = await stripeRequest('POST', '/v1/customers', {
      key: env.STRIPE_SECRET_KEY, fetchImpl, idempotencyKey: 'customer-' + user.id,
      params: { email: user.email, metadata: { supabase_user_id: user.id } },
    })
    customerId = customer.id
    await db.upsert('customers', [{ user_id: user.id, stripe_customer_id: customerId }], 'user_id')
  } else {
    const { pending, subscribed } = await checkoutState(customerId, env, fetchImpl)
    if (subscribed) return fail(env, 409, 'already-subscribed')
    if (pending.length) {
      const [open] = pending
      if (pending.length === 1 && open.url && open.metadata?.ironvane_price_id === priceId &&
          open.metadata?.ironvane_return === returnTo) {
        return json(env, 200, { url: open.url })
      }
      if (pending.length !== 1 || returnTo !== 'account' || body.replaceCanceledCheckout !== true ||
          open.metadata?.ironvane_return !== returnTo || !priceAllowed(env, open.metadata?.ironvane_price_id)) {
        return fail(env, 409, 'checkout_pending')
      }
      try {
        expired = await stripeRequest('POST', '/v1/checkout/sessions/' + q(open.id) + '/expire', stripeOptions)
      } catch (error) {
        if (error instanceof StripeApiError && error.status === 400) return fail(env, 409, 'checkout_pending')
        throw error
      }
      if (expired.status !== 'expired') return fail(env, 409, 'checkout_pending')
    }
    expired ??= await latestExpiredCheckout(customerId, stripeOptions)
  }
  // The same tap twice within ten minutes gets the same page, not a second one.
  const bucket = Math.floor(nowMs / 600000)
  const checkout = {
    ...stripeOptions, idempotencyKey: `checkout-${user.id}-${priceId}-${bucket}-${returnTo}-${expired?.id || 'first'}`,
    params: {
      mode: 'subscription',
      customer: customerId,
      client_reference_id: user.id,
      line_items: [{ price: priceId, quantity: 1 }],
      metadata: { ironvane_price_id: priceId, ironvane_return: body.returnToBilling === true ? 'account' : 'settings' },
      subscription_data: { metadata: { supabase_user_id: user.id } },
      allow_promotion_codes: true,
      success_url: appUrl(env, body?.returnToBilling === true ? '/account?billing=done' : '/settings?checkout=done'),
      cancel_url: appUrl(env, body?.returnToBilling === true ? '/account?billing=cancelled' : '/settings?checkout=cancelled'),
    },
  }
  const session = sdk ? await sdk.checkout(checkout.params, checkout.idempotencyKey)
    : await stripeRequest('POST', '/v1/checkout/sessions', checkout)
  return json(env, 200, { url: session.url })
}

/** POST → { url }: the Stripe Customer Portal for the caller's own customer. */
/** @param {ReturnType<typeof import('./hosted-stripe.js').hostedStripe> | null} [sdk] */
export async function createPortalSession(req, env, fetchImpl = fetch, sdk = null) {
  const { response, user } = await enter(req, env, fetchImpl)
  if (response) return response
  if (user.anonymous) return fail(env, 404, 'no-customer')
  const db = database(env, fetchImpl)
  const customerId = (await db.select('customers', `select=stripe_customer_id&user_id=eq.${q(user.id)}`))[0]?.stripe_customer_id
  if (!customerId) return fail(env, 404, 'no-customer')
  const body = await req.json().catch(() => null)
  const returnUrl = appUrl(env, body?.returnToBilling === true ? '/account?billing=portal' : '/settings')
  const params = { customer: customerId, return_url: returnUrl }
  const action = body?.action
  if (action === 'pay_open_invoice') return recoveryInvoice(env, fetchImpl, db, user.id, customerId)
  if (action != null) {
    if (action !== 'subscription_cancel' && action !== 'subscription_update' && action !== 'payment_method_update') return fail(env, 400, 'invalid_portal_action')
    // Older clients can still request a plan switch when the catalog has no alternative.
    if (action === 'subscription_update' && priceIds(env).length < 2) return fail(env, 409, 'select-in-portal')
    params.flow_data = { type: action, after_completion: { type: 'redirect', redirect: { return_url: returnUrl } } }
    if (action === 'subscription_cancel' || action === 'subscription_update') {
      const rows = await db.select('subscriptions', `select=id&user_id=eq.${q(user.id)}&source=eq.stripe&status=in.(active,trialing,past_due)&cancel_at_period_end=eq.false`)
      if (rows.length !== 1) return fail(env, 409, 'select-in-portal')
      const current = await stripeRequest('GET', '/v1/subscriptions/' + q(rows[0].id), { key: env.STRIPE_SECRET_KEY, fetchImpl })
      if (customerOf(current) !== customerId || current.id !== rows[0].id ||
          (current.metadata?.supabase_user_id && userIdOf(current) !== user.id)) return fail(env, 409, 'select-in-portal')
      if (scheduledCancellation(current) || current.status === 'canceled') {
        const result = await syncSubscription(rows[0].id, env, fetchImpl, db, current)
        if (result !== 'synced') return fail(env, 503, 'billing_unavailable')
        return fail(env, 409, 'cancellation_synced')
      }
      if (action === 'subscription_update') {
        if (!['active', 'trialing'].includes(current.status)) return fail(env, 409, 'select-in-portal')
        const price = current.items?.data?.[0]?.price?.id
        const { plans, unresolved } = await configuredPlans(env, fetchImpl)
        const available = plans.map(p => p.id)
        const canChange = ids => ids.includes(price) && ids.some(id => id !== price)
        if (!canChange(available)) {
          if (canChange([...available, ...unresolved])) return fail(env, 503, 'billing_unavailable')
          return fail(env, 409, 'select-in-portal')
        }
      }
      params.flow_data[action] = { subscription: rows[0].id }
    }
  }
  const session = sdk ? await sdk.portal(params) : await stripeRequest('POST', '/v1/billing_portal/sessions', {
    key: env.STRIPE_SECRET_KEY, fetchImpl, params,
  })
  return json(env, 200, { url: session.url })
}

async function recoveryInvoice(env, fetchImpl, db, userId, customerId) {
  const rows = await db.select('subscriptions', `select=id&user_id=eq.${q(userId)}&source=eq.stripe&status=in.(past_due,unpaid,incomplete)`)
  if (rows.length !== 1) return fail(env, 409, 'select-in-portal')
  let cursor
  do {
    const invoices = await stripeRequest('GET', '/v1/invoices', {
      key: env.STRIPE_SECRET_KEY, fetchImpl,
      params: { customer: customerId, subscription: rows[0].id, status: 'open', limit: 100, starting_after: cursor },
    })
    const invoice = invoices.data.find(item => item.customer === customerId && item.status === 'open' &&
      item.amount_remaining > 0 && item.hosted_invoice_url)
    if (invoice) return json(env, 200, { url: invoice.hosted_invoice_url })
    if (!invoices.has_more) return fail(env, 409, 'no-open-invoice')
    const next = invoices.data.at(-1)?.id
    if (!next || next === cursor) throw new Error('invalid Stripe invoice cursor')
    cursor = next
  } while (true)
}

/** POST → { token, features, exp }: the signed note the app keeps for offline checks. */
export async function entitlementToken(req, env, fetchImpl = fetch, nowSec = Math.floor(Date.now() / 1000)) {
  const { response, user } = await enter(req, env, fetchImpl)
  if (response) return response
  const db = database(env, fetchImpl)
  const body = await req.json().catch(() => null)
  const billing = body?.billing === true
  let reconciliation
  if (billing && body.reconcile === true) {
    if (user.anonymous) return fail(env, 403, 'account-required')
    try { reconciliation = await reconcileCustomer(user.id, db, env, fetchImpl) }
    catch { return fail(env, 503, 'billing_unavailable') }
    if (reconciliation instanceof Response) return reconciliation
  }

  const filter = 'user_id=eq.' + q(user.id)
  const [rows, subscriptions, customer, catalog] = await Promise.all([
    db.select('entitlements', 'select=feature,expires_at&' + filter),
    billing && db.select('subscriptions', 'select=status,price_id,current_period_end,paid_through,payment_pending,cancel_at_period_end,cancel_at&' + filter + '&order=current_period_end.desc.nullslast'),
    billing && db.select('customers', 'select=user_id&' + filter + '&limit=1'),
    billing && configuredPlans(env, fetchImpl),
  ])
  const features = liveFeatures(rows, nowSec)
  // Each feature may have more than one source. Refresh when the first
  // feature actually loses its last grant, never later than the normal TTL.
  let exp = nowSec + TOKEN_TTL_SEC
  for (const feature of features) {
    const ends = rows.filter(r => r.feature === feature).map(r => r.expires_at == null ? Infinity : Date.parse(r.expires_at) / 1000)
    exp = Math.min(exp, Math.ceil(Math.max(...ends.filter(n => n > nowSec))))
  }
  const token = await signEntitlement({ sub: user.id, features, nowSec, ttlSec: exp - nowSec }, JSON.parse(env.ENTITLEMENT_SIGNING_JWK))
  const result = { token, features, exp }
  if (!billing) return json(env, 200, result)
  subscriptions.sort((a, b) => Number(rowIsLive(b, nowSec)) - Number(rowIsLive(a, nowSec)) ||
    (endSecOf(b) ?? 0) - (endSecOf(a) ?? 0))
  const { plans, pricingUnavailable } = catalog
  result.billing = { subscriptions, plans, pricingUnavailable, hasCustomer: customer.length > 0,
    paymentPending: subscriptions.some(s => s.payment_pending || s.status === 'incomplete'), reconciliation }
  return json(env, 200, result)
}

async function configuredPlans(env, fetchImpl) {
  const ids = priceIds(env)
  const prices = await Promise.allSettled(ids.map(id => configuredPrice(id, env, fetchImpl)))
  const pricingUnavailable = prices.some(p => p.status === 'rejected')
  const plans = prices.flatMap(p => p.status === 'fulfilled' && p.value ? [p.value] : [])
  // A missing price is conclusive. Other failures may hide an eligible choice.
  const unresolved = prices.flatMap((p, i) => p.status === 'rejected' &&
    !(p.reason instanceof StripeApiError && p.reason.status === 404) ? [ids[i]] : [])
  return { plans, pricingUnavailable, unresolved }
}

const priceCache = new Map()
function configuredPrice(id, env, fetchImpl) {
  const now = Date.now()
  // Tests inject fetch, and each deployment binds its own Stripe account.
  const enabled = fetchImpl === fetch
  const cached = enabled && priceCache.get(id)
  if (cached && cached.expires > now) return cached.promise
  const promise = stripeRequest('GET', '/v1/prices/' + q(id), { key: env.STRIPE_SECRET_KEY, fetchImpl })
    .then(p => p.active && p.recurring && Number.isInteger(p.unit_amount) && p.billing_scheme === 'per_unit'
      ? { id: p.id, amount: p.unit_amount, currency: p.currency, interval: p.recurring.interval, count: p.recurring.interval_count }
      : null)
  if (enabled) {
    priceCache.set(id, { promise, expires: now + 60000 })
    promise.catch(() => { if (priceCache.get(id)?.promise === promise) priceCache.delete(id) })
  }
  return promise
}

// The subscription a webhook event is about, whichever object it carries.
function subscriptionIdOf(event) {
  const o = event?.data?.object || {}
  if (event.type.startsWith('customer.subscription.')) return o.id || null
  if (event.type.startsWith('checkout.session.')) return typeof o.subscription === 'string' ? o.subscription : o.subscription?.id || null
  if (event.type.startsWith('invoice.')) {
    const s = o.subscription ?? o.parent?.subscription_details?.subscription
    return typeof s === 'string' ? s : s?.id || null
  }
  return null
}

const HANDLED = /^(checkout\.session\.(completed|async_payment_succeeded|async_payment_failed)|customer\.subscription\.(created|updated|deleted|paused|resumed)|invoice\.(paid|payment_failed|payment_action_required|voided|marked_uncollectible))$/

/**
 * Stripe's webhook. The signature is checked on the raw body before anything else. Each event id
 * is written down first; one already finished answers 200 without acting, one written down but
 * not finished (a crash half way) is done again, which is safe because the work is "make the rows
 * match Stripe", not "apply this change". Stripe is re-read every time, so events that arrive
 * out of order end in the same place. Brief lock contention waits here. Persistent contention
 * returns 503 without marking the event processed, so Stripe can deliver it again.
 */
export async function stripeWebhook(req, env, fetchImpl = fetch, nowSec = Math.floor(Date.now() / 1000), verify = verifyStripeEvent) {
  if (req.method !== 'POST') return new Response('method', { status: 405 })
  const raw = await req.text()
  let event
  try { event = await verify(raw, req.headers.get('stripe-signature') || '', env.STRIPE_WEBHOOK_SECRET, { nowSec }) }
  catch (e) { return new Response(e instanceof StripeSignatureError ? e.code : 'signature', { status: 400 }) }

  if (typeof event.livemode === 'boolean' && event.livemode !== /^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY || '')) {
    return fail(env, 400, 'billing_mode')
  }
  const db = database(env, fetchImpl)
  const fresh = await db.insertOnce('webhook_events', { id: event.id, type: event.type })
  if (!fresh) {
    const seen = (await db.select('webhook_events', `select=processed_at&id=eq.${q(event.id)}`))[0]
    if (seen?.processed_at) return new Response(JSON.stringify({ received: true, duplicate: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }
  let outcome = 'ignored'
  if (HANDLED.test(event.type)) {
    const subId = subscriptionIdOf(event)
    if (subId) outcome = await syncSubscription(subId, env, fetchImpl, db, event.data.object, { waitForLease: true })
    if (outcome instanceof Response || outcome === 'conflict') {
      return fail(env, 503, outcome === 'conflict' ? 'billing_review' : 'billing_in_progress')
    }
  }
  await db.update('webhook_events', `id=eq.${q(event.id)}`, { processed_at: new Date(nowSec * 1000).toISOString() })
  return new Response(JSON.stringify({ received: true, outcome }), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

// Account export and deletion live in ./account.js; re-exported so one import still finds everything.
export { exportAccount, deleteAccount } from './account.js'
