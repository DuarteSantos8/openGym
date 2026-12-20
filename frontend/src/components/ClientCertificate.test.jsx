// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'

const phone = vi.hoisted(() => ({ selected: false }))
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, isPluginAvailable: () => true, getPlatform: () => 'ios' },
  registerPlugin: () => ({
    status: async () => ({ configured: phone.selected }),
    select: async () => { phone.selected = true },
    details: async () => ({ subject: 'Workout phone', issuer: 'Lab CA', expires: phone.expires ?? Date.now() + 86400000 }),
    clear: async () => { phone.selected = false },
    request: async () => ({ status: 200, body: btoa('{"ok":true}') }),
    cancel: async () => {},
  }),
}))

vi.stubEnv('VITE_MOBILE', '1')
const { default: MobileOnboarding } = await import('../views/MobileOnboarding.jsx')
const { default: Modals } = await import('./Modals.jsx')
const { default: ClientCertificate } = await import('./ClientCertificate.tsx')
const { useUI } = await import('../store/useUI.js')
vi.unstubAllEnvs()

it('offers certificate setup separately from Cloudflare Access and enables it only for HTTPS', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const button = label => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === label)
  const certificate = () => button('Client certificate (mTLS)')
  try {
    await act(async () => root.render(<><MobileOnboarding /><Modals /></>))
    await act(async () => button('Connection settings').click())
    expect(host.querySelector('h3')?.textContent).toBe('Connection settings')
    expect(button('Cloudflare Access')).toBeTruthy()
    expect(certificate().disabled).toBe(true)
    const input = host.querySelector('.sheet input')
    const type = value => act(() => {
      Object.getOwnPropertyDescriptor(input.constructor.prototype, 'value').set.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    type('http://gym.test')
    expect(certificate().disabled).toBe(true)
    type('https://gym.test:8443/path')
    expect(certificate().disabled).toBe(false)
    await act(async () => certificate().click())
    expect(host.textContent).toContain('https://gym.test:8443')
    expect(host.textContent).toContain('Import .p12 / .pfx')
  } finally {
    await act(async () => root.unmount())
    host.remove()
    useUI.getState().closeAll()
    vi.unstubAllGlobals()
  }
})

it('marks a previously selected certificate as expired and still allows removal', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  phone.selected = true
  phone.expires = Date.now() - 86400000
  const host = document.createElement('div')
  const root = createRoot(host)
  try {
    await act(async () => root.render(<ClientCertificate server="https://gym.test" />))
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Expired')
    await act(async () => [...host.querySelectorAll('button')].find(b => b.textContent.includes('Remove')).click())
    expect(host.textContent).toContain('Not set')
    expect(host.querySelector('[role="alert"]')).toBeNull()
  } finally {
    await act(async () => root.unmount())
    delete phone.expires
    phone.selected = false
    vi.unstubAllGlobals()
  }
})

it('imports and tests before pairing, shows expiry and unbinds without entering a password in the web view', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  const root = createRoot(host)
  const click = label => act(async () => [...host.querySelectorAll('button')].find(b => b.textContent.includes(label)).click())
  try {
    await act(async () => root.render(<ClientCertificate server="https://gym.test:8443/path" close={() => {}} />))
    expect(host.textContent).toContain('gym.test:8443')
    expect(host.querySelector('input')).toBeNull()
    await click('Import')
    expect(host.textContent).toContain('Workout phone')
    expect(host.textContent).toContain('Lab CA')
    expect(host.textContent).toContain('⚠')
    await click('Test connection')
    expect(host.textContent).toContain('Connected')
    await click('Remove')
    expect(host.textContent).not.toContain('Workout phone')
    expect(host.textContent).toContain('Not set')
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})

it('formats expiry in the selected language even when the device uses another date order', async () => {
  const { setLang } = await import('../lib/i18n.js')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.createElement('div')
  const root = createRoot(host)
  phone.selected = true
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(new Date(2035, 0, 1))
  phone.expires = new Date(2035, 3, 5).getTime()
  try {
    await setLang('de')
    await act(async () => root.render(<ClientCertificate server="https://gym.test" />))
    expect(host.textContent).toContain('Gültig bis 5.4.2035')
    expect(host.textContent).not.toContain('⚠')
    await setLang('en')
    await act(async () => root.render(<ClientCertificate server="https://gym.test" />))
    expect(host.textContent).toContain('Valid until 05/04/2035')
  } finally {
    await act(async () => root.unmount())
    vi.useRealTimers()
    await setLang('en')
    delete phone.expires
    phone.selected = false
    vi.unstubAllGlobals()
  }
})
