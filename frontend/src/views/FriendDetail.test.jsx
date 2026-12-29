// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  S: { unit: 'kg', lang: 'en', routines: [], customEx: [] },
  toasts: [],
  sheets: [],
  confirms: [],
  getFriendProfile: vi.fn(),
  getFriendPreview: vi.fn(),
  getFriendsSettings: vi.fn(),
  updateFriendScopes: vi.fn(),
  removeFriend: vi.fn(),
  blockFriend: vi.fn(),
}))

vi.mock('../store/useStore.js', () => {
  const snap = () => ({ S: mocks.S, update: fn => fn(mocks.S) })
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
vi.mock('../sheets.jsx', () => ({ confirmSheet: opts => mocks.confirms.push(opts) }))
vi.mock('../lib/friends-api.ts', async orig => {
  const real = await orig()
  return {
    ...real,
    getFriendProfile: (...a) => mocks.getFriendProfile(...a),
    getFriendPreview: (...a) => mocks.getFriendPreview(...a),
    getFriendsSettings: (...a) => mocks.getFriendsSettings(...a),
    updateFriendScopes: (...a) => mocks.updateFriendScopes(...a),
    removeFriend: (...a) => mocks.removeFriend(...a),
    blockFriend: (...a) => mocks.blockFriend(...a),
  }
})

import FriendDetail from './FriendDetail.jsx'

const PROFILE = {
  friendshipId: 'fr1',
  friend: { id: 'u2', name: 'Max' },
  unit: 'kg',
  today: '2026-12-29',
  shared: ['metrics', 'plans', 'workouts'],
  levels: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' },
  myScopes: { metrics: 'view', plans: 'view', workouts: 'view', bodyweight: 'off' },
  metrics: { lastWorkout: '2026-12-28', streak: 4, week: { done: 2, planned: 3 }, perWeek: 3.5, stats: { weeks: [], lifts: [] }, flags: [] },
  plans: {
    weekStart: 1,
    week: { 1: ['r1'] },
    routines: [{ id: 'r1', name: 'Upper A', ex: [{ id: '0025', sets: 3, reps: 8, weight: 80 }] }],
  },
  workouts: { list: [], next: null },
  customEx: [],
}

let host, root
beforeEach(() => {
  mocks.S = { unit: 'kg', lang: 'en', routines: [], customEx: [] }
  mocks.toasts = []
  mocks.sheets = []
  mocks.confirms = []
  vi.clearAllMocks()
  mocks.getFriendProfile.mockResolvedValue(PROFILE)
  mocks.getFriendsSettings.mockResolvedValue({ consent: { kind: 'friend', v: 1, hash: 'h1', text: 't' } })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const mount = async () => {
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={['/friends/u2']}>
        <Routes>
          <Route path="/friends" element={<div>FriendsList</div>} />
          <Route path="/friends/:id" element={<FriendDetail />} />
        </Routes>
      </MemoryRouter>
    )
  })
  await act(async () => { await Promise.resolve() })
}

describe('FriendDetail view', () => {
  it('shows friend subtitle, expands routine and copies it into local store', async () => {
    await mount()
    expect(host.textContent).toContain('Max')
    expect(host.textContent).toContain('Friend')
    // Only friend-relevant unshared category listed
    expect(host.textContent).toContain('Not shared: Body weight')
    expect(host.textContent).not.toContain('Progress photos')

    const planTab = [...host.querySelectorAll('button')].find(b => b.textContent === 'Plan')
    await act(async () => { planTab.click() })
    expect(host.textContent).toContain('Upper A')

    const routineBtn = host.querySelector('.tr-line-btn')
    await act(async () => { routineBtn.click() })
    const copyBtn = [...host.querySelectorAll('button')].find(b => b.textContent.includes('Copy to my routines'))
    await act(async () => { copyBtn.click() })

    expect(mocks.S.routines).toHaveLength(1)
    expect(mocks.S.routines[0].name).toBe('Upper A')
    expect(mocks.toasts.some(m => m.includes('Upper A'))).toBe(true)
  })

  it('opens remove and block confirmation sheets', async () => {
    mocks.removeFriend.mockResolvedValue({ ok: true })
    mocks.blockFriend.mockResolvedValue({ ok: true })
    await mount()
    const rem = [...host.querySelectorAll('button')].find(b => b.textContent.includes('Remove friend'))
    await act(async () => { rem.click() })
    expect(mocks.confirms.at(-1).title).toBe('Remove Max?')

    const blk = [...host.querySelectorAll('button')].find(b => b.textContent === 'Block')
    await act(async () => { blk.click() })
    expect(mocks.confirms.at(-1).title).toBe('Block Max?')
  })

  it('opens preview mode from What you share sheet', async () => {
    mocks.getFriendPreview.mockResolvedValue({ ...PROFILE, member: { id: 'u_me', name: 'Me' } })
    await mount()
    const shareBtn = [...host.querySelectorAll('button')].find(b => b.textContent.includes('What you share'))
    await act(async () => { shareBtn.click() })
    const box = document.createElement('div')
    document.body.appendChild(box)
    const r2 = createRoot(box)
    await act(async () => { r2.render(mocks.sheets.at(-1)(() => {})) })
    await act(async () => { await Promise.resolve() })
    const prevBtn = [...box.querySelectorAll('button')].find(b => b.textContent.includes('See what they see'))
    await act(async () => { prevBtn.click() })
    await act(async () => { await Promise.resolve() })
    expect(mocks.getFriendPreview).toHaveBeenCalledWith('fr1', expect.any(String))
    expect(host.textContent).toContain('This is exactly what they see.')
    act(() => r2.unmount())
    box.remove()
  })
})
