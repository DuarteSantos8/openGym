// The boot entry decides, before any app code has loaded, whether this is a first-run visitor
// whose first-rep screen it paints itself (IV07). Everything the rule reads is passed in, so it
// is tested as what it is: a decision about the address, the motion preference and the few local
// markers that say this device has been here before.
import { describe, expect, it } from 'vitest'
import { wantsFirstRep } from './entrance.js'

const env = ({ hash = '', search = '', reduced = false, stored = {}, demo = false } = {}) => ({
  demo,
  location: { hash, search },
  matchMedia: query => ({ matches: reduced && query.includes('reduced-motion') }),
  storage: { getItem: key => (key in stored ? stored[key] : null) },
})

describe('wantsFirstRep', () => {
  it('says yes for a device that has never been here, at the root', () => {
    expect(wantsFirstRep(env())).toBe(true)
    expect(wantsFirstRep(env({ hash: '#/home' }))).toBe(true)
  })

  it('says no to a visitor who has seen it or has a profile on this device', () => {
    for (const key of ['iv_first_rep_seen', 'gym_owner', 'gym_user', 'gym_guest']) {
      expect(wantsFirstRep(env({ stored: { [key]: '1' } })), key).toBe(false)
    }
  })

  it('says no when motion is reduced', () => {
    expect(wantsFirstRep(env({ reduced: true }))).toBe(false)
  })

  it('says no to a deep link, a query on the route, and a provider return', () => {
    expect(wantsFirstRep(env({ hash: '#/plan' }))).toBe(false)
    expect(wantsFirstRep(env({ hash: '#/home?start=1' }))).toBe(false)
    expect(wantsFirstRep(env({ search: '?oidc=abc' }))).toBe(false)
    expect(wantsFirstRep(env({ search: '?oidc-error=group' }))).toBe(false)
  })

  it('says no in the demo build', () => {
    expect(wantsFirstRep(env({ demo: true }))).toBe(false)
  })

  it('says no when storage cannot be read', () => {
    const denied = { ...env(), storage: { getItem() { throw new Error('denied') } } }
    expect(wantsFirstRep(denied)).toBe(false)
  })
})
