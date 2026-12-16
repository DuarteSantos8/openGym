import { dbTiming, fail } from './http.js'

// Local platform logs only. Operation names come from the entry points. Do not
// copy headers, request fields, exception messages, provider ids or redirect URLs.
export async function edgeResponse(operation, env, run, log = console.info) {
  const start = performance.now()
  const timing = env[dbTiming] = { calls: 0, ms: 0 }
  let response
  try { response = await run() }
  catch {
    response = fail(env, 503, ['export', 'delete'].includes(operation) ? 'account_unavailable' : 'billing_unavailable')
  }
  const record = { operation, status: response.status, ms: Math.round(performance.now() - start),
    dbCalls: timing.calls, dbMs: Math.round(timing.ms) }
  if (operation === 'webhook' || operation === 'entitlement') {
    const body = await response.clone().json().catch(() => ({}))
    const result = body?.outcome || (body?.duplicate ? 'duplicate' : body?.billing?.reconciliation) || body?.error
    if (['duplicate', 'synced', 'orphan', 'ignored', 'billing_review', 'billing_in_progress', 'billing_mode',
      'no-customer', 'no-subscriptions', 'billing_unavailable', 'auth_unavailable'].includes(result)) record.result = result
  }
  log(record)
  return response
}
