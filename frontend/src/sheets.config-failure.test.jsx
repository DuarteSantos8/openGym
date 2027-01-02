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

  const pressed = host => chips(host).filter(c => c.getAttribute('aria-pressed') === 'true').map(c => c.textContent)
  const tap = (host, name) => act(() => chips(host).find(c => c.textContent === name).click())
  const saved = onSave => onSave.mock.calls[0][0]

  it('is no set by default and saves nothing then', () => {
    const onSave = vi.fn()
    const host = open({}, onSave)
    expect(chips(host).map(c => c.textContent)).toEqual(['1', '2', '3', 'All sets'])
    expect(pressed(host)).toEqual([])
    save(host)
    expect('lastToFailure' in saved(onSave)).toBe(false)
    expect('failureSets' in saved(onSave)).toBe(false)
  })

  it('the last set saves the flag older apps read, and says what it does', () => {
    const onSave = vi.fn()
    const host = open({}, onSave)
    tap(host, '3')
    expect(host.textContent).toContain('counts as all-out effort unless you rate it')
    save(host)
    expect(saved(onSave).lastToFailure).toBe(true)
    expect('failureSets' in saved(onSave)).toBe(false)
  })

  it('"the last set" moves along when a set is added', () => {
    const onSave = vi.fn()
    const host = open({ lastToFailure: true }, onSave)
    act(() => host.querySelector('.cfg-plan .stp button:last-child').click())
    expect(pressed(host)).toEqual(['4'])
    save(host)
    expect(saved(onSave)).toMatchObject({ sets: 4, lastToFailure: true })
  })

  it('"All sets" saves failureSets: all, and takes them all off again', () => {
    const onSave = vi.fn()
    const host = open({ lastToFailure: true }, onSave)
    tap(host, 'All sets')
    expect(pressed(host)).toEqual(['1', '2', '3', 'All sets'])
    save(host)
    expect(saved(onSave).failureSets).toBe('all')
    expect('lastToFailure' in saved(onSave)).toBe(false)
    const none = vi.fn()
    const again = open({ failureSets: 'all' }, none)
    tap(again, 'All sets')
    save(again)
    expect('failureSets' in saved(none)).toBe(false)
  })

  it('any mix of sets saves the ones picked, in order', () => {
    const onSave = vi.fn()
    const host = open({ lastToFailure: true }, onSave)
    tap(host, '1')
    save(host)
    expect(saved(onSave).failureSets).toEqual([1, 3])
    expect('lastToFailure' in saved(onSave)).toBe(false)
  })

  it('opens on a saved list, and an emptied list saves nothing', () => {
    const onSave = vi.fn()
    const host = open({ failureSets: [2] }, onSave)
    expect(pressed(host)).toEqual(['2'])
    tap(host, '2')
    save(host)
    expect('failureSets' in saved(onSave)).toBe(false)
    expect('lastToFailure' in saved(onSave)).toBe(false)
  })

  it('comes on with Greyskull, whose last set is an AMRAP, unless it was already decided', () => {
    const onSave = vi.fn()
    const host = open({}, onSave)
    act(() => rowNamed(host, 'Rule').click())
    const picker = render(useUI.getState().sheets.at(-1))
    act(() => [...picker.querySelectorAll('button.lrow')].find(el => el.querySelector('.lrow-t')?.textContent === 'Greyskull LP').click())
    expect(pressed(host)).toEqual(['3'])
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
    expect(chips(host)).toHaveLength(0)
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
