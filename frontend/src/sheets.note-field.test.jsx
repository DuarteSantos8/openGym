// @vitest-environment happy-dom
// The note boxes in the workout sheets are NoteFields (the formatting bar). What must stay true after the swap:
// the history sheet's session note still saves on blur only (a bar press is not a leave), the set note keeps its
// 140 cap through the bar, and the exercise note's three boxes share one foot and one Save.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { workoutDetailSheet, setNoteSheet, exerciseNoteSheet } from './sheets.jsx'
import { EXDB } from './lib/exercises-data.js'

const clone = v => JSON.parse(JSON.stringify(v))
const mounted = []
const realMM = window.matchMedia
const phone = on => { window.matchMedia = () => ({ matches: on, addEventListener() {}, removeEventListener() {} }) }

function mountTopSheet() {
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const type = (el, value) => {
  Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
const fire = (el, name, init = {}) => act(() => { el.dispatchEvent(new Event(name, { bubbles: true, cancelable: true, ...init })) })
const click = el => act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })) })
const bar = (host, label) => host.querySelector(`[aria-label="${label}"]`)
const lift = EXDB.find(e => e.bp !== 'cardio' && e.eq === 'barbell').id

function install(extra = {}) {
  const S = clone(DEF)
  Object.assign(S, { unit: 'kg', routines: [], workouts: [], active: null }, extra)
  useStore.setState({ S, user: null })
}
const active = () => ({ id: 'a1', d: '2026-09-15', start: 1, name: 'Push', entries: [{ id: lift, sets: [{ w: 50, r: 5, done: true }] }] })

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  useUI.setState({ sheets: [], toasts: [] })
  document.body.innerHTML = ''
  phone(true)
})
afterEach(() => {
  act(() => { mounted.splice(0).forEach(root => root.unmount()) })
  window.matchMedia = realMM
})

describe('workout detail session note', () => {
  it('Bold in the bar does not save mid-edit; the next real blur saves once', () => {
    install({ workouts: [{ id: 'w1', d: '2026-09-15', start: 1, end: 2, name: 'Push', vol: 0, prs: [], routineIds: [], entries: [] }] })
    workoutDetailSheet(useStore.getState().S.workouts[0])
    const host = mountTopSheet()
    const ta = host.querySelector('textarea[data-tour="wd-note"]')
    act(() => ta.focus())
    act(() => { type(ta, 'hello') })
    ta.setSelectionRange(0, 5)
    // a finger on Bold: the bar takes the press, iOS blurs the box with no related target
    fire(bar(host, 'Bold'), 'pointerdown')
    act(() => ta.blur())
    expect(useStore.getState().S.workouts[0].note).toBeUndefined()
    fire(bar(host, 'Bold'), 'pointerup')
    click(bar(host, 'Bold'))
    expect(ta.value).toBe('**hello**')
    expect(useStore.getState().S.workouts[0].note).toBeUndefined()
    // typing on and leaving for real still saves
    act(() => ta.focus())
    act(() => { type(ta, '**hello** there') })
    act(() => ta.blur())
    expect(useStore.getState().S.workouts[0].note).toBe('**hello** there')
  })
})

describe('set note', () => {
  it('keeps the 140 cap through the bar', () => {
    install({ active: active() })
    setNoteSheet(0, 0)
    const host = mountTopSheet()
    const ta = host.querySelector('textarea')
    const text = 'x'.repeat(139)
    act(() => ta.focus())
    act(() => { type(ta, text) })
    ta.setSelectionRange(139, 139)
    click(bar(host, 'Bold'))
    expect(ta.value).toBe(text)
    expect(ta.maxLength).toBe(140)
  })
})

describe('exercise note sheet', () => {
  it('three boxes share one foot, and one Save saves all', () => {
    install({
      active: active(), equipProfiles: [{ id: 'g1', name: 'Home' }], activeEquipId: 'g1',
    })
    exerciseNoteSheet(0)
    const host = mountTopSheet()
    const boxes = [...host.querySelectorAll('textarea')]
    expect(boxes).toHaveLength(3)
    act(() => boxes[0].focus())
    act(() => { type(boxes[0], 'today') })
    expect(host.querySelectorAll('.note-foot')).toHaveLength(1)
    act(() => boxes[1].focus())
    act(() => { type(boxes[1], 'seat 4') })
    expect(host.querySelectorAll('.note-foot')).toHaveLength(1)
    expect(boxes[1].nextElementSibling.classList.contains('note-foot')).toBe(true)
    act(() => boxes[2].focus())
    act(() => { type(boxes[2], 'rack 2') })
    expect(boxes[2].nextElementSibling.classList.contains('note-foot')).toBe(true)
    // the sheet's own Save is marked so the foot's Save replaces it while the foot shows
    const own = [...host.querySelectorAll('button.note-sheet-save')]
    expect(own).toHaveLength(1)
    click(host.querySelector('.note-foot [aria-label="Save"]'))
    const S = useStore.getState().S
    expect(S.active.entries[0].note).toBe('today')
    expect(S.exNotes[lift]).toBe('seat 4')
    expect(Object.values(S.gymNotes || {}).map(n => n.text)).toEqual(['rack 2'])
  })
})
