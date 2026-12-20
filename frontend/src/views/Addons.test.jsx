// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { notePath } from '../lib/nav.js'
import { todayISO } from '../lib/format.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const mocks = vi.hoisted(() => ({ config: {}, result: null, calls: [], navs: [], S: null, user: null }))
vi.mock('../store/useStore.js', async () => {
  const React = await import('react')
  // A working store: update() runs the mutator on a copy and re-renders, like the real one.
  let listeners = new Set()
  const update = mut => { const S = structuredClone(mocks.S); mut(S); mocks.S = S; listeners.forEach(f => f()) }
  const useStore = selector => {
    const [, tick] = React.useReducer(x => x + 1, 0)
    React.useEffect(() => { listeners.add(tick); return () => listeners.delete(tick) }, [])
    return selector({ S: mocks.S, config: mocks.config, user: mocks.user, update })
  }
  return { useStore }
})
vi.mock('../store/useUI.js', () => ({ useUI: selector => selector({ toast: () => {} }) }))
vi.mock('../lib/api.js', () => ({
  api: vi.fn(async url => {
    mocks.calls.push(url)
    if (mocks.result instanceof Error) throw mocks.result
    return mocks.result
  })
}))
vi.mock('react-router-dom', () => ({ useNavigate: () => path => mocks.navs.push(path) }))
vi.mock('../components/Icon.jsx', () => ({ default: () => null }))
vi.mock('motion/react', async () => {
  const React = await import('react')
  return { motion: { header: ({ initial, animate, transition, ...rest }) => React.createElement('header', rest) },
    useReducedMotion: () => true }
})
import Addons from './Addons.jsx'

let host, root
beforeEach(() => {
  Object.assign(mocks, { config: {}, result: null, calls: [], navs: [], S: { workouts: [], unit: 'kg' }, user: { id: 'u1' } })
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })
const mount = async () => act(async () => { root.render(<Addons />) })
const type = (el, value) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})

describe('Add-on lab is opt-in and read-only', () => {
  it('does not enable third-party lookups without the server flag', async () => {
    await mount()
    expect(host.textContent).toContain('Nutrition lookup')
    expect(host.textContent).toContain('ADDON_NUTRITION=1')
    expect(host.querySelector('button[data-lookup]').disabled).toBe(true)
    expect(mocks.calls).toEqual([])
    expect(host.textContent).toContain('The file stays on your device.')
  })

  it('lookup is user-initiated and displays data without saving to workout state', async () => {
    mocks.config = { addons: { nutrition: true } }
    mocks.result = { food: { name: 'Test yogurt', barcode: '3017620422003',
      brand: 'Example', quantity: '100 g', grade: 'B', serving: '50 g',
      per100: { kcal: 0, proteinG: 5, carbohydrateG: 6, fatG: 1, sugarG: 2 },
      allergens: ['milk'], source: 'Open Food Facts' } }
    await mount()
    const input = host.querySelector('input[name=barcode]')
    expect(mocks.calls).toEqual([])
    type(input, '3017620422003')
    await act(async () => host.querySelector('button[data-lookup]').click())
    expect(mocks.calls).toEqual(['/api/addons/food?barcode=3017620422003'])
    expect(host.textContent).toContain('Test yogurt')
    expect(host.textContent).toContain('0 kcal')
  })

  it('a barcode with a wrong check digit is refused here, without a request', async () => {
    mocks.config = { addons: { nutrition: true } }
    await mount()
    type(host.querySelector('input[name=barcode]'), '3017620422004')
    await act(async () => host.querySelector('button[data-lookup]').click())
    expect(mocks.calls).toEqual([])
    expect(host.querySelector('.addon-error').textContent).toContain('Enter a valid barcode.')
  })

  it('a barcode that is not a barcode at all is refused here, without a request', async () => {
    mocks.config = { addons: { nutrition: true } }
    await mount()
    type(host.querySelector('input[name=barcode]'), '123')
    await act(async () => host.querySelector('button[data-lookup]').click())
    expect(mocks.calls).toEqual([])
    expect(host.querySelector('.addon-error').textContent).toContain('Enter a valid barcode.')
  })

  it('a refused barcode leaves a way to log the food by hand', async () => {
    mocks.config = { addons: { nutrition: true } }
    await mount()
    type(host.querySelector('input[name=barcode]'), '3017620422004')
    await act(async () => host.querySelector('button[data-lookup]').click())
    expect(host.querySelector('form.diary-form')).toBeNull()
    await act(async () => host.querySelector('button[data-manual-entry]').click())
    expect(host.querySelector('form.diary-form')).not.toBeNull()
    expect(host.querySelector('input[name=name]')).not.toBeNull()
  })

  it('the way to log by hand opens the form again after a food was logged', async () => {
    mocks.config = { addons: { nutrition: true } }
    await mount()
    type(host.querySelector('input[name=barcode]'), '3017620422004')
    await act(async () => host.querySelector('button[data-lookup]').click())
    await act(async () => host.querySelector('button[data-manual-entry]').click())
    type(host.querySelector('form.diary-form input[name=name]'), 'Greek yogurt')
    type(host.querySelector('form.diary-form input[name=kcal]'), '60')
    await act(async () => host.querySelector('form.diary-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    expect(host.querySelector('form.diary-form')).toBeNull()
    expect(mocks.S.nutritionEntries).toHaveLength(1)
    // Another barcode is refused: the same button opens the form again.
    await act(async () => host.querySelector('button[data-manual-entry]').click())
    expect(host.querySelector('form.diary-form')).not.toBeNull()
  })
})

describe('Add-on lab navigation and labelling', () => {
  it('includes the NutriTrace shortcut only alongside the configured card', async () => {
    mocks.config = { integrations: { providers: ['nutritrace'] } }
    await mount()
    const link = host.querySelector('button[aria-controls="nt-title"]')
    act(() => link.click())
    expect(document.activeElement).toBe(host.querySelector('#nt-title'))
    expect(mocks.calls).toEqual(['/api/integrations'])
  })
  it('moves focus to the requested tool without starting it or clearing an in-progress lookup', async () => {
    mocks.config = { addons: { nutrition: true } }
    await mount()
    const input = host.querySelector('input[name=barcode]')
    type(input, '3017620')
    const jumps = [...host.querySelectorAll('.iv-addons-jump button')]
    expect(jumps.map(el => el.getAttribute('aria-controls'))).toEqual([
      'addon-move-title', 'addon-anatomy-title', 'addon-trends-title', 'addon-activity-title',
      'diary-title', 'addon-food-title',
    ])
    for (const button of jumps) {
      const heading = document.getElementById(button.getAttribute('aria-controls'))
      expect(button.textContent).toBe(heading.textContent)
      act(() => button.click())
      expect(document.activeElement).toBe(heading)
    }
    expect(host.querySelector('input[name=barcode]')).toBe(input)
    expect(input.value).toBe('3017620')
    expect(host.querySelector('.addon-advanced').open).toBe(false)
    expect(mocks.calls).toEqual([])
    expect(mocks.navs).toEqual([])
  })

  it('opens exercises for the muscle chosen from the accessible map list', async () => {
    await mount()
    const quads = [...host.querySelectorAll('.addon-muscles button')].find(b => b.textContent.startsWith('Quads'))
    await act(async () => quads.click())
    const explore = [...host.querySelectorAll('button')].find(b => b.textContent === 'Exercises for Quads')
    expect(explore).toBeTruthy()
    await act(async () => explore.click())
    expect(mocks.navs).toEqual(['/muscles?m=quadriceps'])
  })

  it('uses the same page name as its Library and Settings entry points', async () => {
    await mount()
    expect(host.querySelector('h1').textContent).toBe('More ways to train')
    expect(host.querySelector('.addons-hero .addon-kicker')).toBeNull()
  })

  it('says what the nutrients are per, from the basis the server sends', async () => {
    mocks.config = { addons: { nutrition: true } }
    mocks.result = { food: { name: 'Cola', barcode: '5449000000996', per100: { kcal: 44, proteinG: 0, carbohydrateG: 10.9, fatG: 0, sugarG: 10.9 }, basis: '100ml', allergens: [] } }
    await mount()
    type(host.querySelector('input[name=barcode]'), '5449000000996')
    await act(async () => host.querySelector('button[data-lookup]').click())
    expect(host.querySelector('[data-basis]').textContent).toBe('Values per 100 mL, as the label states.')
  })

  it('the back button goes up to Settings → Integrations when nothing is behind it', async () => {
    await mount()
    await act(async () => host.querySelector('.addons-back').click())
    expect(mocks.navs).toEqual(['/settings/integrations'])
  })

  it('the back button previews Library when returning there', async () => {
    const initialState = history.state
    try {
      history.replaceState({ idx: 0 }, '')
      notePath('/library')
      history.replaceState({ idx: 1 }, '')
      await mount()
      const back = host.querySelector('.addons-back')
      expect(back.getAttribute('data-back')).toBe('/library')
      await act(async () => back.click())
      expect(mocks.navs).toEqual([-1])
    } finally {
      history.replaceState(initialState, '')
    }
  })
})

describe('a looked-up product goes into the diary', () => {
  const nutella = { name: 'Nutella', barcode: '3017620422003', brand: 'Ferrero', basis: '100g',
    per100: { kcal: 539, proteinG: 6.3, carbohydrateG: 57.5, fatG: 30.9, sugarG: 56.3 }, allergens: [] }
  it('logs the amount eaten, at the meal picked, as an entry of the canonical diary', async () => {
    mocks.config = { addons: { nutrition: true } }
    mocks.result = { food: nutella }
    await mount()
    type(host.querySelector('input[name=barcode]'), '3017620422003')
    await act(async () => host.querySelector('button[data-lookup]').click())
    type(host.querySelector('input[name=log-amount]'), '15')
    await act(async () => host.querySelector('button[data-log-lookup]').click())
    const entries = mocks.S.nutritionEntries || []
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ label: 'Nutella', amountG: 15, meal: 'snack',
      source: 'open-food-facts', externalId: '3017620422003', schemaVersion: 1 })
    expect(entries[0].energyKcal).toBe(80.85)
    expect(entries[0].proteinG).toBe(0.945)
    // The source is kept as it was answered, and the entry owns its copy of it.
    expect(entries[0].sourceSnapshot).toMatchObject({ source: 'open-food-facts', externalId: '3017620422003',
      label: 'Nutella', brand: 'Ferrero', per100: { basis: 'g', energyKcal: 539 } })
    expect(entries[0].contentFingerprint).toMatch(/^sha256:[a-f0-9]{64}$/)
    expect(host.querySelector('.diary').textContent).toContain('80.85 kcal')
    expect(host.textContent).toContain('Logged 15 g of Nutella to snacks.')
  })

  it('writes nothing to the old food diary', async () => {
    mocks.config = { addons: { nutrition: true } }
    mocks.result = { food: nutella }
    await mount()
    type(host.querySelector('input[name=barcode]'), '3017620422003')
    await act(async () => host.querySelector('button[data-lookup]').click())
    type(host.querySelector('input[name=log-amount]'), '15')
    await act(async () => host.querySelector('button[data-log-lookup]').click())
    expect(mocks.S.foodLog).toBeUndefined()
  })

  it('shows the rows of the old diary, and counts a day kept in both diaries in both', async () => {
    mocks.config = { addons: { nutrition: true } }
    mocks.S = { workouts: [], unit: 'kg', foodLog: {
      old: { d: todayISO(), meal: 'lunch', name: 'Legacy oats', amount: 100, basis: 'g',
        per100: { kcal: 100, proteinG: 5, carbohydrateG: 10, fatG: 1 }, src: { kind: 'manual' }, _ts: 1 } } }
    await mount()
    // The old row still shows.
    expect(host.querySelector('.diary').textContent).toContain('Legacy oats')
    expect(host.querySelector('.diary').textContent).toContain('100 kcal')
    // A day that also has an entry of the canonical diary counts both: the old row is food the
    // person ate, and nothing says it is the same food as the new entry.
    const entry = { id: '11111111-1111-4111-8111-111111111111', schemaVersion: 1, createdAt: '2026-11-13T09:00:00Z', createdBy: 'manual',
      source: 'manual', day: todayISO(), timeZone: 'UTC', meal: 'lunch', label: 'Oats', amountG: 100, energyKcal: 200, proteinG: 5 }
    mocks.S = { ...mocks.S, nutritionEntries: [entry] }
    await mount()
    const diary = host.querySelector('.diary').textContent
    expect(diary).toContain('Oats')
    expect(diary).toContain('Legacy oats')
    expect(diary).toContain('200 kcal')
    expect(diary).toContain('300 kcal')
  })
})

describe('the training-volume card counts volume the way the rest of the app does', () => {
  it('uses the logged sets (sessionVolume), not a cached total that went stale', async () => {
    const now = new Date()
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    // 3 x 100 kg = 300 kg from the sets; the cached `vol` (999) is from before an edit.
    mocks.S = { unit: 'kg', workouts: [{ id: 'w1', d: today, start: 1, vol: 999,
      entries: [{ id: '0025', sets: [{ w: 100, r: 3, done: true }] }] }] }
    await mount()
    const card = host.querySelector('.addon-trends')
    expect(card.textContent).toContain('300 kg of recorded training volume')
    expect(card.textContent).not.toContain('999')
  })
})

describe('after sign-out', () => {
  // Signing out clears the user but keeps the server config the signed-in session fetched, so the
  // signed-in-only add-ons must check the user, not the config alone (the API would answer 401).
  it('a guest gets neither the nutrition lookup nor the NutriTrace card, whatever config says', async () => {
    mocks.user = null
    mocks.config = { addons: { nutrition: true }, integrations: { providers: ['nutritrace'] } }
    await mount()
    expect(host.querySelector('button[data-lookup]').disabled).toBe(true)
    expect(host.querySelector('section[aria-labelledby=nt-title]')).toBe(null)
    expect(host.querySelector('button[aria-controls="nt-title"]')).toBeNull()
    expect(mocks.calls).toEqual([])
  })
})
