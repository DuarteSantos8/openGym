// @vitest-environment happy-dom
// Two-mode CoachSetup screen:
//   - Mode A: 3-step guided wizard (path -> provider/Magic Paste -> connect + ready beat)
//   - Celebration screen: AI glow after activation with inline model switch
//   - Mode B: configured hub with instant Change model, Connection & key sheet, Limits sheet,
//             unified Privacy & data sharing sheet, safe Change setup, and confirmed Turn off.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CoachSetup from './CoachSetup.jsx'
import { getApiKey, setApiKey, clearApiKey } from '../lib/coach-secrets.js'
import { localModels, localForget } from '../lib/coach-local.js'
import { CATEGORY_TEXT } from '../lib/coach.js'
import { HTTP_PROVIDERS } from '../../../api/coach/core/providers.js'
import { DATA_CATEGORIES } from '../../../api/coach/core/categories.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => {
  const state = {
    mobile: true, user: null, config: null, coachLocal: null,
    nav: vi.fn(), toast: vi.fn(), openSheet: vi.fn(), setCoachLocal: vi.fn(), refreshConfig: vi.fn(),
  }
  state.snapshot = () => ({
    user: state.user, config: state.config, coachLocal: state.coachLocal,
    setCoachLocal: (...a) => state.setCoachLocal(...a),
    refreshConfig: (...a) => state.refreshConfig(...a),
  })
  return state
})
vi.mock('../store/useStore.js', () => {
  const useStore = selector => selector ? selector(mocks.snapshot()) : mocks.snapshot()
  useStore.getState = mocks.snapshot
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({ toast: (...a) => mocks.toast(...a), openSheet: (...a) => mocks.openSheet(...a) })
  const useUI = selector => selector ? selector(snap()) : snap()
  useUI.getState = snap
  return { useUI }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.nav }))
vi.mock('../lib/mobile.js', () => ({ get MOBILE() { return mocks.mobile } }))
vi.mock('../lib/coach-secrets.js', () => ({
  getApiKey: vi.fn(() => Promise.resolve(null)),
  setApiKey: vi.fn(() => Promise.resolve()),
  clearApiKey: vi.fn(() => Promise.resolve()),
}))
vi.mock('../lib/coach-local.js', () => ({
  localModels: vi.fn(() => Promise.resolve({ ok: true, models: [] })),
  localForget: vi.fn(() => Promise.resolve({ ok: true })),
}))
vi.mock('./MobileOnboarding.jsx', () => ({ ConnectSheet: () => <div className="connect-sheet" /> }))
vi.mock('../components/CoachConsentSheet.jsx', () => ({
  AiConsentSection: () => <div className="mock-ai-consent">AI data sharing</div>
}))

let host, root, sheetHost, sheetRoot
const closeSheet = () => { if (sheetRoot) act(() => { sheetRoot.render(null) }) }
beforeEach(() => {
  mocks.mobile = true
  mocks.user = { uid: 'u1', name: 'Ana' }
  mocks.config = { coach: { enabled: true } }
  mocks.coachLocal = null
  mocks.nav.mockReset(); mocks.toast.mockReset()
  mocks.setCoachLocal.mockReset().mockResolvedValue(undefined)
  mocks.refreshConfig.mockReset()
  vi.mocked(getApiKey).mockReset().mockResolvedValue(null)
  vi.mocked(setApiKey).mockReset().mockResolvedValue(undefined)
  vi.mocked(clearApiKey).mockReset().mockResolvedValue(undefined)
  vi.mocked(localModels).mockReset().mockResolvedValue({ ok: true, models: [] })
  vi.mocked(localForget).mockReset().mockResolvedValue({ ok: true })
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  sheetHost = document.createElement('div'); sheetHost.className = 'sheet'; document.body.appendChild(sheetHost); sheetRoot = createRoot(sheetHost)
  mocks.openSheet.mockReset().mockImplementation(fn => {
    act(() => { sheetRoot.render(fn(closeSheet)) })
  })
})
afterEach(() => { act(() => { root.unmount(); sheetRoot.unmount() }); host.remove(); sheetHost.remove() })

const mount = async () => { await act(async () => { root.render(<CoachSetup />) }) }
const settle = async () => { await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve() }) }

const all = (sel, rootEl = host) => [...rootEl.querySelectorAll(sel)]
const sect = (title, rootEl = host) => all('.sect', rootEl).find(s => s.querySelector('.sect-t')?.textContent === title)
const rowTitled = (title, rootEl = host) => all('.lrow', rootEl).find(r => r.querySelector('.lrow-t')?.textContent === title)
const btn = (text, rootEl = host) => all('.btn', rootEl).find(b => b.textContent.trim() === text)
const pathTitled = title => all('.csw-path').find(b => b.querySelector('.csw-path-t')?.textContent === title)
const cardTitled = title => all('.cs-card').find(b => b.querySelector('.cs-card-t')?.textContent === title)
const field = (type, rootEl = host) => all('input', rootEl).find(i => (i.getAttribute('type') || 'text') === type)
const click = el => { expect(el).toBeTruthy(); return act(() => el.click()) }
const typeIn = (el, value) => act(() => {
  Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})

const toStep2 = async () => {
  await click(pathTitled('Bring my own AI key'))
}
const pickCloudProvider = async label => {
  await toStep2()
  await click(cardTitled(label))
}
const pickSecondaryProvider = async label => {
  await toStep2()
  await click(host.querySelector('.csw-more-row'))
  const item = rowTitled(label, sheetHost)
  await click(item)
}
const pickModel = value => {
  const item = rowTitled(value, sheetHost)
  expect(item).toBeTruthy()
  return act(() => item.click())
}

describe('CoachSetup — where it runs & initial check', () => {
  it('is a phone screen: the web build goes straight back to Settings', async () => {
    mocks.mobile = false
    await mount()
    expect(mocks.nav).toHaveBeenCalledWith('/settings', { replace: true })
  })

  it('re-asks the paired server what it can do when signed in', async () => {
    await mount()
    expect(mocks.refreshConfig).toHaveBeenCalledTimes(1)
  })

  it('asks nothing of a server it is not signed in to', async () => {
    mocks.user = null; mocks.config = null
    await mount()
    expect(mocks.refreshConfig).not.toHaveBeenCalled()
  })
})

describe('CoachSetup — Mode A Step 1 (equal split)', () => {
  it('shows three balanced path cards and lets server activation enter celebration screen', async () => {
    await mount()
    expect(all('.csw-path')).toHaveLength(3)
    expect(host.textContent).toContain('Step 1 of 3')
    await click(pathTitled('My openGym server')); await settle()

    expect(mocks.setCoachLocal).toHaveBeenCalledWith({ mode: 'server' })
    expect(host.querySelector('.cs-cel-title')?.textContent).toBe('AI Coach is enabled')
    await click(btn('Start chatting with Coach'))
    expect(mocks.nav).toHaveBeenCalledWith('/coach')
  })

  it('asks an unpaired phone to connect before writing anything', async () => {
    mocks.user = null; mocks.config = null
    await mount()
    expect(pathTitled('My openGym server').textContent).toContain('Pair server')
    await click(pathTitled('My openGym server'))
    expect(mocks.openSheet).toHaveBeenCalledTimes(1)
    expect(mocks.setCoachLocal).not.toHaveBeenCalled()
    expect(mocks.nav).not.toHaveBeenCalled()
  })

  it('refuses a paired server with Coach disabled and writes nothing', async () => {
    mocks.config = { coach: { enabled: false } }
    await mount()
    const card = pathTitled('My openGym server')
    expect(card.textContent).toContain('Off on server')
    await click(card)
    expect(mocks.setCoachLocal).not.toHaveBeenCalled()
    expect(mocks.toast).toHaveBeenCalledWith(expect.stringMatching(/Not enabled on your server/))
  })

  it('links directly to AI app subscriptions', async () => {
    await mount()
    await click(pathTitled('Use your AI app'))
    expect(mocks.nav).toHaveBeenCalledWith('/assistants')
  })

  it('Back on Step 1 returns to Settings', async () => {
    await mount()
    await click(host.querySelector('.hdr .iconbtn'))
    expect(mocks.nav).toHaveBeenCalledWith('/settings')
  })
})

describe('CoachSetup — Mode A Step 2 (provider grid + Magic Paste)', () => {
  it('shows all cloud cards, Wi-Fi card, and secondary providers behind More providers', async () => {
    await mount(); await toStep2()
    expect(host.textContent).toContain('Step 2 of 3')
    const shown = all('.cs-card-t').map(el => el.textContent)
    expect(shown).toEqual(['Google Gemini', 'OpenRouter', 'Anthropic API', 'OpenAI API', 'On my home Wi-Fi'])

    await click(host.querySelector('.csw-more-row'))
    const extra = all('.lrow-t', sheetHost).map(el => el.textContent)
    expect(extra).toEqual(['MiniMax API', 'OpenAI-compatible endpoint'])
  })

  it('Magic Paste detects key provider from clipboard, jumps to Step 3 and connects', async () => {
    vi.stubGlobal('navigator', { clipboard: { readText: vi.fn().mockResolvedValue('sk-or-v1-' + 'a'.repeat(40)) } })
    vi.mocked(localModels).mockResolvedValue({ ok: true, models: ['openrouter/auto'] })
    await mount(); await toStep2()
    await click(host.querySelector('.csw-paste-btn')); await settle()

    expect(mocks.toast).toHaveBeenCalledWith('Detected OpenRouter key')
    expect(host.textContent).toContain('Step 3 of 3')
    expect(host.textContent).toContain('Connect OpenRouter')
    expect(localModels).toHaveBeenCalledWith({ provider: 'openrouter', baseUrl: null }, 'sk-or-v1-' + 'a'.repeat(40))
    expect(host.querySelector('.csw-ready-m')?.textContent).toBe('openrouter/auto')
    vi.unstubAllGlobals()
  })
})

describe('CoachSetup — Mode A Step 3 (connect, privacy sheet, save & celebration)', () => {
  it('auto-switches when pasting another provider key in the input box', async () => {
    await mount(); await pickCloudProvider('Google Gemini')
    await typeIn(field('password'), 'sk-or-v1-' + 'b'.repeat(40))
    expect(mocks.toast).toHaveBeenCalledWith('Detected OpenRouter key')
    expect(host.textContent).toContain('Connect OpenRouter')
  })

  it('shows compact privacy row and opens the 5-category Privacy sheet on tap', async () => {
    await mount(); await pickCloudProvider('Anthropic API')
    const row = host.querySelector('.csw-priv-row')
    expect(row.textContent).toContain('api.anthropic.com')
    await click(row)

    const items = all('.cs-priv-item b', sheetHost).map(b => b.textContent)
    expect(items).toEqual(DATA_CATEGORIES.map(k => CATEGORY_TEXT[k]()[0]))
    expect(sheetHost.textContent).toContain('Sent straight to api.anthropic.com with your key')
  })

  it('validates missing key and bad URLs before loading local runtime', async () => {
    await mount(); await pickCloudProvider('Anthropic API')
    await click(btn('Test & connect')); await settle()
    expect(mocks.toast).toHaveBeenCalledWith('Enter your API key')
    expect(localModels).not.toHaveBeenCalled()

    await click(host.querySelector('.hdr .iconbtn')) // back to Step 2
    await click(cardTitled('On my home Wi-Fi'))
    await click(btn('Test & connect')); await settle()
    expect(mocks.toast).toHaveBeenCalledWith('Enter the endpoint URL')
    expect(localModels).not.toHaveBeenCalled()

    typeIn(field('text'), 'ollama.lan')
    await click(btn('Test & connect')); await settle()
    expect(mocks.toast).toHaveBeenCalledWith('not a valid URL')
    expect(localModels).not.toHaveBeenCalled()
  })

  it('connects, picks default/single model, saves in order #42, and launches AI glow celebration with live Switch', async () => {
    vi.mocked(localModels).mockResolvedValue({ ok: true, models: ['claude-opus-5', 'claude-haiku-4'] })
    await mount(); await pickCloudProvider('Anthropic API')
    typeIn(field('password'), 'sk-ant-123')
    await click(btn('Test & connect')); await settle()

    expect(host.querySelector('.csw-ready-m').textContent).toBe('claude-opus-5')
    await click(host.querySelector('.csw-ready-ch'))
    await pickModel('claude-haiku-4')
    expect(host.querySelector('.csw-ready-m').textContent).toBe('claude-haiku-4')

    await click(btn('Start using Coach')); await settle()
    expect(mocks.setCoachLocal).toHaveBeenCalledWith({ mode: 'byok', provider: 'anthropic', model: 'claude-haiku-4', baseUrl: null })
    expect(setApiKey).toHaveBeenCalledWith('sk-ant-123')

    // Full-screen AI glow celebration with inline Switch button
    expect(host.querySelector('.cs-cel-title').textContent).toBe('AI Coach is enabled')
    expect(host.querySelector('.cs-cel-pill-m').textContent).toBe('claude-haiku-4')
    await click(host.querySelector('.cs-cel-pill-sw'))
    await pickModel('claude-opus-5'); await settle()
    expect(mocks.setCoachLocal).toHaveBeenLastCalledWith({ mode: 'byok', provider: 'anthropic', model: 'claude-opus-5', baseUrl: null })
    expect(host.querySelector('.cs-cel-pill-m').textContent).toBe('claude-opus-5')
  })

  it('refuses save without saving key if setCoachLocal rejects (#42)', async () => {
    vi.mocked(localModels).mockResolvedValue({ ok: true, models: ['claude-opus-5'] })
    mocks.setCoachLocal.mockRejectedValueOnce(new Error('disk full'))
    await mount(); await pickCloudProvider('Anthropic API')
    typeIn(field('password'), 'sk-ant-123')
    await click(btn('Test & connect')); await settle()
    await click(btn('Start using Coach')); await settle()
    expect(mocks.toast).toHaveBeenCalledWith('disk full')
    expect(setApiKey).not.toHaveBeenCalled()
    expect(host.querySelector('.cs-cel')).toBe(null)
  })

  it('lists and saves with the selected MiniMax endpoint', async () => {
    vi.mocked(localModels).mockResolvedValue({ ok: true, models: [HTTP_PROVIDERS.minimax.defaultModel] })
    await mount(); await pickSecondaryProvider('MiniMax API')
    const regional = url => all('.chip').find(c => c.textContent === url)
    expect(regional('api.minimax.io').getAttribute('aria-pressed')).toBe('true')
    await click(regional('api.minimaxi.com'))
    const key = 'sk-' + 'a'.repeat(32)
    typeIn(field('password'), key)
    await click(btn('Test & connect')); await settle()
    expect(localModels).toHaveBeenCalledWith({ provider: 'minimax', baseUrl: 'https://api.minimaxi.com/v1' }, key)
    await click(btn('Start using Coach')); await settle()
    expect(mocks.setCoachLocal).toHaveBeenCalledWith({
      mode: 'byok', provider: 'minimax', model: HTTP_PROVIDERS.minimax.defaultModel, baseUrl: 'https://api.minimaxi.com/v1'
    })
  })

  it('refuses save when endpoint returns zero models and user has none selected', async () => {
    vi.mocked(localModels).mockResolvedValue({ ok: true, models: [] })
    await mount(); await pickSecondaryProvider('OpenAI-compatible endpoint')
    typeIn(field('text'), 'https://ollama.lan:11434')
    await click(btn('Test & connect')); await settle()
    await click(btn('Start using Coach')); await settle()
    expect(mocks.toast).toHaveBeenCalledWith('Pick a model')
    expect(mocks.setCoachLocal).not.toHaveBeenCalled()
  })
})

describe('CoachSetup — Mode B (Dedicated Configured Hub)', () => {
  it('renders clean active hero card for BYOK and switches models in one sheet flow', async () => {
    vi.mocked(getApiKey).mockResolvedValue('sk-gemini-saved')
    mocks.coachLocal = { mode: 'byok', provider: 'gemini', model: 'gemini-3.8-flash' }
    await mount()

    expect(host.querySelector('.cs-hub-state').textContent).toContain('Active · On phone')
    expect(host.querySelector('.cs-hub-model').textContent).toBe('gemini-3.8-flash')
    expect(host.textContent).not.toContain('Step 1 of 3')
    expect(localModels).not.toHaveBeenCalled()

    vi.mocked(localModels).mockResolvedValue({ ok: true, models: ['gemini-3.8-flash', 'gemini-2.5-flash'] })
    await click(btn('Change model')); await settle()
    expect(localModels).toHaveBeenCalledWith({ provider: 'gemini', baseUrl: null }, 'sk-gemini-saved')
    await pickModel('gemini-2.5-flash'); await settle()
    expect(mocks.setCoachLocal).toHaveBeenCalledWith({ model: 'gemini-2.5-flash' })
    expect(mocks.toast).toHaveBeenCalledWith('Switched to gemini-2.5-flash.')
    expect(setApiKey).not.toHaveBeenCalled()
  })

  it('falls back cleanly into Connection & key sheet when Change model hits an invalid key', async () => {
    vi.mocked(getApiKey).mockResolvedValue('sk-expired')
    vi.mocked(localModels).mockResolvedValue({ ok: false, error: '401 invalid' })
    mocks.coachLocal = { mode: 'byok', provider: 'anthropic', model: 'claude-opus-5' }
    await mount()
    await click(btn('Change model')); await settle()

    expect(mocks.toast).toHaveBeenCalledWith('Could not reach the provider: 401 invalid')
    expect(sheetHost.querySelector('h3')?.textContent).toBe('Connection & key')
  })

  it('opens Limits sheet and commits clamped values on Done', async () => {
    mocks.coachLocal = { mode: 'byok', provider: 'gemini', model: 'gemini-2.5-flash' }
    await mount()
    await click(rowTitled('Limits'))
    expect(sheetHost.querySelector('h3').textContent).toBe('Limits')
    const nums = all('input[type="number"]', sheetHost)
    const before = nums.map(i => Number(i.value))
    await typeIn(nums[1], '201')
    await click(btn('Done', sheetHost)); await settle()
    expect(mocks.setCoachLocal).toHaveBeenLastCalledWith({ limits: { maxOutputTokens: before[0], daily: 200, maxMessageLen: before[2] } })
  })

  it('opens unified Privacy & data sharing sheet with AiConsentSection and all 5 categories', async () => {
    mocks.coachLocal = { mode: 'byok', provider: 'gemini', model: 'gemini-2.5-flash' }
    await mount()
    await click(rowTitled('Privacy & data sharing'))
    expect(sheetHost.querySelector('.mock-ai-consent')).toBeTruthy()
    expect(all('.cs-priv-item b', sheetHost).map(b => b.textContent))
      .toEqual(DATA_CATEGORIES.map(k => CATEGORY_TEXT[k]()[0]))
  })

  it('Change setup enters Mode A safely and Cancel returns to Mode B untouched', async () => {
    mocks.coachLocal = { mode: 'byok', provider: 'gemini', model: 'gemini-2.5-flash' }
    await mount()
    await click(rowTitled('Change setup'))
    expect(host.textContent).toContain('Step 1 of 3')
    expect(btn('Cancel')).toBeTruthy()
    expect(clearApiKey).not.toHaveBeenCalled()
    expect(mocks.setCoachLocal).not.toHaveBeenCalled()

    await click(btn('Cancel'))
    expect(host.querySelector('.cs-hub-model').textContent).toBe('gemini-2.5-flash')
  })

  it('requires confirmation before turning off and wiping credentials', async () => {
    mocks.coachLocal = { mode: 'byok', provider: 'openai', model: 'gpt-5.6' }
    await mount()
    await click(rowTitled('Turn off & reset'))
    expect(clearApiKey).not.toHaveBeenCalled()
    expect(sheetHost.querySelector('h3').textContent).toBe('Turn off & reset?')

    await click(btn('Turn off & reset', sheetHost)); await settle()
    expect(clearApiKey).toHaveBeenCalledTimes(1)
    expect(mocks.setCoachLocal).toHaveBeenCalledWith({ mode: 'off' })
    expect(localForget).toHaveBeenCalledTimes(1)
    expect(mocks.toast).toHaveBeenCalledWith('The Coach is off')
  })
})
