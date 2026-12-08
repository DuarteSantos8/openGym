// @vitest-environment happy-dom
// Settings → About & updates → Network log (views/NetworkLog.jsx): the count, who, the latest.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import NetworkLogPage, { NetworkLogRow } from './NetworkLog.jsx'
import { logRequest, finishRequest, _resetNetLog } from '../lib/net-log.js'
import { setOfflineBuild } from '../lib/build-caps.js'
import { _setLangState } from '../lib/i18n-core.js'
import arPack from '../locales/ar.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root
beforeEach(() => { _resetNetLog(); host = document.createElement('div'); document.body.append(host); root = createRoot(host) })
afterEach(() => { _setLangState('en', {}); act(() => root.unmount()); host.remove(); setOfflineBuild(false) })
const draw = el => act(() => root.render(<MemoryRouter>{el}</MemoryRouter>))

describe('Network log', () => {
  it('says 0 on a phone that talked to nobody, and why in openGym Offline', () => {
    draw(<NetworkLogPage />)
    expect(host.querySelector('.netlog-n').textContent).toBe('0 requests this session')
    expect(host.textContent).toContain('Not a single byte left this phone.')
    act(() => setOfflineBuild(true))
    expect(host.textContent).toContain('openGym Offline has no internet permission')
    expect(host.querySelectorAll('.sect-t').length).toBe(0)
  })

  it('lists the hosts and the latest requests as they happen', () => {
    draw(<NetworkLogPage />)
    act(() => { logRequest('https://gym.example/api/data?x=1', { method: 'PUT' }); logRequest('https://gym.example/api/me') })
    expect(host.querySelector('.netlog-n').textContent).toBe('2 requests this session')
    expect([...host.querySelectorAll('.sect-t')].map(e => e.textContent)).toEqual(['Who', 'Latest'])
    expect(host.textContent).toContain('GET gym.example/api/me')
    expect(host.textContent).not.toContain('x=1')
  })

  it('the About row shows the count', () => {
    draw(<NetworkLogRow />)
    act(() => { logRequest('https://a.example/') })
    expect(host.querySelector('.lrow-v').textContent).toBe('1')
  })

  it('shows status and duration, filters Latest by host on tap, and clears', () => {
    draw(<NetworkLogPage />)
    act(() => {
      const a = logRequest('https://api.example/v1/ok', { method: 'GET', at: 1000 })
      finishRequest(a, { status: 200, ok: true }, 1400)
      const b = logRequest('https://ai.example/v1beta/models', { method: 'POST', via: 'native', at: 2000 })
      finishRequest(b, { status: 503, ok: false, error: 'overloaded' }, 3200)
    })
    expect(host.textContent).toContain('200 · 0.4 s')
    expect(host.textContent).toContain('Failed · 1.2 s · overloaded')
    const aiHostRow = [...host.querySelectorAll('.lrow')].find(r => r.textContent.includes('ai.example'))
    act(() => { aiHostRow.click() })
    expect(host.querySelectorAll('.netlog-row')).toHaveLength(1)
    expect(host.textContent).not.toContain('GET api.example/v1/ok')
    const clearBtn = [...host.querySelectorAll('.btn')].find(b => b.textContent.trim() === 'Clear')
    act(() => { clearBtn.click() })
    expect(host.querySelector('.netlog-n').textContent).toBe('0 requests this session')
  })

  it('shows In flight only for tracked pending requests, not untracked ones, and localizes duration', () => {
    draw(<NetworkLogPage />)
    act(() => {
      logRequest('https://api.example/tracked', { track: true })
      logRequest('https://tile.openstreetmap.org/1/2/3.png', { via: 'img' })
    })
    const rows = [...host.querySelectorAll('.netlog-row')]
    expect(rows.find(r => r.textContent.includes('/tracked')).textContent).toContain('In flight…')
    expect(rows.find(r => r.textContent.includes('/1/2/3.png')).textContent).not.toContain('In flight…')

    act(() => {
      _setLangState('ar', arPack)
      const done = logRequest('https://api.example/done', { at: 1000, track: true })
      finishRequest(done, { status: 200, ok: true }, 1400)
    })
    expect(host.textContent).toContain('200 · 0.4 ث')
  })
})
