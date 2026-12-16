// The four Edge Functions, as plain functions of (request, env, fetch): each index.ts is three
// lines that hand these the real ones. Written without an SDK on purpose (web-standard fetch and
// crypto only), so `node --test supabase/tests` runs every path against a fake Stripe and a fake
// database, and nothing here depends on a library version.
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
import { subscriptionRow, entitlementRows, liveFeatures, periodEndOf, scheduledCancellation, userIdOf, endSecOf, rowIsLive } from './entitlements.js'
import { checkoutState, guardBilling, latestExpiredCheckout, liveBilling } from './billing-guard.js'
import { signEntitlement, TOKEN_TTL_SEC } from './token.js'

import { secretKey, cors, json, fail, database, q, enter } from './http.js'

const priceAllowed = (env, id) => typeof id === 'string' && String(env.STRIPE_PRICE_IDS || '').split(',').map(s => s.trim()).filter(Boolean).includes(id)
const appUrl = (env, hash) => String(env.APP_ORIGIN).replace(/\/+$/, '') + '/#' + hash

/** POST { priceId } → { url }: a Stripe Checkout page for a subscription to one of the allowed prices. */
export async function createCheckoutSession(req, env, fetchImpl = fetch, nowMs = Date.now()) {
  const { response, user } = await enter(req, env, fetchImpl)
  if (response) return response
  // A guest session has no email to bill and nothing to restore a purchase to.
  if (user.anonymous) return fail(env, 403, 'account-required')
  const body = await req.json().catch(() => null)
  const priceId = body?.priceId
  if (!priceAllowed(env, priceId)) return fail(env, 400, 'price')
  const db = database(env, fetchImpl)
  return guardBilling(db, env, user.id, () => startCheckout(user, body, env, fetchImpl, db, nowMs))
}

async function startCheckout(user, body, env, fetchImpl, db, nowMs) {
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
  const session = await stripeRequest('POST', '/v1/checkout/sessions', {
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
  })
  return json(env, 200, { url: session.url })
}

/** POST → { url }: the Stripe Customer Portal for the caller's own customer. */
export async function createPortalSession(req, env, fetchImpl = fetch) {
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
    if (action !== 'subscription_cancel' && action !== 'payment_method_update') return fail(env, 400, 'invalid_portal_action')
    params.flow_data = { type: action, after_completion: { type: 'redirect', redirect: { return_url: returnUrl } } }
    if (action === 'subscription_cancel') {
      const rows = await db.select('subscriptions', `select=id&user_id=eq.${q(user.id)}&status=in.(active,trialing,past_due)&cancel_at_period_end=eq.false`)
      if (rows.length !== 1) return fail(env, 409, 'select-in-portal')
      const current = await stripeRequest('GET', '/v1/subscriptions/' + q(rows[0].id), { key: env.STRIPE_SECRET_KEY, fetchImpl })
      if (scheduledCancellation(current) || current.status === 'canceled') {
        await syncSubscription(rows[0].id, env, fetchImpl, db, Math.floor(Date.now() / 1000))
        return fail(env, 409, 'cancellation_synced')
      }
      params.flow_data.subscription_cancel = { subscription: rows[0].id }
    }
  }
  const session = await stripeRequest('POST', '/v1/billing_portal/sessions', {
    key: env.STRIPE_SECRET_KEY, fetchImpl, params,
  })
  return json(env, 200, { url: session.url })
}

async function recoveryInvoice(env, fetchImpl, db, userId, customerId) {
  const rows = await db.select('subscriptions', `select=id&user_id=eq.${q(userId)}&status=in.(past_due,unpaid,incomplete)`)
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
  const rows = await db.select('entitlements', `select=feature,expires_at&user_id=eq.${q(user.id)}`)
  const features = liveFeatures(rows, nowSec)
  const token = await signEntitlement({ sub: user.id, features, nowSec }, JSON.parse(env.ENTITLEMENT_SIGNING_JWK))
  const body = await req.json().catch(() => null)
  if (body?.billing !== true) return json(env, 200, { token, features, exp: nowSec + TOKEN_TTL_SEC })
  const subscriptions = await db.select('subscriptions', `select=status,current_period_end,paid_through,cancel_at_period_end,cancel_at&user_id=eq.${q(user.id)}&order=current_period_end.desc.nullslast`)
  subscriptions.sort((a, b) => Number(rowIsLive(b, nowSec)) - Number(rowIsLive(a, nowSec)) ||
    (endSecOf(b) ?? 0) - (endSecOf(a) ?? 0))
  const customer = await db.select('customers', `select=user_id&user_id=eq.${q(user.id)}&limit=1`)
  const priceIds = [...new Set(String(env.STRIPE_PRICE_IDS || '').split(',').map(id => id.trim()).filter(Boolean))]
  const prices = await Promise.allSettled(priceIds.map(id => configuredPrice(id, env, fetchImpl)))
  const pricingUnavailable = prices.some(p => p.status === 'rejected')
  const plans = prices.flatMap(p => p.status === 'fulfilled' && p.value ? [p.value] : [])
  return json(env, 200, { token, features, exp: nowSec + TOKEN_TTL_SEC, billing: { subscriptions, plans, pricingUnavailable, hasCustomer: customer.length > 0 } })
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
  if (enabled) priceCache.set(id, { promise, expires: now + 60000 })
  return promise
}

// The subscription a webhook event is about, whichever object it carries.
function subscriptionIdOf(event) {
  const o = event?.data?.object || {}
  if (event.type.startsWith('customer.subscription.')) return o.id || null
  if (event.type === 'checkout.session.completed') return typeof o.subscription === 'string' ? o.subscription : o.subscription?.id || null
  if (event.type.startsWith('invoice.')) {
    const s = o.subscription ?? o.parent?.subscription_details?.subscription
    return typeof s === 'string' ? s : s?.id || null
  }
  return null
}

const HANDLED = /^(checkout\.session\.completed|customer\.subscription\.(created|updated|deleted|paused|resumed)|invoice\.(paid|payment_failed))$/

// Stripe advances the item period at renewal even when the invoice fails. Use paid recurring
// invoice lines for the coverage boundary, and read them again for late or reordered webhooks.
async function paidThroughOf(sub, stripeOptions) {
  const periodEnd = periodEndOf(sub)
  let paidThrough = null
  let invoiceCursor
  do {
    const invoices = await stripeRequest('GET', '/v1/invoices', {
      ...stripeOptions,
      params: { subscription: sub.id, status: 'paid', limit: 100, starting_after: invoiceCursor },
    })
    for (const invoice of invoices.data) {
      let lines = invoice.lines
      while (lines) {
        for (const line of lines.data) {
          const item = line.parent?.subscription_item_details
          if (item ? item.proration !== false : line.type !== 'subscription' || line.proration !== false) continue
          const end = Number(line.period?.end)
          if (Number.isFinite(end) && end > 0) paidThrough = Math.max(paidThrough ?? 0, end)
        }
        if (!lines.has_more) break
        lines = await stripeRequest('GET', '/v1/invoices/' + q(invoice.id) + '/lines', {
          ...stripeOptions,
          params: { limit: 100, starting_after: lines.data.at(-1).id },
        })
      }
    }
    // Once coverage reaches the current period, older invoices cannot extend this grant.
    if (periodEnd != null && paidThrough >= periodEnd) return periodEnd
    const oldestInvoice = invoices.data.at(-1)
    invoiceCursor = invoices.has_more ? oldestInvoice.id : undefined
  } while (invoiceCursor)
  return paidThrough
}

/* Brings one subscription's row and its owner's entitlements in line with what Stripe says now. */
async function syncSubscription(subId, env, fetchImpl, db, nowSec) {
  const stripeOptions = { key: env.STRIPE_SECRET_KEY, fetchImpl }
  const sub = await stripeRequest('GET', '/v1/subscriptions/' + q(subId), stripeOptions)
  const customerId = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id
  const userId = userIdOf(sub) || (customerId ? (await db.select('customers', `select=user_id&stripe_customer_id=eq.${q(customerId)}`))[0]?.user_id : null)
  // A subscription made outside the app (in the dashboard, say) belongs to nobody here.
  if (!userId) return 'orphan'
  const paidThrough = sub.status === 'past_due' ? await paidThroughOf(sub, stripeOptions) : null
  if (customerId) await db.upsert('customers', [{ user_id: userId, stripe_customer_id: customerId }], 'user_id')
    await db.upsert('subscriptions', [subscriptionRow(sub, userId, paidThrough)], 'id')
  const all = await db.select('subscriptions', `select=user_id,status,current_period_end,paid_through&user_id=eq.${q(userId)}`)
  const grants = entitlementRows(all, userId, { nowSec })
  // Grant first, then take away what is no longer granted: an account that stays Pro is never
  // without its entitlement for the length of two requests.
  if (grants.length) {
    await db.upsert('entitlements', grants, 'user_id,feature,source')
    await db.remove('entitlements', `user_id=eq.${q(userId)}&source=eq.stripe&feature=not.in.(${grants.map(g => q(g.feature)).join(',')})`)
  } else {
    await db.remove('entitlements', `user_id=eq.${q(userId)}&source=eq.stripe`)
  }
  return 'synced'
}

/**
 * Stripe's webhook. The signature is checked on the raw body before anything else. Each event id
 * is written down first; one already finished answers 200 without acting, one written down but
 * not finished (a crash half way) is done again, which is safe because the work is "make the rows
 * match Stripe", not "apply this change". Stripe is re-read every time, so events that arrive
 * out of order end in the same place. A failure answers 500 and Stripe sends the event again.
 */
export async function stripeWebhook(req, env, fetchImpl = fetch, nowSec = Math.floor(Date.now() / 1000)) {
  if (req.method !== 'POST') return new Response('method', { status: 405 })
  const raw = await req.text()
  let event
  try { event = await verifyStripeEvent(raw, req.headers.get('stripe-signature') || '', env.STRIPE_WEBHOOK_SECRET, { nowSec }) }
  catch (e) { return new Response(e instanceof StripeSignatureError ? e.code : 'signature', { status: 400 }) }

  const db = database(env, fetchImpl)
  const fresh = await db.insertOnce('webhook_events', { id: event.id, type: event.type })
  if (!fresh) {
    const seen = (await db.select('webhook_events', `select=processed_at&id=eq.${q(event.id)}`))[0]
    if (seen?.processed_at) return new Response(JSON.stringify({ received: true, duplicate: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }
  let outcome = 'ignored'
  if (HANDLED.test(event.type)) {
    const subId = subscriptionIdOf(event)
    if (subId) outcome = await syncSubscription(subId, env, fetchImpl, db, nowSec)
  }
  await db.update('webhook_events', `id=eq.${q(event.id)}`, { processed_at: new Date(nowSec * 1000).toISOString() })
  return new Response(JSON.stringify({ received: true, outcome }), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

// Account export and deletion live in ./account.js; re-exported so one import still finds everything.
export { exportAccount, deleteAccount } from './account.js'
