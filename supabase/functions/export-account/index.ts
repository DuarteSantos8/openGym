// Supabase Edge Function "export-account": see ../_shared/account.js for what it does and
// supabase/tests/handlers.test.mjs for every path it takes.
import { exportAccount } from '../_shared/account.js'

import { edgeResponse } from '../_shared/observability.js'

Deno.serve(req => {
  const env = Deno.env.toObject()
  return edgeResponse('export', env, () => {
    return exportAccount(req, env, fetch)
  })
})
