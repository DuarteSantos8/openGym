// @vitest-environment happy-dom
// When the server ends the session, the sign-in screen says so, in place of the old banner.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../store/useStore.js'
import Login from './Login.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
vi.mock('../lib/api.js', async orig => ({ ...(await orig()), webauthnOK: () => true }))

let host, root
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host) })
afterEach(() => { act(() => root.unmount()); host.remove(); useStore.setState({ sync: { status: 'ok' } }) })

const line = () => host.querySelector('[role="status"]')?.textContent
const mount = status => { useStore.setState({ sync: { status } }); act(() => root.render(<Login />)) }

describe('Login after the session ended', () => {
  it('says the server no longer accepts this browser, above the sign-in buttons', () => {
    mount('auth')
    expect(line()).toBe('Your server no longer accepts this browser. Your changes are kept here.')
    expect(host.querySelector('[role="status"]').compareDocumentPosition(host.querySelector('button.btn:not(.lang-chip)')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
  it('says nothing otherwise', () => {
    mount('ok')
    expect(line()).toBeUndefined()
  })
})
