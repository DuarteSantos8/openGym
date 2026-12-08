// @vitest-environment happy-dom
// The friends' leaderboard tab: the join screen, the ranking, the competitor cards, the records
// feed, one person's page and the body weight switch.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../lib/api.js'
import Leaderboard, { _resetForTests } from './Leaderboard.jsx'
import { _resetChartsForTests } from '../components/LeaderboardCharts.jsx'
import { DEF, useStore } from '../store/useStore.js'

vi.mock('../lib/api.js', () => ({ api: vi.fn() }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const today = new Date().toISOString().slice(0, 10)
const row = (id, name, extra = {}) => ({
  id, name, me: false, workouts: 0, activeDays: 0, minutes: 0, volumeKg: 0, sets: 0, prs: 0, streak: 0, progress: null,
  lifts: [], prList: [], names: {}, ...extra,
})
const ANA = row('u_a', 'Ana', {
  workouts: 4, volumeKg: 1000, progress: 10, prs: 1,
  lifts: [{ id: 'c_b', sessions: 4, now: 110, before: 100, pct: 10 }, { id: 'c_s', sessions: 2, now: 140, before: null, pct: null }],
  prList: [{ d: today, id: 'c_b' }], names: { c_b: 'Bench', c_s: 'Squat' }, weight: { delta: -3, since: today, d: today },
})
const BO = row('u_b', 'Bo', { workouts: 9, volumeKg: 500, me: true })
const BOARD = { joined: true, weight: false, ratio: false, hide: [], push: { passed: true, weekly: true, kudos: true }, admin: false, period: 'month', from: '2026-11-09', to: today, rows: [ANA, BO] }

let root, container
afterEach(() => { if (root) act(() => root.unmount()); container?.remove(); root = container = null; vi.mocked(api).mockReset(); _resetForTests(); _resetChartsForTests() })

async function mount(path = '/leaderboard', unit = 'kg') {
  useStore.setState({ S: { ...JSON.parse(JSON.stringify(DEF)), unit }, refreshConfig: vi.fn(() => Promise.resolve(null)) })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => root.render(<MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/leaderboard" element={<Leaderboard />} /><Route path="/leaderboard/:kind/:id" element={<Leaderboard />} />
  </Routes></MemoryRouter>))
}
const ranking = () => [...container.querySelectorAll('.lb-row')].map(r => [r.querySelector('.lb-rank').textContent, r.querySelector('.lb-name').textContent, r.querySelector('.lb-val').textContent])
const button = text => [...container.querySelectorAll('button')].find(b => b.textContent === text)
const click = async el => act(async () => el.click())

describe('Leaderboard', () => {
  it('offers to join, with body weight as a separate yes', async () => {
    vi.mocked(api).mockResolvedValueOnce({ joined: false, people: 3 })
    await mount()
    expect(container.querySelector('.lb-rows')).toBeNull()
    expect(container.textContent).toContain('People on the board: 3')
    const sw = container.querySelector('[role=switch]')
    expect(sw.getAttribute('aria-checked')).toBe('false')
    await click(sw)
    vi.mocked(api).mockResolvedValueOnce({ joined: true, weight: true }).mockResolvedValueOnce(BOARD)
    await click(button('Join'))
    expect(vi.mocked(api).mock.calls[1]).toEqual(['/api/leaderboard/join', { method: 'POST', body: JSON.stringify({ join: true, weight: true }) }])
    expect(ranking()[0]).toEqual(['1', 'You', '9'])
  })

  it('ranks by the metric picked, in the profile unit', async () => {
    vi.mocked(api).mockResolvedValue(BOARD)
    await mount('/leaderboard', 'lb')
    expect(ranking()).toEqual([['1', 'You', '9'], ['2', 'Ana', '4']])
    await click(button('Volume'))
    expect(ranking()).toEqual([['1', 'Ana', '2,205 lb'], ['2', 'You', '1,102 lb']])
    await click(button('Progress'))
    expect(ranking()).toEqual([['1', 'Ana', '+10%'], ['', 'You', '–']])
  })

  it('shows what changed for each competitor, and everyone\'s records', async () => {
    vi.mocked(api).mockResolvedValue(BOARD)
    await mount()
    const ana = [...container.querySelectorAll('.lb-card')].find(c => c.textContent.includes('Ana'))
    expect(ana.querySelector('.lb-pill').textContent).toBe('+10%')
    const lines = [...ana.querySelectorAll('.lb-hl li')].map(li => li.textContent)
    expect(lines).toEqual(['Bench+10% · 100 kg → 110 kg', 'Body weight-3 kg'])
    expect(container.querySelector('.lb-feed').textContent).toContain('Ana · Bench')
  })

  it('opens one person with every number and lift', async () => {
    vi.mocked(api).mockResolvedValue(BOARD)
    await mount('/leaderboard/p/u_a')
    expect(container.querySelector('h1').textContent).toBe('Ana')
    const lifts = [...container.querySelectorAll('.lb-lifts li')].map(li => li.textContent)
    expect(lifts[0]).toContain('100 kg →')
    expect(lifts[0]).toContain('+10%')
    expect(lifts[1]).toContain('New')
    expect(container.textContent).toContain('Body weight')
  })

  it('switches body weight sharing in Settings, with the notifications beside it', async () => {
    vi.mocked(api).mockResolvedValue(BOARD)
    await mount()
    await click(button('Settings'))
    expect(container.textContent).toContain('Someone passes you')
    vi.mocked(api).mockResolvedValueOnce({ weight: true, ratio: false, hide: [], push: BOARD.push })
    await click(container.querySelector('.lb [role=switch]'))
    expect(vi.mocked(api).mock.calls.find(c => c[0] === '/api/leaderboard/settings')[1].body).toBe(JSON.stringify({ weight: true }))
  })

  it('gives kudos on someone else\'s record, at once, and never on your own', async () => {
    vi.mocked(api).mockResolvedValue(BOARD)
    await mount()
    const k = container.querySelector('.lb-feed .lb-kudos')
    expect(k.getAttribute('aria-label')).toBe('Give kudos')
    vi.mocked(api).mockResolvedValueOnce({ kudos: 1, mine: true })
    await click(k)
    expect(vi.mocked(api).mock.calls.find(c => c[0] === '/api/leaderboard/kudos')[1].body).toBe(JSON.stringify({ to: 'u_a', d: today, id: 'c_b', on: true }))
    expect(container.querySelector('.lb-feed .lb-kudos').getAttribute('aria-pressed')).toBe('true')
    expect(container.querySelector('.lb-feed .lb-kudos').textContent).toBe('1')
  })

  it('compares you with someone, head to head', async () => {
    const me = { ...BO, lifts: [{ id: 'c_b', sessions: 2, now: 120, before: 115, pct: 4.3 }] }
    vi.mocked(api).mockResolvedValue({ ...BOARD, rows: [ANA, me] })
    await mount('/leaderboard/p/u_a')
    await click(button('Compare with you'))
    expect(container.querySelector('h1').textContent).toBe('You vs Ana')
    const lift = [...container.querySelectorAll('.lb-vs')][1].querySelector('li')
    expect(lift.querySelector('.lb-vs-v.lead').textContent).toContain('120 kg')
    expect(container.querySelector('.lb-vs-score').textContent).toBe('2:2')
  })

  it('lets an admin take someone off the board', async () => {
    vi.mocked(api).mockResolvedValue({ ...BOARD, admin: true })
    await mount('/leaderboard/p/u_a')
    expect(button('Take off the board')).toBeTruthy()
  })

  it('draws everyone on one chart, with the standings as its legend', async () => {
    vi.mocked(api).mockResolvedValueOnce(BOARD).mockResolvedValueOnce({ period: 'month', kind: 'workouts', ex: null, buckets: [today],
      series: [{ id: 'u_a', name: 'Ana', points: [{ d: today, y: 4 }] }, { id: 'u_b', name: 'Bo', points: [{ d: today, y: 9 }] }] })
    await mount()
    await click(button('Charts'))
    expect(vi.mocked(api).mock.calls[1][0]).toMatch(/^\/api\/leaderboard\/series\?period=month&kind=workouts&today=/)
    expect([...container.querySelectorAll('.lb-legend li')].map(li => li.textContent)).toEqual(['1You9', '2Ana4'])
  })

  it('shows a chart only once its own answer is in, and Try again asks again', async () => {
    vi.mocked(api).mockResolvedValueOnce(BOARD).mockRejectedValueOnce(new Error('down'))
    await mount()
    await click(button('Charts'))
    expect(container.textContent).toContain('Could not load')
    vi.mocked(api).mockResolvedValueOnce({ period: 'month', kind: 'workouts', ex: null, buckets: [today], series: [{ id: 'u_a', name: 'Ana', points: [{ d: today, y: 4 }] }] })
    await click(button('Try again'))
    expect(container.querySelectorAll('.lb-legend li').length).toBe(1)
    // Body weight picked: the workouts answer must not be drawn as kilograms meanwhile.
    let answer
    vi.mocked(api).mockReturnValueOnce(new Promise(r => { answer = r }))
    await click(button('Body weight'))
    expect(container.querySelector('.lb-legend')).toBeNull()
    await act(async () => answer({ period: 'month', kind: 'weight', ex: null, buckets: [today], series: [{ id: 'u_a', name: 'Ana', points: [{ d: today, y: -2 }] }] }))
    expect(container.querySelector('.lb-legend').textContent).toContain('-2 kg')
  })

  it('keeps only the answer for the period picked last', async () => {
    let slowWeek
    vi.mocked(api).mockResolvedValueOnce(BOARD)
    await mount()
    vi.mocked(api).mockReturnValueOnce(new Promise(r => { slowWeek = r })).mockResolvedValueOnce({ ...BOARD, period: 'year', rows: [ANA] })
    await click(button('1W'))
    await click(button('1Y'))
    await act(async () => slowWeek({ ...BOARD, period: 'week', rows: [ANA, BO] }))
    expect(ranking()).toEqual([['1', 'Ana', '4']])
  })

  it('forgets the board once you leave, and when someone else signs in', async () => {
    vi.mocked(api).mockResolvedValueOnce(BOARD)
    await mount()
    await click(button('Settings'))
    vi.mocked(api).mockResolvedValueOnce({ joined: false }).mockResolvedValueOnce({ joined: false, people: 1 })
    await click(button('Leave the leaderboard'))
    act(() => root.unmount())
    vi.mocked(api).mockResolvedValueOnce({ joined: false, people: 1 })
    await act(async () => root = createRoot(container))
    await act(async () => root.render(<MemoryRouter initialEntries={['/leaderboard']}><Routes><Route path="/leaderboard" element={<Leaderboard />} /></Routes></MemoryRouter>))
    expect(container.textContent).toContain('People on the board: 1')
    expect(container.querySelector('.lb-rows')).toBeNull()
  })

  it('does not hand one profile\'s cached board to the next', async () => {
    useStore.setState({ user: { id: 'u_b' } })
    vi.mocked(api).mockResolvedValueOnce(BOARD)
    await mount()
    act(() => root.unmount())
    useStore.setState({ user: { id: 'u_c' } })
    vi.mocked(api).mockResolvedValueOnce({ joined: false, people: 2 })
    root = createRoot(container)
    await act(async () => root.render(<MemoryRouter initialEntries={['/leaderboard']}><Routes><Route path="/leaderboard" element={<Leaderboard />} /></Routes></MemoryRouter>))
    expect(container.textContent).toContain('People on the board: 2')
    useStore.setState({ user: null })
  })

  it('lists challenges and opens one with its standings', async () => {
    const ch = { id: 'ch_1', title: 'December', metric: 'workouts', ex: null, start: today, end: today, status: 'live', by: 'u_a', mine: false,
      joined: false, canDelete: false, members: 2, standings: [{ id: 'u_b', name: 'Bo', value: 9, rank: 1 }, { id: 'u_a', name: 'Ana', value: 4, rank: 2 }] }
    vi.mocked(api).mockResolvedValueOnce(BOARD).mockResolvedValueOnce({ challenges: [ch] })
    await mount()
    await click(button('Challenges'))
    const card = container.querySelector('.lb-ch')
    expect(card.textContent).toContain('December')
    expect(card.textContent).toContain('Leading: You')
    await click(card)
    expect(container.querySelector('h1').textContent).toBe('December')
    expect(ranking()).toEqual([['1', 'You', '9'], ['2', 'Ana', '4']])
    vi.mocked(api).mockResolvedValueOnce({ challenge: { ...ch, joined: true } })
    await click(button('Join challenge'))
    expect(vi.mocked(api).mock.calls.at(-1)[0]).toBe('/api/leaderboard/challenges/join')
    expect(button('Leave challenge')).toBeTruthy()
  })
})
