// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { generateKeyPair, signEntitlement } from '../../../../supabase/functions/_shared/token.js'
import Billing, { stripeBillingUrl } from './Billing.jsx'

const userId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
let host, root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  localStorage.clear()
  vi.unstubAllGlobals()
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
  await vi.waitFor(() => expect(host.textContent).toContain('Upgrade to Pro'))
  const refresh = Array.from(host.querySelectorAll('button')).find(button => button.textContent.includes('Refresh subscription'))
  await act(async () => refresh.click())
  await vi.waitFor(() => expect(host.textContent).toContain('Payment overdue'))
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
  await vi.waitFor(() => expect(host.textContent).toContain('Cancels on ' + localDate(cancelAt)))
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
