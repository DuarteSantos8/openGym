// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { _setLangState } from '../lib/i18n-core.js'
import AdminCommunity from './AdminCommunity.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  toasts: [],
  sheets: [],
  adminShared: vi.fn(),
  moderateShared: vi.fn(),
  banSharing: vi.fn(),
}))

vi.mock('../store/useStore.js', () => {
  const snap = () => ({ config: { library: { types: ['exercise'] } } })
  const useStore = selector => (selector ? selector(snap()) : snap())
  useStore.getState = snap
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const snap = () => ({
    toast: msg => mocks.toasts.push(msg),
    openSheet: render => mocks.sheets.push(render),
  })
  const useUI = selector => (selector ? selector(snap()) : snap())
  useUI.getState = snap
  return { useUI }
})
vi.mock('../lib/shared-api.js', () => ({
  libraryOf: c => c?.library || null,
  adminShared: (...args) => mocks.adminShared(...args),
  moderateShared: (...args) => mocks.moderateShared(...args),
  banSharing: (...args) => mocks.banSharing(...args),
}))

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

const sampleData = {
  counts: { reported: 1, pending: 2 },
  review: true,
  items: [
    {
      id: 'it-1',
      type: 'exercise',
      title: 'Croci ai cavi',
      status: 'pending',
      createdAt: Date.UTC(2026, 9, 10, 12, 0, 0),
      importers: 1,
      owner: { id: 'u1', name: '', banned: true },
      desc: 'Nota utente originale',
      reports: [{ reason: 'licensed', by: '', at: Date.UTC(2026, 9, 11, 12, 0, 0), note: 'copyright text' }],
      mod: { action: 'hide', by: null, reason: 'motivo moderatore' },
    },
  ],
}

beforeEach(() => {
  document.body.innerHTML = ''
  mocks.toasts.length = 0
  mocks.sheets.length = 0
  mocks.adminShared.mockReset()
  mocks.moderateShared.mockReset()
  mocks.banSharing.mockReset()
})

afterEach(() => {
  _setLangState('en', {}, null, null)
  act(() => { mounted.splice(0).forEach(r => r.unmount()) })
})

describe('AdminCommunity Italian localization', () => {
  it('renders localized tabs, counters, statuses, reasons, plurals, deleted profile and preserves API codes', async () => {
    _setLangState('it', {}, null, null)
    mocks.adminShared.mockResolvedValue(sampleData)
    const host = render(<AdminCommunity tick={0} />)
    await settle()

    expect(mocks.adminShared).toHaveBeenCalledWith({ reported: true })
    expect(host.querySelector('h2').textContent).toBe('Community')
    expect(host.textContent).toContain('1 segnalato')
    expect(host.textContent).toContain('SHARE_REVIEW è attivo: i nuovi elementi attendono la tua approvazione.')
    expect(host.textContent).toContain('Segnalati')
    expect(host.textContent).toContain('In attesa (2)')
    expect(host.textContent).toContain('Tutti')
    expect(host.textContent).toContain('in attesa')
    expect(host.textContent).toContain('esercizio di un profilo eliminato (sospeso)')
    expect(host.textContent).toContain('1 persona ha preso una copia')
    expect(host.textContent).toContain('ultimo: nascosto da automatico (motivo moderatore)')
    expect(host.textContent).toContain('Nota utente originale')
    expect(host.textContent).toContain('materiale protetto da licenza da un profilo eliminato')
    expect(host.textContent).toContain('copyright text')

    const buttons = [...host.querySelectorAll('button')].map(b => b.textContent)
    expect(buttons).toEqual(expect.arrayContaining(['Approva', 'Rimuovi', 'Consenti condivisione']))
  })

  it('localizes ReasonSheet accessibility, cancel button, confirmations, and sends raw action codes', async () => {
    _setLangState('it', {}, null, null)
    mocks.adminShared.mockResolvedValue({
      ...sampleData,
      items: [{ ...sampleData.items[0], importers: 3, owner: { id: 'u1', name: 'Luca', banned: false } }],
    })
    mocks.moderateShared.mockResolvedValue({ copiesRemoved: 2 })
    const host = render(<AdminCommunity tick={0} />)
    await settle()

    const removeBtn = [...host.querySelectorAll('button')].find(b => b.textContent === 'Rimuovi')
    act(() => removeBtn.click())
    expect(mocks.sheets.length).toBe(1)

    const sheet = render(mocks.sheets[0](() => {}))
    expect(sheet.querySelector('h3').textContent).toBe('Rimuovi definitivamente «Croci ai cavi»?')
    expect(sheet.textContent).toContain('cartelle delle 3 persone che ne hanno preso una copia')
    const input = sheet.querySelector('input')
    expect(input.getAttribute('placeholder')).toBe('Un breve motivo, per il registro attività')
    expect(input.getAttribute('aria-label')).toBe('motivo')
    expect([...sheet.querySelectorAll('button')].map(b => b.textContent)).toContain('Annulla')

    const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    act(() => {
      setValue.call(input, 'duplicato')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const confirmBtn = [...sheet.querySelectorAll('button')].find(b => b.textContent === 'Rimuovi definitivamente')
    await act(async () => { confirmBtn.click() })
    await settle()

    expect(mocks.moderateShared).toHaveBeenCalledWith('it-1', 'remove', 'duplicato')
    expect(mocks.toasts).toContain('Rimosso, insieme a 2 copie')
  })

  it('localizes empty states across tabs', async () => {
    _setLangState('it', {}, null, null)
    mocks.adminShared.mockResolvedValue({ counts: {}, items: [] })
    const host = render(<AdminCommunity tick={0} />)
    await settle()
    expect(host.textContent).toContain('Nessuna segnalazione. Tutto tranquillo.')

    const pendingTab = [...host.querySelectorAll('button')].find(b => b.textContent === 'In attesa')
    await act(async () => { pendingTab.click() })
    await settle()
    expect(mocks.adminShared).toHaveBeenLastCalledWith({ status: 'pending' })
    expect(host.textContent).toContain('Nulla in attesa.')
  })
})
