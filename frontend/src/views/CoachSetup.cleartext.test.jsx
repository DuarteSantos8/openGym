// @vitest-environment happy-dom
// Cleartext http:// guard on CoachSetup: local/Tailscale hosts are permitted (local LLMs have no TLS),
// while public internet hosts over plain http:// must be blocked both on "Test & connect" and "Start using Coach".
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CoachSetup from './CoachSetup.jsx'
import { localModels } from '../lib/coach-local.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => {
  const s = {
    mobile: true, user: null, config: null, coachLocal: null,
    nav: vi.fn(), toast: vi.fn(), openSheet: vi.fn(), setCoachLocal: vi.fn(), refreshConfig: vi.fn(),
  }
  s.snap = () => ({
    user: s.user, config: s.config, coachLocal: s.coachLocal,
    setCoachLocal: (...a) => s.setCoachLocal(...a),
    refreshConfig: (...a) => s.refreshConfig(...a),
  })
  return s
})
vi.mock('../store/useStore.js', () => {
  const useStore = sel => sel ? sel(mocks.snap()) : mocks.snap()
  useStore.getState = mocks.snap
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: (...a) => mocks.toast(...a), openSheet: (...a) => mocks.openSheet(...a) })
  const useUI = sel => sel ? sel(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.nav }))
vi.mock('../lib/mobile.js', () => ({ get MOBILE() { return mocks.mobile } }))
vi.mock('../lib/coach-secrets.js', () => ({
  getApiKey: vi.fn(() => Promise.resolve(null)),
  setApiKey: vi.fn(() => Promise.resolve()),
  clearApiKey: vi.fn(() => Promise.resolve()),
}))
vi.mock('../lib/coach-local.js', () => ({
  localModels: vi.fn(() => Promise.resolve({ ok: true, models: ['llama-3.3'] })),
  localForget: vi.fn(() => Promise.resolve({ ok: true })),
}))
vi.mock('./MobileOnboarding.jsx', () => ({ ConnectSheet: () => <div /> }))

let host, root, sheetHost, sheetRoot
const closeSheet = () => { if (sheetRoot) act(() => { sheetRoot.render(null) }) }
beforeEach(() => {
  mocks.toast.mockReset(); mocks.setCoachLocal.mockReset().mockResolvedValue(undefined); mocks.nav.mockReset()
  vi.mocked(localModels).mockReset().mockResolvedValue({ ok: true, models: ['llama-3.3'] })
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  sheetHost = document.createElement('div'); sheetHost.className = 'sheet'; document.body.appendChild(sheetHost); sheetRoot = createRoot(sheetHost)
  mocks.openSheet.mockReset().mockImplementation(fn => { act(() => { sheetRoot.render(fn(closeSheet)) }) })
})
afterEach(() => { act(() => { root.unmount(); sheetRoot.unmount() }); host.remove(); sheetHost.remove() })

const mount = async () => { await act(async () => { root.render(<CoachSetup />) }) }
const settle = async () => { await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve() }) }
const click = el => { expect(el).toBeTruthy(); return act(() => el.click()) }
const typeIn = (el, v) => act(() => {
  Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, v)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
const endpoint = () => [...host.querySelectorAll('input')].find(i => (i.getAttribute('type') || 'text') === 'text')
const btn = text => [...host.querySelectorAll('.btn')].find(b => b.textContent.trim() === text)
const pathTitled = text => [...host.querySelectorAll('.csw-path')].find(b => b.querySelector('.csw-path-t')?.textContent === text)
const cardTitled = text => [...host.querySelectorAll('.cs-card')].find(b => b.querySelector('.cs-card-t')?.textContent === text)

const toLocalCompatible = async () => {
  await mount()
  await click(pathTitled('Bring my own AI key'))
  await click(cardTitled('On my home Wi-Fi'))
}

describe('CoachSetup — cleartext http:// refused for non-local hosts', () => {
  it('refuses a public http:// host on Test & connect, before localModels is called', async () => {
    await toLocalCompatible()
    typeIn(endpoint(), 'http://ai.attacker.example/v1')
    expect(host.textContent).toContain('Plain http:// only works for an address on your home network')
    await click(btn('Test & connect')); await settle()
    expect(localModels).not.toHaveBeenCalled()
    expect(mocks.toast).toHaveBeenCalledWith(expect.stringMatching(/home network/))
  })

  it('forgets a successful listing when the host is edited to a public http:// one, so Save cannot write it', async () => {
    await toLocalCompatible()
    typeIn(endpoint(), 'http://192.168.1.20:11434')
    await click(btn('Test & connect')); await settle()
    expect(localModels).toHaveBeenCalledTimes(1)
    expect(btn('Start using Coach')).toBeTruthy()

    // Editing the endpoint drops the verified model list: Save is gone until it is tested again.
    typeIn(endpoint(), 'http://ai.attacker.example/v1')
    expect(btn('Start using Coach')).toBeUndefined()
    expect(mocks.setCoachLocal).not.toHaveBeenCalled()

    // The only way forward is Test & connect, which refuses the host before any request.
    await click(btn('Test & connect')); await settle()
    expect(localModels).toHaveBeenCalledTimes(1)
    expect(btn('Start using Coach')).toBeUndefined()
    expect(mocks.setCoachLocal).not.toHaveBeenCalled()
    expect(mocks.toast).toHaveBeenCalledWith(expect.stringMatching(/home network/))
  })

  it.each([
    ['LAN IP', 'http://192.168.1.20:11434/v1'],
    ['.local mDNS', 'http://mac.local:11434'],
    ['Tailscale IP', 'http://100.64.0.5:11434'],
    ['HTTPS anywhere', 'https://api.attacker.example/v1'],
  ])('accepts %s (%s)', async (_name, url) => {
    await toLocalCompatible()
    typeIn(endpoint(), url)
    await click(btn('Test & connect')); await settle()
    expect(localModels).toHaveBeenCalledWith({ provider: 'compatible', baseUrl: url }, null)
  })
})
