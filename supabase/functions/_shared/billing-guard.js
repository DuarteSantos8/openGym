import { fail, q } from './http.js'
import { stripeRequest } from './stripe.js'

export const liveBilling = ['active', 'trialing', 'past_due', 'unpaid', 'paused', 'incomplete']

// Serialize billing writes and account deletion across tabs and Edge Function instances.
// The lease outlives a Supabase Edge invocation. Its owner alone can release it early.
export async function guardBilling(db, env, userId, operation, { waitForLease = false } = {}) {
  const now = Date.now()
  const owner = crypto.randomUUID()
  const account = `user_id=eq.${q(userId)}`
  await db.remove('billing_operations', `${account}&expires_at=lt.${q(new Date(now).toISOString())}`)
  // A single Checkout can send several webhooks together. Retry only the
  // unique insert, never the operation. Leave time for the Stripe read and write.
  const lease = { user_id: userId, operation_id: owner, expires_at: new Date(now + 600000).toISOString() }
  for (let attempt = 0; !(await db.insertOnce('billing_operations', lease)); attempt++) {
    if (!waitForLease || attempt >= 6) return fail(env, 409, 'billing_in_progress')
    const delay = Math.min(100 * 2 ** attempt, 1000) + Math.floor(Math.random() * 125)
    if (Date.now() + delay > now + 4500) return fail(env, 409, 'billing_in_progress')
    await new Promise(resolve => setTimeout(resolve, delay))
  }
  try {
    return await operation(owner)
  } finally {
    // A failed release must not hide a completed operation. The lease expires on its own.
    await db.remove('billing_operations', `${account}&operation_id=eq.${q(owner)}`).catch(() => {})
  }
}

export async function checkoutState(customer, env, fetchImpl) {
  const options = { key: env.STRIPE_SECRET_KEY, fetchImpl }
  // Read sessions first so a Checkout completing between reads appears in at least one list.
  const pending = []
  for await (const session of listPages('/v1/checkout/sessions', customer, 'open', options)) {
    if (session.mode === 'subscription') pending.push(session)
    if (pending.length > 1) break
  }
  for await (const sub of listPages('/v1/subscriptions', customer, 'all', options)) {
    if (liveBilling.includes(sub.status)) return { pending, subscribed: true }
  }
  return { pending, subscribed: false }
}

export async function latestExpiredCheckout(customer, options) {
  for await (const session of listPages('/v1/checkout/sessions', customer, 'expired', options)) {
    if (session.mode === 'subscription') return session
  }
  return null
}

export async function* listPages(path, customer, status, options, params = {}) {
  let cursor
  do {
    const page = await stripeRequest('GET', path, { ...options, params: { ...params, customer, status, limit: 100, starting_after: cursor } })
    yield* page.data
    if (!page.has_more) return
    const next = page.data.at(-1)?.id
    if (!next || next === cursor) throw new Error('invalid Stripe list cursor')
    cursor = next
  } while (true)
}
