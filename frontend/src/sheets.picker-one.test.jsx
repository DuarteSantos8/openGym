// @vitest-environment happy-dom
/* One exercise picker (1.4.9): the Exercises tab's chip row, your own exercise at the end or where a
   search found nothing, a Done button that counts while a routine is built, and what you know about an
   exercise in words instead of a second star. */
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { EXIDX } from './lib/exercises.ts'
import { exercisePicker, typedWorkoutSheet } from './sheets.jsx'
import { LadderEditor } from './components/Ladders.jsx'
import Tools from './views/Tools.jsx'
import { MemoryRouter } from 'react-router-dom'
import { lastDoneDays, plannedIn } from './lib/favourites.js'
import { todayISO } from './lib/format.ts'
import { _setLangState } from './lib/i18n-core.ts'
import es from './locales/es.js'

const mounted = []
function renderTop() {
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const S = () => useStore.getState().S
const type = (host, text) => act(() => {
  const input = host.querySelector('.search input')
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text)
  input.dispatchEvent(new Event('input', { bubbles: true }))
})
const rows = host => [...host.querySelectorAll('.list > .item:not(.ex-new)')]
const names = host => rows(host).map(r => r.querySelector('.tt').textContent)
const rowOf = (host, id) => rows(host).find(r => r.querySelector('.tt').textContent.toLowerCase() === EXIDX[id].n.toLowerCase())
const own = host => host.querySelector('.ex-new')
const doneBtn = host => host.querySelector('.picker-foot button')

// The routine editor's use of it: "+" adds at the defaults, the picker stays open.
const build = () => exercisePicker((ex, quick) => {
  if (quick) useStore.getState().update(s => { s.routines[0].ex.push({ id: ex.id, sets: 3, reps: 8 }) })
}, { into: { ids: s => s.routines[0].ex.map(e => e.id), name: s0name() } })
const s0name = () => S().routines[0].name

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  useUI.setState({ sheets: [], toastMsg: '' })
  useStore.setState({ S: { ...structuredClone(DEF), routines: [{ id: 'r', name: 'Push Day', ex: [{ id: '0025', sets: 3, reps: 8 }] }] }, user: null })
  document.body.innerHTML = ''
})
afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }) })

describe('building a routine', () => {
  it('counts every add on a fixed Done, says nothing over the list, and Done closes the picker', () => {
    build()
    const host = renderTop()
    // there from the start, so it never comes up under a thumb on its way to the next "+"
    expect(doneBtn(host).textContent).toBe('Done')
    const was = names(host)
    for (const i of [3, 6, 9]) act(() => rows(host)[i].querySelector('.chev').click())
    expect(S().routines[0].ex).toHaveLength(4)
    expect(doneBtn(host).textContent).toBe('Done · 3 added')
    expect(host.querySelector('[role=status].vh').textContent).toBe('Done · 3 added')
    expect(useUI.getState().toastMsg).toBe('')
    // nothing jumped to the top of the list meanwhile
    expect(names(host)).toEqual(was)
    expect(rows(host)[3].querySelector('.pick-here').textContent).toBe('In “Push Day”')
    act(() => doneBtn(host).click())
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(S().routines[0].ex).toHaveLength(4)   // closing loses nothing
  })

  it('keeps the count and what was added across a search, a filter and By muscle', async () => {
    build()
    const host = renderTop()
    act(() => rows(host)[2].querySelector('.chev').click())
    type(host, 'curl')
    act(() => rows(host)[0].querySelector('.chev').click())
    expect(doneBtn(host).textContent).toBe('Done · 2 added')
    act(() => [...host.querySelectorAll('button')].find(b => b.textContent === 'By muscle').click())
    expect(doneBtn(host).textContent).toBe('Done · 2 added')
    act(() => [...host.querySelectorAll('button')].find(b => b.textContent === 'All').click())
    expect(host.querySelector('.search input').value).toBe('curl')
    type(host, '')
    expect(doneBtn(host).textContent).toBe('Done · 2 added')
  }, 20000)   // the muscle view is its own chunk

  it('counts one and several in the words of the language', () => {
    _setLangState('es', es)
    try {
      build()
      const host = renderTop()
      act(() => rows(host)[3].querySelector('.chev').click())
      expect(doneBtn(host).textContent).toBe('Listo · 1 añadido')
      act(() => rows(host)[4].querySelector('.chev').click())
      expect(doneBtn(host).textContent).toBe('Listo · 2 añadidos')
    } finally { _setLangState('en') }
  })

  it('has no Done elsewhere: a swap or a single pick closes itself', () => {
    exercisePicker(vi.fn(), { like: '0025', title: 'Swap exercise' })
    const host = renderTop()
    act(() => rows(host)[0].querySelector('.chev').click())
    expect(doneBtn(host)).toBeNull()
  })
})

describe('your own exercise', () => {
  it('is not in the way of the list, and comes at the end of it', () => {
    exercisePicker(vi.fn())
    const host = renderTop()
    expect(own(host)).toBeNull()
    type(host, 'zercher squat')
    const list = [...host.querySelectorAll('.list')].at(-1)
    expect(rows(host).length).toBeGreaterThan(0)
    expect([...list.children].indexOf(own(host))).toBeGreaterThan(0)
    expect(own(host).querySelector('.tt').textContent).toBe('Create “zercher squat”')
  })

  it('takes the typed name over when nothing matches, and hands the new exercise on', () => {
    const onPick = vi.fn()
    exercisePicker(onPick)
    const host = renderTop()
    type(host, '  Qwzx Machine ')
    expect(rows(host).length === 0 || host.querySelector('.similar-label')).toBeTruthy()
    act(() => own(host).click())
    const form = renderTop()
    expect(form.querySelector('[data-tour="cx-name"]').value).toBe('Qwzx Machine')
    const chip = a => form.querySelector(`[data-tour="${a}"] .chip`)
    act(() => chip('cx-bp').click())
    act(() => chip('cx-eq').click())
    act(() => (form.querySelector('[data-tour="cx-save"]').closest('button') || form.querySelector('[data-tour="cx-save"] button')).click())
    expect(S().customEx.map(c => c.n)).toEqual(['Qwzx Machine'])
    expect(onPick).toHaveBeenCalledOnce()
    expect(onPick.mock.calls[0][0].n).toBe('Qwzx Machine')
  })

  it('a search inside Favourites that finds nothing says so, not that there are no favourites', () => {
    useStore.setState(s => ({ S: { ...s.S, favEx: ['0025'] } }))
    exercisePicker(vi.fn())
    const host = renderTop()
    act(() => [...host.querySelectorAll('.chip')].find(c => c.textContent.startsWith('Favourites')).click())
    expect(own(host)).toBeNull()
    type(host, 'qwzxq')
    expect(host.textContent).not.toContain('No favourites yet')
    expect(host.textContent).toContain('No matches.')
    expect(own(host)).not.toBeNull()
  })
})

describe('the chip row', () => {
  const chip = (host, text) => [...host.querySelectorAll('.lib-filters .chip')].find(c => c.textContent.startsWith(text))

  it('leads back to everything once the last favourite is gone', () => {
    useStore.setState(s => ({ S: { ...s.S, favEx: ['0025'] } }))
    exercisePicker(vi.fn())
    const host = renderTop()
    act(() => chip(host, 'Favourites').click())
    expect(rows(host)).toHaveLength(1)
    // unstarred on its details, over the open picker
    act(() => useStore.getState().update(s => { s.favEx = [] }))
    expect(host.textContent).toContain('No favourites yet')
    act(() => chip(host, 'Favourites').click())
    expect(rows(host).length).toBeGreaterThan(20)
    expect(chip(host, 'Favourites')).toBeUndefined()
  })

  it('does not claim there are no favourites when your gym hides them', () => {
    useStore.setState(s => ({ S: { ...s.S, favEx: ['0025'], equipFilterOn: true, activeEquipId: 'g', equipProfiles: [{ id: 'g', name: 'Home', eq: ['body weight'] }] } }))
    exercisePicker(vi.fn())
    const host = renderTop()
    act(() => chip(host, 'Favourites').click())
    expect(rows(host)).toHaveLength(0)
    expect(host.textContent).not.toContain('No favourites yet')
    expect(host.textContent).toContain('No matches.')
  })

  it('stays where it is on a body part while a filter is set', () => {
    exercisePicker(vi.fn())
    const host = renderTop()
    act(() => chip(host, 'Filters').click())
    const sheet = renderTop()
    act(() => [...sheet.querySelectorAll('.chip')].find(c => c.textContent === 'Dumbbell').click())
    // 100 px a chip in a strip of 300, scrolled to its end
    const strip = host.querySelector('.lib-filters')
    Object.defineProperty(strip, 'clientWidth', { value: 300 })
    strip.getBoundingClientRect = () => ({ left: 0, width: 300 })
    const chips = [...strip.children]
    chips.forEach((c, i) => { c.getBoundingClientRect = () => ({ left: i * 100 - strip.scrollLeft, width: 100 }) })
    const end = chips.length * 100 - 300
    strip.scrollLeft = end
    act(() => chips.at(-2).click())
    expect(chips.at(-2).getAttribute('aria-pressed')).toBe('true')
    expect(strip.scrollLeft).toBe(end)
  })
})

describe('what a row says about an exercise you know', () => {
  it('the day you last did it, else the routine it is in, else nothing; never a second star', () => {
    const d = new Date(todayISO() + 'T12:00:00'); d.setDate(d.getDate() - 3)
    const iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
    const done = id => ({ id, sets: [{ w: 40, r: 8, done: true }] })
    useStore.setState(s => ({ S: { ...s.S, workouts: [{ id: 'w1', d: '2020-01-01', entries: [done('0043')] }, { id: 'w2', d: iso, entries: [done('0043'), { id: '0027', sets: [{ w: 1, r: 1, done: false }] }] }] } }))
    exercisePicker(vi.fn())
    const host = renderTop()
    const said = id => rowOf(host, id).querySelector('.pick-used')?.textContent
    expect(said('0043')).toBe('Last: 3 days ago')
    expect(said('0025')).toBe('In “Push Day”')
    expect(said('0027')).toBeUndefined()
    expect(host.querySelector('.item .tag.acc')).toBeNull()
  })

  it('reads old and odd profiles without falling over', () => {
    expect(lastDoneDays({}).size).toBe(0)
    expect(lastDoneDays({ workouts: [{ d: '2026-01-02', entries: [{ id: 'a' }, null] }, { entries: [] }, null] }).size).toBe(0)
    expect(plannedIn({ routines: [{ name: 'A', ex: [{ id: 'x' }] }, { name: 'B', ex: [{ id: 'x' }] }, {}] }).get('x')).toBe('A')
  })
})

// The callers with a flow of their own and no test of it yet; swap, replace, backups, merge, import and
// Structural balance have theirs.
describe('the other ways in', () => {
  const show = node => { const host = document.createElement('div'); document.body.appendChild(host); const root = createRoot(host); mounted.push(root); act(() => root.render(node)); return host }
  const btn = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)

  it('a ladder takes several rungs from one opened picker', () => {
    const editor = show(<LadderEditor close={() => {}} />)
    act(() => btn(editor, 'Add a rung').click())
    const host = renderTop()
    expect(host.querySelector('h3').textContent).toBe('Add a rung')
    act(() => rows(host)[2].querySelector('.chev').click())
    act(() => rows(host)[4].querySelector('.chev').click())
    expect(editor.querySelectorAll('.ladder-edit-list > li')).toHaveLength(2)
    expect(useUI.getState().sheets).toHaveLength(1)
  })

  it('Tools takes one lift and closes the picker', () => {
    const tools = show(<MemoryRouter><Tools /></MemoryRouter>)
    act(() => btn(tools, 'Other').click())
    const host = renderTop()
    type(host, 'zercher squat')
    act(() => rows(host)[0].querySelector('.item-open').click())
    expect(useUI.getState().sheets).toHaveLength(0)
  })

  it('a typed workout takes one exercise for its line', async () => {
    typedWorkoutSheet()
    let sheet; await act(async () => { sheet = renderTop() })
    await vi.waitFor(async () => { await act(async () => {}); expect(sheet.querySelector('textarea')).toBeTruthy() }, { timeout: 15000 })   // its own chunk
    const area = sheet.querySelector('textarea')
    act(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, 'qwzx press 60x8'); area.dispatchEvent(new Event('input', { bubbles: true })) })
    await vi.waitFor(() => expect(sheet.querySelector('[data-typed-row] .lrow')).not.toBeNull())
    act(() => sheet.querySelector('[data-typed-row] .lrow').click())
    const host = renderTop()
    expect(host.querySelector('h3').textContent).toBe('qwzx press')
    type(host, 'zercher squat')
    act(() => rows(host)[0].querySelector('.chev').click())
    expect(useUI.getState().sheets).toHaveLength(1)
    expect(sheet.querySelector('[data-typed-row="ok"]').textContent.toLowerCase()).toContain('zercher')
  })
})
