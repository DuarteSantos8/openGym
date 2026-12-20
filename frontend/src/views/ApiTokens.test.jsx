// @vitest-environment happy-dom
// Settings → Integrations → API tokens: the list, making a token (shown once), revoking, and the
// MCP address, against a mocked API.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({ config: { api_tokens: true }, sheets: [], toasts: [], calls: [], answers: {}, confirm: null }))
vi.mock('../store/useStore.js', () => {
  const snap = () => ({ S: {}, user: { id: 'u1' }, config: mocks.config })
  const useStore = selector => (selector ? selector(snap()) : snap())
  useStore.getState = snap
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: m => mocks.toasts.push(m), openSheet: render => { mocks.sheets.push(render) } })
  const useUI = selector => (selector ? selector(snap()) : snap())
  useUI.getState = snap
  return { useUI }
})
vi.mock('../lib/api.js', () => ({
  api: vi.fn(async (path, opts) => {
    const body = opts?.body ? JSON.parse(opts.body) : null
    mocks.calls.push([path, body])
    const a = mocks.answers[path]
    return typeof a === 'function' ? a(body) : a ?? {}
  }),
  appBase: () => '/',
  remoteAuth: () => null,
}))
vi.mock('../lib/clipboard.js', () => ({ copyText: vi.fn(async () => true) }))
vi.mock('../sheets.jsx', () => ({ confirmSheet: o => { mocks.confirm = o } }))

const { default: ApiTokensPage } = await import('./ApiTokens.jsx')
const { tokenLine, mcpAddress, activityTime } = await import('../lib/api-tokens.js')
const { bindUI } = await import('../components/ui.jsx')
const { useUI } = await import('../store/useUI.js')
bindUI(useUI)   // a SelectRow opens its picker through the bound store

let host, root
const render = async el => { await act(async () => { root.render(el) }); await act(async () => {}) }
const openSheet = async () => {
  const el = mocks.sheets.at(-1)(() => { mocks.closed = true })
  const h = document.createElement('div'); document.body.appendChild(h)
  const r = createRoot(h)
  await act(async () => { r.render(el) })
  await act(async () => {})
  return h
}
const click = async el => { await act(async () => { el.click() }); await act(async () => {}) }
const byText = (h, txt) => [...h.querySelectorAll('button, .lrow, [role=button]')].find(b => b.textContent.includes(txt))
// A list row by its exact title, its value, and a pick in the sheet a SelectRow opens.
const rowOf = (h, title) => [...h.querySelectorAll('.lrow')].find(r => r.querySelector('.lrow-t')?.textContent === title)
const valueOf = (h, title) => rowOf(h, title)?.querySelector('.lrow-v')?.textContent
const pick = async (h, title, option) => {
  await click(rowOf(h, title))
  const picker = await openSheet()
  await click([...picker.querySelectorAll('button.lrow')].find(b => b.querySelector('.lrow-t')?.textContent === option))
}

const TOK = { id: 't_1', name: 'Claude', hint: 'abcdef', scopes: { workouts: 'view', plans: 'apply', bodyweight: 'off', measurements: 'off', notes: 'off' }, created: Date.now() - 3600e3, exp: null, used: null }
beforeEach(() => {
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  mocks.config = { api_tokens: true }
  mocks.sheets = []; mocks.calls = []; mocks.toasts = []; mocks.confirm = null
  mocks.answers = { '/api/tokens': b => (b ? { token: 'ogt_' + 'x'.repeat(43), tokens: [TOK], id: 't_1' } : { tokens: [], days: [7, 30, 90, 365, 0], defaultDays: 90, mcp: true }) }
})
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = '' })

describe('API tokens page', () => {
  it('shows the MCP address and an empty list, and makes a token that is shown once', async () => {
    await render(<ApiTokensPage />)
    expect(host.textContent).toContain('http://localhost:3000/mcp'.replace('http://localhost:3000', location.origin))
    expect(host.textContent).toContain('No tokens yet')
    await click(byText(host, 'New token'))
    const sheet = await openSheet()
    await click(byText(sheet, 'Make token'))
    // What it always made: Workouts and Plans to see. Settings is a category of its own, and starts Off.
    expect(mocks.calls.at(-1)).toEqual(['/api/tokens', { name: 'API token', scopes: { workouts: 'view', plans: 'view', bodyweight: 'off', measurements: 'off', notes: 'off', settings: 'off' }, days: 90 }])
    expect(sheet.querySelector('.intg-secret').textContent).toBe('ogt_' + 'x'.repeat(43))
    expect(sheet.textContent).toContain('only time Ironvane shows it')
    expect(host.textContent).toContain('Claude')
  })

  it('shows the configured connector address on the tokens screen', async () => {
    mocks.answers['/api/tokens'] = { tokens: [], mcp: true, mcpAddress: 'https://connector.example/mcp' }
    await render(<ApiTokensPage />)
    expect(host.textContent).toContain('https://connector.example/mcp')
  })

  it('does not keep a retired connector address once the token list stops sending one', async () => {
    mocks.config = { api_tokens: true, mcp: true, mcpAddress: 'https://connector.example/mcp' }
    mocks.answers['/api/tokens'] = { tokens: [], mcp: true }
    await render(<ApiTokensPage />)
    expect(host.textContent).not.toContain('https://connector.example/mcp')
    expect(host.textContent).toContain(location.origin + '/mcp')
  })

  it('keeps the configured connector address after making a token while the list has failed', async () => {
    mocks.config = { api_tokens: true, mcp: true, mcpAddress: 'https://connector.example/mcp' }
    mocks.answers['/api/tokens'] = b => {
      if (b) return { token: 'ogt_' + 'x'.repeat(43), tokens: [TOK], id: 't_1' }
      throw new Error('offline')
    }
    await render(<ApiTokensPage />)
    expect(host.textContent).toContain('https://connector.example/mcp')
    await click(byText(host, 'New token'))
    const sheet = await openSheet()
    await click(byText(sheet, 'Make token'))
    expect(host.textContent).toContain('Claude')
    expect(host.textContent).toContain('https://connector.example/mcp')
  })

  it('hides the connector address when the server disables MCP after config was cached', async () => {
    mocks.config = { api_tokens: true, mcp: true, mcpAddress: 'https://connector.example/mcp' }
    mocks.answers['/api/tokens'] = { tokens: [], mcp: false }
    await render(<ApiTokensPage />)
    expect(host.textContent).not.toContain('MCP address')
    expect(host.textContent).toContain('No tokens yet')
  })

  it('lists a token with what it may do, and revokes it', async () => {
    mocks.answers['/api/tokens'] = { tokens: [TOK], mcp: false }
    mocks.answers['/api/tokens/revoke'] = { tokens: [], revoked: 1 }
    await render(<ApiTokensPage />)
    expect(host.textContent).not.toContain('MCP address')
    expect(host.textContent).toContain('Sees: Workouts, Plans & routines. May change: Plans & routines')
    expect(host.textContent).toContain('Never used')
    await click(byText(host, 'Claude'))
    const sheet = await openSheet()
    expect(sheet.textContent).toContain('ogt_abcdef')
    await click(byText(sheet, 'Revoke'))
    expect(mocks.calls.at(-1)).toEqual(['/api/tokens/revoke', { id: 't_1' }])
    expect(mocks.toasts).toContain('Token revoked')
    expect(host.textContent).toContain('No tokens yet')
  })
})

const FULL = { workouts: 'apply', plans: 'apply', bodyweight: 'apply', measurements: 'apply', notes: 'view', settings: 'apply' }
const FULL_LINE = 'This app can see and change your workouts, plans, body weight, measurements and settings, and see your notes. It can’t see photos, sign you in or make other tokens.'
const newTokenSheet = async () => {
  await render(<ApiTokensPage />)
  await click(byText(host, 'New token'))
  return openSheet()
}
const sent = () => mocks.calls.filter(c => c[0] === '/api/tokens' && c[1]).at(-1)?.[1]

describe('New token: Settings and Full access', () => {
  it('has a Settings row that starts Off, and a Full access choice that starts off and says nothing yet', async () => {
    const sheet = await newTokenSheet()
    expect(valueOf(sheet, 'Settings')).toBe('Off')
    expect(valueOf(sheet, 'Workouts')).toBe('See')
    expect(valueOf(sheet, 'Plans & routines')).toBe('See')
    expect(valueOf(sheet, 'Notes')).toBe('Off')
    const sw = sheet.querySelector('[role=switch]')
    expect(sw.getAttribute('aria-label')).toBe('Full access')
    expect(sw.getAttribute('aria-checked')).toBe('false')
    expect(sheet.textContent).not.toContain('This app can see and change')
  })

  it('explains in the Settings picker what See and Change directly mean there', async () => {
    const sheet = await newTokenSheet()
    await click(rowOf(sheet, 'Settings'))
    const picker = await openSheet()
    expect(picker.textContent).toContain('Your preferences, like the rest timer, reminders and theme.')
    expect(picker.textContent).toContain('Also changes your preferences, but not the weight unit or your gyms.')
    // the other categories need no such note
    await click(rowOf(sheet, 'Workouts'))
    expect((await openSheet()).textContent).not.toContain('Your preferences')
  })

  it('Full access sets every category to the most it can reach, says what that allows, and makes that token', async () => {
    const sheet = await newTokenSheet()
    await click(sheet.querySelector('[role=switch]'))
    expect(sheet.querySelector('[role=switch]').getAttribute('aria-checked')).toBe('true')
    expect(sheet.textContent).toContain(FULL_LINE)
    expect(['Workouts', 'Plans & routines', 'Body weight', 'Body measurements', 'Settings'].map(n => valueOf(sheet, n))).toEqual(Array(5).fill('Change directly'))
    expect(valueOf(sheet, 'Notes')).toBe('See')
    await click(byText(sheet, 'Make token'))
    expect(sent()).toEqual({ name: 'API token', scopes: FULL, days: 90 })
  })

  it('turning Full access off again brings back what was picked before', async () => {
    const sheet = await newTokenSheet()
    await pick(sheet, 'Body weight', 'See')
    await click(sheet.querySelector('[role=switch]'))
    await click(sheet.querySelector('[role=switch]'))
    expect(sheet.querySelector('[role=switch]').getAttribute('aria-checked')).toBe('false')
    expect(sheet.textContent).not.toContain('This app can see and change')
    expect(['Workouts', 'Plans & routines', 'Body weight', 'Body measurements', 'Notes', 'Settings'].map(n => valueOf(sheet, n))).toEqual(['See', 'See', 'See', 'Off', 'Off', 'Off'])
  })

  it('lowering one row takes Full access off by itself and leaves the other rows alone', async () => {
    const sheet = await newTokenSheet()
    await click(sheet.querySelector('[role=switch]'))
    await pick(sheet, 'Settings', 'See')
    expect(sheet.querySelector('[role=switch]').getAttribute('aria-checked')).toBe('false')
    expect(sheet.textContent).not.toContain('This app can see and change')
    await click(byText(sheet, 'Make token'))
    expect(sent().scopes).toEqual({ ...FULL, settings: 'view' })
  })

  it('raising every row by hand reads as Full access too', async () => {
    const sheet = await newTokenSheet()
    for (const [title, level] of [['Workouts', 'Change directly'], ['Plans & routines', 'Change directly'], ['Body weight', 'Change directly'],
      ['Body measurements', 'Change directly'], ['Notes', 'See'], ['Settings', 'Change directly']]) await pick(sheet, title, level)
    expect(sheet.querySelector('[role=switch]').getAttribute('aria-checked')).toBe('true')
    expect(sheet.textContent).toContain(FULL_LINE)
  })

  it('a token for Settings alone is allowed, and one for nothing still is not', async () => {
    const sheet = await newTokenSheet()
    await pick(sheet, 'Workouts', 'Off')
    await pick(sheet, 'Plans & routines', 'Off')
    await click(byText(sheet, 'Make token'))
    expect(sheet.textContent).toContain('Pick at least one thing it may see.')
    expect(sent()).toBeUndefined()
    await pick(sheet, 'Settings', 'Change directly')
    expect(sheet.textContent).not.toContain('Pick at least one thing it may see.')
    await click(byText(sheet, 'Make token'))
    expect(sent().scopes).toEqual({ workouts: 'off', plans: 'off', bodyweight: 'off', measurements: 'off', notes: 'off', settings: 'apply' })
  })
})

describe('the list', () => {
  it('reads a token that only holds Settings as seeing and changing them, not as seeing nothing', async () => {
    const only = { workouts: 'off', plans: 'off', bodyweight: 'off', measurements: 'off', notes: 'off', settings: 'apply' }
    mocks.answers['/api/tokens'] = { tokens: [{ ...TOK, id: 't_3', name: 'Settings bot', scopes: only }], mcp: false }
    await render(<ApiTokensPage />)
    expect(host.textContent).toContain('Sees: Settings. May change: Settings')
    expect(host.textContent).not.toContain('Sees nothing right now')
  })
})

// The activity log (api/token-activity.js, GET /api/tokens/activity): in the token's own sheet, and
// for every token from the page. The rows say when, what happened, which MCP tool, and which settings.
const T0 = Date.now()
const entry = o => ({ tokenId: 't_1', tokenName: 'Claude', ...o })
const ACTIVITY = {
  entries: [
    entry({ id: 'a4', ts: T0 - 1000, ev: 'refused', code: 'bad-setting', key: 'restSec', tool: 'update_settings', n: 3 }),
    entry({ id: 'a3', ts: T0 - 2000, ev: 'write', tool: 'update_settings', categories: ['settings'], keys: ['restSec', 'theme', 'lang', 'weekStart'], more: 1 }),
    entry({ id: 'a2', ts: T0 - 3000, ev: 'write', categories: ['plans', 'workouts'], keys: ['routines', 'workouts'] }),
    entry({ id: 'a1', ts: T0 - 4000, ev: 'create', scopes: { workouts: 'view', plans: 'apply' } }),
  ],
  nextBefore: null,
}
const ACTIVITY_PATH = '/api/tokens/activity?id=t_1'
const activitySection = h => [...h.querySelectorAll('section.sect')].find(s => s.querySelector('.sect-t')?.textContent === 'Recent activity')
const rowsIn = el => [...el.querySelectorAll('.lrow')].map(r => ({ title: r.querySelector('.lrow-t')?.textContent, sub: r.querySelector('.lrow-s')?.textContent, value: r.querySelector('.lrow-v')?.textContent }))
const openDetail = async () => {
  mocks.answers['/api/tokens'] = { tokens: [TOK], mcp: false }
  await render(<ApiTokensPage />)
  await click(byText(host, 'Claude'))
  return openSheet()
}

describe('a token\'s recent activity', () => {
  it('lists the newest first: when, what happened, the MCP tool, the settings it touched', async () => {
    mocks.answers[ACTIVITY_PATH] = ACTIVITY
    const sheet = await openDetail()
    expect(mocks.calls.map(c => c[0])).toContain(ACTIVITY_PATH)
    expect(rowsIn(activitySection(sheet))).toEqual([
      { title: 'Refused', sub: `${activityTime(T0 - 1000)} · update_settings · Rest timer`, value: '×3' },
      { title: 'Changed Settings', sub: `${activityTime(T0 - 2000)} · update_settings · Rest timer, Theme, Language +2`, value: undefined },
      { title: 'Changed Plans & routines, Workouts', sub: `${activityTime(T0 - 3000)} · Routines, Workouts`, value: undefined },
      { title: 'Made', sub: `${activityTime(T0 - 4000)} · Sees: Workouts, Plans & routines. May change: Plans & routines`, value: undefined },
    ])
    expect(byText(sheet, 'Show more')).toBeUndefined()
  })

  it('pages on with Show more, from where the last page ended, and stops when there is no more', async () => {
    mocks.answers[ACTIVITY_PATH] = { entries: [entry({ id: 'a2', ts: T0 - 2000, ev: 'write', categories: ['plans'], keys: ['routines'] })], nextBefore: T0 - 2000 }
    mocks.answers[ACTIVITY_PATH + '&before=' + (T0 - 2000)] = { entries: [entry({ id: 'a1', ts: T0 - 5000, ev: 'create', scopes: { workouts: 'view' } })], nextBefore: null }
    const sheet = await openDetail()
    expect(rowsIn(activitySection(sheet)).map(r => r.title)).toEqual(['Changed Plans & routines', 'Show more'])
    await click(byText(sheet, 'Show more'))
    expect(mocks.calls.at(-1)[0]).toBe(ACTIVITY_PATH + '&before=' + (T0 - 2000))
    expect(rowsIn(activitySection(sheet)).map(r => r.title)).toEqual(['Changed Plans & routines', 'Made'])
  })

  it('says Nothing yet. when the log has nothing for it', async () => {
    mocks.answers[ACTIVITY_PATH] = { entries: [], nextBefore: null }
    const sheet = await openDetail()
    expect(rowsIn(activitySection(sheet)).map(r => r.title)).toEqual(['Nothing yet.'])
  })

  it('says it could not reach the server, and tries again on a tap', async () => {
    let tries = 0
    mocks.answers[ACTIVITY_PATH] = () => { if (!tries++) throw new Error('offline'); return ACTIVITY }
    const sheet = await openDetail()
    expect(rowsIn(activitySection(sheet))).toEqual([{ title: 'Could not reach your server', sub: 'Tap to try again', value: undefined }])
    await click(byText(activitySection(sheet), 'Tap to try again'))
    expect(tries).toBe(2)
    expect(rowsIn(activitySection(sheet)).map(r => r.title)).toEqual(['Refused', 'Changed Settings', 'Changed Plans & routines, Workouts', 'Made'])
  })

  it('keeps Revoke next to it, working whether or not the log came', async () => {
    mocks.answers[ACTIVITY_PATH] = () => { throw new Error('offline') }
    mocks.answers['/api/tokens/revoke'] = { tokens: [], revoked: 1 }
    const sheet = await openDetail()
    expect(activitySection(sheet)).toBeTruthy()
    await click(byText(sheet, 'Revoke'))
    expect(mocks.calls.at(-1)).toEqual(['/api/tokens/revoke', { id: 't_1' }])
    expect(mocks.toasts).toContain('Token revoked')
  })
})

describe('the activity of every token', () => {
  it('is one row away on the page, and says whose each line is', async () => {
    mocks.answers['/api/tokens'] = { tokens: [], mcp: false }
    mocks.answers['/api/tokens/activity'] = { entries: [
      entry({ id: 'b2', ts: T0 - 1000, ev: 'write', tokenName: 'Planner', categories: ['plans'], keys: ['week'], tool: 'update_week' }),
      entry({ id: 'b1', ts: T0 - 2000, ev: 'revoke', tokenName: 'Old script', tokenId: 't_0' }),
      entry({ id: 'b0', ts: T0 - 3000, ev: 'create', tokenName: 'Claude (connector)', assistant: 'claude', scopes: { settings: 'view' } }),
    ], nextBefore: null }
    await render(<ApiTokensPage />)
    expect(mocks.calls.map(c => c[0])).not.toContain('/api/tokens/activity')   // only when asked for
    await click(byText(host, 'Recent activity'))
    const sheet = await openSheet()
    expect(mocks.calls.at(-1)).toEqual(['/api/tokens/activity', null])
    expect(sheet.querySelector('h3').textContent).toBe('Recent activity')
    expect(rowsIn(sheet)).toEqual([
      { title: 'Changed Plans & routines', sub: `${activityTime(T0 - 1000)} · Planner · update_week · Week plan`, value: undefined },
      { title: 'Ended', sub: `${activityTime(T0 - 2000)} · Old script`, value: undefined },
      { title: 'Made', sub: `${activityTime(T0 - 3000)} · Claude · Sees: Settings`, value: undefined },
    ])
  })

  it('is reachable with no token left, since the log outlives them', async () => {
    mocks.answers['/api/tokens'] = { tokens: [], mcp: false }
    await render(<ApiTokensPage />)
    expect(host.textContent).toContain('No tokens yet')
    expect(byText(host, 'Recent activity')).toBeTruthy()
  })
})

describe('helpers', () => {
  it('an upload address in the list says what it can do', async () => {
    mocks.answers['/api/tokens'] = { tokens: [{ ...TOK, id: 't_2', name: 'Activity upload address', kind: 'inbox', scopes: {} }], days: [7, 30, 90, 365, 0], defaultDays: 90, mcp: false }
    await render(<ApiTokensPage />)
    expect(host.textContent).toContain('Can only send activity files')
  })

  it('tokenLine and mcpAddress', () => {
    expect(tokenLine({ workouts: 'off' })).toBe('Sees nothing right now')
    // the upload address (R14) holds no scope: it can only drop activity files in
    expect(tokenLine({}, 'inbox')).toBe('Can only send activity files')
    expect(mcpAddress({ base: 'https://gym.example.com/' })).toBe('https://gym.example.com/mcp')
    expect(mcpAddress(null, { origin: 'https://g.example', pathname: '/' })).toBe('https://g.example/mcp')
  })
})
