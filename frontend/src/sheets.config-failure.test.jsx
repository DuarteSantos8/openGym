// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { EXDB } from './lib/exercises.ts'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { exConfigSheet, setsLine, holdsLine } from './sheets.jsx'
import { _setLangState } from './lib/i18n-core.ts'
import { LRI, FSI, PDI, stripBidi } from './lib/bidi.js'
import he from './locales/he.js'
import es from './locales/es.js'
import { bindUI } from './components/ui.jsx'

// Sets to failure: none, the last set, all sets or the ones picked, on the exercise's settings.
// "Last set" is still saved as `lastToFailure: true`, the rest as `failureSets` (lib/failure-selection.ts).
const ex = EXDB.find(e => e.id === '0009')
const mounted = []

function render(sheet) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push([root, host])
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const open = (cfg, onSave) => {
  exConfigSheet(ex, { sets: 3, reps: 5, weight: 40, mode: 'reps', ...cfg }, onSave)
  return render(useUI.getState().sheets.at(-1))
}
const rowNamed = (host, title) => [...host.querySelectorAll('.lrow')].find(r => r.querySelector('.lrow-t')?.textContent === title)
const failureRow = host => rowNamed(host, 'Sets to failure')
const pickFailure = (host, label) => {
  act(() => failureRow(host).click())
  const picker = render(useUI.getState().sheets.at(-1))
  act(() => [...picker.querySelectorAll('button.lrow')].find(el => el.querySelector('.lrow-t')?.textContent === label).click())
}
const chips = host => [...host.querySelectorAll('.failure-chips .chip')]
const save = host => act(() => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === 'Save').click())

describe('exercise settings: sets to failure', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    bindUI(useUI)
    useUI.setState({ sheets: [] })
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg' } }))
    document.body.innerHTML = ''
  })
  afterEach(() => { act(() => { mounted.splice(0).forEach(([root, host]) => { root.unmount(); host.remove() }) }) })

  it('is No sets by default and saves nothing then', () => {
    const onSave = vi.fn()
    const host = open({}, onSave)
    expect(failureRow(host).querySelector('.lrow-v')?.textContent ?? failureRow(host).textContent).toContain('No sets')
    save(host)
    expect('lastToFailure' in onSave.mock.calls[0][0]).toBe(false)
    expect('failureSets' in onSave.mock.calls[0][0]).toBe(false)
  })

  // QA 1.4.7: Spanish read "Series al fallo: Ninguno", the masculine of the generic None.
  it('says None in the words of the sets, in Spanish "Ninguna"', () => {
    _setLangState('es', es)
    try {
      const host = open({}, vi.fn())
      expect(rowNamed(host, 'Series al fallo').querySelector('.lrow-v').textContent).toBe('Ninguna')
    } finally { _setLangState('en', {}) }
  })

  it('"Last set" saves the flag older apps read, and says what it does', () => {
    const onSave = vi.fn()
    const host = open({}, onSave)
    pickFailure(host, 'Last set')
    expect(host.textContent).toContain('counts as all-out effort unless you rate it')
    save(host)
    expect(onSave.mock.calls[0][0].lastToFailure).toBe(true)
    expect('failureSets' in onSave.mock.calls[0][0]).toBe(false)
  })

  it('"All sets" saves failureSets: all', () => {
    const onSave = vi.fn()
    const host = open({ lastToFailure: true }, onSave)
    pickFailure(host, 'All sets')
    save(host)
    expect(onSave.mock.calls[0][0].failureSets).toBe('all')
    expect('lastToFailure' in onSave.mock.calls[0][0]).toBe(false)
  })

  it('"Choose sets" shows a chip per set and saves the ones picked', () => {
    const onSave = vi.fn()
    const host = open({}, onSave)
    pickFailure(host, 'Choose sets')
    expect(chips(host).map(c => c.textContent)).toEqual(['1', '2', '3'])
    // It starts on the last set; the first is added.
    expect(chips(host).map(c => c.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true'])
    act(() => chips(host)[0].click())
    save(host)
    expect(onSave.mock.calls[0][0].failureSets).toEqual([1, 3])
  })

  it('opens on a saved list, and an emptied list saves nothing', () => {
    const onSave = vi.fn()
    const host = open({ failureSets: [2] }, onSave)
    expect(chips(host).map(c => c.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false'])
    act(() => chips(host)[1].click())
    expect(chips(host)).toHaveLength(3)
    save(host)
    expect('failureSets' in onSave.mock.calls[0][0]).toBe(false)
    expect('lastToFailure' in onSave.mock.calls[0][0]).toBe(false)
  })

  it('None clears what was planned', () => {
    const onSave = vi.fn()
    const host = open({ failureSets: 'all' }, onSave)
    pickFailure(host, 'No sets')
    save(host)
    expect('failureSets' in onSave.mock.calls[0][0]).toBe(false)
  })

  it('comes on with Greyskull, whose last set is an AMRAP, unless it was already decided', () => {
    const onSave = vi.fn()
    const host = open({}, onSave)
    act(() => rowNamed(host, 'Rule').click())
    const picker = render(useUI.getState().sheets.at(-1))
    act(() => [...picker.querySelectorAll('button.lrow')].find(el => el.querySelector('.lrow-t')?.textContent === 'Greyskull LP').click())
    expect(failureRow(host).textContent).toContain('Last set')
    save(host)
    expect(onSave.mock.calls[0][0]).toMatchObject({ prog: 'greyskull', lastToFailure: true })
  })

  it('Greyskull leaves a list already picked alone', () => {
    const onSave = vi.fn()
    const host = open({ failureSets: [1, 2] }, onSave)
    act(() => rowNamed(host, 'Rule').click())
    const picker = render(useUI.getState().sheets.at(-1))
    act(() => [...picker.querySelectorAll('button.lrow')].find(el => el.querySelector('.lrow-t')?.textContent === 'Greyskull LP').click())
    save(host)
    expect(onSave.mock.calls[0][0].failureSets).toEqual([1, 2])
    expect('lastToFailure' in onSave.mock.calls[0][0]).toBe(false)
  })

  it('is not offered on a pyramid, which has its own Max set', () => {
    const host = open({ pyramid: [12, 8, 0] })
    expect(failureRow(host)).toBeUndefined()
  })

  it('the finish summary line marks a failure set', () => {
    expect(setsLine([{ w: 60, r: 5 }, { w: 60, r: 9, f: true }], 'kg')).toBe('60 kg × 5, 9 F')
    expect(setsLine([{ w: 60, r: 5 }, { w: 65, r: 4, f: true }], 'kg')).toBe('60×5 · 65×4 F')
    expect(holdsLine([{ w: 0, sec: 45, f: true }, { w: 0, sec: 40 }], 'kg')).toBe('0:45 F, 0:40')
  })

  it('in Hebrew each set is an isolate of its own, so the failure mark cannot turn the list round (QA 1.4.7)', () => {
    try {
      _setLangState('he', he, null, null)
      const F = he.F
      const same = setsLine([{ w: 60, r: 12, f: true }, { w: 60, r: 12 }, { w: 60, r: 12, f: true }], 'kg')
      // The text is the English one with the Hebrew mark…
      expect(stripBidi(same)).toBe(`60 kg × 12 ${F}, 12, 12 ${F}`)
      // …and every set sits in its own isolate, its number a left-to-right run inside it.
      const set = FSI + LRI + '12' + PDI + ' ' + F + PDI
      expect(same).toBe(FSI + '60 kg × ' + set + ', ' + LRI + '12' + PDI + ', ' + set + PDI)
      const mixed = setsLine([{ w: 60, r: 5 }, { w: 65, r: 4, f: true }], 'kg')
      expect(mixed).toBe(LRI + '60×5' + PDI + ' · ' + FSI + LRI + '65×4' + PDI + ' ' + F + PDI)
      const holds = holdsLine([{ w: 0, sec: 45, f: true }, { w: 0, sec: 40 }], 'kg')
      expect(stripBidi(holds)).toBe(`0:45 ${F}, 0:40`)
      expect(holds).toContain(FSI + LRI + '0:45' + PDI + ' ' + F + PDI)
    } finally { _setLangState('en', null, null, null) }
  })
})
