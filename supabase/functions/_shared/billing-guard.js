import { fail, q } from './http.js'
import { stripeRequest } from './stripe.js'

export const liveBilling = ['active', 'trialing', 'past_due', 'unpaid', 'paused', 'incomplete']

// Serialize billing writes and account deletion across tabs and Edge Function instances.
// A confirmed lease outlives an Edge invocation. Only its owner can release it early.
export async function guardBilling(db, env, userId, operation, { waitForLease = false } = {}) {
  const now = Date.now()
  const owner = crypto.randomUUID()
  const account = `user_id=eq.${q(userId)}`
  // All attempts share one acquisition deadline. Never cancel or retry the
  // protected operation because a timer for the lock fired after acquisition.
  const budget = 4500
  const signal = waitForLease ? AbortSignal.timeout(budget) : undefined
  const expired = () => waitForLease && (signal.aborted || Date.now() >= now + budget)
  const busy = () => fail(env, 409, 'billing_in_progress')
  // A failed release must not hide a completed operation. The lease expires on its own.
  const release = cleanupSignal => db.remove('billing_operations', `${account}&operation_id=eq.${q(owner)}`, cleanupSignal).catch(() => {})
  // A timed-out POST may commit after cleanup. Reserve only until the acquisition
  // deadline, then extend the exact row after the server acknowledges our insert.
  const fullExpiry = new Date(now + 600000).toISOString()
  const lease = { user_id: userId, operation_id: owner, expires_at: waitForLease ? new Date(now + budget).toISOString() : fullExpiry }
  try {
    for (let attempt = 0; ; attempt++) {
      if (expired()) return busy()
      // A previous owner's lease can expire while this delivery is waiting.
      await db.remove('billing_operations', `${account}&expires_at=lt.${q(new Date().toISOString())}`, signal)
      if (expired()) return busy()
      if (await db.insertOnce('billing_operations', lease, signal)) break
      if (!waitForLease || attempt >= 6) return busy()
      const delay = Math.min(100 * 2 ** attempt, 1000) + Math.floor(Math.random() * 125)
      if (Date.now() + delay >= now + budget) return busy()
      await new Promise(resolve => setTimeout(resolve, delay))
    }
    if (waitForLease && (expired() || !await db.confirmWebhookLease(userId, owner, fullExpiry, signal))) {
      await release(AbortSignal.timeout(500))
      return busy()
    }
  } catch (error) {
    // Either write may have committed before the transport failed. A late
    // confirmation cannot recreate a reservation that was already deleted.
    const timedOut = signal?.aborted
    if (waitForLease) await release(AbortSignal.timeout(500))
    if (!timedOut) throw error
    return busy()
  }
  try {
    if (expired()) return busy()
    return await operation(owner)
  } finally {
    await release()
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
