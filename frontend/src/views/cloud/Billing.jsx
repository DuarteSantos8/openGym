import { useEffect, useRef, useState } from 'react'
import { t } from '../../lib/i18n.js'
import { hasFeature, saveToken, verifyEntitlement } from '../../lib/cloud/entitlement.js'
import { Button } from '../../components/ui.jsx'

const labels = {
  active: 'Active', trialing: 'Trial', past_due: 'Payment overdue', canceled: 'Canceled',
  unpaid: 'Unpaid', paused: 'Paused', incomplete: 'Payment incomplete', incomplete_expired: 'Expired',
}
const currentStatus = new Set(['active', 'trialing', 'past_due', 'unpaid', 'paused', 'incomplete'])
const intervals = { day: 'day', week: 'week', month: 'month', year: 'year' }
const multipleIntervals = { day: 'days', week: 'weeks', month: 'months', year: 'years' }
// Stripe represents ISK and UGX as amounts multiplied by 100.
const stripeTwoDigits = new Set(['ISK', 'UGX'])
const zeroDecimal = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'])
const threeDecimal = new Set(['BHD', 'JOD', 'KWD', 'OMR', 'TND'])

function priceLabel(plan) {
  const currency = plan.currency.toUpperCase()
  const format = new Intl.NumberFormat(document.documentElement.lang || undefined, { style: 'currency', currency })
  const digits = stripeTwoDigits.has(currency) ? 2 : zeroDecimal.has(currency) ? 0 : threeDecimal.has(currency) ? 3 : 2
  const price = format.format(plan.amount / 10 ** digits)
  return plan.count === 1
    ? t('{0} per {1}', price, t(intervals[plan.interval]))
    : t('{0} every {1} {2}', price, plan.count, t(multipleIntervals[plan.interval]))
}

export function stripeBillingUrl(value, origin) {
  const url = new URL(value)
  if (url.origin !== origin || url.username || url.password) throw new Error('unexpected Stripe destination')
  return url.href
}

// `canPay` (lib/age-policy.js): paid plans start at 18. Under 18 nothing here starts a payment;
// a subscription that exists already can still be managed and cancelled.
export default function Billing({ client, userId, returnState, verifier = import.meta.env.VITE_ENTITLEMENT_PUBLIC_JWK, canPay = true, onAskAge }) {
  const [view, setView] = useState(null)
  const [error, setError] = useState(false)
  const [actionError, setActionError] = useState('')
  const [busy, setBusy] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const action = useRef(false)

  useEffect(() => {
    let closed = false
    let running = false
    let retries = returnState === 'done' ? 6 : 0
    let retryTimer
    async function read() {
      if (running || closed || document.hidden) return
      running = true
      try {
        const { status, data } = await client.fn('entitlement-token', { billing: true })
        if (closed || client.auth.session()?.user?.id !== userId) return
        if (status !== 200 || !data?.billing) throw new Error('billing unavailable')
        const claims = await verifyEntitlement(data.token, JSON.parse(verifier))
        if (closed || client.auth.session()?.user?.id !== userId) return
        if (claims.sub !== userId) throw new Error('billing subject mismatch')
        const pro = hasFeature(claims, 'pro', { userId })
        const pending = !pro && retries > 0
        if (pending) {
          retries--
          clearTimeout(retryTimer)
          retryTimer = setTimeout(read, 3000)
        } else retries = 0
        saveToken(data.token)
        setView({ ...data.billing, pro, pending })
        setError(false)
      } catch {
        if (!closed) { setView(null); setError(true) }
      } finally {
        running = false
      }
    }
    void read()
    const timer = setInterval(read, 60000)
    window.addEventListener('focus', read)
    window.addEventListener('online', read)
    document.addEventListener('visibilitychange', read)
    return () => {
      closed = true
      clearTimeout(retryTimer)
      clearInterval(timer)
      window.removeEventListener('focus', read)
      window.removeEventListener('online', read)
      document.removeEventListener('visibilitychange', read)
    }
  }, [client, userId, returnState, refresh, verifier])

  async function openStripe(name, origin, body) {
    if (action.current) return
    action.current = true
    setBusy(true)
    setActionError('')
    try {
      const { status, data } = await client.fn(name, body)
      if (client.auth.session()?.user?.id !== userId) return
      if (status !== 200) {
        if (data?.error === 'cancellation_synced') { setRefresh(n => n + 1); return }
        if (data?.error === 'already-subscribed') setRefresh(n => n + 1)
        setActionError(data?.error === 'checkout_pending' ? 'Another checkout is still open. Finish it or wait for it to expire.'
          : data?.error === 'billing_in_progress' ? 'A billing operation is in progress. Try again shortly.'
            : data?.error === 'no-open-invoice' ? 'No unpaid invoice found. Refresh subscription to check your status.'
              : data?.error === 'deletion_pending' ? 'Account deletion is pending. Return to Account to finish deleting your account.' : 'Could not open Stripe. Try again.')
        return
      }
      window.location.assign(stripeBillingUrl(data?.url, origin))
    } catch {
      if (client.auth.session()?.user?.id === userId) setActionError('Could not open Stripe. Try again.')
    } finally {
      action.current = false
      setBusy(false)
    }
  }

  const subscription = view?.subscriptions.find(s => currentStatus.has(s.status)) || view?.subscriptions[0]
  const hasCurrent = view?.subscriptions.some(s => currentStatus.has(s.status))
  const billingEnd = subscription?.status === 'past_due' ? subscription.paid_through : subscription?.current_period_end
  const cancellationEnd = subscription?.cancel_at || (subscription?.cancel_at_period_end ? subscription.current_period_end : null)
  const portal = action => openStripe('create-portal-session', 'https://billing.stripe.com', { returnToBilling: true, action })
  return <section className="iv-acct-block iv-billing" aria-labelledby="iv-billing-title">
    <h2 id="iv-billing-title">{t('Subscription')}</h2>
    <dl>
      <dt>{t('Free')}</dt>
      <dd>{t('Workout logging, plans, exercise guidance and local backup.')}</dd>
      <dt>{t('Pro')}</dt>
      <dd>{t('A paid subscription that supports IronVane. Free training tools remain available.')}</dd>
    </dl>
    <p role="status">{busy ? t('Opening Stripe…') : error ? '' : !view ? t('Loading subscription…')
      : returnState === 'done' ? (view.pro ? t('Checkout complete. Pro is active.') : view.pending
        ? t('Checkout returned. Waiting for subscription confirmation.')
        : t('Subscription confirmation is still pending. Refresh subscription to check again.'))
      : returnState === 'cancelled' ? t('Checkout canceled.')
      : returnState === 'portal' ? t('Subscription refreshed.') : ''}</p>
    {error && <p role="alert">{t('Could not verify your subscription. Try again.')}</p>}
    {actionError && <p role="alert">{t(actionError)}</p>}
    {view && <>
      <p><strong>{t('Current plan')}</strong>{' · '}{view.pro ? t('Pro') : t('Free')}</p>
      {subscription && <>
        <p>{t(labels[subscription.status] || 'Unknown subscription status')}</p>
        {billingEnd && currentStatus.has(subscription.status) &&
          <p>{t(subscription.status === 'past_due' ? 'Paid access ends {0}' : cancellationEnd === billingEnd ? 'Cancels on {0}' : 'Current billing period ends {0}',
            new Date(billingEnd).toLocaleDateString(document.documentElement.lang || undefined))}</p>}
        {cancellationEnd && currentStatus.has(subscription.status) && (subscription.status === 'past_due' || cancellationEnd !== billingEnd) &&
          <p>{t('Cancels on {0}', new Date(cancellationEnd).toLocaleDateString(document.documentElement.lang || undefined))}</p>}
        {['past_due', 'unpaid', 'incomplete'].includes(subscription.status) &&
          <p>{t('Update your payment method in Stripe to recover your subscription.')}</p>}
      </>}
      {/* `onAskAge`: no age answered yet (cloud/Account.jsx `unanswered`), so the plans wait for it. */}
      {!canPay && !hasCurrent && !view.pro && (onAskAge
        ? <p data-age-ask=""><Button type="button" variant="tinted" onClick={onAskAge}>{t('Tell us your age range to see the plans')}</Button></p>
        : <p data-age-pay="">{t('Paid plans start at 18.')}</p>)}
      {canPay && !hasCurrent && !view.pro && !view.pending && (view.plans.length ? <ul className="iv-billing-plans">
        {view.plans.map(plan => <li key={plan.id}>
          <Button type="button" variant="tinted" disabled={busy} onClick={() => openStripe('create-checkout-session', 'https://checkout.stripe.com', {
            priceId: plan.id, returnToBilling: true, replaceCanceledCheckout: returnState === 'cancelled',
          })}>
            {t('Upgrade to Pro · {0}', priceLabel(plan))}
          </Button>
        </li>)}
      </ul> : <p>{t(view.pricingUnavailable ? 'Pricing is temporarily unavailable.' : 'Pro plans are currently unavailable.')}</p>)}
      {view.hasCustomer && <div className="iv-acct-actions">
        {canPay && view.subscriptions.filter(s => ['past_due', 'unpaid', 'incomplete'].includes(s.status)).length === 1 &&
          <Button type="button" variant="primary" disabled={busy} onClick={() => openStripe('create-portal-session', 'https://invoice.stripe.com', { returnToBilling: true, action: 'pay_open_invoice' })}>
            {t('Pay outstanding invoice')}
          </Button>}
        <Button type="button" disabled={busy} onClick={() => portal()}>{t('Manage or cancel in Stripe')}</Button>
        {canPay && ['past_due', 'unpaid', 'incomplete'].includes(subscription?.status) &&
          <Button type="button" disabled={busy} onClick={() => portal('payment_method_update')}>{t('Update payment method')}</Button>}
        {view.subscriptions.filter(s => ['active', 'trialing', 'past_due'].includes(s.status) && !s.cancel_at_period_end).length === 1 &&
          <Button type="button" disabled={busy} onClick={() => portal('subscription_cancel')}>{t('Cancel subscription in Stripe')}</Button>}
      </div>}
    </>}
    {(error || view) && <Button type="button" variant="ghost" disabled={busy} onClick={() => setRefresh(n => n + 1)}>{t('Refresh subscription')}</Button>}
  </section>
}
