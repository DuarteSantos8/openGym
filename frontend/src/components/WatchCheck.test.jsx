// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
globalThis.__APP_VERSION__ ??= 'test'
const mocks = vi.hoisted(() => ({ toast: vi.fn(), copied: vi.fn(async () => true), sheets: [] }))
vi.mock('../store/useUI.js', () => ({ useUI: { getState: () => ({ toast: mocks.toast, openSheet: r => mocks.sheets.push(r) }) } }))
vi.mock('../lib/clipboard.js', () => ({ copyText: (...a) => mocks.copied(...a) }))

import WatchCheck, { WatchCheckSheet } from './WatchCheck.jsx'

let root, host
const mount = async el => {
  host = document.createElement('div'); document.body.append(host)
  root = createRoot(host)
  await act(async () => { root.render(el) })
}
afterEach(() => { act(() => root.unmount()); host.remove(); mocks.sheets.length = 0; vi.clearAllMocks() })
const step = id => host.querySelector(`[data-step="${id}"]`)
const button = text => [...host.querySelectorAll('button')].find(b => b.textContent === text)

describe('Check the connection', () => {
  const link = { supported: true, activated: true, paired: true, installed: true, reachable: true, sentAt: 0, heardAt: Date.now() - 5 * 60000 }

  it('lists the steps with a word each and the page’s next step', async () => {
    await mount(<WatchCheckSheet kind="apple" load={async () => ({ link: { ...link, reachable: false }, enabled: true, todo: 'Open openGym on the watch, or bring it closer.' })} />)
    expect(step('companion')).toBe(null)
    expect(step('paired').textContent).toBe('Watch pairedYes')
    expect(step('reach').textContent).toBe('In reach right nowNo')
    expect(step('heard').textContent).toContain('5 minutes ago')
    expect(step('sent').textContent).toBe('Last workout state sentNothing yet')
    expect(host.querySelector('.wcheck-next').textContent).toBe('Next stepOpen openGym on the watch, or bring it closer.')
  })

  it('sends a test message on opening and with Check again, not with every look', async () => {
    const ping = vi.fn(async () => ({ ok: true, ms: 30 }))
    await mount(<WatchCheckSheet kind="apple" ping={ping} load={async () => ({ link, enabled: true, todo: '' })} />)
    expect(ping).toHaveBeenCalledTimes(1)
    expect(step('reach').textContent).toContain('It answered a test message.')
    await act(async () => { button('Check again').click() })
    expect(ping).toHaveBeenCalledTimes(2)
  })

  it('copies the details', async () => {
    await mount(<WatchCheckSheet kind="wear" channel={async () => 'play'} load={async () => ({ link, status: { at: 1, version: '1.4.7' }, enabled: false })} />)
    expect(host.querySelector('.wcheck-next').textContent).toContain('Turn on “Send workouts to the watch” first.')
    await act(async () => { button('Copy details').click() })
    const text = mocks.copied.mock.calls[0][0]
    expect(text).toContain('Watch app: 1.4.7')
    expect(text).toContain('Send workouts to the watch: off')
    expect(mocks.toast).toHaveBeenCalledWith('Copied')
  })

  it('is one row on the page', async () => {
    await mount(<WatchCheck kind="zepp" load={async () => ({ link })} />)
    act(() => { host.querySelector('.lrow').click() })
    expect(mocks.sheets).toHaveLength(1)
  })
})
