// @vitest-environment happy-dom
// An administrator's delete (POST /api/admin/user/delete). The server answers `complete: false`
// and `left` when something stayed on disk. The sheet must not toast "Account deleted" and close
// over that: it names what stayed and stays up until the admin closes it. A clean delete still
// toasts and closes.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Admin from './Admin.jsx'
import { confirmSheet } from '../sheets.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({ answers: {}, sheets: [], toasts: [], gets: [] }))
vi.mock('../lib/api.js', () => ({
  api: (path, opts) => {
    const key = path.split('?')[0]
    if (!opts?.method) mocks.gets.push(key)
    return key in mocks.answers ? Promise.resolve(mocks.answers[key]) : Promise.reject(new Error('not found'))
  }
}))
vi.mock('../store/useStore.js', () => {
  const snap = () => ({ user: { id: 'adm', name: 'Admin', admin: true }, S: {} })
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
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {}, useLocation: () => ({ state: null }) }))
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
const settle = () => act(() => new Promise(r => setTimeout(r, 0)))

beforeEach(() => {
  document.body.innerHTML = ''
  mocks.sheets.length = 0
  mocks.toasts.length = 0
  mocks.gets.length = 0
  confirmSheet.mockClear()
  mocks.answers = {
    '/api/admin/users': { users: [{ id: 'u1', name: 'Mallory', workouts: 2, lastSync: null, disabled: false }], invite_only: false },
    '/api/admin/invites': { invites: [] },
    '/api/admin/audit': { rows: [] },
    '/api/admin/user': {
      user: { id: 'u1', name: 'Mallory', created: '2026-09-01T00:00:00Z', disabled: false, admin: false },
      unit: 'kg', lastSync: null, routines: [], bodyweight: [], workouts: []
    },
    '/api/admin/user/delete': { ok: true, id: 'u1' }
  }
})
afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }) })

// Opens Mallory's drill-down, walks the two confirmations, and lets the delete answer arrive.
const deleteMallory = async () => {
  const page = render(<Admin />)
  await settle()
  act(() => [...page.querySelectorAll('.item')].find(el => el.textContent.includes('Mallory')).click())
  const closed = []
  const sheet = render(mocks.sheets[0](() => closed.push(true)))
  await settle()
  act(() => [...sheet.querySelectorAll('button')].find(b => b.textContent === 'Delete account').click())
  // The second confirmation is opened by the first one's onConfirm; its onConfirm is the delete.
  act(() => confirmSheet.mock.calls[0][0].onConfirm())
  act(() => confirmSheet.mock.calls[1][0].onConfirm())
  await settle()
  return { page, sheet, closed }
}

describe('Admin delete that could not be finished', () => {
  it('keeps the sheet open, names what stayed, and does not say the account was deleted', async () => {
    mocks.answers['/api/admin/user/delete'] = { ok: true, id: 'u1', complete: false, left: ['their photos and videos', 'their sharing log'] }
    const { sheet, closed } = await deleteMallory()
    expect(closed).toHaveLength(0)
    expect(mocks.toasts).not.toContain('Account deleted')
    const alert = sheet.querySelector('[role="alert"]')
    expect(alert).toBeTruthy()
    expect(alert.textContent).toContain('Mallory')
    expect(alert.textContent).toContain('did not finish')
    expect(alert.textContent).toContain('their photos and videos')
    expect(alert.textContent).toContain('their sharing log')
    // The list behind is brought up to date: the account is gone from the running server.
    expect(mocks.gets.filter(k => k === '/api/admin/users').length).toBeGreaterThan(1)
    // Only the admin closes it.
    act(() => [...alert.querySelectorAll('button')].find(b => b.textContent === 'Close').click())
    expect(closed).toHaveLength(1)
  })

  it('says so even when the server named nothing, without printing undefined', async () => {
    mocks.answers['/api/admin/user/delete'] = { ok: true, id: 'u1', complete: false }
    const { sheet, closed } = await deleteMallory()
    expect(closed).toHaveLength(0)
    const alert = sheet.querySelector('[role="alert"]')
    expect(alert).toBeTruthy()
    expect(alert.textContent).toContain('did not finish')
    expect(alert.textContent).not.toContain('undefined')
  })

  it('a clean delete still toasts and closes', async () => {
    const { sheet, closed } = await deleteMallory()
    expect(closed).toHaveLength(1)
    expect(mocks.toasts).toContain('Account deleted')
    expect(sheet.querySelector('[role="alert"]')).toBeNull()
  })
})
