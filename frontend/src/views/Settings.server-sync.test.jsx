// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Settings from './Settings.jsx'
import { menuSheet } from '../sheets.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

/* Settings → "Server & sync": which server, which account, how things stand, when this device
   last held what the server holds, how much is still waiting, and "Sync now" with its outcome.
   Then the way out — Disconnect, Sign out, Sign out everywhere — which no longer promises a sync
   it never checked, and which asks before leaving changes the server has not got: try again,
   export a backup, or go ahead anyway with the changes kept on the device. */
const mocks = vi.hoisted(() => {
  const state = { S: null, user: null, sync: null, MOBILE: false, unsynced: { owed: false, count: 0 }, kept: [], sheets: [], navs: [] }
  state.toast = vi.fn()
  state.confirmSheet = vi.fn()
  state.syncNow = vi.fn(async () => state.sync)
  state.disconnectServer = vi.fn()
  state.signOut = vi.fn()
  state.signOutAll = vi.fn()
  state.shareExport = vi.fn(async () => {})
  state.dropKept = vi.fn(async () => true)
  state.certificateAvailable = false
  state.certificateStatus = vi.fn()
  state.clearCertificate = vi.fn()
  state.snapshot = () => ({
    S: state.S, user: state.user, sync: state.sync, coachLocal: null,
    update: vi.fn(), replaceState: vi.fn(), setUser: vi.fn(), pullState: vi.fn(), pushState: vi.fn(), resetDemo: vi.fn(),
    syncNow: state.syncNow, unsyncedChanges: () => state.unsynced, keptChanges: async () => state.kept,
    disconnectServer: state.disconnectServer, signOut: state.signOut, signOutAll: state.signOutAll,
    adoptProfile: vi.fn(), dropKept: state.dropKept,
  })
  return state
})
vi.mock('../store/useStore.js', () => {
  const useStore = selector => selector ? selector(mocks.snapshot()) : mocks.snapshot()
  useStore.getState = mocks.snapshot
  return { useStore, DEF: { reminder: { time: '17:30' } }, hasData: () => false }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: (...a) => mocks.toast(...a), openSheet: (render, opts) => { mocks.sheets.push({ render, opts }); return {} } })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => to => mocks.navs.push(to) }))
vi.mock('../lib/api.js', () => ({
  api: vi.fn(() => Promise.resolve({})), webauthnOK: () => true, passkeyLogin: vi.fn(), passkeyRegister: vi.fn(), IS_ANDROID: false,
  remoteAuth: () => mocks.sync?.server ? { base: mocks.sync.server } : null,
}))
vi.mock('../lib/push.js', () => ({ pushSupported: () => false, enablePush: vi.fn(), disablePush: vi.fn(), sendTestPush: vi.fn() }))
vi.mock('../lib/wakelock.js', () => ({ wakeLockSupported: () => false }))
vi.mock('../lib/mobile.js', () => ({
  get MOBILE() { return mocks.MOBILE },
  isAndroid: () => Promise.resolve(false), shareExport: (...a) => mocks.shareExport(...a), syncReminder: vi.fn(),
}))
vi.mock('./MobileOnboarding.jsx', async importOriginal => ({
  ...await importOriginal(),
  ConnectSheet: props => <div className="connect" data-url={props.initialUrl ?? ''} data-again={String(!!props.again)} />,
}))
vi.mock('../lib/client-certificate.ts', async importOriginal => ({
  ...await importOriginal(),
  clientCertificateAvailable: () => mocks.certificateAvailable,
  clientCertificateStatus: mocks.certificateStatus,
  clearClientCertificate: mocks.clearCertificate,
}))
vi.mock('../sheets.jsx', () => ({
  starterPlanSheet: vi.fn(), confirmSheet: (...a) => mocks.confirmSheet(...a), importFromApp: vi.fn(),
  importFromHevy: vi.fn(), equipmentProfileSheet: vi.fn(), menuSheet: vi.fn(), askAddDeviceData: vi.fn(),
}))

globalThis.__APP_VERSION__ ??= 'test'

const BASE = 'https://gym.example.com'
const USER = { id: 'u1', name: 'andi' }
const sync = (status, extra = {}) => ({ status, offline: false, pending: false, auth: false, lastError: null, lastSynced: 0, server: BASE, ...extra })

const mounted = []
function mount(el) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push({ root, host })
  act(() => root.render(el))
  return host
}
const settle = () => act(() => new Promise(r => setTimeout(r, 0)))
beforeEach(() => {
  mocks.S = { unit: 'kg', restSec: 90, restPauseSec: 15, sound: false, effort: 'none', gifSize: 'full', workouts: [], routines: [], exWeights: {} }
  mocks.user = USER
  mocks.MOBILE = true
  mocks.sync = sync('ok', { lastSynced: Date.now() - 5 * 60000 })
  mocks.unsynced = { owed: false, count: 0 }
  mocks.kept = []
  mocks.certificateAvailable = false
  mocks.certificateStatus.mockReset().mockResolvedValue({ configured: true })
  mocks.clearCertificate.mockReset().mockResolvedValue({ configured: false })
  mocks.sheets.length = 0
  mocks.navs.length = 0
  for (const f of [mocks.toast, mocks.confirmSheet, mocks.syncNow, mocks.disconnectServer, mocks.signOut, mocks.signOutAll, mocks.shareExport]) f.mockClear()
})
afterEach(() => { act(() => { mounted.splice(0).forEach(({ root, host }) => { root.unmount(); host.remove() }) }) })

const block = page => [...page.querySelectorAll('.sect')].find(s => s.querySelector('.sect-t')?.textContent === 'Server & sync')
const rowByTitle = (el, title) => [...el.querySelectorAll('.lrow')].find(r => r.querySelector('.lrow-t')?.textContent === title)
const buttonByText = (el, text) => [...el.querySelectorAll('button')].find(b => b.textContent === text)
const openSheet = (i = -1) => mount(mocks.sheets.at(i).render(() => {}))

describe('Server & sync', () => {
  it('lets Android clear the certificate for the paired address without changing Cloudflare Access or disconnecting', async () => {
    mocks.certificateAvailable = true
    const b = block(mount(<Settings page="account" />))
    const cloudflare = rowByTitle(b, 'Cloudflare Access')
    act(() => rowByTitle(b, 'Client certificate (mTLS)').click())
    const sheet = openSheet()
    await settle()
    expect(sheet.textContent).toContain('Client certificate selected')
    await act(async () => buttonByText(sheet, 'Clear client certificate').click())
    expect(mocks.clearCertificate).toHaveBeenCalledWith(BASE)
    expect(sheet.textContent).toContain('No client certificate selected')
    expect(rowByTitle(b, 'Cloudflare Access')).toBe(cloudflare)
    expect(mocks.disconnectServer).not.toHaveBeenCalled()
  })

  it('keeps Clear available when Android cannot persist removal', async () => {
    mocks.certificateAvailable = true
    mocks.clearCertificate.mockRejectedValueOnce({ code: 'save-failed' })
    const b = block(mount(<Settings page="account" />))
    act(() => rowByTitle(b, 'Client certificate (mTLS)').click())
    const sheet = openSheet()
    await settle()
    await act(async () => buttonByText(sheet, 'Clear client certificate').click())
    expect(sheet.querySelector('[role="alert"]').textContent).toBe('Could not save')
    expect(sheet.querySelector('[role="status"]').textContent).toBe('Client certificate selected')
    await act(async () => buttonByText(sheet, 'Clear client certificate').click())
    expect(sheet.querySelector('[role="status"]').textContent).toBe('No client certificate selected')
  })

  it('a paired phone in step: server, account, "All synced" with the time, and Sync now reporting back', async () => {
    const page = mount(<Settings page="account" />)
    const b = block(page)
    expect(b).toBeTruthy()
    expect(rowByTitle(b, 'gym.example.com').textContent).toContain('Signed in as andi')
    expect(rowByTitle(b, 'All synced').textContent).toContain('Last synced: 5 minutes ago')
    expect(rowByTitle(b, 'Disconnect')).toBeTruthy()          // the phone's own rows sit in the block
    expect(rowByTitle(b, 'Pair again')).toBeUndefined()       // nothing to fix
    expect(rowByTitle(b, 'Client certificate (mTLS)')).toBeUndefined()

    await act(async () => { rowByTitle(b, 'Sync now').click() })
    expect(mocks.syncNow).toHaveBeenCalledTimes(1)
    expect(mocks.toast).toHaveBeenCalledWith('All synced')
  })

  it('refused by the server: says so, how much is waiting, and offers "Pair again" with the address filled in', async () => {
    mocks.sync = sync('auth', { auth: true, pending: true, lastSynced: Date.now() - 2 * 86400000, lastError: { status: 401, code: 'auth' } })
    mocks.unsynced = { owed: true, count: 3 }
    const page = mount(<Settings page="account" />)
    const b = block(page)
    const status = rowByTitle(b, 'The server refuses this phone')
    expect(status.textContent).toContain('Last synced: 2 days ago')
    expect(status.textContent).toContain('Not on your server yet: 3 changes')
    act(() => rowByTitle(b, 'Pair again').click())
    const sheet = openSheet().querySelector('.connect')
    expect(sheet.dataset.url).toBe(BASE)
    expect(sheet.dataset.again).toBe('true')

    // Sync now reports the outcome, whatever it is.
    await act(async () => { rowByTitle(b, 'Sync now').click() })
    expect(mocks.toast).toHaveBeenCalledWith('The server refuses this phone')
  })

  // A v1.3.8 phone that lost its pairing, upgraded: both rows said "This phone is not connected to a
  // server." (Android QA, v1.3.9). The status row says it; the server row says there is no address.
  it('a phone an earlier version unpaired says it is not connected once, and that its address is unknown', () => {
    mocks.sync = sync('auth', { auth: true, pending: true, server: null, lastError: { status: 0, code: 'not-paired' } })
    const page = mount(<Settings page="account" />)
    const b = block(page)
    expect(rowByTitle(b, 'Server address unknown').textContent).toContain('Signed in as andi')
    expect([...b.querySelectorAll('.lrow-t')].filter(el => el.textContent === 'This phone is not connected to a server.')).toHaveLength(1)
    expect(rowByTitle(b, 'Pair again')).toBeTruthy()
  })

  it('offers the saved address for correction when the server moved to a different mount', () => {
    mocks.sync = sync('error', { pending: true, lastError: { status: 308, code: 'mount-redirect' } })
    const page = mount(<Settings page="account" />)
    act(() => rowByTitle(block(page), 'Pair again').click())
    expect(openSheet().querySelector('.connect').dataset.url).toBe(BASE)
    expect(mocks.disconnectServer).not.toHaveBeenCalled()
  })

  it('a browser with a server error shows the HTTP code; one that never synced here says so', () => {
    mocks.MOBILE = false
    mocks.sync = sync('error', { pending: true, lastError: { status: 502, code: 'http' } })
    mocks.unsynced = { owed: true, count: 1 }
    const page = mount(<Settings page="account" />)
    const status = rowByTitle(block(page), 'Server error (HTTP 502)')
    expect(status.textContent).toContain('Not synced with this server yet')
    expect(status.textContent).toContain('Not on your server yet: 1 change')
    // The browser's account rows follow in their own section.
    expect(rowByTitle(page, 'Sign out')).toBeTruthy()
  })

  it('while everything is fine, a change still in its debounce is not counted as waiting', () => {
    mocks.unsynced = { owed: true, count: 1 }
    const page = mount(<Settings page="account" />)
    expect(rowByTitle(block(page), 'All synced').textContent).not.toContain('Not on your server yet')
  })

  it('a phone kept local has no server block, and lists the changes a forced disconnect kept', async () => {
    mocks.user = null
    mocks.sync = sync('local', { server: null })
    mocks.kept = [{ server: BASE, uid: 'u1', name: 'andi', at: 1 }]
    const page = mount(<Settings page="account" />)
    await settle()
    expect(block(page)).toBeUndefined()
    const kept = rowByTitle(page, 'Changes kept for andi')
    expect(kept.textContent).toContain('gym.example.com')
    expect(kept.textContent).toContain('Added back when this device connects as that account again.')
  })

  // #1269: kept for a server that is never coming back, they can be removed, after a warning.
  it('the kept changes can be removed, after a warning, and only on confirm', async () => {
    mocks.user = null
    mocks.sync = sync('local', { server: null })
    mocks.kept = [{ server: BASE, uid: 'u1', name: 'andi', at: 1 }]
    const page = mount(<Settings page="account" />)
    await settle()
    act(() => { rowByTitle(page, 'Changes kept for andi').click() })
    const menu = menuSheet.mock.calls.at(-1)[0]
    expect(menu.items.map(i => i.label)).toEqual(['Save as a backup file', 'Remove'])
    act(() => { menu.items[1].onClick() })
    const ask = mocks.confirmSheet.mock.calls.at(-1)[0]
    expect(ask).toMatchObject({ title: 'Remove the changes kept for andi?', danger: true })
    expect(ask.message).toContain('gone for good')
    expect(mocks.dropKept).not.toHaveBeenCalled()
    await act(async () => { await ask.onConfirm() })
    expect(mocks.dropKept).toHaveBeenCalledWith(BASE, 'u1')
    expect(mocks.toast).toHaveBeenCalledWith('Kept changes removed')
  })

  it('signed in as another account, the changes kept for the first are listed in the block', async () => {
    mocks.MOBILE = false
    mocks.user = { id: 'u2', name: 'bea' }
    mocks.kept = [{ server: BASE, uid: 'u1', name: 'andi', at: 1 }]
    const page = mount(<Settings page="account" />)
    await settle()
    expect(rowByTitle(block(page), 'Changes kept for andi')).toBeTruthy()
  })
})

describe('leaving the server', () => {
  const confirm = () => mocks.confirmSheet.mock.calls.at(-1)[0]

  it('Disconnect no longer promises a sync it did not check, and goes straight through when nothing is waiting', async () => {
    mocks.disconnectServer.mockResolvedValueOnce({ owed: false })
    const page = mount(<Settings page="account" />)
    act(() => rowByTitle(page, 'Disconnect').click())
    expect(confirm().message).not.toMatch(/synced to your server first/)
    expect(confirm().message).toContain('checks that your server has every change')
    await act(async () => { await confirm().onConfirm() })
    expect(mocks.disconnectServer).toHaveBeenCalledWith(undefined)
    expect(mocks.sheets).toHaveLength(0)
    expect(mocks.navs).toEqual(['/home'])
    expect(mocks.toast).toHaveBeenCalledWith('Disconnected. Back to local-only')
  })

  it('with changes waiting it asks: how many, try again, export, or disconnect anyway — which keeps them', async () => {
    mocks.disconnectServer.mockResolvedValueOnce({ owed: true, count: 2 })
    const page = mount(<Settings page="account" />)
    act(() => rowByTitle(page, 'Disconnect').click())
    await act(async () => { await confirm().onConfirm() })
    expect(mocks.navs).toEqual([])                         // nothing left, nothing wiped
    expect(mocks.sheets.at(-1).opts).toMatchObject({ kind: 'center' })
    const sheet = openSheet()
    expect(sheet.textContent).toContain('Not on your server yet: 2 changes')
    expect(sheet.textContent).toContain('keeps a copy of these changes on this device')

    await act(async () => { buttonByText(sheet, 'Export backup (JSON)').click() })
    expect(mocks.shareExport).toHaveBeenCalledTimes(1)     // the phone exports through the share sheet
    expect(mocks.shareExport.mock.calls[0][1]).toMatch(/^opengym-backup-\d{4}-\d{2}-\d{2}\.json$/)

    mocks.disconnectServer.mockResolvedValueOnce({ owed: true, count: 2, stashed: true })
    await act(async () => { buttonByText(sheet, 'Disconnect anyway').click() })
    expect(mocks.disconnectServer).toHaveBeenLastCalledWith({ force: true })
    expect(mocks.navs).toEqual(['/home'])
    expect(mocks.toast).toHaveBeenLastCalledWith('The changes your server has not seen are kept on this device, and added back when it connects as this account again.')
  })

  it('"Try again" syncs, and leaves once the server has everything', async () => {
    mocks.disconnectServer.mockResolvedValueOnce({ owed: true, count: 1 })
    const page = mount(<Settings page="account" />)
    act(() => rowByTitle(page, 'Disconnect').click())
    await act(async () => { await confirm().onConfirm() })
    const sheet = openSheet()

    mocks.disconnectServer.mockResolvedValueOnce({ owed: true, count: 1 })
    mocks.sync = sync('offline', { offline: true, pending: true, lastError: { status: 0, code: 'network' } })
    await act(async () => { buttonByText(sheet, 'Try again').click() })
    expect(mocks.syncNow).toHaveBeenCalledTimes(1)
    expect(mocks.navs).toEqual([])
    expect(sheet.textContent).toContain('The server cannot be reached')   // why it is still waiting (the device itself is online)

    mocks.disconnectServer.mockResolvedValueOnce({ owed: false })
    await act(async () => { buttonByText(sheet, 'Try again').click() })
    expect(mocks.navs).toEqual(['/home'])
  })

  it('refused by the server, "Try again" makes way for "Pair again" — pairing is what brings the changes over', async () => {
    mocks.sync = sync('auth', { auth: true, pending: true, lastError: { status: 401, code: 'auth' } })
    mocks.disconnectServer.mockResolvedValueOnce({ owed: true, count: null })
    const page = mount(<Settings page="account" />)
    act(() => rowByTitle(page, 'Disconnect').click())
    await act(async () => { await confirm().onConfirm() })
    const sheet = openSheet()
    expect(sheet.textContent).toContain('Some changes on this device have not reached your server.')
    expect(buttonByText(sheet, 'Try again')).toBeUndefined()
    // The sentence names the button that is there (it said "Try again" beside "Pair again").
    expect(sheet.textContent).toContain('Pair again, or export a backup first.')
    expect(sheet.textContent).not.toContain('Try again')
    act(() => buttonByText(sheet, 'Pair again').click())
    expect(openSheet().querySelector('.connect').dataset.again).toBe('true')
  })

  it('a browser the server refuses is told to sign in again, next to the button that does', async () => {
    mocks.MOBILE = false
    mocks.sync = sync('auth', { auth: true, pending: true, lastError: { status: 401, code: 'auth' } })
    mocks.signOut.mockResolvedValueOnce({ owed: true, count: 2 })
    const page = mount(<Settings page="account" />)
    act(() => rowByTitle(page, 'Sign out').click())
    await act(async () => { await confirm().onConfirm() })
    const sheet = openSheet()
    expect(sheet.textContent).toContain('Sign in again, or export a backup first.')
    expect(sheet.textContent).not.toContain('Try again')
    expect(buttonByText(sheet, 'Sign in with passkey')).toBeTruthy()
  })

  it('a server that is only out of reach still offers Try again, and says so', async () => {
    mocks.disconnectServer.mockResolvedValueOnce({ owed: true, count: 1 })
    const page = mount(<Settings page="account" />)
    act(() => rowByTitle(page, 'Disconnect').click())
    await act(async () => { await confirm().onConfirm() })
    const sheet = openSheet()
    expect(sheet.textContent).toContain('Try again, or export a backup first.')
    expect(buttonByText(sheet, 'Try again')).toBeTruthy()
  })

  it('a copy that cannot be kept aside is not wiped either, and it says so', async () => {
    mocks.disconnectServer.mockResolvedValueOnce({ owed: true, count: 1 })
    const page = mount(<Settings page="account" />)
    act(() => rowByTitle(page, 'Disconnect').click())
    await act(async () => { await confirm().onConfirm() })
    const sheet = openSheet()
    mocks.disconnectServer.mockResolvedValueOnce({ owed: true, count: 1, stashed: false })
    await act(async () => { buttonByText(sheet, 'Disconnect anyway').click() })
    expect(mocks.navs).toEqual([])
    expect(mocks.toast).toHaveBeenLastCalledWith('Couldn’t keep a copy of the changes on this device. Nothing was removed.')
  })

  it('browser: Sign out checks first too, and "Sign out everywhere" says paired phones have to be paired again', async () => {
    mocks.MOBILE = false
    mocks.signOut.mockResolvedValueOnce({ owed: true, count: 4 })
    const page = mount(<Settings page="account" />)
    act(() => rowByTitle(page, 'Sign out').click())
    expect(confirm().message).not.toMatch(/synced to your profile first/)
    await act(async () => { await confirm().onConfirm() })
    const sheet = openSheet()
    expect(sheet.textContent).toContain('Not on your server yet: 4 changes')
    mocks.signOut.mockResolvedValueOnce({ owed: true, count: 4, stashed: true })
    await act(async () => { buttonByText(sheet, 'Sign out anyway').click() })
    expect(mocks.signOut).toHaveBeenLastCalledWith({ force: true })
    expect(mocks.navs).toEqual(['/home'])

    act(() => rowByTitle(page, 'Sign out everywhere').click())
    expect(confirm().message).toContain('Phones paired with it are disconnected and have to be paired again.')
    mocks.signOutAll.mockRejectedValueOnce(new Error('HTTP 502'))
    await act(async () => { await confirm().onConfirm() })
    expect(mocks.toast).toHaveBeenLastCalledWith('Couldn’t sign out everywhere. You’re still signed in.')
  })
})

/* "Delete my account" (App Store rule 5.1.1(v)): wherever there is a server account, a paired
   phone or a signed-in browser, and nowhere there is none. Once it is gone, Settings goes home. */
describe('deleting the account', () => {
  it('a paired phone and a signed-in browser both have the row; it goes home once the account is gone', async () => {
    const phone = mount(<Settings page="account" />)
    expect(rowByTitle(phone, 'Delete my account')).toBeTruthy()

    mocks.MOBILE = false
    const page = mount(<Settings page="account" />)
    act(() => rowByTitle(page, 'Delete my account').click())
    const done = mocks.sheets.at(-1).render(() => {}).props.done
    done()
    expect(mocks.navs).toEqual(['/home'])
  })

  it('no account, no row: a phone kept local, and a guest in a browser', async () => {
    mocks.user = null
    mocks.sync = sync('local', { server: null })
    expect(rowByTitle(mount(<Settings page="account" />), 'Delete my account')).toBeUndefined()
    mocks.MOBILE = false
    expect(rowByTitle(mount(<Settings page="account" />), 'Delete my account')).toBeUndefined()
  })
})
