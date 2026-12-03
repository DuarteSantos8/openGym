// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { _setLangState } from '../lib/i18n-core.js'
import AdminOidc from './AdminOidc.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  config: { oidc: true },
  api: vi.fn(),
}))

vi.mock('../lib/api.js', () => ({ api: (...args) => mocks.api(...args) }))
vi.mock('../lib/oidc.js', () => ({ oidcOn: c => Boolean(c?.oidc) }))
vi.mock('../store/useStore.js', () => {
  const snap = () => ({ config: mocks.config })
  const useStore = selector => (selector ? selector(snap()) : snap())
  useStore.getState = snap
  return { useStore }
})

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

const baseState = {
  label: 'Keycloak',
  issuer: 'https://auth.example.com/realms/main',
  clientId: 'opengym-web',
  confidential: false,
  redirectUri: 'https://gym.example.com/oidc/callback',
  scopes: ['openid', 'profile', 'email'],
  groupsClaim: 'groups',
  allowedGroups: ['gym-members'],
  roleRules: 1,
  only: true,
  linkByEmail: true,
  logout: false,
  logoutAsked: true,
  keys: 2,
  algs: ['RS256'],
  linked: 4,
  lastOk: '2026-10-15T14:30:00.000Z',
  lastError: null,
  lastErrorAt: null,
  plainHttp: true,
  reachable: true,
}

beforeEach(() => {
  document.body.innerHTML = ''
  mocks.config = { oidc: true }
  mocks.api.mockReset()
})

afterEach(() => {
  _setLangState('en', {}, null, null)
  act(() => { mounted.splice(0).forEach(r => r.unmount()) })
})

describe('AdminOidc Italian localization', () => {
  it('renders localized labels, status, HTTP warning, dates and preserves URIs and claims', async () => {
    _setLangState('it', {}, null, null)
    mocks.api.mockResolvedValue(baseState)
    const host = render(<AdminOidc />)
    expect(host.textContent).toContain('Caricamento…')
    await settle()

    expect(host.querySelector('h2').textContent).toBe('Provider di identità')
    expect(host.querySelector('button').textContent).toBe('Verifica ora')
    expect(host.textContent).toContain('L’accesso con Keycloak funziona: il provider ha risposto e le sue chiavi di firma sono caricate.')
    expect(host.textContent).toContain('Il provider usa HTTP semplice. Va bene per un test, ma i token viaggiano leggibili in rete.')
    expect(host.textContent).toContain('https://auth.example.com/realms/main')
    expect(host.textContent).toContain('opengym-web (pubblico, solo PKCE)')
    expect(host.textContent).toContain('URI di reindirizzamento')
    expect(host.textContent).toContain('https://gym.example.com/oidc/callback')
    expect(host.textContent).toContain('Claim dei gruppi')
    expect(host.textContent).toContain('groups')
    expect(host.textContent).toContain('Chi può registrarsi')
    expect(host.textContent).toContain('membri di gym-members')
    expect(host.textContent).toContain('Solo provider')
    expect(host.textContent).toContain('attivo: passkey e password consentono l’accesso solo agli amministratori')
    expect(host.textContent).toContain('Collega tramite e-mail verificata')
    expect(host.textContent).toContain('attivo')
    expect(host.textContent).toContain('Disconnessione dal provider')
    expect(host.textContent).toContain('richiesta, ma il provider non ha un end_session_endpoint')
    expect(host.textContent).toContain('Ultima risposta valida')
    expect(host.textContent).toContain(new Date(baseState.lastOk).toLocaleString('it-IT'))
  })

  it('distinguishes product error copy from external provider error details and formats never', async () => {
    _setLangState('it', {}, null, null)
    mocks.api.mockResolvedValue({
      ...baseState,
      reachable: false,
      keys: 0,
      lastOk: null,
      lastError: 'upstream timeout 504',
      lastErrorAt: '2026-10-16T08:00:00.000Z',
      plainHttp: false,
    })
    const host = render(<AdminOidc />)
    await settle()

    expect(host.textContent).toContain('Il provider non ha ancora risposto correttamente, quindi nessuno può accedere con Keycloak. L’ultimo errore ne indica il motivo.')
    const alert = host.querySelector('[role="alert"]')
    expect(alert.textContent).toContain(`Ultimo errore (${new Date('2026-10-16T08:00:00.000Z').toLocaleString('it-IT')}): upstream timeout 504`)
    expect(host.textContent).toContain('mai')
  })

  it('distinguishes product load failure from error message', async () => {
    _setLangState('it', {}, null, null)
    mocks.api.mockRejectedValue(new Error('network down'))
    const host = render(<AdminOidc />)
    await settle()

    expect(host.textContent).toContain('Impossibile caricare: network down')
  })
})
