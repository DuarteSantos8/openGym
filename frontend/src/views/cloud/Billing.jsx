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

// Keep only a short-lived choice for this tab, never the Stripe URL. A stored
// id can highlight a current offer, but checkout always uses the new server list.
const choiceKey = 'opengym.cloud.checkout-choice'
function rememberChoice(userId, priceId) {
  try {
    if (priceId) sessionStorage.setItem(choiceKey, JSON.stringify({ userId, priceId, until: Date.now() + 30 * 60 * 1000 }))
    else sessionStorage.removeItem(choiceKey)
  } catch { /* Private browsing can disable storage. All offers still work. */ }
}

function previousChoice(userId, plans) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(choiceKey))
    if (saved?.userId === userId && saved.until > Date.now()) return plans.find(p => p.id === saved.priceId)
  } catch { /* No usable choice. */ }
}

const needsPayment = ['past_due', 'unpaid', 'incomplete']

// Billing exposes prices and statuses, not subscription IDs. A plan can be
// purchased more than once, so an existing cancellation is not a new outcome.
function paymentState(billing, pro, observed) {
  const live = billing.subscriptions.filter(s => currentStatus.has(s.status))
  const processing = live.filter(s => s.payment_pending || s.status === 'incomplete')
  const pending = billing.paymentPending || processing.length > 0
  const count = (price, status) => billing.subscriptions.filter(s => s.price_id === price && s.status === status).length
  let ended
  if (pending) {
    const candidates = processing.length ? processing : live
    const price = candidates.length === 1 && candidates[0].price_id
    observed = price ? { price, canceled: count(price, 'canceled'), incomplete_expired: count(price, 'incomplete_expired') } : null
  } else if (observed) {
    if (live.some(s => s.price_id === observed.price)) observed = null
    else ended = ['incomplete_expired', 'canceled'].find(status => count(observed.price, status) > observed[status])
  }
  const overdue = live.find(s => s.status === 'past_due' || s.status === 'unpaid')
  const failed = ended || (pending ? null : overdue?.status)
  const settled = live.length > 0 && live.every(s => s.status === 'active' || s.status === 'trialing')
  const confirmed = pro && !pending && !failed && settled
  const ambiguous = !pending && !settled && live.length > 0 && (live.length > 1 || !overdue)
  return { live, pending, failed, confirmed, ambiguous, observed }
}

// A stalled request must not leave billing actions spinning forever.
const withTimeout = (promise, ms = 15000) => {
  let timer
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('billing request timed out')), ms) }),
  ]).finally(() => clearTimeout(timer))
}
const actionFailures = {
  checkout_pending: 'Another checkout is still open. Finish it or wait for it to expire.',
  billing_in_progress: 'A billing operation is in progress. Try again shortly.',
  'no-open-invoice': 'No unpaid invoice found. Refresh subscription to check your status.',
  deletion_pending: 'Account deletion is pending. Return to Account to finish deleting your account.',
  'select-in-portal': 'Check your subscription in Stripe before making changes.',
  'already-subscribed': 'Check your subscription in Stripe before making changes.',
}

export default function Billing({ client, userId, returnState, verifier = import.meta.env.VITE_ENTITLEMENT_PUBLIC_JWK, canPay = true, onAskAge, go = url => window.location.assign(url) }) {
  const [view, setView] = useState(null)
  const [error, setError] = useState(false)
  const [actionError, setActionError] = useState('')
  const [busy, setBusy] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const reconcile = useRef(false)
  const action = useRef(null)
  const observedPayment = useRef(null)

  useEffect(() => () => { action.current = null }, [client, userId])
  useEffect(() => () => { observedPayment.current = null }, [client, userId, returnState])

  useEffect(() => {
    let closed = false
    let running = false
    let retries = returnState === 'done' ? 6 : 0
    let retryTimer
    const current = () => !closed && client.auth.session()?.user?.id === userId
    async function read() {
      if (running || !current() || document.hidden) return
      running = true
      // Reconciliation is an explicit, single-use request. Polling and focus
      // checks always use the ordinary read on both versions of the backend.
      const repair = reconcile.current
      reconcile.current = false
      let transient = true
      let unauthorized = false
      try {
        const { status, data } = await withTimeout(client.fn('entitlement-token', repair ? { billing: true, reconcile: true } : { billing: true }))
        if (!current()) return
        unauthorized = status === 401
        transient = status === 429 || status >= 500
        const billing = data?.billing
        if (status !== 200 || !Array.isArray(billing?.subscriptions) || !Array.isArray(billing.plans)) throw new Error('billing unavailable')
        const claims = await verifyEntitlement(data.token, JSON.parse(verifier))
        if (!current()) return
        if (claims.sub !== userId) throw new Error('billing subject mismatch')
        const pro = hasFeature(claims, 'pro', { userId })
        // The token can cover an earlier payment while a new debit settles.
        const { live, pending, failed, confirmed, ambiguous, observed } = paymentState(billing, pro, observedPayment.current)
        observedPayment.current = observed
        const polling = !repair && !ambiguous && !failed && !confirmed && retries > 0
        clearTimeout(retryTimer)
        if (polling) {
          retries--
          retryTimer = setTimeout(read, 3000)
        } else retries = 0
        saveToken(data.token)
        if (pro) rememberChoice(userId, null)
        setView(previous => {
          const empty = ['no-subscriptions', 'no-customer'].includes(billing.reconciliation)
          const conflict = empty ? Boolean(billing.subscriptions.length || previous?.subscriptions.length || pro)
            : billing.reconciliation === 'synced' ? false
            : billing.reconciliation ? true : previous?.conflict
          const review = (returnState === 'done' && ambiguous) || conflict
          const reconciled = repair || previous?.reconciled
          return { ...billing, conflict, review, pro, polling, live, pending, failed, confirmed, reconciled }
        })
        setError(false)
      } catch {
        if (current()) {
          if (!transient) setView(null)
          setError(unauthorized ? 'signin' : true)
        }
      } finally {
        running = false
        if (current()) setRefreshing(false)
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
    if (action.current || client.auth.session()?.user?.id !== userId) return
    action.current = body
    const current = () => action.current === body && client.auth.session()?.user?.id === userId
    setBusy(true)
    setActionError('')
    try {
      const { status, data } = await withTimeout(client.fn(name, body))
      if (!current()) return
      if (status !== 200) {
        const reason = data?.error
        if (status === 401 || status === 403) {
          setView(null)
          setError(status === 401 ? 'signin' : true)
          return
        }
        if (status === 404 && name === 'create-portal-session') setView(null)
        if (status === 400 || status === 404 || ['cancellation_synced', 'already-subscribed', 'no-open-invoice'].includes(reason)) setRefresh(n => n + 1)
        if (reason !== 'cancellation_synced') setActionError(actionFailures[reason] || 'Could not open Stripe. Try again.')
        return
      }
      const url = stripeBillingUrl(data?.url, origin)
      if (body.priceId) rememberChoice(userId, body.priceId)
      go(url)
    } catch {
      if (current()) setActionError('Could not open Stripe. Try again.')
    } finally {
      if (action.current === body) {
        action.current = null
        setBusy(false)
      }
    }
  }

  const live = view?.live || []
  const subscription = live[0] || (returnState === 'done' ? null : view?.subscriptions[0])
  const price = live.length === 1 && view.plans.find(p => p.id === subscription.price_id)
  const billingEnd = subscription?.status === 'past_due' ? subscription.paid_through : subscription?.current_period_end
  const cancellationEnd = subscription?.cancel_at || (subscription?.cancel_at_period_end ? subscription.current_period_end : null)
  const portal = action => openStripe('create-portal-session', action === 'pay_open_invoice' ? 'https://invoice.stripe.com' : 'https://billing.stripe.com',
    { returnToBilling: true, ...(action && { action }) })
  const pending = view?.pending
  const showFailure = returnState === 'done' && view?.failed && !view.conflict
  const cancellable = live.length === 1 && !cancellationEnd && !subscription.cancel_at_period_end && ['active', 'trialing', 'past_due'].includes(subscription.status)
  const canUpdate = cancellable && subscription.status !== 'past_due' && view.paymentPending === false
    && price && view.plans.some(plan => plan.id !== price.id)
  const disabled = busy || refreshing
  const shortcuts = !error && !view?.review
  const canChoose = canPay && view && !error && !view.pro && !live.length && !pending && !view.review && (returnState !== 'done' || view.reconciled)
  const choice = canChoose && returnState === 'cancelled' && previousChoice(userId, view.plans)
  return <section className="iv-acct-block iv-billing" aria-labelledby="iv-billing-title">
    <h2 id="iv-billing-title">{t('Subscription')}</h2>
    <p role="status">{busy ? t('Opening Stripe…') : error ? '' : !view || refreshing ? t('Loading subscription…')
      : showFailure ? t(labels[view.failed])
      : returnState === 'done' && view.review ? ''
      : returnState === 'done' && view.confirmed ? t('Checkout complete. Pro is active.')
      : view.polling ? t('Checkout returned. Waiting for subscription confirmation.')
      : pending || (returnState === 'done' && !canChoose) ? t('Subscription confirmation is still pending. Refresh subscription to check again.')
      : returnState === 'done' ? t('Checkout did not complete. You can try again.')
      : returnState === 'cancelled' ? t('Checkout canceled.')
      : returnState === 'portal' ? t('Subscription refreshed.') : ''}</p>
    {error && <p role="alert">{t('Could not verify your subscription. Try again.')}{error === 'signin' && ' · ' + t('Sign in')}</p>}
    {actionError && <p role="alert">{t(actionError)}</p>}
    {view?.review && <p role="alert">{t('Check your subscription in Stripe before making changes.')}</p>}
    {view && <>
      {!canPay && !live.length && !view.pro && (onAskAge
        ? <p data-age-ask=""><Button type="button" variant="tinted" onClick={onAskAge}>{t('Tell us your age range to see the plans')}</Button></p>
        : <p>{t('Paid plans start at 18.')}</p>)}
      <dl className="iv-locker">
        <div className="iv-locker-card" data-current={!view.pro}>
          <dt>{t('Free')}</dt>
          {!view.pro && <dd className="iv-locker-tag">{t('Current plan')}</dd>}
          <dd>{t('Workout logging, plans, exercise guidance and local backup.')}</dd>
        </div>
        <div className="iv-locker-card" data-current={view.pro}>
          <dt>{t('Pro')}</dt>
          {view.pro && <dd className="iv-locker-tag">{t('Current plan')}</dd>}
          <dd>{t('A paid subscription that supports IronVane. Free training tools remain available.')}</dd>
          {price && <dd className="iv-locker-price">{priceLabel(price)}</dd>}
          {canChoose && view.pricingUnavailable && view.plans.length > 0 &&
            <dd role="status">{t('Pricing is temporarily unavailable.')}</dd>}
          {canChoose && <dd>{view.plans.length ? <ul className="iv-billing-plans">
            {view.plans.map(plan => {
              const replace = Boolean(choice && choice.id !== plan.id)
              return <li key={plan.id}>
                <Button type="button" variant="tinted" disabled={disabled} onClick={() => openStripe('create-checkout-session', 'https://checkout.stripe.com', {
                  priceId: plan.id, returnToBilling: true, ...(replace && { replaceCanceledCheckout: true }),
                })}>
                  {t(replace ? 'Switch to {0}' : choice ? 'Resume checkout · {0}' : 'Upgrade to Pro · {0}', priceLabel(plan))}
                </Button>
              </li>
            })}
          </ul> : <p>{t(view.pricingUnavailable ? 'Pricing is temporarily unavailable.' : 'Pro plans are currently unavailable.')}</p>}</dd>}
        </div>
      </dl>
      {subscription && <div className="iv-billing-period">
        {!(showFailure && view.failed === subscription.status) && !(subscription.status === 'active' && pending) &&
          <strong>{t(labels[subscription.status] || 'Unknown subscription status')}</strong>}
        {billingEnd && currentStatus.has(subscription.status) &&
          <p>{t(subscription.status === 'past_due' ? 'Paid access ends {0}' : cancellationEnd === billingEnd ? 'Cancels on {0}' : 'Current billing period ends {0}',
            new Date(billingEnd).toLocaleDateString(document.documentElement.lang || undefined))}</p>}
        {cancellationEnd && currentStatus.has(subscription.status) && (subscription.status === 'past_due' || cancellationEnd !== billingEnd) &&
          <p>{t('Cancels on {0}', new Date(cancellationEnd).toLocaleDateString(document.documentElement.lang || undefined))}</p>}
        {shortcuts && needsPayment.includes(subscription.status) &&
          <p>{t('Update your payment method in Stripe to recover your subscription.')}</p>}
      </div>}
      {view.hasCustomer && <div className="iv-acct-actions">
        {canPay && live.length === 1 && needsPayment.includes(subscription.status) && shortcuts &&
          <Button type="button" variant="primary" disabled={disabled} onClick={() => portal('pay_open_invoice')}>{t('Pay outstanding invoice')}</Button>}
        <Button type="button" disabled={disabled} onClick={() => portal()}>{t('Manage or cancel in Stripe')}</Button>
        {canPay && canUpdate && shortcuts && <Button type="button" disabled={disabled} onClick={() => portal('subscription_update')}>{t('Change plan in Stripe')}</Button>}
        {canPay && shortcuts && live.some(s => needsPayment.includes(s.status)) &&
          <Button type="button" disabled={disabled} onClick={() => portal('payment_method_update')}>{t('Update payment method')}</Button>}
        {cancellable && shortcuts &&
          <Button type="button" disabled={disabled} onClick={() => portal('subscription_cancel')}>{t('Cancel subscription in Stripe')}</Button>}
      </div>}
    </>}
    {(error || view) && <Button type="button" variant="ghost" disabled={disabled} onClick={() => {
      reconcile.current = true
      setActionError('')
      setRefreshing(true)
      setRefresh(n => n + 1)
    }}>{t('Refresh subscription')}</Button>}
  </section>
}
