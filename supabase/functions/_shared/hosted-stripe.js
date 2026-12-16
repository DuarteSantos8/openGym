// Supply the same pinned Stripe SDK in Deno and the Node acceptance runner.
import { StripeSignatureError } from './stripe.js'

export function hostedStripe(Stripe, key, fetchImpl = fetch) {
  let instance
  const client = () => instance ??= new Stripe(key, {
    httpClient: Stripe.createFetchHttpClient(fetchImpl),
    telemetry: false, timeout: 12000, maxNetworkRetries: 1,
  })
  const crypto = Stripe.createSubtleCryptoProvider()
  return {
    checkout: (params, idempotencyKey) => client().checkout.sessions.create(params, { idempotencyKey }),
    portal: params => client().billingPortal.sessions.create(params),
    async verify(raw, header, secret, { nowSec = Math.floor(Date.now() / 1000) } = {}) {
      if (!secret) throw new StripeSignatureError('header')
      const event = await client().webhooks.constructEventAsync(raw, header, secret, 300, crypto, nowSec * 1000)
      // The SDK checks old timestamps. Keep the existing upper bound too.
      const timestamp = /(?:^|,)t=(\d+)(?:,|$)/.exec(header)
      if (!timestamp || Math.abs(nowSec - Number(timestamp[1])) > 300) throw new StripeSignatureError('timestamp')
      if (!event?.id || typeof event.type !== 'string' || typeof event.livemode !== 'boolean') throw new StripeSignatureError('signature')
      return event
    },
  }
}
