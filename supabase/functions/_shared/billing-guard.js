import { fail, q } from './http.js'
import { stripeRequest } from './stripe.js'

export const liveBilling = ['active', 'trialing', 'past_due', 'unpaid', 'paused', 'incomplete']

// Serialize Checkout creation and account deletion across tabs and Edge Function instances.
// The lease outlives a Supabase Edge invocation. Its owner alone can release it early.
export async function guardBilling(db, env, userId, operation) {
  const now = Date.now()
  const owner = crypto.randomUUID()
  const account = `user_id=eq.${q(userId)}`
  await db.remove('billing_operations', `${account}&expires_at=lt.${q(new Date(now).toISOString())}`)
  if (!await db.insertOnce('billing_operations', { user_id: userId, operation_id: owner, expires_at: new Date(now + 600000).toISOString() })) {
    return fail(env, 409, 'billing_in_progress')
  }
  try {
    return await operation()
  } finally {
    await db.remove('billing_operations', `${account}&operation_id=eq.${q(owner)}`)
  }
}

export async function checkoutState(customer, env, fetchImpl) {
  const options = { key: env.STRIPE_SECRET_KEY, fetchImpl }
  // Read sessions first so a Checkout completing between reads appears in at least one list.
  const open = await stripeRequest('GET', '/v1/checkout/sessions', { ...options, params: { customer, status: 'open', limit: 100 } })
  const subscriptions = await stripeRequest('GET', '/v1/subscriptions', { ...options, params: { customer, status: 'all', limit: 100 } })
  // Fail closed on unusually large histories instead of overlooking a payable session.
  if (open.has_more || subscriptions.has_more) throw new Error('billing history requires reconciliation')
  return { pending: open.data.filter(session => session.mode === 'subscription'), subscribed: subscriptions.data.some(sub => liveBilling.includes(sub.status)) }
}
