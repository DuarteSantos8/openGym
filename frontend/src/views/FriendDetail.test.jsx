// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  S: { unit: 'kg', lang: 'en', routines: [], customEx: [] },
  config: { friends: { on: true } },
  user: { id: 'u_me' },
  toasts: [],
  sheets: [],
  confirms: [],
  getFriendProfile: vi.fn(),
  getFriendPreview: vi.fn(),
  getFriendsSettings: vi.fn(),
  updateFriendScopes: vi.fn(),
  removeFriend: vi.fn(),
  blockFriend: vi.fn(),
  toggleFriendKudos: vi.fn(),
  getFriendCompare: vi.fn(),
  getFriendChallenges: vi.fn(),
}))

vi.mock('../store/useStore.js', () => {
  const snap = () => ({ S: mocks.S, config: mocks.config, user: mocks.user, update: fn => fn(mocks.S) })
  const useStore = sel => (sel ? sel(snap()) : snap())
  useStore.getState = snap
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const ui = {
    sheets: [],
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
    toggleFriendKudos: (...a) => mocks.toggleFriendKudos(...a),
    getFriendCompare: (...a) => mocks.getFriendCompare(...a),
    getFriendChallenges: (...a) => mocks.getFriendChallenges(...a),
  }
})

import FriendDetail from './FriendDetail.jsx'
import { overlayTakesBack } from '../lib/back.js'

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
  workouts: {
    list: [{ id: 'w1', d: '2026-12-28', name: 'Upper A', entries: [], prs: [], volume: 2000, sets: 6, mins: 45 }],
    next: null,
  },
  kudos: { w1: [{ id: 'kd1', fromId: 'u_me', kind: 'fire', mine: true, at: 1 }] },
  customEx: [],
}

let host, root
beforeEach(() => {
  mocks.S = { unit: 'kg', lang: 'en', routines: [], customEx: [] }
  mocks.config = { friends: { on: true } }
  mocks.user = { id: 'u_me' }
  mocks.toasts = []
  mocks.sheets = []
  mocks.confirms = []
  vi.clearAllMocks()
  mocks.getFriendProfile.mockResolvedValue(PROFILE)
  mocks.getFriendsSettings.mockResolvedValue({ consent: { kind: 'friend', v: 1, hash: 'h1', text: 't' } })
  mocks.getFriendChallenges.mockResolvedValue({ challenges: [] })
  mocks.getFriendCompare.mockResolvedValue({
    unit: 'kg', today: '2026-12-29', shared: ['metrics', 'workouts'], friend: { id: 'u2', name: 'Max' },
    summary: { me: { streak: 2, sessions30d: 8, sessionsWeek: 2, volume30d: 10000, prs30d: 2 }, friend: { streak: 4, sessions30d: 10, sessionsWeek: 3, volume30d: 12000, prs30d: 3 } },
    commonLifts: [], customEx: [],
  })
  mocks.toggleFriendKudos.mockResolvedValue({ ok: true, active: false, workoutId: 'w1', reactions: [] })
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
          <Route path="/home" element={<div>Home</div>} />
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
    const tabGroup = host.querySelector('.seg.tr-tabs.seg-scroll')
    expect(tabGroup?.getAttribute('role')).toBe('group')
    expect(tabGroup?.getAttribute('aria-label')).toBe('Friend sections')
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
    const prevBtn = [...box.querySelectorAll('button')].find(b => b.textContent.includes('See what Max sees'))
    await act(async () => { prevBtn.click() })
    await act(async () => { await Promise.resolve() })
    expect(mocks.getFriendPreview).toHaveBeenCalledWith('fr1', expect.any(String))
    expect(host.textContent).toContain('This is exactly what they see.')
    const backBtn = host.querySelector('.tr-back')
    expect(backBtn?.getAttribute('data-back')).toBe('')
    let handled = false
    await act(async () => { handled = overlayTakesBack() })
    expect(handled).toBe(true)
    expect(host.textContent).not.toContain('This is exactly what they see.')
    expect(host.textContent).toContain('Max')
    act(() => r2.unmount())
    box.remove()
  })

  it('toggles kudos on workout card and opens Compare mode', async () => {
    await mount()
    const woTab = [...host.querySelectorAll('button')].find(b => b.textContent === 'Workouts')
    await act(async () => { woTab.click() })
    const kudoBtn = host.querySelector('.fr-kudo')
    expect(kudoBtn).toBeTruthy()
    await act(async () => { kudoBtn.click() })
    expect(mocks.toggleFriendKudos).toHaveBeenCalledWith({ friendId: 'u2', workoutId: 'w1', kind: 'fire' })

    const cmpTab = [...host.querySelectorAll('button')].find(b => b.textContent === 'Compare')
    await act(async () => { cmpTab.click() })
    await act(async () => { await Promise.resolve() })
    expect(mocks.getFriendCompare).toHaveBeenCalledWith('u2', expect.any(String))
    expect(host.textContent).toContain('Last 30 days')
    expect(host.textContent).toContain('12,000 kg')
  })

  it('redirects to /home when server disables FRIENDS', async () => {
    mocks.config = {}
    await mount()
    expect(host.textContent).toBe('Home')
    expect(mocks.getFriendProfile).not.toHaveBeenCalled()
  })

  it('redirects to /home when friends module is disabled', async () => {
    mocks.S = { ...mocks.S, modules: { friends: false } }
    await mount()
    expect(host.textContent).toBe('Home')
    expect(mocks.getFriendProfile).not.toHaveBeenCalled()
  })

  it('shows read-only kudos in preview mode and distinct message when workouts are not shared in Compare', async () => {
    mocks.getFriendPreview.mockResolvedValue({ ...PROFILE, member: { id: 'u_me', name: 'Me' } })
    mocks.getFriendCompare.mockResolvedValue({
      unit: 'kg', today: '2026-12-29', shared: ['metrics'], friend: { id: 'u2', name: 'Max' },
      summary: { me: { streak: 2, sessions30d: 8, sessionsWeek: 2 }, friend: { streak: 4, sessions30d: 10, sessionsWeek: 3 } },
      commonLifts: [], customEx: [],
    })
    await mount()
    const cmpTab = [...host.querySelectorAll('button')].find(b => b.textContent === 'Compare')
    await act(async () => { cmpTab.click() })
    await act(async () => { await Promise.resolve() })
    expect(host.textContent).toContain('Share workouts to compare common lifts.')

    const shareBtn = [...host.querySelectorAll('button')].find(b => b.textContent.includes('What you share'))
    await act(async () => { shareBtn.click() })
    const box = document.createElement('div')
    document.body.appendChild(box)
    const r2 = createRoot(box)
    await act(async () => { r2.render(mocks.sheets.at(-1)(() => {})) })
    await act(async () => { await Promise.resolve() })
    const prevBtn = [...box.querySelectorAll('button')].find(b => b.textContent.includes('See what Max sees'))
    await act(async () => { prevBtn.click() })
    await act(async () => { await Promise.resolve() })
    const woTab = [...host.querySelectorAll('button')].find(b => b.textContent === 'Workouts')
    await act(async () => { woTab.click() })
    const badge = host.querySelector('.fr-kudo')
    expect(badge).toBeTruthy()
    expect(badge.tagName).toBe('SPAN')
    act(() => r2.unmount())
    box.remove()
  })

  it('SharingSheet disables Save when all scopes are off and updates consent in-place on 409', async () => {
    const updatedConsent = { kind: 'friend', v: 2, hash: 'h2', text: 'Updated friend consent v2' }
    mocks.updateFriendScopes.mockRejectedValue({ status: 409, data: { code: 'consent-outdated', consent: updatedConsent } })
    await mount()
    const shareBtn = [...host.querySelectorAll('button')].find(b => b.textContent.includes('What you share'))
    await act(async () => { shareBtn.click() })
    const box = document.createElement('div')
    document.body.appendChild(box)
    const r2 = createRoot(box)
    await act(async () => { r2.render(mocks.sheets.at(-1)(() => {})) })
    await act(async () => { await Promise.resolve() })
    const saveBtn = [...box.querySelectorAll('button')].find(b => b.textContent === 'Save')
    expect(saveBtn.disabled).toBe(false)
    await act(async () => { saveBtn.click() })
    await act(async () => { await Promise.resolve() })
    expect(box.textContent).toContain('Updated friend consent v2')
    // Turn off all 3 enabled switches -> Save disabled
    const switches = [...box.querySelectorAll('button[role="switch"], input[type="checkbox"]')]
    for (const sw of switches) {
      const checked = sw.getAttribute('aria-checked') === 'true' || sw.checked === true
      if (checked) await act(async () => { sw.click() })
    }
    expect(box.textContent).toContain('Share at least one thing, or cancel.')
    expect(saveBtn.disabled).toBe(true)
    act(() => r2.unmount())
    box.remove()
  })

  it('expands routines in preview without copy button, skips unfinished sets in bestSet, and serializes kudos per workout', async () => {
    const profileWithSets = {
      ...PROFILE,
      workouts: {
        list: [{
          id: 'w1', d: '2026-12-28', name: 'Upper A', prs: [], volume: 595, sets: 1, mins: 45,
          entries: [{ id: '0025', sets: [{ w: 85, r: 7, done: true }, { w: 100, r: 8, done: false }] }],
        }],
        next: null,
      },
    }
    mocks.getFriendProfile.mockResolvedValue(profileWithSets)
    mocks.getFriendPreview.mockResolvedValue({ ...profileWithSets, member: { id: 'u_me', name: 'Me' } })
    let resolveKudos
    mocks.toggleFriendKudos.mockImplementation(() => new Promise(r => { resolveKudos = r }))
    await mount()

    // Workouts tab: bestSet ignores unfinished 100x8 and shows completed 85x7; rapid kudos taps serialize
    const woTab = [...host.querySelectorAll('button')].find(b => b.textContent === 'Workouts')
    await act(async () => { woTab.click() })
    const woHead = host.querySelector('.tr-wo-h')
    await act(async () => { woHead.click() })
    expect(host.textContent).toContain('85 × 7')
    expect(host.textContent).not.toContain('100 × 8')

    const kudoBtns = [...host.querySelectorAll('button.fr-kudo')]
    await act(async () => { kudoBtns[0].click(); kudoBtns[1].click() })
    expect(mocks.toggleFriendKudos).toHaveBeenCalledTimes(1)
    expect(kudoBtns[1].disabled).toBe(true)
    await act(async () => {
      resolveKudos({ ok: true, active: false, workoutId: 'w1', reactions: [] })
      await Promise.resolve()
    })
    expect(kudoBtns[1].disabled).toBe(false)

    // Preview mode: Plan tab routines can expand without offering Copy
    const shareBtn = [...host.querySelectorAll('button')].find(b => b.textContent.includes('What you share'))
    await act(async () => { shareBtn.click() })
    const box = document.createElement('div')
    document.body.appendChild(box)
    const r2 = createRoot(box)
    await act(async () => { r2.render(mocks.sheets.at(-1)(() => {})) })
    await act(async () => { await Promise.resolve() })
    const prevBtn = [...box.querySelectorAll('button')].find(b => b.textContent.includes('See what Max sees'))
    await act(async () => { prevBtn.click() })
    await act(async () => { await Promise.resolve() })
    const planTab = [...host.querySelectorAll('button')].find(b => b.textContent === 'Plan')
    await act(async () => { planTab.click() })
    const routineBtn = host.querySelector('.tr-line-btn')
    expect(routineBtn).toBeTruthy()
    await act(async () => { routineBtn.click() })
    expect(host.textContent).toContain('3 × 8 · 80 kg')
    expect(host.textContent).not.toContain('Copy to my routines')
    act(() => r2.unmount())
    box.remove()
  })

  it('preserves distance, cardio, and repsMin prescription targets when expanding routines', async () => {
    const profileRichPlan = {
      ...PROFILE,
      plans: {
        weekStart: 1,
        week: { 1: ['r_rich'] },
        routines: [{
          id: 'r_rich',
          name: 'Mixed Day',
          ex: [
            { id: '0025', sets: 3, repsMin: 8, reps: 12, weight: 80 },
            { id: 'c_carry', sets: 3, mode: 'distance', m: 20, weight: 16 },
            { id: 'c_run', sets: 1, min: 20, speed: 8 },
          ],
        }],
      },
      customEx: [
        { id: 'c_carry', name: 'Farmer Carry' },
        { id: 'c_run', name: 'Treadmill Run' },
      ],
    }
    mocks.getFriendProfile.mockResolvedValue(profileRichPlan)
    await mount()
    const planTab = [...host.querySelectorAll('button')].find(b => b.textContent === 'Plan')
    await act(async () => { planTab.click() })
    const routineBtn = host.querySelector('.tr-line-btn')
    await act(async () => { routineBtn.click() })
    expect(host.textContent).toContain('3 × 8–12 · 80 kg')
    expect(host.textContent).toContain('3 × 20 m · 16 kg')
    expect(host.textContent).toContain('1 × 20 min @ 8 km/h')
  })
})
