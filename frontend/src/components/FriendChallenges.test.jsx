// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  toasts: [],
  createFriendChallenge: vi.fn(),
  answerFriendChallenge: vi.fn(),
  cancelFriendChallenge: vi.fn(),
}))

vi.mock('../store/useUI.js', () => {
  const ui = { toast: msg => mocks.toasts.push(msg) }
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

let host, root
beforeEach(() => {
  mocks.toasts = []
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
    const btn = [...host.querySelectorAll('button')].find(b => b.textContent === 'Send challenge')
    await act(async () => { btn.click() })
    expect(mocks.createFriendChallenge).toHaveBeenCalledWith(expect.objectContaining({ friendId: 'u2', metric: 'sessions' }))
    expect(close).toHaveBeenCalled()
    expect(done).toHaveBeenCalled()
  })
})
