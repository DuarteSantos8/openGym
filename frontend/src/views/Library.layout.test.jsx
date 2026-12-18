// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Routes, Route, useSearchParams } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Library from './Library.jsx'
import { exerciseDetailSheet, addToRoutineSheet, customExSheet } from '../sheets.jsx'
import { capWords } from '../lib/format.js'
import { useUI } from '../store/useUI.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const mocks = vi.hoisted(() => {
  const state = { S: null }
  state.snapshot = () => ({ S: state.S, user: state.user, config: state.config, update: mut => { const next = structuredClone(state.S); mut(next); state.S = next } })
  return state
})
vi.mock('../store/useStore.js', () => {
  const useStore = selector => selector ? selector(mocks.snapshot()) : mocks.snapshot()
  useStore.getState = mocks.snapshot
  return { useStore }
})
vi.mock('../sheets.jsx', () => ({ exerciseDetailSheet: vi.fn(), addToRoutineSheet: vi.fn(), customExSheet: vi.fn() }))

const mounted = []
function render(node = <MemoryRouter initialEntries={['/library']}>
  <Routes>
    <Route path="/library" element={<Library />} />
    <Route path="/muscles" element={<MuscleDestination />} />
    <Route path="/community" element={<h1>Community route</h1>} />
    <Route path="/addons" element={<h1>Addons route</h1>} />
  </Routes>
</MemoryRouter>) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(node))
  return host
}
const rows = host => [...host.querySelectorAll('.iv-lib-row')]
const primary = host => host.querySelector('.iv-lib-primary .btn.primary')
const select = row => row.querySelector('.iv-lib-select')
const shortcuts = host => host.querySelector('nav[aria-label="Library"]')
function MuscleDestination() {
  const [params] = useSearchParams()
  return <h1>{params.get('view') === '3d' ? '3D muscle map' : 'Muscle explorer route'}</h1>
}
const controls = host => [...(shortcuts(host)?.querySelectorAll('a, button') ?? [])]
const labels = host => controls(host).map(el => el.textContent)
function enableCommunity() {
  mocks.user = { id: 'u' }
  mocks.config = { shared: { types: ['exercises'] } }
}
beforeEach(() => {
  mocks.S = { unit: 'kg', lang: 'en', routines: [], workouts: [], customEx: [], exWeights: {}, equipProfiles: [], activeEquipId: null, equipFilterOn: false }
  mocks.user = null
  mocks.config = null
  useUI.setState({ sheets: [] })
  document.body.innerHTML = ''
  vi.clearAllMocks()
})
afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }) })

describe('approved Library layout', () => {
  it('lifts exact catalogue filters from the rack, keeping focus, the demo and any picks', () => {
    const host = render()
    const rack = host.querySelector('.iv-rack[role="group"][aria-label="Equipment"]')
    expect(rack).toBeTruthy()
    const labels = ['dumbbell', 'barbell', 'cable', 'kettlebell', 'body weight', 'leverage machine']
    const slots = [...rack.querySelectorAll('button')]
    expect(slots.map(el => el.textContent)).toEqual(labels)
    act(() => select(rows(host)[0]).click())
    slots.forEach((slot, i) => {
      slot.focus()
      act(() => slot.click())
      expect(document.activeElement).toBe(slot)
      expect(slot.getAttribute('aria-pressed')).toBe('true')
      expect(rack.querySelectorAll('[aria-pressed="true"]')).toHaveLength(1)
      expect(primary(host)).toBeTruthy()
      expect(rows(host).length).toBeGreaterThan(0)
      expect(rows(host).every(row => row.querySelector('.ss').textContent.endsWith(labels[i]))).toBe(true)
      act(() => rows(host)[0].querySelector('.item-open').click())
      expect(exerciseDetailSheet.mock.calls.at(-1)[0].eq).toBe(labels[i])
    })
    act(() => slots.at(-1).click())
    expect(rack.querySelector('[aria-pressed="true"]')).toBeNull()
    expect(host.querySelector('.lib-fn')).toBeNull()
  })

  it('offers only objects left by the gym profile and search, retaining the full filter sheet', () => {
    Object.assign(mocks.S, {
      activeEquipId: 'home', equipFilterOn: true,
      equipProfiles: [{ id: 'home', name: 'Home', equipment: ['kettlebell'] }],
    })
    const host = render(<MemoryRouter><Library searchRequest={{ query: 'kettlebell' }} /></MemoryRouter>)
    expect([...host.querySelectorAll('.iv-rack button')].map(el => el.textContent)).toEqual(['kettlebell'])
    expect(host.querySelector('.lib-fbtn').getAttribute('aria-haspopup')).toBe('dialog')
  })

  it('reveals an offscreen object to the left in a right-to-left rack without moving the page', () => {
    const host = render()
    const rack = host.querySelector('.iv-rack')
    const last = rack.querySelector('button:last-child')
    rack.dir = 'rtl'
    rack.getBoundingClientRect = () => ({ left: 16, right: 304, width: 288 })
    last.getBoundingClientRect = () => ({ left: -180, right: -60, width: 120 })
    rack.scrollBy = vi.fn()
    act(() => last.click())
    expect(rack.scrollBy).toHaveBeenCalledWith({ left: -196 })
  })

  it('stars the named exercise in place without opening details, moving focus or picking it', () => {
    const page = () => <MemoryRouter><Library /></MemoryRouter>
    const host = render(page())
    const row = rows(host)[3]
    const star = row.querySelector('.iv-lib-star')
    expect(star).toBeTruthy()
    expect(star.getAttribute('aria-label')).toBe(capWords(row.querySelector('.tt').textContent) + ': Add to favourites')
    expect(star.getAttribute('aria-pressed')).toBe('false')
    star.focus()
    act(() => star.click())
    expect(mocks.S.favEx).toHaveLength(1)
    expect(star.getAttribute('aria-pressed')).toBe('true')
    expect(rows(host)[3]).toBe(row)
    expect(document.activeElement).toBe(star)
    expect(exerciseDetailSheet).not.toHaveBeenCalled()
    expect(primary(host)).toBeNull()
    act(() => star.click())
    act(() => mounted.at(-1).render(page()))
    expect(mocks.S.favEx).toEqual([])
    expect(star.getAttribute('aria-pressed')).toBe('false')
  })

  it('continues a directory query and keeps selected exercises when another query arrives', () => {
    const page = searchRequest => <MemoryRouter><Library searchRequest={searchRequest} /></MemoryRouter>
    const host = render(page({ query: 'bench press' }))
    const input = host.querySelector('#iv-library-search')
    expect(input.value).toBe('bench press')
    const selected = rows(host)[0].querySelector('.tt').textContent
    expect(selected).toMatch(/bench.*press/i)
    act(() => select(rows(host)[0]).click())
    act(() => mounted.at(-1).render(page({ query: '  cable row  ' })))
    expect(input.value).toBe('cable row')
    expect(primary(host)).not.toBeNull()
    act(() => primary(host).click())
    expect(addToRoutineSheet).toHaveBeenCalledTimes(1)
    expect(addToRoutineSheet.mock.calls[0][0].n).toBe(selected)
  })

  it('does not replay the initial directory query over an edit made before passive effects', () => {
    function EditImmediately() {
      React.useLayoutEffect(() => {
        const field = document.querySelector('#iv-library-search')
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        set.call(field, 'cable row')
        field.dispatchEvent(new Event('input', { bubbles: true }))
      }, [])
      return <Library searchRequest={{ id: 'quick', query: 'bench press' }} />
    }
    const host = render(<MemoryRouter><EditImmediately /></MemoryRouter>)
    expect(host.querySelector('#iv-library-search').value).toBe('cable row')
  })

  it('preserves edited search text when the same handoff is restored, but accepts a new handoff of the same query', () => {
    const page = searchRequest => <MemoryRouter><Library searchRequest={searchRequest} /></MemoryRouter>
    const original = { id: 'request-1', query: 'bench press' }
    const host = render(page(original))
    const input = host.querySelector('#iv-library-search')
    expect(input.value).toBe('bench press')
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    act(() => { set.call(input, 'cable row'); input.dispatchEvent(new Event('input', { bubbles: true })) })
    expect(input.value).toBe('cable row')
    // Sheet history may temporarily omit state and then restore a structured clone of it.
    act(() => mounted.at(-1).render(page(undefined)))
    act(() => mounted.at(-1).render(page({ ...original })))
    expect(input.value).toBe('cable row')
    act(() => mounted.at(-1).render(page({ ...original, id: 'request-2' })))
    expect(input.value).toBe('bench press')
  })

  it('ignores malformed directory queries without disturbing the normal search field', () => {
    const host = render(<MemoryRouter><Library searchRequest={{ query: { unexpected: true } }} /></MemoryRouter>)
    expect(host.querySelector('#iv-library-search').value).toBe('')
    expect(rows(host).length).toBeGreaterThan(0)
  })

  it('has a labelled search, one main action, and no icon-only row Add buttons', () => {
    const host = render()
    expect(host.querySelector('h1').textContent).toBe('Library')
    expect(host.querySelector('label[for="iv-library-search"]').textContent).toBe('Search')
    expect(host.querySelectorAll('.lib-add')).toHaveLength(0)
    // nothing is picked until the user picks, so no Add action is armed yet
    expect(rows(host).every(r => select(r).getAttribute('aria-pressed') === 'false')).toBe(true)
    expect(host.querySelector('.iv-lib-primary')).toBeNull()
    expect(select(rows(host)[0]).textContent).toContain('Select')
    act(() => select(rows(host)[0]).click())
    expect(host.querySelectorAll('.iv-lib-primary .btn.primary')).toHaveLength(1)
    expect(primary(host).textContent).toBe('Add to my plan')
  })

  it('adds several picked exercises together, keeps picks across a search, and clears them', () => {
    const host = render()
    const [a, b] = rows(host).slice(0, 2).map(r => r.querySelector('.tt').textContent)
    act(() => select(rows(host)[0]).click())
    act(() => select(rows(host)[1]).click())
    expect(primary(host).querySelector('.iv-lib-count').textContent).toBe('2')
    // a pick hidden by a search stays picked
    const input = host.querySelector('#iv-library-search')
    act(() => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(input, 'zzzz-no-match'); input.dispatchEvent(new Event('input', { bubbles: true })) })
    expect(primary(host)).not.toBeNull()
    act(() => primary(host).click())
    expect(addToRoutineSheet).toHaveBeenCalledTimes(1)
    expect(addToRoutineSheet.mock.calls[0][0].map(e => e.n)).toEqual([a, b])
    expect(host.querySelector('.iv-lib-primary')).toBeNull()
    act(() => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(input, ''); input.dispatchEvent(new Event('input', { bubbles: true })) })
    act(() => select(rows(host)[0]).click())
    act(() => host.querySelector('.iv-lib-unpick').click())
    expect(host.querySelector('.iv-lib-primary')).toBeNull()
  })

  it('opens on what you train, not the catalogue’s alphabetical start', () => {
    mocks.S.routines = [{ id: 'r', name: 'R', ex: [{ id: '0025' }] }]
    const host = render()
    expect(rows(host)[0].querySelector('.item-open').textContent).toMatch(/bench press/i)
  })

  it('adds the exercise chosen with the visible Select control through the existing flow', () => {
    const host = render(), second = rows(host)[1]
    const name = second.querySelector('.tt').textContent
    act(() => select(second).click())
    expect(select(rows(host)[1]).getAttribute('aria-pressed')).toBe('true')
    expect(primary(host).getAttribute('aria-label')).toBe(`Add “${capWords(name)}” to my plan`)
    act(() => primary(host).click())
    expect(addToRoutineSheet).toHaveBeenCalledTimes(1)
    expect(addToRoutineSheet.mock.calls[0][0].n).toBe(name)
  })

  it('keeps exercise details and custom creation on their existing actions', () => {
    const host = render(), first = rows(host)[0]
    const name = first.querySelector('.tt').textContent
    act(() => first.querySelector('.item-open').click())
    expect(exerciseDetailSheet.mock.calls[0][0].n).toBe(name)
    act(() => host.querySelector('.ex-new').click())
    expect(customExSheet).toHaveBeenCalled()
  })

  it('keeps the labelled list/card preference directly reachable', () => {
    const host = render()
    const view = host.querySelector('.ex-view-btn.with-label')
    expect(view.closest('details:not([open])')).toBeNull()
    expect(view.textContent).toBe('Cards')
    expect(view.getAttribute('aria-label')).toBe('Cards')
    act(() => view.click())
    expect(mocks.S.exerciseView).toBe('cards')
  })

  it('can open the 3D explorer directly without changing the normal By muscle destination', () => {
    const host = render()
    const map = [...host.querySelectorAll('button')].find(b => b.textContent === '3D muscle map')
    expect(map).toBeTruthy()
    act(() => map.click())
    expect(host.querySelector('h1').textContent).toBe('3D muscle map')
  })

  it('shows all four shortcuts without expanding a disclosure', () => {
    enableCommunity()
    const host = render()
    expect(labels(host)).toEqual(['By muscle', 'Ladders', 'Community', 'More ways to train'])
    expect(shortcuts(host).closest('details')).toBeNull()
  })

  it.each(['module is off', 'guest', 'server has no shared catalogue'])('leaves Community out when %s', gate => {
    enableCommunity()
    if (gate === 'module is off') mocks.S.modules = { community: false }
    if (gate === 'guest') mocks.user = null
    if (gate === 'server has no shared catalogue') mocks.config = null
    expect(labels(render())).toEqual(['By muscle', 'Ladders', 'More ways to train'])
  })

  it.each([
    ['By muscle', '/muscles', 'Muscle explorer route'],
    ['Community', '/community', 'Community route'],
    ['More ways to train', '/addons', 'Addons route'],
  ])('navigates from %s to %s', (label, path, heading) => {
    enableCommunity()
    const host = render()
    const button = controls(host).find(el => el.textContent === label)
    expect(button).toBeDefined()
    act(() => button.click())
    expect(host.querySelector('h1').textContent).toBe(heading)
  })

  it('opens the existing Skill ladders sheet from the Ladders shortcut', () => {
    const host = render()
    const button = controls(host).find(el => el.textContent === 'Ladders')
    expect(button?.getAttribute('aria-haspopup')).toBe('dialog')
    act(() => button.click())
    const sheet = useUI.getState().sheets.at(-1)
    expect(render(sheet.render(() => {})).querySelector('h3').textContent).toBe('Skill ladders')
  })

  it('a Select tap again unpicks, and the Add bar goes with the last pick', () => {
    const host = render()
    act(() => select(rows(host)[0]).click())
    act(() => select(rows(host)[0]).click())
    expect(select(rows(host)[0]).getAttribute('aria-pressed')).toBe('false')
    expect(host.querySelector('.iv-lib-primary')).toBeNull()
  })
})
