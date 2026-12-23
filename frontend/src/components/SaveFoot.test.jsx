// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import SaveFoot from './SaveFoot.jsx'
import { ProveOwner } from './PasswordAuth.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, host
const render = el => {
  host = document.createElement('div')
  host.className = 'sheet'
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(el))
}
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = '' })

describe('the Save that stays above the keyboard', () => {
  it('says why it did not work on the foot itself, where the keyboard cannot cover it', () => {
    render(<SaveFoot err="Wrong password"><button>Save</button></SaveFoot>)
    expect(host.querySelector('.kb-foot [role=alert]').textContent).toBe('Wrong password')
  })

  it('"confirm it is you" shows its error there too, once', () => {
    render(<ProveOwner password onProof={() => {}} />)
    act(() => { host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) })
    expect(host.querySelectorAll('[role=alert]')).toHaveLength(1)
    expect(host.querySelector('.kb-foot [role=alert]').textContent).toBe('Enter your password.')
  })

  // The foot's shadow painted over the next button: "Remove note" was invisible but took taps.
  it('what comes after the foot is painted in front of its shadow', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8')
    expect(css).toMatch(/:focus\) :is\(\.kb-foot,:has\(\.kb-foot\)\)~\*\{position:relative;z-index:3\}/)
  })
})
