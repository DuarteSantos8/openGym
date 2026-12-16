// A dedicated sandbox key takes precedence. Never silently downgrade an
// explicitly supplied key or allow a production key in the active slot.
export function sandboxConfig(env) {
  if (env.IRONVANE_STRIPE_SANDBOX !== '1') throw new Error('test mode opt-in required')
  const key = env.STRIPE_TEST_SECRET_KEY ?? env.STRIPE_SECRET_KEY
  if (!/^(sk|rk)_test_[A-Za-z0-9]+$/.test(key || '')) throw new Error('Stripe sandbox secret required')
  const ids = [...new Set((env.STRIPE_TEST_PRICE_IDS ?? env.STRIPE_PRICE_IDS ?? '').split(',').map(id => id.trim()))]
  if (!ids.length || ids.some(id => !/^price_[a-zA-Z0-9]+$/.test(id))) throw new Error('Stripe sandbox price ids required')
  return { key, ids }
}
