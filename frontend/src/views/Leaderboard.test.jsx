// @vitest-environment happy-dom
// The friends' leaderboard (Stats → More → Leaderboard): the join screen, the board, switching metric.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api.js'
import Leaderboard from './Leaderboard.jsx'
import { DEF, useStore } from '../store/useStore.js'

vi.mock('../lib/api.js', () => ({ api: vi.fn() }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const row = (id, name, extra = {}) => ({
  id, name, me: false, workouts: 0, activeDays: 0, minutes: 0, volumeKg: 0, sets: 0, prs: 0, streak: 0, progress: null, ...extra,
})

let root, container
afterEach(() => { if (root) act(() => root.unmount()); container?.remove(); root = container = null; vi.mocked(api).mockReset() })

async function mount(unit = 'kg') {
  useStore.setState({ S: { ...JSON.parse(JSON.stringify(DEF)), unit }, refreshConfig: vi.fn(() => Promise.resolve(null)) })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => root.render(<MemoryRouter><Leaderboard /></MemoryRouter>))
}
const names = () => [...container.querySelectorAll('.lb-row')].map(r => [r.querySelector('.lb-rank').textContent, r.querySelector('.lb-name').textContent, r.querySelector('.lb-val').textContent])
const button = text => [...container.querySelectorAll('button')].find(b => b.textContent === text)

describe('Leaderboard', () => {
  it('offers to join before showing anything, and joins', async () => {
    vi.mocked(api).mockResolvedValueOnce({ joined: false, people: 3 })
    await mount()
    expect(container.querySelector('.lb-rows')).toBeNull()
    expect(container.textContent).toContain('People on the board: 3')
    vi.mocked(api).mockResolvedValueOnce({ joined: true })
      .mockResolvedValueOnce({ joined: true, period: 'month', from: '2026-11-09', to: '2026-12-08', rows: [row('u_me', 'Me', { me: true })] })
    await act(async () => button('Join').click())
    expect(vi.mocked(api).mock.calls[1]).toEqual(['/api/leaderboard/join', { method: 'POST', body: JSON.stringify({ join: true }) }])
    expect(names()).toEqual([['1', 'You', '0']])
  })

  it('ranks by the metric picked, in the profile unit', async () => {
    vi.mocked(api).mockResolvedValue({ joined: true, period: 'month', from: '2026-11-09', to: '2026-12-08', rows: [
      row('u_a', 'Ana', { workouts: 4, volumeKg: 1000, progress: 5 }),
      row('u_b', 'Bo', { workouts: 9, volumeKg: 500, me: true }),
    ] })
    await mount('lb')
    expect(names()).toEqual([['1', 'You', '9'], ['2', 'Ana', '4']])
    await act(async () => button('Volume').click())
    expect(names()).toEqual([['1', 'Ana', '2,205 lb'], ['2', 'You', '1,102 lb']])
    await act(async () => button('Progress').click())
    expect(names()).toEqual([['1', 'Ana', '+5%'], ['', 'You', '–']])
  })
})
