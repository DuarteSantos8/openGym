// Supabase Edge Function "stripe-webhook": see ../_shared/handlers.js for what it does and
// supabase/tests/handlers.test.mjs for every path it takes.
import { stripeWebhook } from '../_shared/handlers.js'

import { edgeResponse } from '../_shared/observability.js'
import Stripe from 'npm:stripe@23.3.0'
import { hostedStripe } from '../_shared/hosted-stripe.js'

Deno.serve(req => {
  const env = Deno.env.toObject()
  return edgeResponse('webhook', env, () => {
    const sdk = hostedStripe(Stripe, env.STRIPE_SECRET_KEY)
    return stripeWebhook(req, env, fetch, Math.floor(Date.now() / 1000), sdk.verify)
  })
})
