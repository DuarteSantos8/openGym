// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { TOKEN_CATEGORIES as SERVER_CATEGORIES } from '../../../api/tokens.js'

const calls = []
// The server's answers (api/server.js GET /api/oauth/request): 404 for a request it no longer
// holds, 401 for a browser with no session (a guest, or a session that ended).
const refused = (status, error) => Object.assign(new Error(error), { status, data: { error } })
const { signInAgain, server } = vi.hoisted(() => ({ signInAgain: vi.fn(), server: { session: false } }))
vi.mock('../components/ServerSync.jsx', () => ({ signInAgain }))
vi.mock('../lib/api.js', async orig => ({
  ...(await orig()),
  api: vi.fn(async (path, init) => {
    calls.push({ path, body: init?.body ? JSON.parse(init.body) : null })
    if (path.startsWith('/api/oauth/request')) {
      if (path.includes('gone')) throw refused(404, 'this sign-in has expired; start it again from the assistant')
      if (path.includes('guest') && !server.session) throw refused(401, 'not signed in')
      if (path.includes('offline')) throw new Error('The server did not answer in time.')
      const none = { workouts: 'off', plans: 'off', bodyweight: 'off', measurements: 'off', notes: 'off', settings: 'off' }
      const ask = (id, scopes, extra) => ({ id, client: 'Claude', redirectHost: 'claude.ai', scopes: { ...none, ...scopes }, categories: SERVER_CATEGORIES, days: [7, 30, 90, 365, 0], ...extra })
      // scope=workouts:view settings:apply, scope=everything at its most, scope=nothing (api/oauth.js scopesFrom)
      if (path.includes('settingsReq')) return ask('s1', { workouts: 'view', settings: 'apply' })
      if (path.includes('fullReq')) return ask('f1', { workouts: 'apply', plans: 'apply', bodyweight: 'apply', measurements: 'apply', notes: 'view', settings: 'apply' })
      if (path.includes('askedNothing')) return ask('n1', {})
      // A server from before Settings: five categories, and (as if it forwarded more than it lists) stray words in the scopes.
      if (path.includes('olderServer')) return ask('o1', { workouts: 'view', settings: 'apply', ghost: 'apply' }, { categories: SERVER_CATEGORIES.filter(c => c.id !== 'settings') })
      // No categories sent at all (a server older still): the app's own list stands in.
      if (path.includes('noCategories')) return { id: 'c1', client: 'Claude', redirectHost: 'claude.ai', scopes: { workouts: 'view', plans: 'off', bodyweight: 'off', measurements: 'off', notes: 'off' } }
      return { id: 'r1', client: 'Claude', redirectHost: 'claude.ai', scopes: { workouts: 'view', plans: 'off', bodyweight: 'off', measurements: 'off', notes: 'off' } }
    }
    return { redirect: 'https://claude.ai/api/mcp/auth_callback?code=c&state=s' }
  }),
  appBase: () => '/', remoteAuth: () => null
}))
const { default: Connect } = await import('./Connect.jsx')
const { useStore } = await import('../store/useStore.js')
const { RESUME_KEY, takeConnect } = await import('../lib/connect-resume.js')
const { bindUI } = await import('../components/ui.jsx')
const { useUI } = await import('../store/useUI.js')
bindUI(useUI)   // a SelectRow opens its picker through the bound store

let host, root
beforeEach(() => {
  calls.length = 0; signInAgain.mockClear(); sessionStorage.clear(); useStore.setState({ user: null }); server.session = false
  useUI.setState({ sheets: [] })
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })
const mount = async id => { await act(async () => { root.render(<MemoryRouter initialEntries={['/connect/' + id]}><Routes>
  <Route path="/connect/:id" element={<Connect />} />
  <Route path="/settings/account" element={<p className="at-account">Account</p>} />
  <Route path="/home" element={<p className="at-home">Home</p>} />
</Routes></MemoryRouter>) }); await act(async () => {}) }
const btn = text => [...host.querySelectorAll('.btn')].find(b => b.textContent.trim() === text)
// A list row by its exact title and its value; a pick in the sheet its SelectRow opens.
const rowOf = title => [...host.querySelectorAll('.lrow')].find(r => r.querySelector('.lrow-t')?.textContent === title)
const valueOf = title => rowOf(title)?.querySelector('.lrow-v')?.textContent
const pick = async (title, option) => {
  await act(async () => { rowOf(title).click() })
  const h = document.createElement('div'); document.body.appendChild(h)
  const r = createRoot(h)
  await act(async () => { r.render(useUI.getState().sheets.at(-1).render(() => {})) })
  await act(async () => { [...h.querySelectorAll('button.lrow')].find(b => b.querySelector('.lrow-t')?.textContent === option).click() })
  act(() => r.unmount()); h.remove()
}
const approved = () => calls.find(c => c.path === '/api/oauth/approve')?.body
const switchEl = () => host.querySelector('[role=switch]')
const FULL_LINE = 'This app can see and change your workouts, plans, body weight, measurements and settings, and see your notes. It can’t see photos, sign you in or make other tokens.'

describe('the connector consent screen', () => {
  it('names the assistant and where it goes back, and approves with the scopes it shows', async () => {
    const assign = vi.fn()
    Object.defineProperty(window, 'location', { value: { ...window.location, assign }, writable: true })
    await mount('r1')
    expect(host.textContent).toContain('Claude wants to use your Ironvane')
    expect(host.textContent).toContain('claude.ai')
    await act(async () => { btn('Allow').click() })
    const approve = calls.find(c => c.path === '/api/oauth/approve')
    // Every category the screen showed, Settings too (a row of its own, Off as nothing asked for it).
    expect(approve.body).toEqual({ id: 'r1', scopes: { workouts: 'view', plans: 'off', bodyweight: 'off', measurements: 'off', notes: 'off', settings: 'off' }, days: 90 })
    expect(assign).toHaveBeenCalledWith('https://claude.ai/api/mcp/auth_callback?code=c&state=s')
  })
  it('an expired request says so and makes nothing', async () => {
    await mount('gone')
    expect(host.textContent).toContain('This sign-in has expired')
    expect(btn('Sign in')).toBeUndefined()
    expect(calls.some(c => c.path === '/api/oauth/approve')).toBe(false)
  })
  it('a request it cannot reach is not offered a sign-in either', async () => {
    await mount('offline')
    expect(host.textContent).toContain('This sign-in has expired')
    expect(btn('Sign in')).toBeUndefined()
  })
})

// The screen shows every scope the server knows (it sends the list, api/oauth.js describeRequest),
// and sends back only what it showed: an assistant that asks for settings:apply had it forwarded
// without a row, so the person said yes to something they were never shown.
describe('the consent screen shows every scope the server knows', () => {
  const CATEGORY_TITLES = ['Workouts', 'Plans & routines', 'Body weight', 'Body measurements', 'Notes', 'Settings']
  const body = scopes => ({ id: 'settingsReq', scopes, days: 90 })

  it('has a row for each category, Settings included, and nothing else', async () => {
    await mount('settingsReq')
    const shown = [...host.querySelectorAll('.lrow')].map(r => r.querySelector('.lrow-t')?.textContent)
    expect(shown.slice(0, CATEGORY_TITLES.length)).toEqual(CATEGORY_TITLES)
    expect(shown).toEqual([...CATEGORY_TITLES, 'Full access', 'Ends'])
  })

  it('shows Settings at Change directly when the assistant asked for settings:apply, and lets it go Off before Allow', async () => {
    await mount('settingsReq')
    expect(valueOf('Workouts')).toBe('See')
    expect(valueOf('Settings')).toBe('Change directly')
    expect(valueOf('Plans & routines')).toBe('Off')
    await pick('Settings', 'Off')
    expect(valueOf('Settings')).toBe('Off')
    await act(async () => { btn('Allow').click() })
    expect(approved()).toEqual(body({ workouts: 'view', plans: 'off', bodyweight: 'off', measurements: 'off', notes: 'off', settings: 'off' }))
  })

  it('sends Settings as asked once it was shown and left alone', async () => {
    await mount('settingsReq')
    await act(async () => { btn('Allow').click() })
    expect(approved()).toEqual(body({ workouts: 'view', plans: 'off', bodyweight: 'off', measurements: 'off', notes: 'off', settings: 'apply' }))
  })

  it('can be narrowed to See in the Settings picker, which explains it', async () => {
    await mount('settingsReq')
    await act(async () => { rowOf('Settings').click() })
    const h = document.createElement('div'); document.body.appendChild(h)
    const r = createRoot(h)
    await act(async () => { r.render(useUI.getState().sheets.at(-1).render(() => {})) })
    expect(h.textContent).toContain('Your preferences, like the rest timer, reminders and theme.')
    expect(h.textContent).toContain('Also changes your preferences, but not the weight unit or your gyms.')
    act(() => r.unmount()); h.remove()
  })

  it('never sends a category it did not show', async () => {
    await mount('olderServer')
    expect(rowOf('Settings')).toBeUndefined()
    expect([...host.querySelectorAll('.lrow-t')].map(e => e.textContent)).not.toContain('ghost')
    await act(async () => { btn('Allow').click() })
    expect(approved()).toEqual({ id: 'olderServer', scopes: { workouts: 'view', plans: 'off', bodyweight: 'off', measurements: 'off', notes: 'off' }, days: 90 })
  })

  it('falls back to its own list when the server sends none, Settings Off', async () => {
    await mount('noCategories')
    expect([...host.querySelectorAll('.lrow-t')].map(e => e.textContent).slice(0, 6)).toEqual(CATEGORY_TITLES)
    expect(valueOf('Settings')).toBe('Off')
    await act(async () => { btn('Allow').click() })
    expect(approved().scopes).toEqual({ workouts: 'view', plans: 'off', bodyweight: 'off', measurements: 'off', notes: 'off', settings: 'off' })
  })

  it('with nothing asked it preselects what it always did, and nothing in Settings', async () => {
    await mount('askedNothing')
    expect(CATEGORY_TITLES.map(valueOf)).toEqual(['See', 'Change directly', 'See', 'Off', 'Off', 'Off'])
    await act(async () => { btn('Allow').click() })
    expect(approved().scopes).toEqual({ workouts: 'view', plans: 'apply', bodyweight: 'view', measurements: 'off', notes: 'off', settings: 'off' })
  })

  it('still asks for one thing to be allowed, and counts Settings as one', async () => {
    await mount('settingsReq')
    await pick('Workouts', 'Off')
    await pick('Settings', 'Off')
    await act(async () => { btn('Allow').click() })
    expect(host.textContent).toContain('Pick at least one thing it may see.')
    expect(approved()).toBeUndefined()
    await pick('Settings', 'See')
    await act(async () => { btn('Allow').click() })
    expect(host.textContent).not.toContain('Pick at least one thing it may see.')
    expect(approved().scopes).toEqual({ workouts: 'off', plans: 'off', bodyweight: 'off', measurements: 'off', notes: 'off', settings: 'view' })
  })

  it('Not now answers with the request alone, whatever was picked', async () => {
    await mount('settingsReq')
    await pick('Settings', 'See')
    await act(async () => { btn('Not now').click() })
    expect(calls.find(c => c.path === '/api/oauth/deny').body).toEqual({ id: 'settingsReq' })
    expect(approved()).toBeUndefined()
  })
})

describe('Full access on the consent screen', () => {
  it('is not chosen for the person: a plain request leaves it off and says nothing about it', async () => {
    await mount('r1')
    expect(switchEl().getAttribute('aria-label')).toBe('Full access')
    expect(switchEl().getAttribute('aria-checked')).toBe('false')
    expect(host.textContent).not.toContain(FULL_LINE)
  })

  it('is one tap that sets every row to the most it can reach, and says what that allows', async () => {
    await mount('settingsReq')
    await act(async () => { switchEl().click() })
    expect(switchEl().getAttribute('aria-checked')).toBe('true')
    expect(host.textContent).toContain(FULL_LINE)
    expect(['Workouts', 'Plans & routines', 'Body weight', 'Body measurements', 'Notes', 'Settings'].map(valueOf)).toEqual(['Change directly', 'Change directly', 'Change directly', 'Change directly', 'See', 'Change directly'])
    await act(async () => { btn('Allow').click() })
    expect(approved()).toEqual({ id: 'settingsReq', scopes: { workouts: 'apply', plans: 'apply', bodyweight: 'apply', measurements: 'apply', notes: 'view', settings: 'apply' }, days: 90 })
  })

  it('turns off to what the assistant asked for, not to nothing', async () => {
    await mount('settingsReq')
    await act(async () => { switchEl().click() })
    await act(async () => { switchEl().click() })
    expect(switchEl().getAttribute('aria-checked')).toBe('false')
    expect(host.textContent).not.toContain(FULL_LINE)
    expect(['Workouts', 'Plans & routines', 'Settings'].map(valueOf)).toEqual(['See', 'Off', 'Change directly'])
  })

  it('reads as on when the assistant itself asked for every scope, since every row shows the most', async () => {
    await mount('fullReq')
    expect(switchEl().getAttribute('aria-checked')).toBe('true')
    expect(host.textContent).toContain(FULL_LINE)
    // and turning it off does not leave the person with a screen that says no to everything
    await act(async () => { switchEl().click() })
    expect(['Workouts', 'Plans & routines', 'Body weight', 'Body measurements', 'Notes', 'Settings'].map(valueOf)).toEqual(Array(6).fill('See'))
  })

  it('lowering a row takes it off', async () => {
    await mount('fullReq')
    await pick('Notes', 'Off')
    expect(switchEl().getAttribute('aria-checked')).toBe('false')
  })
})

// A guest ("Continue without account") who opens the link: the server answers only a session, so
// the request was there all along. It used to say "This sign-in has expired" (recorded 2026-12-06).
describe('the consent link opened as a guest', () => {
  const ID = 'guestReq12'
  it('offers to sign in instead of saying it expired', async () => {
    await mount(ID)
    expect(host.textContent).not.toContain('This sign-in has expired')
    expect(host.querySelector('h1').textContent).toBe('Sign in to answer the assistant')
    expect(host.textContent).toContain('this page opens again')
    expect(btn('Sign in').className).toContain('primary')
    expect(calls.some(c => c.path === '/api/oauth/approve' || c.path === '/api/oauth/deny')).toBe(false)
  })
  it('Sign in keeps the consent route for after the sign-in and goes to the account screen', async () => {
    await mount(ID)
    await act(async () => { btn('Sign in').click() })
    expect(host.querySelector('.at-account')).not.toBeNull()
    expect(JSON.parse(sessionStorage.getItem(RESUME_KEY)).route).toBe('/connect/' + ID)
    // What App takes back once there is a signed-in profile (lib/connect-resume.js).
    expect(takeConnect()).toBe('/connect/' + ID)
    expect(signInAgain).not.toHaveBeenCalled()
  })
  it('once signed in, the same link shows the consent screen', async () => {
    await mount(ID)
    calls.length = 0
    server.session = true
    await act(async () => { useStore.setState({ user: { id: 'u1', name: 'Sam' } }) })
    await act(async () => {})
    expect(calls.some(c => c.path.startsWith('/api/oauth/request'))).toBe(true)
    expect(host.textContent).toContain('Claude wants to use your')
  })
  it('a signed-in profile whose session ended signs in again right here', async () => {
    useStore.setState({ user: { id: 'u1', name: 'Sam' } })
    await mount(ID)
    expect(host.querySelector('h1').textContent).toBe('Sign in to answer the assistant')
    await act(async () => { btn('Sign in').click() })
    expect(signInAgain).toHaveBeenCalledTimes(1)
    expect(host.querySelector('.at-account')).toBeNull()
  })
  it('once signed in again (still signed in throughout), the request is asked for again and shown', async () => {
    useStore.setState({ user: { id: 'u1', name: 'Sam' } })
    await mount(ID)
    expect(host.querySelector('h1').textContent).toBe('Sign in to answer the assistant')
    // The passkey or password sign-in sets a fresh user; the session is good again.
    server.session = true
    await act(async () => { useStore.setState({ user: { id: 'u1', name: 'Sam' } }) })
    expect(host.querySelector('h1').textContent).toMatch(/^Claude wants to use your /)
  })
  it('a new user object while the consent is up does not ask again (the choices stay)', async () => {
    server.session = true
    useStore.setState({ user: { id: 'u1', name: 'Sam' } })
    await mount(ID)
    const before = calls.filter(c => c.path.startsWith('/api/oauth/request')).length
    await act(async () => { useStore.setState({ user: { id: 'u1', name: 'Sam' } }) })
    expect(calls.filter(c => c.path.startsWith('/api/oauth/request')).length).toBe(before)
  })
  it('Back to openGym goes home', async () => {
    await mount(ID)
    await act(async () => { btn('Back to Ironvane').click() })
    expect(host.querySelector('.at-home')).not.toBeNull()
  })
})
