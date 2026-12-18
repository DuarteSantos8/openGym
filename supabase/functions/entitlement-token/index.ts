// Supabase Edge Function "entitlement-token": see ../_shared/handlers.js for what it does and
// supabase/tests/handlers.test.mjs for every path it takes.
import { entitlementToken } from '../_shared/handlers.js'

import { edgeResponse } from '../_shared/observability.js'

Deno.serve(req => {
  const env = Deno.env.toObject()
  return edgeResponse('entitlement', env, () => {
    return entitlementToken(req, env, fetch)
  })
})
