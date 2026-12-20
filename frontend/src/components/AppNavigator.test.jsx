// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import AppNavigator from './AppNavigator.jsx'
import Modals from './Modals.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { closeTour, openTour } from '../lib/tour.js'

const mocks = vi.hoisted(() => ({ nav: vi.fn(), location: { pathname: '/home', search: '', key: 'one' }, sheetEntry: false, pushOK: false, nfcOK: false }))
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.nav, useLocation: () => mocks.location }))
vi.mock('../lib/nav.js', async importOriginal => ({ ...(await importOriginal()), onSheetEntry: () => mocks.sheetEntry }))
vi.mock('../lib/push.js', async importOriginal => ({ ...(await importOriginal()), pushSupported: () => mocks.pushOK }))
vi.mock('../lib/nfc.js', async importOriginal => ({ ...(await importOriginal()), nfcSupport: () => Promise.resolve({ supported: mocks.nfcOK }) }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root, original, originalUI
const trigger = () => host.querySelector('[data-app-navigator]')
const dialog = () => document.querySelector('#modal-root [role="dialog"]')
const buttons = () => [...document.querySelectorAll('[data-navigation-route]')]
const byRoute = path => buttons().find(button => button.dataset.navigationRoute === path)
const byTitle = title => buttons().find(button => button.querySelector('.app-nav-title')?.textContent === title)
const render = async (show = true, measureOnly = false) => act(async () => root.render(<><AppNavigator show={show} measureOnly={measureOnly} /><Modals /></>))
const open = async () => {
  trigger().focus()
  await act(async () => trigger().click())
}
const key = async opts => {
  const event = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true, ...opts })
  await act(async () => document.activeElement.dispatchEvent(event))
  return event
}
const search = async value => {
  const field = dialog().querySelector('input[type="search"]')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

// Compile the real search dependencies during setup, outside any React act scope. Waiting for
// Vitest's global import drain inside a click can outlive the test when the full suite is busy.
// Cold chunk loading, failure and retry are covered by the browser navigator tests.
beforeAll(async () => {
  await Promise.all([import('../lib/app-help.js'), import('./PasswordAuth.jsx'), import('../lib/set-records.js')])
})

beforeEach(async () => {
  sessionStorage.clear()
  localStorage.clear()
  original = useStore.getState()
  originalUI = useUI.getState()
  closeTour()
  useStore.setState({ S: JSON.parse(JSON.stringify(DEF)), user: null, config: null, sync: null })
  useUI.setState({ sheets: [] })
  window.scrollTo = vi.fn()
  vi.spyOn(history, 'pushState').mockImplementation(() => {})
  vi.spyOn(history, 'go').mockImplementation(() => {})
  mocks.nav.mockClear()
  mocks.location = { pathname: '/home', search: '', key: 'one' }
  mocks.sheetEntry = false
  mocks.pushOK = false
  mocks.nfcOK = false
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await render()
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  closeTour()
  useUI.setState({ sheets: originalUI.sheets })
  useStore.setState({ S: original.S, user: original.user, config: original.config, sync: original.sync })
  vi.restoreAllMocks()
})

describe('app navigator', () => {
  const overview = async () => {
    await act(async () => host.querySelector('[data-app-overview]').click())
  }
  const filter = async name => {
    const button = [...dialog().querySelectorAll('.iv-category-tabs button')].find(el => el.textContent === name)
    await act(async () => button.click())
    expect(button.getAttribute('aria-pressed')).toBe('true')
  }
  it('groups the available destinations and opens the chosen Train view directly', async () => {
    await overview()
    expect([...dialog().querySelectorAll('.iv-directory h3')].map(h => h.textContent))
      .toEqual(['Home', 'Train', 'Explore', 'Progress', 'You'])
    expect(buttons().every(button => !!button.dataset.station)).toBe(true)
    expect(byRoute('/admin')).toBeUndefined()
    await filter('Train')
    expect(byRoute('/history')).toBeUndefined()
    const schedule = buttons().find(b => b.textContent === 'Schedule')
    await act(async () => schedule.click())
    expect(mocks.nav).toHaveBeenCalledWith('/plan', expect.objectContaining({
      state: { planView: expect.objectContaining({ view: 'schedule' }) },
    }))
  })
  it('links weight to Progress, respecting module changes even while browsing', async () => {
    await overview()
    await filter('Progress')
    const route = '/stats?section=body'
    expect(byRoute(route).dataset.station).toBe('scale')
    const setBody = body => act(async () => useStore.setState(s => ({ S: { ...s.S, modules: { body } } })))
    await setBody(false)
    expect(byRoute(route)).toBeUndefined()
    await setBody(true)
    await search('weight goal')
    await act(async () => byRoute(route).click())
    expect(mocks.nav).toHaveBeenCalledWith(route, { state: { section: 'body' } })
  })

  it('answers a natural weight question from app help when no destination matches', async () => {
    await act(async () => useStore.setState(s => ({ S: { ...s.S, modules: { body: true } } })))
    await open()
    await search('log my weight')
    await vi.waitFor(() => expect(dialog().querySelector('[role="status"]').textContent).not.toBe('Searching…'))
    // No destination carries every word of the question, so the help entry that names the
    // Progress section is the only answer: the search must keep it.
    const help = dialog().querySelector('[aria-label="App help"]')
    expect(help).toBeTruthy()
    expect(help.textContent).toContain('Body weight')
    await act(async () => byRoute('/stats?section=body').click())
    expect(mocks.nav).toHaveBeenCalledWith('/stats?section=body', { state: { section: 'body' } })
  })

  it('does not take focus back from a result selected before the first search frame', async () => {
    const frames = []
    vi.stubGlobal('requestAnimationFrame', callback => frames.push(callback))
    try {
      await open()
      const star = dialog().querySelector('[data-nav-star="library"]')
      star.focus()
      expect(frames.length).toBeGreaterThan(0)
      await act(async () => frames.splice(0).forEach(run => run(16)))
      expect(document.activeElement).toBe(star)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps a star in place during selection, promotes it on reopen, and records no search terms', async () => {
    await open()
    const star = dialog().querySelector('[data-nav-star="tools"]')
    expect(star).toBeTruthy()
    star.focus()
    await act(async () => star.click())
    expect(document.activeElement).toBe(star)
    expect(star.getAttribute('aria-pressed')).toBe('true')
    await search('anatomy')
    await act(async () => byRoute('/muscles').click())
    await open()
    expect(buttons().slice(0, 2).map(b => b.dataset.navigationRoute)).toEqual(['/tools', '/muscles'])
    expect(JSON.stringify(sessionStorage)).not.toContain('anatomy')
    expect(dialog().querySelectorAll('[data-navigation-route="/tools"]')).toHaveLength(1)
    await act(async () => dialog().querySelector('[data-nav-star="tools"]').click())
    await key({ key: 'Escape', ctrlKey: false })
    await open()
    expect(buttons()[0]).toBe(byRoute('/muscles'))
  })

  it('hides saved features when disabled and keeps profiles separate', async () => {
    await act(async () => useStore.setState(s => ({ S: { ...s.S, modules: { nutrition: true } }, user: { id: 42 } })))
    await open()
    await act(async () => dialog().querySelector('[data-nav-star="nutrition"]').click())
    await key({ key: 'Escape', ctrlKey: false })
    await act(async () => useStore.setState(s => ({ S: { ...s.S, modules: { nutrition: false } } })))
    await open()
    expect(byRoute('/nutrition')).toBeUndefined()
    await key({ key: 'Escape', ctrlKey: false })
    await act(async () => useStore.setState(s => ({ S: { ...s.S, modules: { nutrition: true } }, user: { id: 8 } })))
    await open()
    expect(dialog().querySelector('[data-nav-star="nutrition"]').getAttribute('aria-pressed')).toBe('false')
  })

  it.each([['You', '/settings'], ['Explore', '/library'], ['Train', '/plan'], ['Plan', '/plan']])('opens the exact section for %s on Enter', async (query, path) => {
    await open()
    await search(query)
    const field = dialog().querySelector('input[type="search"]')
    const press = key => act(async () => field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
    await press('ArrowDown')
    expect(document.activeElement).toBe(byRoute(path))
    await act(async () => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })))
    expect(document.activeElement).toBe(field)
    await press('Enter')
    expect(mocks.nav).toHaveBeenCalledWith(path, {})
  })

  it('opens a named modal with existing destinations and restores focus on Escape', async () => {
    expect(trigger().getAttribute('aria-haspopup')).toBe('dialog')
    await open()
    expect(dialog().getAttribute('aria-label')).toBe('Search')
    await vi.waitFor(() => expect(document.activeElement).toBe(dialog().querySelector('input[type="search"]')))
    expect(byRoute('/library')).toBeTruthy()
    expect(byRoute('/workout')).toBeUndefined()
    await key({ key: 'Escape', ctrlKey: false })
    expect(dialog()).toBeNull()
    expect(document.activeElement).toBe(trigger())
  })

  it('uses the sheet history entry and preserves settings highlight state', async () => {
    await open()
    await search('dark')
    await vi.waitFor(() => expect(byRoute('/settings/look')).toBeTruthy())
    mocks.sheetEntry = true
    await act(async () => byRoute('/settings/look').click())
    expect(mocks.nav).toHaveBeenCalledWith('/settings/look', { replace: true, state: expect.objectContaining({ find: 'Theme' }) })
    expect(dialog()).toBeNull()
  })

  it('keeps the query local and gives a clear way out of an unmatched search', async () => {
    const before = JSON.stringify(useStore.getState().S)
    await open()
    await search('zzzz-unmatched-destination')
    await vi.waitFor(() => expect(dialog().textContent).toContain('No match'))
    expect(dialog().querySelector('[role="status"]').textContent).toBe('0 results')
    expect(dialog().querySelector('button[aria-label="Clear"]')).toBeTruthy()
    expect(byRoute('/library')).toBeTruthy()
    expect(byRoute('/settings')).toBeTruthy()
    expect(JSON.stringify(useStore.getState().S)).toBe(before)
  })

  it('hands the trimmed query to the Library fallback without changing training data', async () => {
    const before = JSON.stringify(useStore.getState().S)
    await open()
    await search('  Front squat  ')
    mocks.sheetEntry = true
    const fallback = dialog().querySelector('.app-nav-next [data-navigation-route="/library"]')
    await act(async () => fallback.click())
    expect(mocks.nav).toHaveBeenCalledWith('/library', { replace: true, state: { librarySearch: { query: 'Front squat', id: expect.any(String) } } })
    expect(dialog()).toBeNull()
    expect(JSON.stringify(useStore.getState().S)).toBe(before)
  })

  it('opens with Ctrl or Meta K once and leaves existing sheets alone', async () => {
    expect((await key()).defaultPrevented).toBe(true)
    expect(useUI.getState().sheets).toHaveLength(1)
    expect((await key({ ctrlKey: false, metaKey: true })).defaultPrevented).toBe(false)
    expect(useUI.getState().sheets).toHaveLength(1)
  })

  it.each(['input', 'textarea', 'select', 'editable'])('does not steal shortcuts from a focused %s', async kind => {
    const field = document.createElement(kind === 'editable' ? 'div' : kind)
    if (kind === 'editable') { field.contentEditable = 'true'; field.tabIndex = 0 }
    document.body.appendChild(field)
    field.focus()
    expect((await key()).defaultPrevented).toBe(false)
    expect(dialog()).toBeNull()
    field.remove()
  })

  it('does not interfere with a workout, Coach, tour, composition or repeated key', async () => {
    for (const pathname of ['/workout', '/coach', '/coach/intake']) {
      mocks.location = { ...mocks.location, pathname }
      await render()
      expect((await key()).defaultPrevented).toBe(false)
      expect(dialog()).toBeNull()
    }
    mocks.location = { ...mocks.location, pathname: '/home' }
    await render()
    await act(async () => openTour({ kind: 'run', at: 'today' }))
    expect((await key()).defaultPrevented).toBe(false)
    await act(async () => closeTour())
    expect((await key({ isComposing: true })).defaultPrevented).toBe(false)
    expect((await key({ repeat: true })).defaultPrevented).toBe(false)
    expect(dialog()).toBeNull()
  })

  it('can measure the blocked-route trigger without opening a sheet or exposing a shortcut', async () => {
    mocks.location = { pathname: '/coach', search: '', key: 'coach' }
    await render(true, true)
    expect(trigger()).toBeTruthy()
    expect(trigger().tabIndex).toBe(-1)
    expect(trigger().getAttribute('aria-hidden')).toBe('true')
    expect(trigger().hasAttribute('aria-keyshortcuts')).toBe(false)
    await act(async () => trigger().click())
    expect((await key()).defaultPrevented).toBe(false)
    expect(dialog()).toBeNull()
    await render(false, true)
    expect(trigger()).toBeNull()
  })

  it('dismisses its sheet when changing to measurement-only mode', async () => {
    await open()
    await render(true, true)
    expect(dialog()).toBeNull()
    expect((await key()).defaultPrevented).toBe(false)
  })

  it('closes its own sheet when hidden or the route changes', async () => {
    await open()
    await render(false)
    expect(trigger()).toBeNull()
    expect(dialog()).toBeNull()
    await render()
    await open()
    mocks.location = { pathname: '/library', search: '', key: 'two' }
    await render()
    expect(dialog()).toBeNull()
  })

  it('does not advertise or consume the shortcut while a workout is active elsewhere', async () => {
    await act(async () => useStore.setState({ S: { ...useStore.getState().S, active: { id: 'one', entries: [] } } }))
    expect(trigger().querySelector('kbd')).toBeNull()
    expect(trigger().hasAttribute('aria-keyshortcuts')).toBe(false)
    expect((await key()).defaultPrevented).toBe(false)
    await open()
    expect(dialog()).toBeTruthy()
  })

  it('closes a current destination without creating a duplicate route entry', async () => {
    await open()
    await act(async () => byRoute('/home').click())
    expect(dialog()).toBeNull()
    expect(mocks.nav).not.toHaveBeenCalled()
  })

  it('preserves a search highlight when already on that settings page', async () => {
    mocks.location = { pathname: '/settings/look', search: '', key: 'look' }
    await render()
    await open()
    await search('dark')
    await vi.waitFor(() => expect(byRoute('/settings/look')).toBeTruthy())
    mocks.sheetEntry = true
    await act(async () => byRoute('/settings/look').click())
    expect(dialog()).toBeNull()
    await vi.waitFor(() => expect(mocks.nav).toHaveBeenCalledWith('/settings/look', { replace: true, state: expect.objectContaining({ find: 'Theme' }) }))
  })

  it('updates visible destinations when a module is hidden and does not offer unavailable assistants through help', async () => {
    await act(async () => useStore.setState({ S: { ...useStore.getState().S, modules: { nutrition: true } } }))
    await open()
    expect(byRoute('/nutrition')).toBeTruthy()
    await act(async () => useStore.setState({ S: { ...useStore.getState().S, modules: { nutrition: false, integrations: false } } }))
    expect(byRoute('/nutrition')).toBeUndefined()
    await search('claude')
    await vi.waitFor(() => expect(dialog().querySelector('[role="status"]').textContent).not.toBe('Searching…'))
    expect(byRoute('/assistants')).toBeUndefined()
    expect(byRoute('/coach')).toBeUndefined()
  })

  it('finds password controls only when this server enables them', async () => {
    await act(async () => useStore.setState({ user: { id: 'member' }, config: { password_login: true } }))
    await open()
    await search('Password')
    await vi.waitFor(() => expect(byTitle('Password')).toBeTruthy())
    await act(async () => useStore.setState({ config: { password_login: false } }))
    expect(byTitle('Password')).toBeUndefined()
  })

  it('updates media and sync results from the live profile without changing its data', async () => {
    await act(async () => useStore.setState({
      user: { id: 'member' }, sync: { rev: 1 },
      S: { ...useStore.getState().S, avatar: { m: { hash: 'b'.repeat(64), mime: 'image/jpeg', size: 64 } } },
    }))
    const before = JSON.stringify(useStore.getState().S)
    await open()
    await search('Export with photos & videos (.zip)')
    await vi.waitFor(() => expect(byTitle('Export with photos & videos (.zip)')).toBeTruthy())
    await search('Sync now')
    expect(byTitle('Sync now')).toBeTruthy()
    await act(async () => useStore.setState({ sync: null }))
    expect(byTitle('Sync now')).toBeUndefined()
    expect(JSON.stringify(useStore.getState().S)).toBe(before)
    await act(async () => useStore.setState({ S: { ...useStore.getState().S, avatar: null } }))
    await search('Export with photos & videos (.zip)')
    expect(byTitle('Export with photos & videos (.zip)')).toBeUndefined()
  })

  it.each([true, false])('uses detected push and NFC support (%s) for Settings results', async supported => {
    mocks.pushOK = supported
    mocks.nfcOK = supported
    await act(async () => useStore.setState({ user: { id: 'member' } }))
    await open()
    await search('Push notifications')
    await vi.waitFor(() => expect(dialog().querySelector('[role="status"]').textContent).not.toBe('Searching…'))
    expect(!!byTitle('Push notifications')).toBe(supported)
    await search('Set up an NFC sticker')
    expect(!!byTitle('Set up an NFC sticker')).toBe(supported)
    await act(async () => useStore.setState({ S: { ...useStore.getState().S, modules: { checkin: false } } }))
    expect(byTitle('Set up an NFC sticker')).toBeUndefined()
  })

  it('dismisses an open directory when the profile changes', async () => {
    await open()
    await act(async () => useStore.setState({ user: { id: 'different-profile' } }))
    expect(dialog()).toBeNull()
  })

  it('removes its shortcut and sheet when unmounted', async () => {
    await open()
    await act(async () => root.render(<Modals />))
    expect(dialog()).toBeNull()
    expect((await key()).defaultPrevented).toBe(false)
    expect(useUI.getState().sheets).toHaveLength(0)
  })
})
