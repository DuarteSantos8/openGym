// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'

const phone = vi.hoisted(() => ({ selected: false }))
vi.mock('@capacitor/filesystem', () => ({
  Directory: { LibraryNoCloud: 'LibraryNoCloud' }, Encoding: { UTF8: 'utf8' },
  Filesystem: {
    readFile: async () => ({ data: JSON.stringify(phone.pairing) }),
    writeFile: async ({ data }) => { phone.pairing = JSON.parse(data) },
    stat: async () => ({}),
  },
}))
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, isPluginAvailable: () => true, getPlatform: () => 'ios' },
  registerPlugin: () => ({
    probe: async ({ server }) => ({ requested: server === 'https://gym.test:8443' }),
    status: async () => ({ revision: 'original', configured: phone.selected }),
    select: async () => { phone.selected = true },
    details: async () => ({ subject: 'Workout phone', issuer: 'Lab CA', expires: phone.expires ?? Date.now() + 86400000 }),
    clear: async ({ server }) => {
      phone.cleared = server
      if (phone.locked) throw new Error('Locked')
      phone.selected = false
    },
    request: async ({ url }) => url.endsWith('/api/pair/redeem')
      ? { status: 496, body: btoa('denied') } : { status: 200, body: btoa('{"ok":true}') },
    cancel: async () => {},
  }),
}))

vi.stubEnv('VITE_MOBILE', '1')
const { default: MobileOnboarding, ConnectSheet } = await import('../views/MobileOnboarding.jsx')
const { default: Modals } = await import('./Modals.jsx')
const { default: ClientCertificate, reportCertificateRemoval } = await import('./ClientCertificate.tsx')
const { useUI } = await import('../store/useUI.js')
vi.unstubAllEnvs()

it.each([
  [496, false, true],
  [403, false, false],
  ['network', false, true],
  [496, true, false],
])('offers certificate setup during manual pairing (response %s, selected %s)', async (status, selected, offer) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  phone.selected = selected
  vi.stubGlobal('fetch', vi.fn(async () => {
    if (status === 'network') throw new TypeError('Load failed')
    return new Response('denied', { status })
  }))
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    await act(async () => root.render(<><ConnectSheet initialUrl="https://gym.test:8443/path" /><Modals /></>))
    const code = host.querySelector('input[maxlength]')
    await act(async () => {
      Object.getOwnPropertyDescriptor(code.constructor.prototype, 'value').set.call(code, 'ABCD1234')
      code.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => [...host.querySelectorAll('button')].find(b => b.textContent === 'Connect').click())
    expect(host.textContent.includes('Import .p12 / .pfx')).toBe(offer)
    if (status === 496) expect(host.textContent).toContain('Client certificate required')
    expect(phone.selected).toBe(selected)
    expect(fetch.mock.calls.filter(([url]) => url.endsWith('/api/pair/redeem'))).toHaveLength(selected ? 0 : 1)
  } finally {
    phone.selected = false
    await act(async () => root.unmount())
    host.remove()
    useUI.getState().closeAll()
    vi.unstubAllGlobals()
  }
})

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

it('retries removal for the disconnected origin even if the first retry fails', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  phone.pairing = { mode: 'local', pendingRemovals: ['https://gym.test:8443'] }
  phone.locked = phone.selected = true
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const retry = () => act(async () => [...host.querySelectorAll('button')].find(b => b.textContent.includes('Retry')).click())
  try {
    await act(async () => root.render(<Modals />))
    await act(async () => reportCertificateRemoval('https://gym.test:8443'))
    expect(host.textContent).toContain('https://gym.test:8443')
    await retry()
    expect(phone.selected).toBe(true)
    phone.locked = false
    await retry()
    expect(phone.cleared).toBe('https://gym.test:8443')
    expect(phone.selected).toBe(false)
    expect(phone.pairing).toEqual({ mode: 'local' })
    expect(useUI.getState().sheets).toHaveLength(0)
  } finally {
    await act(async () => root.unmount())
    host.remove()
    useUI.getState().closeAll()
    phone.locked = phone.selected = false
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

it('does not replace a certificate while its old removal is still pending', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const { useStore } = await import('../store/useStore.js')
  const server = 'https://gym.test'
  phone.pairing = { mode: 'local', pendingRemovals: [server] }
  useStore.setState({ pendingRemovals: [server] })
  phone.locked = true
  const host = document.createElement('div')
  const root = createRoot(host)
  const select = () => act(async () => [...host.querySelectorAll('button')].find(b => b.textContent.includes('Import')).click())
  try {
    await act(async () => root.render(<ClientCertificate server={server} close={() => {}} />))
    await select()
    expect(phone.selected).toBe(false)
    expect(phone.pairing.pendingRemovals).toEqual([server])
    phone.locked = false
    await select()
    await useStore.getState().finishRemoval(server, true)
    expect(phone.selected).toBe(true)
    expect(phone.pairing).toEqual({ mode: 'local' })
  } finally {
    await act(async () => root.unmount())
    useStore.setState({ pendingRemovals: [] })
    phone.locked = phone.selected = false
    vi.unstubAllGlobals()
  }
})
