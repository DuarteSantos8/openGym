// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Login from './Login.jsx'
import { APP_NAME } from '../lib/brand.js'
import { startWebSignIn } from '../lib/oidc.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

/* The age question on the sign-in screen (lib/age-policy.js): asked before "Create new profile"
   or "Continue without account" go on, unless this device has answered it. Under 13 stops and
   stores nothing; 13 to 15 has no account and is offered this device instead. */
const mocks = vi.hoisted(() => {
  const state = { config: null, ageDevice: null, setGuest: null, setAgeBand: null, setAgeCreate: null, sheets: 0 }
  state.snapshot = () => ({
    config: state.config, S: {}, ageDevice: state.ageDevice, setAgeBand: state.setAgeBand, setAgeCreate: state.setAgeCreate,
    setUser: () => {}, adoptProfile: () => {}, setGuest: state.setGuest, loadConfig: async () => state.config,
    pushState: () => {}, pullState: () => {},
  })
  return state
})
vi.mock('../lib/edition.js', () => ({ isCloud: () => false }))
vi.mock('../store/useStore.js', () => {
  const useStore = selector => selector ? selector(mocks.snapshot()) : mocks.snapshot()
  useStore.getState = mocks.snapshot
  return { useStore, hasData: () => false }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: vi.fn(), openSheet: () => { mocks.sheets++; return {} } })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
vi.mock('../lib/api.js', () => ({
  webauthnOK: () => true, passkeyLogin: vi.fn(), passkeyRegister: vi.fn(), BIO: 'your fingerprint', bio: () => 'your fingerprint',
  api: vi.fn(), passkeyAssertion: vi.fn(), passwordLogin: vi.fn(), passwordRegister: vi.fn(), passwordResetRedeem: vi.fn(),
}))
vi.mock('../lib/demo.js', () => ({ DEMO: false, REPO: 'https://example.invalid' }))
// The provider's sign-in leaves the page; here it only counts the trips.
vi.mock('../lib/oidc.js', async importOriginal => ({ ...(await importOriginal()), startWebSignIn: vi.fn(async () => {}) }))
vi.mock('../sheets.jsx', () => ({ askAddDeviceData: vi.fn(), confirmSheet: vi.fn() }))

const mounted = []
let rerender = () => {}
function mount() {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push({ root, host })
  rerender = () => act(() => root.render(<MemoryRouter initialEntries={['/home']}><Login key={mocks.ageDevice || 'none'} /></MemoryRouter>))
  act(() => root.render(<MemoryRouter initialEntries={['/home']}><Login /></MemoryRouter>))
  return host
}
const buttons = host => [...host.querySelectorAll('button')].map(b => b.textContent)
const tap = (host, text) => act(() => { [...host.querySelectorAll('button')].find(b => b.textContent === text).click() })
const ACCOUNT_WAYS = ['Sign in with passkey', 'Sign in with password', 'Create new profile', 'Use a code from your other device', 'Lost access?']

beforeEach(() => {
  mocks.config = { allow_guest: true }
  mocks.ageDevice = null
  mocks.sheets = 0
  mocks.setGuest = vi.fn()
  mocks.setAgeBand = vi.fn(band => { mocks.ageDevice = band })
  mocks.setAgeCreate = vi.fn()
})
afterEach(() => { act(() => { mounted.splice(0).forEach(({ root, host }) => { root.unmount(); host.remove() }) }) })

describe('the age question on the sign-in screen', () => {
  it('comes before "Continue without account", with four answers and why it is asked', () => {
    const page = mount()
    tap(page, 'Continue without account')
    expect(mocks.setGuest).not.toHaveBeenCalled()
    expect(page.querySelector('h1').textContent).toBe('How old are you?')
    expect(page.textContent).toContain('So we can set things up right for you. We only keep the age range.')
    expect(buttons(page)).toEqual(['Under 13', '13 to 15', '16 or 17', '18 or older', 'Back'])
    expect(page.querySelector('[role="group"]').getAttribute('aria-labelledby')).toBe('age-q-t')
    tap(page, '13 to 15')
    expect(mocks.setAgeBand).toHaveBeenCalledWith('young', { profile: false })
    expect(mocks.setGuest).toHaveBeenCalledWith(true, { answeredBand: 'young' })
  })

  it('under 13 stops, stores nothing, and Back goes back to the question', () => {
    const page = mount()
    tap(page, 'Create new profile')
    tap(page, 'Under 13')
    expect(page.textContent).toContain(APP_NAME + ' is made for people 13 and older.')
    expect(buttons(page)).toEqual(['Back'])
    expect(mocks.setAgeBand).not.toHaveBeenCalled()
    expect(mocks.setGuest).not.toHaveBeenCalled()
    expect(mocks.sheets).toBe(0)
    tap(page, 'Back')
    expect(buttons(page)).toContain('18 or older')
  })

  it('13 to 15 on the way to a profile gets no account: this device instead, said plainly', () => {
    const page = mount()
    tap(page, 'Create new profile')
    tap(page, '13 to 15')
    expect(mocks.setAgeBand).toHaveBeenCalledWith('young', { profile: false })
    expect(mocks.sheets).toBe(0)
    expect(page.textContent).toContain('Accounts start at 16')
    expect(page.textContent).toContain('You can use ' + APP_NAME + ' on this device without one. Your workouts stay on this device.')
    tap(page, 'Continue')
    expect(mocks.setGuest).toHaveBeenCalledWith(true)
  })

  it('16 or 17 and 18 or older go on to make the profile', () => {
    for (const [answer, band] of [['16 or 17', 'teen'], ['18 or older', 'adult']]) {
      mocks.ageDevice = null
      mocks.sheets = 0
      const page = mount()
      tap(page, 'Create new profile')
      tap(page, answer)
      // This device only; the new account takes it through setAgeCreate, no other account does.
      expect(mocks.setAgeBand).toHaveBeenLastCalledWith(band, { profile: false })
      expect(mocks.setAgeCreate).toHaveBeenLastCalledWith(band)
      expect(mocks.sheets).toBe(1)
      expect(mocks.setGuest).not.toHaveBeenCalled()
    }
  })

  it('a device that answered 13 to 15 is offered no way to an account, and can answer again', () => {
    mocks.ageDevice = 'young'
    const page = mount()
    for (const b of ACCOUNT_WAYS) expect(buttons(page)).not.toContain(b)
    expect(buttons(page)).toEqual(['Continue without account', 'Not you, or picked the wrong age?'])
    tap(page, 'Not you, or picked the wrong age?')
    tap(page, '18 or older')
    // Only this device's answer changes: the guest profile loaded here keeps its own band, and a
    // guest goes by the younger of the two (lib/age-policy.js effectiveBand).
    expect(mocks.setAgeBand).toHaveBeenCalledWith('adult', { profile: false })
    expect(mocks.setAgeBand).not.toHaveBeenCalledWith('adult')
    expect(mocks.setAgeCreate).not.toHaveBeenCalled()
    expect(mocks.setGuest).not.toHaveBeenCalled()
    rerender()
    expect(buttons(page)).toContain('Create new profile')
  })

  it('a device that answered already is not asked again for the guest profile, but is for a new account', () => {
    mocks.ageDevice = 'adult'
    const page = mount()
    tap(page, 'Continue without account')
    expect(mocks.setGuest).toHaveBeenCalledWith(true)
    tap(page, 'Create new profile')
    expect(mocks.sheets).toBe(0)
    expect(page.textContent).toContain('How old are you?')
    tap(page, '16 or 17')
    expect(mocks.setAgeCreate).toHaveBeenLastCalledWith('teen')
    expect(mocks.sheets).toBe(1)
  })
})

/* "Sign in with {provider}" can make a profile on the server (api/oidc/routes.js), so it waits for
   the same answer creating one does, wherever this device has none. */
describe('the age question before the provider sign-in', () => {
  const SSO = 'Sign in with Acme'
  beforeEach(() => {
    mocks.config = { allow_guest: true, oidc: { label: 'Acme' } }
    startWebSignIn.mockClear()
  })

  it('with no answer on this device, asks first and leaves only after it', () => {
    const page = mount()
    tap(page, SSO)
    expect(startWebSignIn).not.toHaveBeenCalled()
    expect(page.querySelector('h1').textContent).toBe('How old are you?')
    tap(page, 'Under 13')
    expect(page.textContent).toContain(APP_NAME + ' is made for people 13 and older.')
    expect(mocks.setAgeBand).not.toHaveBeenCalled()
    expect(startWebSignIn).not.toHaveBeenCalled()
  })

  it('13 to 15 never leaves for the provider and gets no account', () => {
    const page = mount()
    tap(page, SSO)
    tap(page, '13 to 15')
    expect(mocks.setAgeBand).toHaveBeenCalledWith('young', { profile: false })
    expect(startWebSignIn).not.toHaveBeenCalled()
    expect(mocks.setAgeCreate).not.toHaveBeenCalled()
    expect(page.textContent).toContain('Accounts start at 16')
    tap(page, 'Continue')
    expect(mocks.setGuest).toHaveBeenCalledWith(true)
    expect(startWebSignIn).not.toHaveBeenCalled()
  })

  it('a device that answered 13 to 15 is not offered the provider sign-in', () => {
    mocks.ageDevice = 'young'
    const page = mount()
    expect(buttons(page)).not.toContain(SSO)
  })

  it('16 or older goes on to the provider', () => {
    for (const [answer, band] of [['16 or 17', 'teen'], ['18 or older', 'adult']]) {
      mocks.ageDevice = null
      startWebSignIn.mockClear()
      const page = mount()
      tap(page, SSO)
      tap(page, answer)
      expect(mocks.setAgeBand).toHaveBeenLastCalledWith(band, { profile: false })
      expect(startWebSignIn).toHaveBeenCalledTimes(1)
    }
  })

  it('a device that answered 16 or older is not asked again', () => {
    mocks.ageDevice = 'adult'
    const page = mount()
    tap(page, SSO)
    expect(page.textContent).not.toContain('How old are you?')
    expect(startWebSignIn).toHaveBeenCalledTimes(1)
  })
})
