// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  toasts: [],
  sheets: [],
  createFriendChallenge: vi.fn(),
  answerFriendChallenge: vi.fn(),
  cancelFriendChallenge: vi.fn(),
}))

vi.mock('../store/useUI.js', () => {
  const ui = {
    toast: msg => mocks.toasts.push(msg),
    openSheet: fn => mocks.sheets.push(fn),
  }
  const useUI = sel => (sel ? sel(ui) : ui)
  useUI.getState = () => ui
  return { useUI }
})
vi.mock('../lib/friends-api.ts', async orig => {
  const real = await orig()
  return {
    ...real,
    createFriendChallenge: (...a) => mocks.createFriendChallenge(...a),
    answerFriendChallenge: (...a) => mocks.answerFriendChallenge(...a),
    cancelFriendChallenge: (...a) => mocks.cancelFriendChallenge(...a),
  }
})

import FriendChallenges, { NewChallengeSheet } from './FriendChallenges.jsx'
import { bindUI } from './ui.jsx'
import { useUI } from '../store/useUI.js'

bindUI(useUI)

let host, root
beforeEach(() => {
  mocks.toasts = []
  mocks.sheets = []
  vi.clearAllMocks()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

describe('FriendChallenges', () => {
  it('renders pending invite and accepts it', async () => {
    const onChanged = vi.fn()
    mocks.answerFriendChallenge.mockResolvedValue({ ok: true })
    await act(async () => {
      root.render(
        <FriendChallenges
          challenges={[{
            id: 'ch1', peer: { id: 'u2', name: 'Max' }, isSender: false,
            metric: 'sessions', exId: null, title: 'December Push',
            startDate: '2026-12-01', endDate: '2026-12-31',
            status: 'pending', myScore: 0, peerScore: 0, unit: 'kg', finished: false, leader: null, customEx: [],
          }]}
          onChanged={onChanged}
        />
      )
    })
    expect(host.textContent).toContain('December Push')
    const btn = [...host.querySelectorAll('button')].find(b => b.textContent === 'Accept')
    await act(async () => { btn.click() })
    expect(mocks.answerFriendChallenge).toHaveBeenCalledWith('ch1', true)
    expect(onChanged).toHaveBeenCalled()
  })

  it('renders active scoreboard and winner badge when finished', async () => {
    await act(async () => {
      root.render(
        <FriendChallenges
          challenges={[{
            id: 'ch2', peer: { id: 'u2', name: 'Max' }, isSender: true,
            metric: 'volume', exId: null, title: 'Vol Duel',
            startDate: '2026-12-01', endDate: '2026-12-10',
            status: 'active', myScore: 5200, peerScore: 4100, unit: 'kg', finished: true, leader: 'me', customEx: [],
          }]}
        />
      )
    })
    expect(host.textContent).toContain('You won')
    expect(host.textContent).toContain('5,200 kg')
  })

  it('submits NewChallengeSheet', async () => {
    const close = vi.fn()
    const done = vi.fn()
    mocks.createFriendChallenge.mockResolvedValue({ ok: true })
    await act(async () => {
      root.render(<NewChallengeSheet friend={{ id: 'u2', name: 'Max' }} close={close} done={done} />)
    })
    expect(host.querySelector('.kb-lift')).not.toBeNull()
    const btn = [...host.querySelectorAll('button')].find(b => b.textContent === 'Send challenge')
    await act(async () => { btn.click() })
    expect(mocks.createFriendChallenge).toHaveBeenCalledWith(expect.objectContaining({ friendId: 'u2', metric: 'sessions' }))
    expect(close).toHaveBeenCalled()
    expect(done).toHaveBeenCalled()
  })

  it('shows Ended badge and Dismiss button for ended challenges and disables e1rm submit without commonLifts', async () => {
    const onChanged = vi.fn()
    mocks.cancelFriendChallenge.mockResolvedValue({ ok: true })
    await act(async () => {
      root.render(
        <FriendChallenges
          challenges={[{
            id: 'ch3', peer: { id: 'u2', name: 'Max' }, isSender: true,
            metric: 'sessions', exId: null, title: 'Old Duel',
            startDate: '2026-12-01', endDate: '2026-12-07',
            status: 'ended', myScore: 2, peerScore: 2, unit: '', finished: true, leader: null, customEx: [],
          }]}
          onChanged={onChanged}
        />
      )
    })
    expect(host.textContent).toContain('Ended')
    const dismissBtn = [...host.querySelectorAll('button')].find(b => b.textContent === 'Dismiss')
    expect(dismissBtn).toBeTruthy()
    await act(async () => { dismissBtn.click() })
    expect(mocks.cancelFriendChallenge).toHaveBeenCalledWith('ch3')
    expect(onChanged).toHaveBeenCalled()

    await act(async () => {
      root.render(<NewChallengeSheet friend={{ id: 'u2', name: 'Max' }} commonLifts={[]} close={vi.fn()} done={vi.fn()} />)
    })
    const goalRow = [...host.querySelectorAll('button, .lrow')].find(el => el.textContent.includes('Goal'))
    expect(goalRow).toBeTruthy()
    await act(async () => { goalRow.click() })
    expect(mocks.sheets.length).toBeGreaterThan(0)
    const box = document.createElement('div')
    document.body.appendChild(box)
    const r2 = createRoot(box)
    await act(async () => { r2.render(mocks.sheets.at(-1)(() => {})) })
    const e1rmBtn = [...box.querySelectorAll('button')].find(b => b.textContent.includes('Best estimated 1RM'))
    expect(e1rmBtn).toBeTruthy()
    await act(async () => { e1rmBtn.click() })
    act(() => r2.unmount())
    box.remove()
    const sendBtn = [...host.querySelectorAll('button')].find(b => b.textContent === 'Send challenge')
    expect(sendBtn.disabled).toBe(true)
    expect(host.textContent).toContain('No shared exercises logged in the last 6 months yet.')
  })

  it('refreshes challenge list when accepting an expired challenge fails', async () => {
    const onChanged = vi.fn()
    mocks.answerFriendChallenge.mockRejectedValue({ status: 400, data: { code: 'challenge-expired' } })
    await act(async () => {
      root.render(
        <FriendChallenges
          challenges={[{
            id: 'ch_exp', peer: { id: 'u2', name: 'Max' }, isSender: false,
            metric: 'sessions', exId: null, title: 'Expired',
            startDate: '2026-11-01', endDate: '2026-11-10',
            status: 'pending', myScore: 0, peerScore: 0, unit: 'kg', finished: true, leader: null, customEx: [],
          }]}
          onChanged={onChanged}
        />
      )
    })
    const btn = [...host.querySelectorAll('button')].find(b => b.textContent === 'Accept')
    await act(async () => { btn.click() })
    await act(async () => { await Promise.resolve() })
    expect(onChanged).toHaveBeenCalledTimes(1)
    expect(mocks.toasts.length).toBeGreaterThan(0)
  })
})
