// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  user: { id: 'u_me', name: 'Me' },
  config: { friends: { on: true } },
  S: { lang: 'en', unit: 'kg', routines: [] },
  toasts: [],
  sheets: [],
  getFriends: vi.fn(),
  saveFriendsSettings: vi.fn(),
  makeFriendCode: vi.fn(),
  lookupFriendCode: vi.fn(),
  sendFriendRequest: vi.fn(),
  answerFriendRequest: vi.fn(),
  discoverFriends: vi.fn(),
  getFriendChallenges: vi.fn(),
  unblockFriend: vi.fn(),
  revokeFriendCode: vi.fn(),
  webScanner: vi.fn(),
  scanCode: vi.fn(),
}))

vi.mock('../store/useStore.js', () => {
  const snap = () => ({ user: mocks.user, config: mocks.config, S: mocks.S, update: fn => fn(mocks.S) })
  const useStore = sel => (sel ? sel(snap()) : snap())
  useStore.getState = snap
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const ui = {
    toast: msg => mocks.toasts.push(msg),
    openSheet: render => { mocks.sheets.push(render); return { close: vi.fn() } },
  }
  const useUI = sel => (sel ? sel(ui) : ui)
  useUI.getState = () => ui
  return { useUI }
})
vi.mock('../lib/scan.js', () => ({
  webScanner: () => mocks.webScanner(),
  scanCode: () => mocks.scanCode(),
  MODULE_MISSING: 'module-missing',
}))
vi.mock('../components/CameraScan.jsx', () => ({
  default: ({ onFound }) => <button data-testid="mock-cam-found" onClick={() => onFound({ value: 'https://host/#/friends?code=FR-ABCDE-23456' })}>Found QR</button>,
}))
vi.mock('../components/TrainerSheets.jsx', () => ({
  CodeCard: ({ code, link }) => <div data-testid="code-card" data-code={code} data-link={link}>{code}</div>,
}))
vi.mock('../lib/friends-api.ts', async orig => {
  const real = await orig()
  return {
    ...real,
    getFriends: (...a) => mocks.getFriends(...a),
    saveFriendsSettings: (...a) => mocks.saveFriendsSettings(...a),
    makeFriendCode: (...a) => mocks.makeFriendCode(...a),
    lookupFriendCode: (...a) => mocks.lookupFriendCode(...a),
    sendFriendRequest: (...a) => mocks.sendFriendRequest(...a),
    answerFriendRequest: (...a) => mocks.answerFriendRequest(...a),
    discoverFriends: (...a) => mocks.discoverFriends(...a),
    getFriendChallenges: (...a) => mocks.getFriendChallenges(...a),
    unblockFriend: (...a) => mocks.unblockFriend(...a),
    revokeFriendCode: (...a) => mocks.revokeFriendCode(...a),
  }
})

import Friends from './Friends.jsx'

const CONSENT = { kind: 'friend', v: 1, hash: 'h1', text: 'You are letting this friend see the categories marked here, read only. They can never change your data. You can change what you share or remove them any time, and it stops working the moment you do.' }
let host, root

beforeEach(() => {
  mocks.user = { id: 'u_me', name: 'Me' }
  mocks.config = { friends: { on: true } }
  mocks.toasts = []
  mocks.sheets = []
  vi.clearAllMocks()
  mocks.webScanner.mockResolvedValue(true)
  mocks.getFriendChallenges.mockResolvedValue({ challenges: [] })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const mountAt = async (path = '/friends') => {
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/friends" element={<Friends />} />
          <Route path="/friends/:id" element={<div>Detail</div>} />
          <Route path="/home" element={<div>Home</div>} />
        </Routes>
      </MemoryRouter>
    )
  })
  await act(async () => { await Promise.resolve() })
}

const renderLastSheet = async () => {
  const box = document.createElement('div')
  document.body.appendChild(box)
  const r2 = createRoot(box)
  const close = vi.fn(() => { act(() => r2.unmount()); box.remove() })
  await act(async () => { r2.render(mocks.sheets.at(-1)(close)) })
  await act(async () => { await Promise.resolve() })
  return { box, close, unmount: () => { act(() => r2.unmount()); box.remove() } }
}

describe('Friends view', () => {
  it('redirects to /home when server disables FRIENDS', async () => {
    mocks.config = {}
    await mountAt()
    expect(host.textContent).toBe('Home')
  })

  it('shows opt-in card when disabled and enables on click', async () => {
    mocks.getFriends.mockResolvedValue({ enabled: false, discoverable: false, defaults: {}, consent: CONSENT, friends: [], incoming: [], outgoing: [], blocks: [], codes: [], today: '2026-12-29' })
    mocks.saveFriendsSettings.mockResolvedValue({ enabled: true })
    await mountAt()
    expect(host.textContent).toContain('Train with friends')
    const btn = [...host.querySelectorAll('button')].find(b => b.textContent.includes('Turn on Friends'))
    await act(async () => { btn.click() })
    expect(mocks.saveFriendsSettings).toHaveBeenCalledWith(expect.objectContaining({ enabled: true }))
  })

  it('generates QR code in My QR sheet and handles web QR scan -> lookup -> request', async () => {
    mocks.getFriends.mockResolvedValue({
      enabled: true, discoverable: false,
      defaults: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' },
      consent: CONSENT,
      friends: [{ id: 'fr1', friend: { id: 'u2', name: 'Max' }, summary: { lastWorkout: '2026-12-28', streak: 3, week: { done: 2, planned: 4 }, flags: [] }, customEx: [] }],
      incoming: [{ id: 'req1', friend: { id: 'u3', name: 'Nina' }, created: 1 }],
      outgoing: [], blocks: [], codes: [], today: '2026-12-29',
    })
    mocks.makeFriendCode.mockResolvedValue({ id: 'fk1', code: 'FR-ABCDE-23456', link: 'https://host/#/friends?code=FR-ABCDE-23456', maxUses: 1, expires: Date.now() + 86400000 })
    mocks.lookupFriendCode.mockResolvedValue({ user: { id: 'u4', name: 'Leo' }, expires: Date.now() + 86400000, defaults: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' }, consent: CONSENT })
    mocks.sendFriendRequest.mockResolvedValue({ ok: true })
    mocks.answerFriendRequest.mockResolvedValue({ ok: true })

    await mountAt()
    expect(host.textContent).toContain('Max')
    expect(host.textContent).toContain('Nina')

    // My QR sheet
    const qrBtn = [...host.querySelectorAll('button')].find(b => b.textContent.includes('My QR'))
    await act(async () => { qrBtn.click() })
    const s1 = await renderLastSheet()
    expect(mocks.makeFriendCode).toHaveBeenCalled()
    expect(s1.box.querySelector('[data-testid="code-card"]').dataset.code).toBe('FR-ABCDE-23456')
    s1.unmount()

    // Scan QR (web CameraScan path)
    const scanBtn = [...host.querySelectorAll('button')].find(b => b.textContent.includes('Scan QR'))
    await act(async () => { scanBtn.click() })
    const s2 = await renderLastSheet()
    await act(async () => { s2.box.querySelector('[data-testid="mock-cam-found"]').click() })
    expect(mocks.lookupFriendCode).toHaveBeenCalledWith('FR-ABCDE-23456')

    // Consent sheet opened -> Send request
    const s3 = await renderLastSheet()
    expect(s3.box.textContent).toContain('Add Leo as a friend?')
    const sendBtn = [...s3.box.querySelectorAll('button')].find(b => b.textContent.includes('Send request'))
    await act(async () => { sendBtn.click() })
    expect(mocks.sendFriendRequest).toHaveBeenCalledWith(expect.objectContaining({ code: 'FR-ABCDE-23456' }))
    s3.unmount()
  })

  it('auto-triggers lookup from ?code= deep link', async () => {
    mocks.getFriends.mockResolvedValue({ enabled: true, discoverable: false, defaults: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' }, consent: CONSENT, friends: [], incoming: [], outgoing: [], blocks: [], codes: [], today: '2026-12-29' })
    mocks.lookupFriendCode.mockResolvedValue({ user: { id: 'u5', name: 'Eva' }, expires: Date.now() + 86400000, defaults: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' }, consent: CONSENT })
    await mountAt('/friends?code=FR-ABCDE-23456')
    expect(mocks.lookupFriendCode).toHaveBeenCalledWith('FR-ABCDE-23456')
  })

  it('falls back to CameraScan when native ML Kit module is missing', async () => {
    mocks.webScanner.mockResolvedValue(false)
    mocks.scanCode.mockRejectedValue(new Error('module-missing'))
    mocks.getFriends.mockResolvedValue({ enabled: true, discoverable: false, defaults: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' }, consent: CONSENT, friends: [], incoming: [], outgoing: [], blocks: [], codes: [], today: '2026-12-29' })
    await mountAt()
    const scanBtn = [...host.querySelectorAll('button')].find(b => b.textContent.includes('Scan QR'))
    await act(async () => { scanBtn.click() })
    const s = await renderLastSheet()
    expect(s.box.querySelector('[data-testid="mock-cam-found"]')).toBeTruthy()
    s.unmount()
  })

  it('falls back to CameraScan when native scanner reports unsupported (e.g. iOS Simulator)', async () => {
    mocks.webScanner.mockResolvedValue(false)
    mocks.scanCode.mockRejectedValue(new Error('unsupported'))
    mocks.getFriends.mockResolvedValue({ enabled: true, discoverable: false, defaults: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' }, consent: CONSENT, friends: [], incoming: [], outgoing: [], blocks: [], codes: [], today: '2026-12-29' })
    await mountAt()
    const scanBtn = [...host.querySelectorAll('button')].find(b => b.textContent.includes('Scan QR'))
    await act(async () => { scanBtn.click() })
    const s = await renderLastSheet()
    expect(s.box.querySelector('[data-testid="mock-cam-found"]')).toBeTruthy()
    s.unmount()
  })

  it('filters discoverable friends when typing and clearing SearchField', async () => {
    vi.useFakeTimers()
    try {
      mocks.getFriends.mockResolvedValue({ enabled: true, discoverable: false, defaults: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' }, consent: CONSENT, friends: [], incoming: [], outgoing: [], blocks: [], codes: [], today: '2026-12-29' })
      mocks.discoverFriends.mockResolvedValue({ users: [{ id: 'u_dav', name: 'David' }] })
      await mountAt()
      const searchBtn = [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Find')
      await act(async () => { searchBtn.click() })
      const s = await renderLastSheet()
      const input = s.box.querySelector('input')
      expect(input).toBeTruthy()
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      await act(async () => {
        setter.call(input, 'Dav')
        input.dispatchEvent(new Event('input', { bubbles: true }))
        input.dispatchEvent(new Event('change', { bubbles: true }))
      })
      expect(input.value).toBe('Dav')
      await act(async () => { vi.advanceTimersByTime(200) })
      expect(mocks.discoverFriends).toHaveBeenCalledWith('Dav')
      const clearBtn = s.box.querySelector('button[aria-label="Clear"]')
      expect(clearBtn).toBeTruthy()
      await act(async () => { clearBtn.click() })
      expect(input.value).toBe('')
      await act(async () => { vi.advanceTimersByTime(200) })
      expect(mocks.discoverFriends).toHaveBeenCalledWith('')
      s.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('mints only one invite code in StrictMode and updates settings sheet immediately on unblock/revoke', async () => {
    mocks.unblockFriend.mockResolvedValue({ ok: true })
    mocks.revokeFriendCode.mockResolvedValue({ ok: true })
    mocks.getFriends.mockResolvedValue({
      enabled: true, discoverable: false, notifications: true,
      defaults: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' },
      consent: CONSENT, friends: [], incoming: [], outgoing: [],
      blocks: [{ user: { id: 'u_blk', name: 'Blocked' }, at: Date.now() }],
      codes: [{ id: 'fk_1', uses: 0, maxUses: 1, expires: Date.now() + 86400000 }],
      today: '2026-12-29',
    })
    await mountAt()
    const myQrBtn = [...host.querySelectorAll('button')].find(b => b.textContent.includes('My QR'))
    await act(async () => { myQrBtn.click() })
    const box = document.createElement('div')
    document.body.appendChild(box)
    const rStrict = createRoot(box)
    await act(async () => { rStrict.render(<React.StrictMode>{mocks.sheets.at(-1)(() => {})}</React.StrictMode>) })
    await act(async () => { await Promise.resolve() })
    expect(mocks.makeFriendCode).toHaveBeenCalledTimes(1)
    expect(box.querySelector('[data-testid="code-card"]')).toBeTruthy()
    act(() => rStrict.unmount())
    box.remove()

    const gearBtn = host.querySelector('button[aria-label="Friends settings"]')
    await act(async () => { gearBtn.click() })
    const s = await renderLastSheet()
    const unblockBtn = [...s.box.querySelectorAll('button')].find(b => b.textContent === 'Unblock')
    expect(unblockBtn).toBeTruthy()
    await act(async () => { unblockBtn.click() })
    expect(s.box.textContent).not.toContain('Blocked')

    const revokeBtn = [...s.box.querySelectorAll('button')].find(b => b.textContent === 'Revoke')
    expect(revokeBtn).toBeTruthy()
    await act(async () => { revokeBtn.click() })
    expect(s.box.textContent).not.toContain('Active invite codes')
    expect(mocks.toasts).toContain('Invite code revoked')
    s.unmount()
  })
})
