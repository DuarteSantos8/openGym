import { stripeRequest } from './stripe.js'
import { userIdOf, periodEndOf, subscriptionRow } from './entitlements.js'
import { guardBilling, listPages } from './billing-guard.js'
import { q } from './http.js'

export const priceIds = env => [...new Set(String(env.STRIPE_PRICE_IDS || '').split(',').map(id => id.trim()).filter(Boolean))]
export const customerOf = sub => typeof sub?.customer === 'string' ? sub.customer : sub?.customer?.id
const options = (env, fetchImpl) => ({ key: env.STRIPE_SECRET_KEY, fetchImpl })
const getSub = (id, opts) => stripeRequest('GET', '/v1/subscriptions/' + q(id), { ...opts, params: { expand: ['latest_invoice'] } })

// Only settled recurring lines prove coverage. An unpaid renewal can already
// have advanced the Stripe period. Prorations and unrelated invoice items do not count.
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
      let lines = invoice.lines, lineCursor
      while (lines) {
        for (const line of lines.data) {
          const item = line.parent?.subscription_item_details
          if (item ? item.proration !== false : line.type !== 'subscription' || line.proration !== false) continue
          const end = Number(line.period?.end)
          if (Number.isFinite(end) && end > 0) paidThrough = Math.max(paidThrough ?? 0, end)
        }
        if (!lines.has_more) break
        const next = lines.data.at(-1)?.id
        if (!next || next === lineCursor) throw new Error('invalid line cursor')
        lineCursor = next
        lines = await stripeRequest('GET', '/v1/invoices/' + q(invoice.id) + '/lines', {
          ...stripeOptions,
          params: { limit: 100, starting_after: lineCursor },
        })
      }
    }
    // Once coverage reaches the current period, older invoices cannot extend this grant.
    if (periodEnd != null && paidThrough >= periodEnd) return periodEnd
    const oldestInvoice = invoices.data.at(-1)
    if (invoices.has_more && (!oldestInvoice?.id || oldestInvoice.id === invoiceCursor)) throw new Error('invalid invoice cursor')
    invoiceCursor = invoices.has_more ? oldestInvoice.id : undefined
  } while (invoiceCursor)
  return paidThrough
}

async function snapshot(sub, user, customer, db, env, opts) {
  if (!sub?.id || customerOf(sub) !== customer ||
      (sub.metadata?.supabase_user_id && userIdOf(sub) !== user)) throw new Error('billing identity mismatch')
  const row = subscriptionRow(sub, user)
  const ids = priceIds(env)
  if (!ids.length) throw new Error('billing prices unavailable')
  if (!ids.includes(row.price_id)) {
    // A discontinued price can still cover existing subscribers. An unrelated
    // product on the same customer must never create a grant or transfer one.
    const existing = await db.select('subscriptions', `select=price_id&user_id=eq.${q(user)}&source=eq.stripe&id=eq.${q(sub.id)}`)
    if (!existing.length) return null
    if (existing[0].price_id !== row.price_id && sub.status !== 'canceled') throw new Error('billing price needs review')
  }
  if (['active', 'trialing'].includes(sub.status) && !row.current_period_end) throw new Error('billing period missing')
  const invoice = sub.latest_invoice
  if (typeof invoice === 'string') throw new Error('unexpanded invoice')
  row.payment_pending = sub.status === 'incomplete' || (sub.status === 'active' && !!invoice && invoice.status !== 'paid')
  if (sub.status === 'past_due' || (row.payment_pending && sub.status === 'active')) {
    const paid = await paidThroughOf(sub, opts)
    row.paid_through = paid == null ? null : new Date(paid * 1000).toISOString()
  }
  return row
}

// The event payload supplies routing hints only. Read the subscription inside
// the lease so a delayed delivery cannot overwrite a newer cancellation.
export async function syncSubscription(id, env, fetchImpl, db, hint = {}, leaseOptions = {}) {
  const opts = options(env, fetchImpl)
  const subject = customerOf(hint) ? hint : await getSub(id, opts)
  const customer = customerOf(subject)
  if (!customer) return 'orphan'
  const mapped = (await db.select('customers', `select=user_id&stripe_customer_id=eq.${q(customer)}`))[0]?.user_id
  let user = mapped || userIdOf(subject)
  if (!user) user = userIdOf(await getSub(id, opts))
  if (!user) return 'orphan'
  return guardBilling(db, env, user, async operation => {
    const sub = await getSub(id, opts)
    const mustMatch = !mapped || !!sub.metadata?.supabase_user_id
    if (sub.id !== id || customerOf(sub) !== customer || (mustMatch && userIdOf(sub) !== user)) return 'conflict'
    const row = await snapshot(sub, user, customer, db, env, opts)
    if (!row) return 'ignored'
    await db.applyStripe(user, operation, customer, [row])
    return 'synced'
  }, leaseOptions)
}

// Explicit recovery, never invoked on a routine entitlement read. No ids from the browser.
export function reconcileCustomer(user, db, env, fetchImpl) {
  return guardBilling(db, env, user, async operation => {
    const customer = (await db.select('customers', `select=stripe_customer_id&user_id=eq.${q(user)}`))[0]?.stripe_customer_id
    if (!customer) return 'no-customer'
    const opts = options(env, fetchImpl)
    const rows = []
    for await (const sub of listPages('/v1/subscriptions', customer, 'all', opts, { expand: ['data.latest_invoice'] })) {
      const row = await snapshot(sub, user, customer, db, env, opts)
      if (row) rows.push(row)
    }
    if (rows.length) await db.applyStripe(user, operation, customer, rows)
    return rows.length ? 'synced' : 'no-subscriptions'
  })
}
