// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { readKeyboardState, useKeyboardOpen } from './kb-open.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

afterEach(() => {
  document.documentElement.removeAttribute('data-native-kb')
  document.documentElement.style.removeProperty('--native-kb')
  document.body.classList.remove('kb-open')
  document.body.style.removeProperty('--kb-lift')
})

function KbProbe() {
  useKeyboardOpen()
  return null
}

describe('readKeyboardState', () => {
  it('returns closed when neither data-native-kb nor shrunk visualViewport is present', () => {
    expect(readKeyboardState()).toEqual({ open: false, lift: 0 })
  })

  it('reads data-native-kb and --native-kb height', () => {
    document.documentElement.setAttribute('data-native-kb', '')
    document.documentElement.style.setProperty('--native-kb', '300px')
    expect(readKeyboardState()).toEqual({ open: true, lift: 300 })
  })

  it('keeps body.kb-open and --kb-lift until the last subscriber unmounts', () => {
    document.documentElement.setAttribute('data-native-kb', '')
    document.documentElement.style.setProperty('--native-kb', '300px')
    const elA = document.createElement('div')
    const elB = document.createElement('div')
    const rootA = createRoot(elA)
    const rootB = createRoot(elB)
    act(() => {
      rootA.render(createElement(KbProbe))
      rootB.render(createElement(KbProbe))
    })
    expect(document.body.classList.contains('kb-open')).toBe(true)
    expect(document.body.style.getPropertyValue('--kb-lift')).toBe('300px')
    act(() => rootA.unmount())
    expect(document.body.classList.contains('kb-open')).toBe(true)
    expect(document.body.style.getPropertyValue('--kb-lift')).toBe('300px')
    act(() => rootB.unmount())
    expect(document.body.classList.contains('kb-open')).toBe(false)
    expect(document.body.style.getPropertyValue('--kb-lift')).toBe('')
  })
})
