// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { generateKeyPair, signEntitlement } from '../../../../supabase/functions/_shared/token.js'
import * as entitlement from '../../lib/cloud/entitlement.js'
import Billing, { stripeBillingUrl } from './Billing.jsx'

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
let host, root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(window.location, 'assign').mockImplementation(() => {})
  vi.spyOn(entitlement, 'verifyEntitlement')
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  localStorage.clear()
  sessionStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const monthly = { id: 'price_month', amount: 500, currency: 'usd', interval: 'month', count: 1 }
const annual = { id: 'price_year', amount: 5000, currency: 'usd', interval: 'year', count: 1 }
const button = words => Array.from(host.querySelectorAll('button')).find(el => el.textContent.includes(words))
// Crypto may finish in a later task than the React render that requested it.
const settleVerification = () => act(async () => { await entitlement.verifyEntitlement.mock.results.at(-1)?.value })

async function locker({ features = [], billing = {}, route = 'plans' } = {}) {
  const { publicJwk, privateJwk } = await generateKeyPair()
  const token = await signEntitlement({ sub: userId, features, nowSec: Math.floor(Date.now() / 1000) }, privateJwk)
  const reply = { status: 200, data: { token, billing: { subscriptions: [], plans: [monthly, annual], hasCustomer: false, ...billing } } }
  const fn = vi.fn(async name => name === 'entitlement-token' ? reply : { status: 200, data: { url: 'https://checkout.stripe.com/c/pay/test' } })
  const go = vi.fn()
  const client = { fn, auth: { session: () => ({ user: { id: userId } }) } }
  const render = async returnState => {
    await act(async () => root.render(<Billing key={returnState} client={client} userId={userId} verifier={JSON.stringify(publicJwk)} returnState={returnState} go={go} />))
    await settleVerification()
    expect(button('Refresh subscription')).toBeDefined()
  }
  await render(route)
  return { fn, go, render, reply }
}

test('shows both configured frequencies, resumes the same price and only replaces on an explicit switch after cancellation', async () => {
  const { fn, go, render } = await locker()
  expect(host.textContent).toContain('$5.00 per month')
  expect(host.textContent).toContain('$50.00 per year')
  expect(host.textContent).toContain('Workout logging, plans, exercise guidance and local backup.')
  await act(async () => button('per month').click())
  expect(fn).toHaveBeenLastCalledWith('create-checkout-session', { priceId: monthly.id, returnToBilling: true })
  expect(go).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/test')
  await render('cancelled')
  expect(host.textContent).toContain('Checkout canceled.')
  expect(go).toHaveBeenCalledTimes(1)
  await act(async () => button('Resume checkout').click())
  expect(fn).toHaveBeenLastCalledWith('create-checkout-session', { priceId: monthly.id, returnToBilling: true })
  await act(async () => button('Switch to').click())
  expect(fn).toHaveBeenLastCalledWith('create-checkout-session', { priceId: annual.id, returnToBilling: true, replaceCanceledCheckout: true })
})

test('an uncorroborated cancellation cannot replace a prior checkout', async () => {
  const { fn } = await locker({ route: 'cancelled' })
  expect(button('Switch to')).toBeUndefined()
  fn.mockResolvedValueOnce({ status: 409, data: { error: 'checkout_pending' } })
  await act(async () => button('per month').click())
  expect(fn).toHaveBeenLastCalledWith('create-checkout-session', { priceId: monthly.id, returnToBilling: true })
  expect(host.querySelector('[role="alert"]').textContent).toContain('Another checkout')
})

test.each([
  ['past_due', false, false, 'Payment overdue'],
  ['unpaid', false, false, 'Unpaid'],
  ['past_due', false, true, 'Payment overdue'],
  ['active', true, false, 'Waiting for subscription confirmation'],
  ['active', true, true, 'Waiting for subscription confirmation'],
  ['active', false, true, 'Checkout complete. Pro is active.'],
])('delayed checkout %s, pending=%s, signed Pro=%s', async (status, pending, pro, message) => {
  const billing = {
    hasCustomer: true, paymentPending: pending,
    subscriptions: [{ status, price_id: monthly.id, payment_pending: pending }],
  }
  await locker({ billing, route: 'done', features: pro ? ['pro'] : [] })
  expect(host.querySelector('[role="status"]').textContent).toContain(message)
  expect(host.querySelector('[data-current="true"] dt').textContent).toBe(pro ? 'Pro' : 'Free')
  if (pending) expect(host.querySelector('.iv-billing-period').textContent).not.toContain('Active')
  if (status !== 'active') {
    expect(button('Pay outstanding invoice')).toBeDefined()
    expect(host.textContent).not.toMatch(/pending|waiting|checkout complete/i)
  }
})

test('a delayed failure replaces the waiting message on focus and survives reconciliation', async () => {
  const { reply } = await locker({ route: 'done', billing: {
    hasCustomer: true, paymentPending: true,
    subscriptions: [{ status: 'active', price_id: monthly.id, payment_pending: true }],
  } })
  const status = () => host.querySelector('[role="status"]').textContent
  expect(status()).toContain('Waiting')
  reply.data.billing = {
    ...reply.data.billing, paymentPending: false,
    subscriptions: [{ status: 'past_due', price_id: monthly.id, payment_pending: false }],
  }
  await act(async () => window.dispatchEvent(new Event('focus')))
  await settleVerification()
  expect(status()).toBe('Payment overdue')
  reply.data.billing.reconciliation = 'synced'
  await act(async () => button('Refresh subscription').click())
  await settleVerification()
  expect(status()).toBe('Payment overdue')
  expect(button('Pay outstanding invoice')).toBeDefined()
  expect(button('Upgrade to Pro')).toBeUndefined()
})

test.each(['no-subscriptions', 'no-customer', 'conflict'])('checkout refresh under review (%s) declares neither success nor failure', async reconciliation => {
  const { reply } = await locker({ route: 'done', features: ['pro'], billing: {
    hasCustomer: true, paymentPending: false, subscriptions: [{ status: 'active', price_id: monthly.id }],
  } })
  expect(host.textContent).toContain('Checkout complete.')
  reply.data.billing.reconciliation = reconciliation
  await act(async () => button('Refresh subscription').click())
  await settleVerification()
  expect(host.querySelector('[role="alert"]').textContent).toContain('Check your subscription in Stripe')
  expect(host.textContent).not.toMatch(/checkout (complete|did not complete)|try again/i)
  expect(host.querySelector('[data-current="true"] dt').textContent).toBe('Pro')
  expect(button('Upgrade to Pro')).toBeUndefined()
})

test.each([['incomplete_expired', 'Expired'], ['canceled', 'Canceled']])('a pending debit that becomes %s cannot claim checkout success from earlier coverage', async (status, label) => {
  const { reply } = await locker({ route: 'done', features: ['pro'], billing: {
    hasCustomer: true, paymentPending: true, subscriptions: [{ status: 'incomplete', price_id: monthly.id }],
  } })
  expect(host.textContent).toContain('Waiting for subscription confirmation')
  reply.data.billing = { ...reply.data.billing, paymentPending: false, subscriptions: [{ status, price_id: monthly.id }] }
  await act(async () => window.dispatchEvent(new Event('focus')))
  await settleVerification()
  expect(host.querySelector('[role="status"]').textContent).toBe(label)
  expect(host.querySelector('[data-current="true"] dt').textContent).toBe('Pro')
  expect(host.textContent).not.toMatch(/pending|waiting|checkout complete/i)
  expect(button('Upgrade to Pro')).toBeUndefined()
  reply.data.billing.reconciliation = 'synced'
  await act(async () => button('Refresh subscription').click())
  await settleVerification()
  delete reply.data.billing.reconciliation
  await act(async () => window.dispatchEvent(new Event('focus')))
  await settleVerification()
  expect(host.querySelector('[role="status"]').textContent).toBe(label)
})

test('prior coverage and old canceled history do not settle a new checkout', async () => {
  const { reply } = await locker({ route: 'done', features: ['pro'], billing: {
    hasCustomer: true, paymentPending: false, subscriptions: [{ status: 'canceled', price_id: annual.id }],
  } })
  expect(host.querySelector('[role="status"]').textContent).toContain('Waiting for subscription confirmation')
  expect(host.textContent).not.toContain('Checkout complete.')
  reply.data.billing.reconciliation = 'synced'
  await act(async () => button('Refresh subscription').click())
  await settleVerification()
  expect(host.querySelector('[role="status"]').textContent).toContain('still pending')
  expect(host.textContent).not.toMatch(/canceled|checkout complete/i)
})

test.each([annual.id, monthly.id])('recognizes a newly expired plan alongside older %s history during refresh', async price_id => {
  const older = { status: 'canceled', price_id }
  const { reply } = await locker({ route: 'done', features: ['pro'], billing: {
    hasCustomer: true, paymentPending: true, subscriptions: [older, { status: 'incomplete', price_id: monthly.id }],
  } })
  reply.data.billing = { ...reply.data.billing, reconciliation: 'synced', paymentPending: false,
    subscriptions: [older, { status: 'incomplete_expired', price_id: monthly.id }],
  }
  await act(async () => button('Refresh subscription').click())
  await settleVerification()
  expect(host.querySelector('[role="status"]').textContent).toBe('Expired')
  expect(host.textContent).not.toMatch(/canceled|pending|checkout complete/i)
})

test('an unchanged cancellation for the same price is not the pending checkout ending', async () => {
  const older = { status: 'canceled', price_id: monthly.id }
  const { reply } = await locker({ route: 'done', features: ['pro'], billing: {
    hasCustomer: true, paymentPending: true, subscriptions: [older, { status: 'incomplete', price_id: monthly.id }],
  } })
  reply.data.billing = { ...reply.data.billing, paymentPending: false, subscriptions: [older] }
  await act(async () => window.dispatchEvent(new Event('focus')))
  await settleVerification()
  expect(host.querySelector('[role="status"]').textContent).toContain('Waiting')
  expect(host.textContent).not.toMatch(/canceled|checkout complete/i)
})

test('an older overdue subscription does not end polling for a separate pending plan', async () => {
  const { reply } = await locker({ route: 'done', features: ['pro'], billing: {
    hasCustomer: true, paymentPending: true, subscriptions: [
      { status: 'past_due', price_id: annual.id },
      { status: 'active', price_id: monthly.id, payment_pending: true },
    ],
  } })
  const status = () => host.querySelector('[role="status"]').textContent
  expect(status()).toContain('Waiting for subscription confirmation')
  reply.data.billing = { ...reply.data.billing, paymentPending: false, subscriptions: [
    { status: 'past_due', price_id: annual.id },
    { status: 'canceled', price_id: monthly.id },
  ] }
  await act(async () => window.dispatchEvent(new Event('focus')))
  await settleVerification()
  expect(status()).toBe('Canceled')
  expect(host.textContent).toContain('Payment overdue')
})

test('pending payment blocks duplicate checkout and does not grant Pro from the return route', async () => {
  const { fn } = await locker({ billing: { paymentPending: true }, route: 'done' })
  expect(button('Upgrade to Pro')).toBeUndefined()
  expect(host.textContent).toContain('Waiting for subscription confirmation')
  expect(host.textContent).not.toContain('Pro is active')
  expect(fn).toHaveBeenCalledWith('entitlement-token', { billing: true })
  await act(async () => button('Refresh subscription').click())
  expect(fn).toHaveBeenLastCalledWith('entitlement-token', { billing: true, reconcile: true })
  await settleVerification()
  expect(button('Refresh subscription').disabled).toBe(false)
  await act(async () => window.dispatchEvent(new Event('focus')))
  await settleVerification()
  expect(fn).toHaveBeenLastCalledWith('entitlement-token', { billing: true })
})

test('pending payment without a return route still suppresses checkout', async () => {
  await locker({ billing: { paymentPending: true } })
  expect(button('Upgrade to Pro')).toBeUndefined()
  expect(host.textContent).toContain('Subscription confirmation is still pending')
})

test.each([['monthly only', [monthly]], ['duplicate price', [monthly, monthly]], ['no prices', []]])(
  '%s keeps management and cancellation without offering an unavailable plan change', async (_, plans) => {
    await locker({ features: ['pro'], billing: {
      plans, hasCustomer: true, paymentPending: false, subscriptions: [{ status: 'active', price_id: monthly.id }],
    } })
    expect(button('Change plan in Stripe')).toBeUndefined()
    expect(button('Manage or cancel in Stripe')).toBeDefined()
    expect(button('Cancel subscription in Stripe')).toBeDefined()
  },
)

test('uses confirmed plan coverage, allows updating one subscription and preserves verified state through transient failures', async () => {
  const { fn, go } = await locker({ features: ['pro'], billing: {
    hasCustomer: true, paymentPending: false, subscriptions: [{ status: 'active', price_id: annual.id }],
  } })
  expect(host.textContent).toContain('$50.00 per year')
  expect(button('Upgrade to Pro')).toBeUndefined()
  fn.mockResolvedValueOnce({ status: 200, data: { url: 'https://billing.stripe.com/p/synthetic' } })
  await act(async () => button('Change plan in Stripe').click())
  expect(fn).toHaveBeenLastCalledWith('create-portal-session', { returnToBilling: true, action: 'subscription_update' })
  expect(go).toHaveBeenCalledWith('https://billing.stripe.com/p/synthetic')
  fn.mockResolvedValueOnce({ status: 503 })
  await act(async () => button('Refresh subscription').click())
  expect(host.textContent).toContain('Could not verify')
  expect(host.textContent).toContain('$50.00 per year')
  fn.mockResolvedValueOnce({ status: 401 })
  await act(async () => button('Refresh subscription').click())
  expect(host.textContent).not.toContain('$50.00 per year')
  expect(host.querySelector('[role="alert"]').textContent).toContain('Sign in')
})

test('with more than one live subscription, the general portal handles selection', async () => {
  await locker({ features: ['pro'], billing: {
    hasCustomer: true, paymentPending: false, subscriptions: [{ status: 'active' }, { status: 'trialing' }],
  } })
  expect(button('Manage or cancel in Stripe')).toBeDefined()
  expect(button('Change plan in Stripe')).toBeUndefined()
  expect(button('Cancel subscription in Stripe')).toBeUndefined()
})

test('settled subscriptions confirm checkout together and keep plan selection in the general portal', async () => {
  const { reply } = await locker({ route: 'done', features: ['pro'], billing: {
    hasCustomer: true, paymentPending: false, subscriptions: [{ status: 'active' }, { status: 'trialing' }],
  } })
  expect(host.querySelector('[role="status"]').textContent).toContain('Checkout complete.')
  reply.data.billing.reconciliation = 'synced'
  await act(async () => button('Refresh subscription').click())
  await settleVerification()
  expect(host.querySelector('[role="status"]').textContent).toContain('Checkout complete.')
  expect(button('Manage or cancel in Stripe')).toBeDefined()
  expect(button('Change plan in Stripe')).toBeUndefined()
  expect(button('Cancel subscription in Stripe')).toBeUndefined()
})

test.each([['past_due', 'Payment overdue'], ['unpaid', 'Unpaid']])('a second %s subscription prevents a false checkout confirmation', async (status, label) => {
  await locker({ route: 'done', features: ['pro'], billing: {
    hasCustomer: true, paymentPending: false, subscriptions: [{ status: 'active' }, { status }],
  } })
  expect(host.querySelector('[role="status"]').textContent).toBe(label)
  expect(host.textContent).not.toMatch(/checkout complete|pending|waiting|try again/i)
  expect(host.textContent).toContain('Check your subscription in Stripe')
  expect(button('Manage or cancel in Stripe')).toBeDefined()
  expect(button('Pay outstanding invoice')).toBeUndefined()
})

test('a departed account cannot redirect a later visitor', async () => {
  const { fn, go } = await locker()
  let finish
  fn.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  await act(async () => button('per month').click())
  expect(button('per year').disabled).toBe(true)
  expect(host.textContent).toContain('Opening Stripe')
  act(() => root.render(null))
  await act(async () => finish({ status: 200, data: { url: 'https://checkout.stripe.com/c/pay/test' } }))
  expect(go).not.toHaveBeenCalled()
  expect(window.location.assign).not.toHaveBeenCalled()
})

test('unavailable choices and choices saved for a different account cannot trigger a replacement', async () => {
  const { fn, reply, render } = await locker()
  await act(async () => button('per month').click())
  reply.data.billing.plans = [annual]
  await render('cancelled')
  expect(button('Resume checkout')).toBeUndefined()
  expect(button('Switch to')).toBeUndefined()
  await render('plans')
  reply.data.billing.plans = [monthly, annual]
  sessionStorage.setItem('opengym.cloud.checkout-choice', JSON.stringify({ userId: 'another', priceId: monthly.id, until: Date.now() + 60000 }))
  await render('cancelled')
  expect(button('Resume checkout')).toBeUndefined()
  await act(async () => button('per year').click())
  expect(fn).toHaveBeenLastCalledWith('create-checkout-session', { priceId: annual.id, returnToBilling: true })
})

test.each(['active', 'past_due', 'incomplete'])('inconsistent %s history retains access to the general portal only', async status => {
  const { reply } = await locker({ features: ['pro'], billing: {
    hasCustomer: true, paymentPending: false, subscriptions: [{ status, price_id: annual.id }],
  } })
  reply.data.billing.reconciliation = 'no-subscriptions'
  await act(async () => button('Refresh subscription').click())
  await settleVerification()
  expect(button('Update payment method')).toBeUndefined()
  expect(button('Pay outstanding invoice')).toBeUndefined()
  expect(host.textContent).toContain('Check your subscription in Stripe before making changes.')
  expect(button('Manage or cancel in Stripe')).toBeDefined()
  expect(button('Change plan in Stripe')).toBeUndefined()
  expect(button('Cancel subscription in Stripe')).toBeUndefined()
})

test('offers a configured price then refreshes into overdue Pro and payment recovery', async () => {
  const { publicJwk, privateJwk } = await generateKeyPair()
  const nowSec = Math.floor(Date.now() / 1000)
  const [free, pro] = await Promise.all([[], ['pro']].map(features => signEntitlement({ sub: userId, features, nowSec }, privateJwk)))
  const billing = { subscriptions: [], plans: [{ id: 'price_month', amount: 500, currency: 'usd', interval: 'month', count: 1 }], hasCustomer: false }
  const fn = vi.fn()
    .mockResolvedValueOnce({ status: 200, data: { token: free, billing } })
    .mockResolvedValueOnce({ status: 200, data: { token: pro, billing: { ...billing, hasCustomer: true, subscriptions: [{ status: 'past_due', current_period_end: '2030-01-01T00:00:00Z' }] } } })
  const client = { fn, auth: { session: () => ({ user: { id: userId } }) } }
  await act(async () => root.render(<Billing client={client} userId={userId} verifier={JSON.stringify(publicJwk)} />))
  await settleVerification()
  expect(host.textContent).toContain('Upgrade to Pro')
  const refresh = Array.from(host.querySelectorAll('button')).find(button => button.textContent.includes('Refresh subscription'))
  await act(async () => refresh.click())
  await settleVerification()
  expect(host.textContent).toContain('Payment overdue')
  expect(host.textContent).toContain('Manage or cancel in Stripe')
  expect(host.textContent).toContain('Update your payment method')
  expect(host.textContent).not.toContain('Upgrade to Pro')
})

test('accepts exact hosted Stripe destinations and rejects deceptive redirects', () => {
  const origin = 'https://checkout.stripe.com'
  expect(stripeBillingUrl(origin + '/c/pay/synthetic', origin)).toBe(origin + '/c/pay/synthetic')
  expect(() => stripeBillingUrl('https://checkout.stripe.com.example.org', origin)).toThrow()
  expect(() => stripeBillingUrl('https://fake@checkout.stripe.com', origin)).toThrow()
})

test('shows the scheduled cancellation date when it differs from the current period end', async () => {
  const { publicJwk, privateJwk } = await generateKeyPair()
  const token = await signEntitlement({ sub: userId, features: ['pro'], nowSec: Math.floor(Date.now() / 1000) }, privateJwk)
  const cancelAt = '2030-06-15T12:00:00Z'
  const periodEnd = '2030-05-15T12:00:00Z'
  const subscriptions = [{ status: 'active', cancel_at_period_end: true, cancel_at: cancelAt, current_period_end: periodEnd }]
  const fn = vi.fn().mockResolvedValue({ status: 200, data: { token, billing: { subscriptions, plans: [], hasCustomer: true } } })
  const client = { fn, auth: { session: () => ({ user: { id: userId } }) } }
  await act(async () => root.render(<Billing client={client} userId={userId} verifier={JSON.stringify(publicJwk)} />))
  const localDate = value => new Date(value).toLocaleDateString(document.documentElement.lang || undefined)
  await settleVerification()
  expect(host.textContent).toContain('Cancels on ' + localDate(cancelAt))
  expect(host.textContent).toContain('Current billing period ends ' + localDate(periodEnd))
  expect(host.textContent).not.toContain('Cancels on ' + localDate(periodEnd))
})

test('under 18 (canPay false): no plan to buy, and a subscription that exists can still be managed', async () => {
  const { publicJwk, privateJwk } = await generateKeyPair()
  const token = await signEntitlement({ sub: userId, features: [], nowSec: Math.floor(Date.now() / 1000) }, privateJwk)
  const billing = { subscriptions: [], plans: [{ id: 'price_month', amount: 500, currency: 'usd', interval: 'month', count: 1 }], hasCustomer: true }
  const fn = vi.fn().mockResolvedValue({ status: 200, data: { token, billing } })
  const client = { fn, auth: { session: () => ({ user: { id: userId } }) } }
  await act(async () => root.render(<Billing client={client} userId={userId} verifier={JSON.stringify(publicJwk)} canPay={false} />))
  await vi.waitFor(() => expect(host.textContent).toContain('Paid plans start at 18.'))
  expect(host.textContent).not.toContain('Upgrade to Pro')
  expect(host.textContent).toContain('Manage or cancel in Stripe')
})

test('no age answered yet (onAskAge): no plan to buy, a way to answer instead, and managing still there', async () => {
  const { publicJwk, privateJwk } = await generateKeyPair()
  const token = await signEntitlement({ sub: userId, features: [], nowSec: Math.floor(Date.now() / 1000) }, privateJwk)
  const billing = { subscriptions: [], plans: [{ id: 'price_month', amount: 500, currency: 'usd', interval: 'month', count: 1 }], hasCustomer: true }
  const fn = vi.fn().mockResolvedValue({ status: 200, data: { token, billing } })
  const client = { fn, auth: { session: () => ({ user: { id: userId } }) } }
  const onAskAge = vi.fn()
  await act(async () => root.render(<Billing client={client} userId={userId} verifier={JSON.stringify(publicJwk)} canPay={false} onAskAge={onAskAge} />))
  await vi.waitFor(() => expect(host.querySelector('[data-age-ask]')).not.toBeNull())
  expect(host.textContent).not.toContain('Upgrade to Pro')
  expect(host.textContent).not.toContain('Paid plans start at 18.')
  expect(host.textContent).toContain('Manage or cancel in Stripe')
  await act(async () => host.querySelector('[data-age-ask] button').click())
  expect(onAskAge).toHaveBeenCalledTimes(1)
})

test('a partial price read keeps available offers and explains how to retry', async () => {
  const { fn } = await locker({ billing: { plans: [monthly], pricingUnavailable: true } })
  expect(button('per month').disabled).toBe(false)
  expect(button('per year')).toBeUndefined()
  expect(host.textContent).toContain('Pricing is temporarily unavailable.')
  await act(async () => button('Refresh subscription').click())
  await settleVerification()
  expect(fn).toHaveBeenCalledTimes(2)
})

test('a missing portal customer stays hidden during a transient refresh failure', async () => {
  const { fn } = await locker({ billing: { hasCustomer: true } })
  fn.mockResolvedValueOnce({ status: 404 }).mockResolvedValueOnce({ status: 503 })
  await act(async () => button('Manage or cancel in Stripe').click())
  expect(button('Manage or cancel in Stripe')).toBeUndefined()
  expect(button('Refresh subscription')).toBeDefined()
})

test('a conflicting reconciliation on the first read suppresses targeted actions', async () => {
  await locker({ features: ['pro'], billing: {
    hasCustomer: true, paymentPending: false, reconciliation: 'conflict',
    subscriptions: [{ status: 'past_due', price_id: annual.id }],
  } })
  expect(host.textContent).toContain('Check your subscription in Stripe before making changes.')
  expect(button('Pay outstanding invoice')).toBeUndefined()
  expect(button('Update payment method')).toBeUndefined()
  expect(button('Cancel subscription in Stripe')).toBeUndefined()
  expect(button('Manage or cancel in Stripe')).toBeDefined()
})

test('a verified refresh after a checkout return with nothing pending allows a fresh offer', async () => {
  const { fn } = await locker({ billing: { paymentPending: false }, route: 'done' })
  expect(button('Upgrade to Pro')).toBeUndefined()
  await act(async () => button('Refresh subscription').click())
  await settleVerification()
  expect(fn).toHaveBeenLastCalledWith('entitlement-token', { billing: true, reconcile: true })
  expect(host.textContent).toContain('Checkout did not complete')
  expect(button('Upgrade to Pro')).toBeDefined()
})

test('a stalled billing request times out and clears the busy state', async () => {
  const { fn } = await locker()
  fn.mockImplementationOnce(() => new Promise(() => {}))
  vi.useFakeTimers()
  try {
    await act(async () => { button('per month').click() })
    expect(button('per month').disabled).toBe(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(15000) })
    expect(host.textContent).toContain('Could not open Stripe')
    expect(button('per month').disabled).toBe(false)
  } finally { vi.useRealTimers() }
})
