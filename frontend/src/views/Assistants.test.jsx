// @vitest-environment happy-dom
// Use your subscription (sub-connect-146): the address to paste, the three assistants, the live
// "Connected via Claude" once the connector has used its token, disconnecting, and the honest
// screen where no assistant could reach this openGym.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({ user: { id: 'u1' }, config: { api_tokens: true, mcp: true }, toasts: [], calls: [], answers: {}, confirm: null, navs: [] }))
vi.mock('../store/useStore.js', () => {
  const snap = () => ({ S: {}, user: mocks.user, config: mocks.config, refreshConfig: () => {} })
  const useStore = selector => (selector ? selector(snap()) : snap())
  useStore.getState = snap
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: m => mocks.toasts.push(m), openSheet: () => {} })
  const useUI = selector => (selector ? selector(snap()) : snap())
  useUI.getState = snap
  return { useUI }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => to => mocks.navs.push(to) }))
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

const { default: Assistants } = await import('./Assistants.jsx')
const { reachability, connectionOf, connectorsOf } = await import('../lib/assistants.js')

let host, root
const render = async el => { await act(async () => { root.render(el) }); await act(async () => {}) }
const click = async el => { await act(async () => { el.click() }); await act(async () => {}) }
const byText = (h, txt) => [...h.querySelectorAll('button')].find(b => b.textContent.includes(txt))
const CONN = (assistant, used) => ({ id: 't_' + assistant, name: 'x (connector)', hint: 'abc', scopes: { workouts: 'view', plans: 'apply', bodyweight: 'off', measurements: 'off', notes: 'off' }, created: 1, exp: null, used, connector: { assistant, client: assistant } })

beforeEach(() => {
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  mocks.user = { id: 'u1' }; mocks.config = { api_tokens: true, mcp: true }
  mocks.toasts = []; mocks.calls = []; mocks.confirm = null; mocks.navs = []
  mocks.answers = { '/api/tokens': { tokens: [] } }
})
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = '' })

describe('lib/assistants', () => {
  it('knows which addresses the internet can reach', () => {
    expect(reachability('https://gym.example.com/mcp')).toBe('public')
    expect(reachability('http://gym.example.com/mcp')).toBe('http')
    expect(reachability('http://192.168.1.20:8080/mcp')).toBe('local')
    expect(reachability('https://opengym.local/mcp')).toBe('local')
    expect(reachability('http://localhost:5173/mcp')).toBe('local')
    expect(reachability('https://100.101.1.2/mcp')).toBe('local')
  })
  it('picks the used connection of an assistant, and only connector tokens', () => {
    const plain = { id: 'p', scopes: {}, created: 5 }
    const list = [plain, CONN('claude', null), { ...CONN('claude', 9), id: 't_c2' }, CONN('chatgpt', null)]
    expect(connectorsOf(list).map(t => t.id)).toEqual(['t_c2', 't_claude', 't_chatgpt'])
    expect(connectionOf(list, 'claude').id).toBe('t_c2')
    expect(connectionOf(list, 'gemini')).toBe(null)
  })
})

describe('Use your subscription', () => {
  it('shows the configured connector address when the app is on another origin', async () => {
    mocks.config.mcpAddress = 'https://connector.example/mcp'
    await render(<Assistants />)
    expect(host.querySelector('.as-addr code').textContent).toBe(mocks.config.mcpAddress)
  })

  it('shows the address, three assistants and the steps of the one picked', async () => {
    await render(<Assistants />)
    expect(host.querySelector('.as-addr code').textContent).toBe(location.origin + '/mcp')
    expect([...host.querySelectorAll('.as-card-t')].map(e => e.textContent)).toEqual(['Claude', 'ChatGPT', 'Gemini'])
    expect(host.textContent).toContain('Where available')
    expect(host.querySelector('.as-card').hasAttribute('role')).toBe(false)
    await click(byText(host, 'Claude'))
    expect(host.querySelector('.as-card').getAttribute('aria-expanded')).toBe('true')
    expect(host.querySelector('.as-card').getAttribute('aria-controls')).toBe(host.querySelector('.as-detail').id)
    expect(host.querySelectorAll('.as-steps li')).toHaveLength(3)
    expect(host.textContent).toContain('Not connected yet')
    await click(byText(host, 'Copy server address'))
    expect(mocks.toasts).toContain('Copied')
  })

  it('says "Connected via Claude" once Claude has used its token, and disconnects it', async () => {
    mocks.answers['/api/tokens'] = { tokens: [CONN('claude', Date.now() - 60000)] }
    mocks.answers['/api/tokens/revoke'] = { tokens: [] }
    await render(<Assistants />)
    expect(host.querySelector('.as-card .as-ok')).toBeTruthy()
    await click(byText(host, 'Claude'))
    expect(host.querySelector('.as-status.ok').textContent).toContain('Connected via Claude')
    await click([...host.querySelectorAll('.lrow')].find(r => r.textContent.includes('Disconnect')))
    expect(mocks.confirm.title).toContain('Claude')
    await act(async () => { await mocks.confirm.onConfirm() })
    expect(mocks.calls.at(-1)).toEqual(['/api/tokens/revoke', { id: 't_claude' }])
  })

  // What a connected assistant did lately (api/token-activity.js), one tap under its row and fetched
  // only then. Disconnect stays in the row above it.
  it('shows what a connected assistant did lately when asked, with Disconnect right above it', async () => {
    const T0 = Date.now()
    const ACT = '/api/tokens/activity?id=t_claude'
    mocks.answers['/api/tokens'] = { tokens: [CONN('claude', Date.now() - 60000), CONN('chatgpt', null)] }
    mocks.answers[ACT] = { entries: [
      { id: 'a2', ts: T0 - 1000, ev: 'write', tokenId: 't_claude', tokenName: 'x (connector)', assistant: 'claude', tool: 'update_settings', categories: ['settings'], keys: ['theme', 'restSec'] },
      { id: 'a1', ts: T0 - 2000, ev: 'create', tokenId: 't_claude', tokenName: 'x (connector)', assistant: 'claude', scopes: { workouts: 'view' } },
    ], nextBefore: null }
    await render(<Assistants />)
    const toggles = [...host.querySelectorAll('button')].filter(b => b.textContent.includes('Recent activity'))
    expect(toggles).toHaveLength(2)                           // one per connected assistant
    expect(mocks.calls.some(c => c[0].startsWith('/api/tokens/activity'))).toBe(false)
    expect(toggles[0].getAttribute('aria-expanded')).toBe('false')
    await click(toggles[0])
    expect(toggles[0].getAttribute('aria-expanded')).toBe('true')
    expect(mocks.calls.filter(c => c[0].startsWith('/api/tokens/activity')).map(c => c[0])).toEqual([ACT])   // that one only
    const rows = [...host.querySelectorAll('.lrow')].map(r => ({ title: r.querySelector('.lrow-t')?.textContent, sub: r.querySelector('.lrow-s')?.textContent }))
    const at = rows.findIndex(r => r.title === 'Changed Settings')
    expect(rows[at].sub).toContain('update_settings')
    expect(rows[at].sub).toContain('Theme, Rest timer')
    expect(rows[at].sub).not.toContain('Claude')              // it is Claude's own list: no need to say whose
    expect(rows[at + 1].title).toBe('Made')
    // the Disconnect of that assistant is the row just above its activity, and still works
    expect(rows.findIndex(r => r.title === 'Claude')).toBeLessThan(rows.findIndex(r => r.title === 'Recent activity'))
    await click([...host.querySelectorAll('.lrow')].find(r => r.textContent.includes('Claude') && r.textContent.includes('Disconnect')))
    expect(mocks.confirm.title).toContain('Claude')
    // folding it away again hides the lines
    await click(toggles[0])
    expect(host.textContent).not.toContain('Changed Settings')
  })

  it('says so when the activity of a connected assistant cannot be read, and tries again', async () => {
    let tries = 0
    mocks.answers['/api/tokens'] = { tokens: [CONN('claude', Date.now() - 60000)] }
    mocks.answers['/api/tokens/activity?id=t_claude'] = () => { if (!tries++) throw new Error('offline'); return { entries: [], nextBefore: null } }
    await render(<Assistants />)
    await click([...host.querySelectorAll('button')].find(b => b.textContent.includes('Recent activity')))
    expect(host.textContent).toContain('Could not reach your server')
    await click(byText(host, 'Tap to try again'))
    expect(host.textContent).not.toContain('Could not reach your server')
    expect(host.textContent).toContain('Nothing yet.')
  })

  it('shows no Coach or connector address for guests', async () => {
    mocks.user = null
    await render(<Assistants />)
    expect(host.querySelector('.as-addr')).toBe(null)
    // The AI Coach and its sign-ins are gone: nothing here leads to them.
    expect(host.textContent).not.toContain('OpenRouter')
    expect(host.textContent).not.toContain('Got Claude Max?')
  })

  it.each(['guest', 'disabled', 'connected'])('links to official sign-ins without claiming profile access (%s)', async state => {
    if (state === 'guest') mocks.user = null
    if (state === 'disabled') mocks.config.mcp = false
    await render(<Assistants />)
    const links = [...host.querySelectorAll('.as-signins a')]
    expect(links.map(a => a.href)).toEqual([
      'https://chatgpt.com/auth/login', 'https://claude.ai/login', 'https://grok.com/sign-in',
    ])
    for (const [i, name] of ['ChatGPT', 'Claude', 'Grok'].entries()) {
      expect(links[i].textContent).toContain('Sign in to ' + name)
      expect(links[i].target).toBe('_blank')
      expect(links[i].relList.contains('noopener')).toBe(true)
      expect(links[i].relList.contains('noreferrer')).toBe(true)
    }
    expect(host.textContent).not.toMatch(/A model on your network|Run your own|Ollama|LM Studio|Docker/)
    expect(host.querySelector('.as-status')).toBeNull()
    expect(host.querySelector('.as-ok')).toBeNull()
    if (state !== 'connected') expect(mocks.calls).toEqual([])
  })

  it('keeps local account sign-in separate', async () => {
    mocks.user = null
    await render(<Assistants />)
    expect(host.querySelector('.as-addr')).toBe(null)
    await click(byText(host, 'Sign in or create account'))
    expect(mocks.navs).toEqual(['/settings/account'])
    expect(byText(host, 'Sign in with OpenRouter')).toBeUndefined()
    expect(byText(host, 'Use an API key')).toBeUndefined()
    expect(mocks.calls).toEqual([])
  })

  it('shows the disabled state without asking signed-in people to sign in again', async () => {
    mocks.config = { api_tokens: true }
    await render(<Assistants />)
    expect(host.textContent).toContain('Connectors are off on this server.')
    expect(byText(host, 'Sign in or create account')).toBeUndefined()
  })
})
