// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import FirstRep from './FirstRep.jsx'
import { setLang } from '../lib/i18n.js'

const setup = vi.hoisted(() => vi.fn())
vi.mock('./scene.js', () => ({ createScene: setup }))
let root, host
const login = vi.fn()
const mount = async () => {
  await act(async () => {
    root.render(<FirstRep><button onClick={login}>Login</button></FirstRep>)
  })
}
const skip = () => host.querySelector('.rep-skip')
const state = () => host.querySelector('.first-rep').dataset.state
const tick = async () => act(async () => { await vi.dynamicImportSettled() })
beforeEach(() => {
  localStorage.removeItem('iv_first_rep_seen')
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  setup.mockReset()
  login.mockReset()
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.restoreAllMocks()
})

it('keeps login mounted through skip and ignores a late scene failure', async () => {
  let fail
  setup.mockImplementation((canvas, hooks) => {
    fail = hooks.fail
    return { dispose: vi.fn(), finish: vi.fn() }
  })
  await mount()
  await tick()
  const signIn = host.querySelector('.rep-auth button')
  act(() => skip().click())
  expect(state()).toBe('AUTH_READY')
  expect(document.activeElement).toBe(signIn)
  expect(login).not.toHaveBeenCalled()
  act(() => fail())
  signIn.click()
  expect(login).toHaveBeenCalledTimes(1)
})

it('keeps the real child available when the scene throws', async () => {
  setup.mockImplementation(() => { throw new Error('model load failed') })
  await mount()
  await tick()
  expect(state()).toBe('FALLBACK')
  host.querySelector('.rep-auth button').click()
  expect(login).toHaveBeenCalledOnce()
})

it('never starts graphics when motion is reduced', async () => {
  vi.spyOn(window, 'matchMedia').mockImplementation(() => ({
    matches: true, addEventListener() {}, removeEventListener() {},
  }))
  await mount()
  expect(state()).toBe('AUTH_READY')
  expect(skip()).toBeNull()
  expect(setup).not.toHaveBeenCalled()
})

it('remembers a skip independently of signing in', async () => {
  await mount()
  act(() => skip().click())
  act(() => root.render(null))
  await mount()
  expect(state()).toBe('AUTH_READY')
  expect(login).not.toHaveBeenCalled()
})

it('takes an existing local profile straight to the login controls', async () => {
  for (const key of ['gym_owner', 'gym_user', 'gym_guest']) {
    localStorage.setItem(key, 'existing')
    try {
      await mount()
      expect(state(), key).toBe('AUTH_READY')
      expect(setup).not.toHaveBeenCalled()
    } finally {
      act(() => root.render(null))
      localStorage.removeItem(key)
    }
  }
})

it('re-renders hero controls when the language changes after mount', async () => {
  await setLang('en')
  try {
    await mount()
    const before = skip().textContent
    await act(async () => { await setLang('de') })
    expect(skip().textContent).not.toBe(before)
  } finally {
    await act(async () => { await setLang('en') })
  }
})
