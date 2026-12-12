// @vitest-environment happy-dom
// The trainer page arms timers and async loads. A row's 450 ms long-press and the list/detail
// fetches must not outlive the component: a timer that fires after the test environment is torn
// down throws `window is not defined` and fails an unrelated run (the intermittent Trainer
// timing failure). These tests pin that nothing stays armed once the page unmounts.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
let TrainerPage

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({ answers: {}, calls: [], posts: [], sheets: [], toasts: [], navs: [], params: {}, search: '', config: null }))
vi.mock('../lib/api.js', () => ({
  api: (path, opts) => {
    const key = path.split('?')[0]
    mocks.calls.push(path)
    if (opts?.method === 'POST') { mocks.posts.push([key, JSON.parse(opts.body)]); return Promise.resolve(mocks.answers['POST ' + key] || { ok: true }) }
    return key in mocks.answers ? Promise.resolve(typeof mocks.answers[key] === 'function' ? mocks.answers[key](path) : mocks.answers[key]) : Promise.reject(Object.assign(new Error('nope'), { data: { code: 'not-found' } }))
  }
}))
vi.mock('../store/useStore.js', () => {
  const snap = () => ({ user: { id: 'u_marco', name: 'Marco' }, config: mocks.config, S: { lang: 'en', routines: [] } })
  const useStore = selector => selector ? selector(snap()) : snap()
  useStore.getState = snap
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: m => mocks.toasts.push(m), openSheet: render => mocks.sheets.push(render) })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
vi.mock('react-router-dom', () => ({
  useLocation: () => ({ search: mocks.search, pathname: '/trainer' }), useNavigate: () => to => mocks.navs.push(to),
  useParams: () => mocks.params, Navigate: ({ to }) => { mocks.navs.push('redirect:' + to); return null },
}))
vi.mock('../sheets.jsx', () => ({ confirmSheet: vi.fn() }))

const mounted = []
function render(el) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(el))
  return host
}
const unmountAll = () => { for (const r of mounted.splice(0)) act(() => r.unmount()) }
const today = new Date().toISOString().slice(0, 10)
const lv = (o = {}) => ({ metrics: 'view', workouts: 'view', plans: 'apply', bodyweight: 'off', measurements: 'off', photos: 'off', notes: 'off', nutrition: 'off', ...o })

beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers()
  TrainerPage = (await import('./Trainer.jsx')).default
  document.body.innerHTML = ''
  for (const k of ['calls', 'posts', 'sheets', 'toasts', 'navs']) mocks[k].length = 0
  mocks.params = {}; mocks.search = ''
  mocks.config = { trainers: { on: true, roles: { trainer: true, lead: false } } }
  mocks.answers = {
    '/api/trainer/members': { today, leads: [], requests: 0, members: [
      { grantId: 'g1', member: { id: 'u_lea', name: 'Lea Sommer' }, gym: null, levels: lv(), paused: null, since: 1, exNames: [],
        summary: { shares: ['metrics'], lastWorkout: today, streak: 11, week: { done: 2, planned: 4 }, flags: [] } },
    ] },
    '/api/trainer': { gyms: [], canInviteFree: true, codes: [], requests: [], members: [] },
  }
})
afterEach(() => { unmountAll(); vi.useRealTimers() })

describe('the trainer page leaves nothing running when it unmounts', () => {
  it('cancels a long press that is still pending', async () => {
    const host = render(<TrainerPage />)
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    const row = host.querySelector('.tr-row-b')
    expect(row).toBeTruthy()

    act(() => { row.dispatchEvent(new Event('pointerdown', { bubbles: true })) })
    expect(vi.getTimerCount()).toBeGreaterThan(0)

    unmountAll()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('settles a list load that resolves after the page is gone', async () => {
    let release
    mocks.answers['/api/trainer/members'] = () => new Promise(r => { release = () => r({ today, leads: [], requests: 0, members: [] }) })
    render(<TrainerPage />)
    await act(async () => { await Promise.resolve() })
    unmountAll()
    await act(async () => { release(); await Promise.resolve(); await Promise.resolve() })
    expect(vi.getTimerCount()).toBe(0)
  })
})
