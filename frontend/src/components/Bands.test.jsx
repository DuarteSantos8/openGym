// @vitest-environment happy-dom
// Reddit band colours: the chips under a set pick and unpick bands, and with no bands yet the one
// chip opens the editor, where the usual five can be added in one tap.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { BandChips, bandsSheet } from './Bands.jsx'
import { BAND_COLORS, BAND_PALETTE, cleanBand, inBandPalette } from '../lib/bands.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let root, host
const mount = el => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); act(() => root.render(el)) }
afterEach(() => { act(() => root?.unmount()); host?.remove() })

describe('BandChips', () => {
  it('shows each band and reports the tapped one, picked ones pressed', () => {
    useStore.setState(s => ({ S: { ...s.S, bands: [{ id: 'r', name: 'Red', color: '#eb5757' }, { id: 'y', name: 'Yellow', color: '#f2c94c' }] } }))
    const taps = []
    mount(<BandChips value={['y']} onToggle={id => taps.push(id)} />)
    const chips = [...host.querySelectorAll('button.chip.band')]
    expect(chips.map(b => b.textContent)).toEqual(['Red', 'Yellow'])
    expect(chips.map(b => b.getAttribute('aria-pressed'))).toEqual(['false', 'true'])
    act(() => chips[0].click())
    expect(taps).toEqual(['r'])
  })

  it('without bands offers to add them, opening the editor', () => {
    useStore.setState(s => ({ S: { ...s.S, bands: [] } }))
    const opened = []
    const was = useUI.getState().openSheet
    useUI.setState({ openSheet: fn => opened.push(fn) })
    try {
      mount(<BandChips value={[]} onToggle={() => {}} />)
      const add = host.querySelector('button.chip.add')
      expect(add.textContent).toMatch(/Add your bands/)
      act(() => add.click())
      expect(opened).toHaveLength(1)
    } finally { useUI.setState({ openSheet: was }) }
  })
})

// Night QA 146: every keystroke saved a trimmed name, so "Extra Heavy" came out "ExtraHeavy" and
// an emptied name snapped back to the old one.
describe('the band editor', () => {
  const type = (input, value) => act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  it('keeps the spaces you type, and an emptied name is yours to retype', () => {
    useStore.setState(s => ({ S: { ...s.S, bands: [{ id: 'r', name: 'Red', color: '#eb5757' }] } }))
    let sheet = null
    const was = useUI.getState().openSheet
    useUI.setState({ openSheet: fn => { sheet = fn } })
    try {
      bandsSheet()
      mount(sheet(() => {}))
      act(() => host.querySelector('.bandrow-main').click())
      const [name, level] = host.querySelectorAll('.bandedit input')
      type(name, 'Extra ')
      expect(name.value).toBe('Extra ')
      type(name, 'Extra Heavy')
      type(level, 'Level 3')
      expect(useStore.getState().S.bands[0]).toMatchObject({ name: 'Extra Heavy', level: 'Level 3' })
      type(name, '')
      expect(name.value).toBe('')
      type(name, 'Mini')
      expect(useStore.getState().S.bands[0].name).toBe('Mini')
    } finally { useUI.setState({ openSheet: was }) }
  })
})

// .cognative on Discord: three greens on one rack could not be told apart. The editor offers each
// hue light, middle and dark, and any colour at all through the system picker; band.color stays
// the #rrggbb it always was.
describe('band colours', () => {
  const openEditor = bands => {
    useStore.setState(s => ({ S: { ...s.S, bands } }))
    let sheet = null
    const was = useUI.getState().openSheet
    useUI.setState({ openSheet: fn => { sheet = fn } })
    bandsSheet()
    useUI.setState({ openSheet: was })
    mount(sheet(() => {}))
    act(() => host.querySelector('.bandrow-main').click())
  }
  it('offers light, middle and dark of every hue, the old eight among them', () => {
    expect(BAND_PALETTE).toHaveLength(3)
    expect(new Set(BAND_PALETTE.map(r => r.length)).size).toBe(1)
    const all = BAND_PALETTE.flat()
    expect(new Set(all).size).toBe(all.length)
    for (const c of BAND_COLORS) expect(all).toContain(c)
    for (const c of all) expect(c).toMatch(/^#[0-9a-f]{6}$/)
    // three greens a person can tell apart
    expect(BAND_PALETTE.map(r => r[7])).toEqual(['#a8e6b8', '#27ae60', '#145c32'])
  })
  it('picks a swatch and a colour from the picker, stored as a hex', () => {
    openEditor([{ id: 'g', name: 'Green', color: '#27ae60' }])
    const sw = [...host.querySelectorAll('.bandswatches [role=radio]')]
    expect(sw).toHaveLength(BAND_PALETTE.flat().length)
    // Each swatch is named for a screen reader, not read out as its hex code (QA 1.4.7).
    expect(host.querySelector('.bandswatches [aria-checked=true]').getAttribute('aria-label')).toBe('Green')
    act(() => sw.find(b => b.getAttribute('aria-label') === 'Dark Green').click())
    expect(useStore.getState().S.bands[0].color).toBe('#145c32')
    const input = host.querySelector('input[type=color]')
    expect(input.closest('.bandcustom').classList.contains('on')).toBe(false)
    act(() => {
      input.value = '#7FFF00'
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(useStore.getState().S.bands[0].color).toBe('#7fff00')
    expect(host.querySelector('.bandswatches [aria-checked=true]')).toBeNull()
    expect(host.querySelector('.bandcustom').classList.contains('on')).toBe(true)
  })
  it('keeps any hex a band was saved with, as an older app does', () => {
    expect(cleanBand({ id: 'x', name: 'Lime', color: '#7FFF00' }).color).toBe('#7fff00')
    expect(inBandPalette('#7fff00')).toBe(false)
    expect(inBandPalette('#A82828')).toBe(true)
  })
})

// A band's resistance as a range, low and high (one value is both), kept in S.bandRanges with the
// band's kg as the midpoint.
describe('the band editor\'s range', () => {
  const type = (input, value) => act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const open = S => {
    useStore.setState(s => ({ S: { ...s.S, bandRanges: undefined, ...S } }))
    let sheet = null
    const was = useUI.getState().openSheet
    useUI.setState({ openSheet: fn => { sheet = fn } })
    bandsSheet()
    useUI.setState({ openSheet: was })
    mount(sheet(() => {}))
    act(() => host.querySelector('.bandrow-main').click())
  }
  const field = label => host.querySelector(`.bandedit input[aria-label^="${label}"]`)
  const state = () => useStore.getState().S
  // One key at a time, as a person types.
  const keys = (input, text) => {
    act(() => input.focus())
    for (let i = 1; i <= text.length; i++) type(input, text.slice(0, i))
  }
  const leave = input => act(() => input.blur())
  const removeBand = () => act(() => [...host.querySelectorAll('.bandedit button')].find(b => /Remove/.test(b.textContent)).click())

  it('a low and a high in lb store kg, with the band\'s kg the midpoint', () => {
    open({ unit: 'lb', bands: [{ id: 'w', name: 'White', color: '#ffffff' }] })
    keys(field('Low'), '20')
    leave(field('Low'))
    expect(state().bandRanges).toBeUndefined()
    expect(state().bands[0].kg).toBe(9.07)
    keys(field('High'), '40')
    leave(field('High'))
    // The low was a single value, kept as the band's kg to a hundredth like any resistance.
    expect(state().bandRanges.w).toEqual({ lo: 9.07, hi: 18.144, mid: 13.607 })
    expect(state().bands[0].kg).toBe(13.61)
    expect(host.querySelector('.bandrow-main').textContent).toContain('20–40 lb')
  })

  it('a band with one resistance shows it as the low, the high empty with the low as its hint', () => {
    open({ unit: 'kg', bands: [{ id: 'r', name: 'Red', color: '#eb5757', kg: 10 }] })
    expect(field('Low').value).toBe('10')
    expect(field('High').value).toBe('')
    expect(field('High').getAttribute('placeholder')).toBe('10')
    expect(host.querySelector('.bandrow-main').textContent).toContain('10 kg')
  })

  it('a single value is written as before, the band\'s kg alone, once the field is left', () => {
    open({ unit: 'kg', bands: [{ id: 'r', name: 'Red', color: '#eb5757' }] })
    keys(field('Low'), '12')
    expect('kg' in state().bands[0]).toBe(false)
    leave(field('Low'))
    expect(state().bands[0].kg).toBe(12)
    expect(state().bandRanges).toBeUndefined()
  })

  it('clearing it takes the band\'s kg away and keeps an entry\'s other keys', () => {
    open({ unit: 'kg', bands: [{ id: 'r', name: 'Red', color: '#eb5757', kg: 10 }], bandRanges: { r: { later: 'kept' } } })
    act(() => field('Low').focus())
    type(field('Low'), '')
    leave(field('Low'))
    expect(state().bandRanges.r).toEqual({ later: 'kept' })
    expect('kg' in state().bands[0]).toBe(false)
  })

  it('a high that starts with the low\'s digits can be typed: 20 then 2-0-0 is 20–200', () => {
    open({ unit: 'lb', bands: [{ id: 'w', name: 'White', color: '#ffffff' }] })
    keys(field('Low'), '20')
    leave(field('Low'))
    keys(field('High'), '200')
    expect(field('High').value).toBe('200')
    leave(field('High'))
    expect(state().bandRanges.w).toEqual({ lo: 9.07, hi: 90.718, mid: 49.894 })
  })

  it('clearing the low of 100–200 to type 90 gives 90–200', () => {
    open({ unit: 'lb', bands: [{ id: 'k', name: 'Black', color: '#333333', kg: 68.04 }], bandRanges: { k: { lo: 45.359, hi: 90.718, mid: 68.039 } } })
    act(() => field('Low').focus())
    type(field('Low'), '')
    expect(field('High').value).toBe('200')
    type(field('Low'), '9')
    type(field('Low'), '90')
    leave(field('Low'))
    expect(state().bandRanges.k).toMatchObject({ lo: 40.823, hi: 90.718 })
    expect(host.querySelector('.bandrow-main').textContent).toContain('90–200 lb')
  })

  it('a bound not typed in keeps its stored kg, not the tenth the field shows', () => {
    open({ unit: 'kg', bands: [{ id: 'w', name: 'White', color: '#ffffff', kg: 13.61 }], bandRanges: { w: { lo: 9.072, hi: 18.144, mid: 13.608 } } })
    expect(field('High').value).toBe('18.1')
    keys(field('Low'), '8')
    leave(field('Low'))
    expect(state().bandRanges.w).toEqual({ lo: 8, hi: 18.144, mid: 13.072 })
  })

  it('closing the editor or hiding the page saves what was typed', () => {
    open({ unit: 'kg', bands: [{ id: 'r', name: 'Red', color: '#eb5757' }] })
    keys(field('Low'), '12')
    keys(field('High'), '20')
    const was = Object.getOwnPropertyDescriptor(document, 'visibilityState')
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    try {
      act(() => { document.dispatchEvent(new Event('visibilitychange')) })
      expect(state().bandRanges.r).toEqual({ lo: 12, hi: 20, mid: 16 })
    } finally {
      if (was) Object.defineProperty(document, 'visibilityState', was); else delete document.visibilityState
    }
    keys(field('Low'), '14')
    act(() => host.querySelector('.bandrow-main').click())
    expect(state().bandRanges.r).toEqual({ lo: 14, hi: 20, mid: 17 })
  })

  it('hiding the page hands the saved range to the store\'s flush, which ran before it', () => {
    open({ unit: 'kg', bands: [{ id: 'r', name: 'Red', color: '#eb5757' }] })
    // The store flushes on the same events, registered first, so it has already run by the time
    // the fields save: the range has to go out with a flush of its own.
    const seen = []
    const flush = vi.spyOn(useStore.getState(), 'flush').mockImplementation(() => { seen.push(state().bandRanges?.r) })
    const was = Object.getOwnPropertyDescriptor(document, 'visibilityState')
    try {
      keys(field('Low'), '12')
      keys(field('High'), '20')
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
      act(() => { document.dispatchEvent(new Event('visibilitychange')) })
      expect(seen).toEqual([{ lo: 12, hi: 20, mid: 16 }])
      if (was) Object.defineProperty(document, 'visibilityState', was); else delete document.visibilityState
      keys(field('High'), '24')
      act(() => { window.dispatchEvent(new Event('pagehide')) })
      keys(field('High'), '30')
      // Capacitor's own "going to the background" on the phones.
      act(() => { document.dispatchEvent(new Event('pause')) })
      expect(seen).toEqual([{ lo: 12, hi: 20, mid: 16 }, { lo: 12, hi: 24, mid: 18 }, { lo: 12, hi: 30, mid: 21 }])
      // Nothing typed since: no save, no flush of its own.
      act(() => { window.dispatchEvent(new Event('pagehide')) })
      expect(seen).toHaveLength(3)
    } finally {
      if (was) Object.defineProperty(document, 'visibilityState', was); else delete document.visibilityState
      flush.mockRestore()
    }
  })

  it('a value typed in kg stays kg when a sync switches the profile to lb before it is saved', () => {
    open({ unit: 'kg', bands: [{ id: 'r', name: 'Red', color: '#eb5757' }] })
    keys(field('Low'), '20')
    act(() => useStore.setState(s => ({ S: { ...s.S, unit: 'lb' } })))
    // The draft keeps the unit it was typed in, and says so.
    expect(field('Low').value).toBe('20')
    expect(field('Low').getAttribute('aria-label')).toBe('Low (kg)')
    leave(field('Low'))
    expect(state().bands[0].kg).toBe(20)
    expect(field('Low').value).toBe('44.1')
    expect(field('Low').getAttribute('aria-label')).toBe('Low (lb)')
  })

  it('a range an older app changed since shows its resistance with a note', () => {
    open({ unit: 'kg', bands: [{ id: 'r', name: 'Red', color: '#eb5757', kg: 14 }], bandRanges: { r: { lo: 9, hi: 11, mid: 10 } } })
    expect(field('Low').value).toBe('14')
    expect(host.querySelector('.bandedit').textContent).toContain('Changed on another device: check the range')
    keys(field('High'), '18')
    leave(field('High'))
    expect(state().bandRanges.r).toEqual({ lo: 14, hi: 18, mid: 16 })
    expect(host.querySelector('.bandedit').textContent).not.toContain('Changed on another device')
  })

  it('removing a band takes its entry with it, also while its range is being typed', () => {
    open({ unit: 'kg', bands: [{ id: 'r', name: 'Red', color: '#eb5757', kg: 10 }, { id: 'y', name: 'Yellow', color: '#f2c94c' }], bandRanges: { r: { lo: 9, hi: 11, mid: 10 }, y: { later: 'kept' } } })
    keys(field('Low'), '12')
    removeBand()
    expect(state().bands.map(b => b.id)).toEqual(['y'])
    expect(state().bandRanges).toEqual({ y: { later: 'kept' } })
  })
})

describe('BandChips and band ranges', () => {
  const bands = [{ id: 'r', name: 'Red', color: '#eb5757', kg: 15 }, { id: 'y', name: 'Yellow', color: '#f2c94c', kg: 5 }]
  it('shows the picked bands\' range once one of them has a range', () => {
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg', bands, bandRanges: { r: { lo: 10, hi: 20, mid: 15 } } } }))
    mount(<BandChips value={['r', 'y']} onToggle={() => {}} />)
    expect(host.querySelector('.band-range').textContent).toBe('15–25 kg')
  })
  it('shows nothing new for bands with one resistance each', () => {
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg', bands, bandRanges: undefined } }))
    mount(<BandChips value={['r', 'y']} onToggle={() => {}} />)
    expect(host.querySelector('.band-range')).toBeNull()
  })
})
