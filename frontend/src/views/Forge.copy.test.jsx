// @vitest-environment happy-dom
// The Forge's own words are translated: the station names and the link labels are the pack's
// values, not the English keys. The Forge reads them from a table (lib/forge.js, lib/forge-copy.js),
// so a key handed over in a variable would quietly stay English without a test like this.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { _setLangState } from '../lib/i18n-core.js'
import es from '../locales/es.js'

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../components/StartSheets.jsx', () => ({ startPickerSheet: vi.fn() }))

import Forge from './Forge.jsx'

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  _setLangState('es', es, null, null)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); _setLangState('en', null, null, null) })

describe('the Forge speaks the language of the moment', () => {
  it('shows the station name and the link labels as the pack has them', () => {
    act(() => root.render(<Forge />))
    expect(host.querySelector('.iv-forge-caption h1').textContent).toBe(es['Overview'])
    const links = [...host.querySelectorAll('.iv-forge-links button')]
    expect(links.map(b => b.textContent.replace('↗', '').trim())).toEqual([es['Plan'], es['History']])
    // The station nav carries the same names.
    expect([...host.querySelectorAll('nav button')].map(b => b.textContent)).toContain(es['Gym floor'])
  })
})
