// Supabase Edge Function "create-portal-session": see ../_shared/handlers.js for what it does and
// supabase/tests/handlers.test.mjs for every path it takes.
import { createPortalSession } from '../_shared/handlers.js'

import { edgeResponse } from '../_shared/observability.js'
import Stripe from 'npm:stripe@23.3.0'
import { hostedStripe } from '../_shared/hosted-stripe.js'

Deno.serve(req => {
  const env = Deno.env.toObject()
  return edgeResponse('portal', env, () => {
    const sdk = hostedStripe(Stripe, env.STRIPE_SECRET_KEY)
    return createPortalSession(req, env, fetch, sdk)
  })
})
