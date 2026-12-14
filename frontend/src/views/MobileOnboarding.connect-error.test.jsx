// @vitest-environment happy-dom
// #329: why pairing failed used to be a two-second toast — too short for "the server was reached
// but refused the app's request (CORS)…" to be read, let alone acted on. It stays under the fields.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { _setLangState } from '../lib/i18n-core.ts'
import MobileOnboarding, { ClientCertificateSheet, ConnectSheet } from './MobileOnboarding.jsx'

const certificate = vi.hoisted(() => ({
  available: false, status: vi.fn(), select: vi.fn(),
}))
vi.mock('../lib/client-certificate.ts', async importOriginal => ({
  ...await importOriginal(),
  clientCertificateAvailable: () => certificate.available,
  clientCertificateStatus: certificate.status,
}))
vi.mock('../lib/api.js', async importOriginal => ({
  ...await importOriginal(),
  selectClientCertificate: certificate.select,
}))

let root, host
const type = (el, value) => act(() => {
  Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
const connectButton = () => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Connect')

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  _setLangState('en', null, null, null)
  certificate.available = false
  certificate.status.mockReset().mockResolvedValue({ configured: false })
  certificate.select.mockReset().mockResolvedValue({ configured: true })
  useUI.setState({ sheets: [], toastMsg: '' })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

it('shows a save error and lets the user retry choosing local mode', async () => {
  const chooseLocalMode = vi.fn().mockRejectedValueOnce(new Error('Could not save')).mockResolvedValueOnce(undefined)
  useStore.setState({ chooseLocalMode })
  act(() => root.render(<MobileOnboarding />))
  const localButton = [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Use on this device')

  await act(async () => localButton.click())
  expect(useUI.getState().toastMsg).toBe('Could not save')
  await act(async () => localButton.click())
  expect(chooseLocalMode).toHaveBeenCalledTimes(2)
})

describe('ConnectSheet', () => {
  it('shows why connecting failed under the fields, and clears it on the next try', async () => {
    const long = 'Your server was reached, but it refused the app’s request (CORS).'
    const connectToServer = vi.fn().mockRejectedValueOnce(Object.assign(new Error(long), { code: 'cors' })).mockResolvedValueOnce(undefined)
    useStore.setState({ connectToServer })
    const close = vi.fn()
    const lock = vi.fn()
    act(() => root.render(<ConnectSheet close={close} lock={lock} />))
    const [url, code] = host.querySelectorAll('input')
    type(url, 'gym.example.com')
    type(code, 'abcd2345')
    await act(async () => { connectButton().click() })
    const alert = host.querySelector('[role="alert"]')
    expect(alert?.textContent).toBe(long)
    expect(close).not.toHaveBeenCalled()
    expect(lock.mock.calls).toEqual([[true], [false]])

    await act(async () => { connectButton().click() })
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(close).toHaveBeenCalled()
    expect(connectToServer).toHaveBeenLastCalledWith('gym.example.com', 'ABCD2345', expect.any(Function), undefined)
    expect(host.textContent).not.toContain('Client certificate (mTLS)')
  })

  it('requires an explicit choice to continue without a certificate and resets it for another address', async () => {
    certificate.available = true
    const choice = Object.assign(new Error('No client certificate selected'), { code: 'certificate-choice' })
    const connectToServer = vi.fn().mockRejectedValueOnce(choice).mockRejectedValueOnce(choice).mockResolvedValue(undefined)
    useStore.setState({ connectToServer })
    const close = vi.fn()
    act(() => root.render(<ConnectSheet close={close} initialUrl="gym.example.com" />))
    const [url, code] = host.querySelectorAll('input')
    const button = text => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
    type(code, 'ABCD2345')
    await act(async () => connectButton().click())
    expect(button('Select client certificate')).toBeTruthy()
    expect(button('Continue')).toBeTruthy()
    type(url, 'other.example.com')
    expect(button('Continue')).toBeUndefined()
    await act(async () => connectButton().click())
    await act(async () => button('Continue').click())
    expect(connectToServer).toHaveBeenLastCalledWith('other.example.com', 'ABCD2345', expect.any(Function), { allowWithoutCertificate: true })
    expect(close).toHaveBeenCalledOnce()
  })

  it('lets Android select a certificate before pairing and retry a failed native selection', async () => {
    certificate.available = true
    const connectToServer = vi.fn().mockResolvedValue(undefined)
    useStore.setState({ connectToServer })
    act(() => root.render(<ConnectSheet close={() => {}} initialUrl="gym.example.com:8443/gym" />))
    const certificateButton = [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Client certificate (mTLS)')
    act(() => certificateButton.click())
    const sheet = useUI.getState().sheets.at(-1)
    const sub = document.createElement('div')
    const sheetRoot = createRoot(sub)
    await act(async () => sheetRoot.render(sheet.render(() => {})))
    const byText = text => [...sub.querySelectorAll('button')].find(b => b.textContent.trim() === text)
    expect(sub.textContent).toContain('No client certificate selected')
    certificate.select.mockRejectedValueOnce({ code: 'unavailable' })
    await act(async () => byText('Select client certificate').click())
    expect(sub.querySelector('[role="alert"]').textContent).toContain('Android settings')
    await act(async () => byText('Select client certificate').click())
    expect(certificate.select).toHaveBeenLastCalledWith('https://gym.example.com:8443/gym', {
      unfiltered: false, signal: expect.any(AbortSignal),
    })
    expect(sub.textContent).toContain('Client certificate selected')
    expect(connectToServer).not.toHaveBeenCalled()
    act(() => sheetRoot.unmount())
    type(host.querySelectorAll('input')[1], 'ABCD2345')
    await act(async () => connectButton().click())
    expect(connectToServer).toHaveBeenCalledOnce()
  })
})

describe('ClientCertificateSheet', () => {
  it.each([
    ['no-challenge', 'No live client certificate requirements were received.'],
    ['probe-failed', 'Couldn’t read this server’s client certificate requirements.'],
  ])('offers a deliberate fallback after %s and keeps the selected certificate when canceled', async (code, message) => {
    const existing = 'https://gym.example.com:8443'
    certificate.status.mockResolvedValue({ configured: true })
    certificate.select.mockRejectedValueOnce({ code }).mockRejectedValueOnce({ code: 'cancelled' })
    const changed = vi.fn()
    await act(async () => root.render(<ClientCertificateSheet server={existing} close={vi.fn()} onChange={changed} />))
    const button = text => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
    expect(button('Choose without server filters')).toBeUndefined()
    await act(async () => button('Change client certificate').click())
    expect(host.querySelector('[role="alert"]').textContent).toContain(message)
    expect(certificate.select).toHaveBeenCalledOnce()
    await act(async () => button('Choose without server filters').click())
    expect(certificate.select).toHaveBeenLastCalledWith(existing, { unfiltered: true, signal: expect.any(AbortSignal) })
    expect(host.querySelector('[role="status"]').textContent).toBe('Client certificate selected')
    expect(changed).not.toHaveBeenCalled()
  })

  it('explains an empty filtered selection without clearing the existing certificate', async () => {
    certificate.status.mockResolvedValue({ configured: true })
    certificate.select.mockRejectedValueOnce({ code: 'no-selection' })
    const changed = vi.fn()
    await act(async () => root.render(<ClientCertificateSheet server="https://gym.example.com" close={vi.fn()} onChange={changed} />))
    const change = [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Change client certificate')
    await act(async () => change.click())
    expect(host.querySelector('[role="alert"]').textContent).toBe('No certificate was chosen. Check that Android has a certificate this server accepts.')
    expect(host.querySelector('[role="status"]').textContent).toBe('Client certificate selected')
    expect(changed).not.toHaveBeenCalled()
  })

  it('reports a failed certificate write and keeps the existing selection available for retry', async () => {
    certificate.status.mockResolvedValue({ configured: true })
    certificate.select.mockRejectedValueOnce({ code: 'save-failed' }).mockResolvedValueOnce({ configured: true })
    const changed = vi.fn()
    await act(async () => root.render(<ClientCertificateSheet server="https://gym.example.com" close={vi.fn()} onChange={changed} />))
    const change = () => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Change client certificate')
    await act(async () => change().click())
    expect(host.querySelector('[role="alert"]').textContent).toBe('Could not save')
    expect(host.querySelector('[role="status"]').textContent).toBe('Client certificate selected')
    expect(changed).not.toHaveBeenCalled()
    await act(async () => change().click())
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(changed).toHaveBeenCalledOnce()
  })
})
