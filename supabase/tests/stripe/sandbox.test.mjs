// Explicit opt-in. Supabase, user sessions and event signing are local fixtures.
// Only the official Stripe test API receives requests outside this process.
import { test } from 'node:test'
import { randomBytes, randomUUID } from 'node:crypto'
import Stripe from 'stripe'
import { generateKeyPair } from '../../functions/_shared/token.js'
import { createCheckoutSession, createPortalSession, entitlementToken, stripeWebhook } from '../../functions/_shared/handlers.js'
import { hostedStripe } from '../../functions/_shared/hosted-stripe.js'
import { makeWorld, post } from '../world.mjs'
import { sandboxConfig } from './config.mjs'

const enabled = process.env.IRONVANE_STRIPE_SANDBOX === '1'
test('Stripe sandbox Checkout, Portal, renewal state, plan changes, cancellation and failed collection',
  { skip: enabled ? false : 'requires explicit sandbox opt-in' }, async () => {
    const { key, ids } = sandboxConfig(process.env)
    const client = new Stripe(key, { telemetry: false, maxNetworkRetries: 1, timeout: 15000 })
    const sdk = hostedStripe(Stripe, key)
    const user = randomUUID()
    const secret = randomBytes(32).toString('hex')
    const { privateJwk } = await generateKeyPair()
    const w = makeWorld({ users: { test: { id: user } }, env: {
      APP_ORIGIN: 'https://ironvane.example', STRIPE_SECRET_KEY: key, STRIPE_PRICE_IDS: ids.join(','),
      STRIPE_WEBHOOK_SECRET: secret, ENTITLEMENT_SIGNING_JWK: JSON.stringify(privateJwk),
    } })
    const send = (input, init) => new URL(input).origin === 'https://api.stripe.com'
      ? fetch(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(15000) }) : w.fetchImpl(input, init)
    const request = body => post('test', { token: 'test', body })
    const ensure = ok => { if (!ok) throw new Error('unexpected sandbox response') }
    let step = 'price validation'
    let customer, failure
    const snapshot = async (pro, reconcile = false) => {
      const res = await entitlementToken(request({ billing: true, reconcile }), w.env, send)
      const data = await res.json()
      ensure(res.ok && data.features.includes('pro') === pro && data.billing.hasCustomer && !data.billing.pricingUnavailable)
    }
    // Test signatures are generated locally. Always re-read the referenced
    // subscription from Stripe, just as for real delayed and duplicate events.
    const deliver = async (sub, type) => {
      const payload = JSON.stringify({ id: 'evt_' + randomUUID(), object: 'event', type, livemode: false,
        data: { object: { id: sub.id, customer: customer.id } } })
      const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret })
      const hook = () => stripeWebhook(post('hook', { body: payload, headers: { 'stripe-signature': signature } }),
        w.env, send, Math.floor(Date.now() / 1000), sdk.verify)
      ensure((await (await hook()).json()).outcome === 'synced')
      ensure((await (await hook()).json()).duplicate === true)
    }
    try {
      for (const id of ids) {
        const price = await client.prices.retrieve(id)
        ensure(price.livemode === false && price.active && price.recurring?.usage_type === 'licensed' &&
          price.billing_scheme === 'per_unit' && Number.isInteger(price.unit_amount) && price.unit_amount > 0)
      }
      step = 'synthetic customer'
      customer = await client.customers.create({ metadata: { supabase_user_id: user, ironvane_sandbox: user } })
      ensure(customer.livemode === false && customer.metadata.ironvane_sandbox === user)
      w.table('customers').push({ user_id: user, stripe_customer_id: customer.id })
      step = 'hosted Checkout and abandoned session'
      const checkout = await createCheckoutSession(request({ priceId: ids[0], returnToBilling: true }), w.env, send, Date.now(), sdk)
      ensure(checkout.ok)
      const sessions = await client.checkout.sessions.list({ customer: customer.id, status: 'open' })
      const session = sessions.data[0]
      ensure(sessions.data.length === 1 && session.livemode === false && session.url === (await checkout.json()).url &&
        session.mode === 'subscription' && session.success_url.endsWith('billing=done') && session.cancel_url.endsWith('billing=cancelled'))
      ensure((await client.checkout.sessions.expire(session.id)).status === 'expired')
      await snapshot(false)

      step = 'test payment and paid subscription'
      const card = await client.paymentMethods.attach('pm_card_visa', { customer: customer.id })
      const create = method => client.subscriptions.create({ customer: customer.id, items: [{ price: ids[0] }],
        default_payment_method: method, metadata: { supabase_user_id: user }, payment_behavior: 'allow_incomplete' })
      const sub = await create(card.id)
      ensure(sub.livemode === false && sub.status === 'active')
      await deliver(sub, 'customer.subscription.created')
      await snapshot(true)
      step = 'customer portal'
      const portal = await createPortalSession(request({ returnToBilling: true }), w.env, send, sdk)
      ensure(portal.ok && new URL((await portal.json()).url).hostname === 'billing.stripe.com')
      if (ids.length > 1) {
        step = 'change existing subscription price'
        for (const price of [ids[1], ids[0]]) {
          const updated = await client.subscriptions.update(sub.id, {
            items: [{ id: sub.items.data[0].id, price }], payment_behavior: 'error_if_incomplete',
          })
          await deliver(updated, 'customer.subscription.updated')
          ensure(w.table('subscriptions')[0].price_id === price)
        }
      }
      step = 'scheduled cancellation and missed-event repair'
      await client.subscriptions.update(sub.id, { cancel_at_period_end: true })
      await snapshot(true, true)
      ensure(w.table('subscriptions')[0].cancel_at_period_end)
      await deliver(await client.subscriptions.cancel(sub.id), 'customer.subscription.deleted')
      await snapshot(false)
      step = 'declined test payment'
      const declined = await client.paymentMethods.attach('pm_card_chargeCustomerFail', { customer: customer.id })
      const unpaid = await create(declined.id)
      ensure(unpaid.livemode === false && unpaid.status === 'incomplete')
      await deliver(unpaid, 'customer.subscription.created')
      await snapshot(false)
    } catch {
      // SDK errors can contain request details. Only expose a fixed phase name.
      failure = 'Stripe sandbox failed at ' + step
    } finally {
      if (customer?.livemode === false && customer.metadata?.ironvane_sandbox === user) {
        try { await client.customers.del(customer.id) }
        catch { failure = 'Review the tagged synthetic customer in the sandbox after ' + step }
      }
    }
    if (failure) throw new Error(failure)
  })
