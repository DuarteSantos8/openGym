// @vitest-environment happy-dom
// Issue #521: the workout's "Add exercise" picker filters by type like the Exercise browser. Since
// 1.4.9 it has the browser's one chip row and its Filters sheet, with the same fallback: a type the muscle group narrows away is ignored for that view, not forgotten.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { EXDB } from './lib/exercises.ts'
import { exerciseNameText } from './lib/format.ts'
import { exercisePicker } from './sheets.jsx'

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

const chipByText = (host, text) =>
  [...host.querySelectorAll('.chips .chip')].find(b => b.textContent.trim() === text)
// The Filters sheet, over the picker as in the app: tap one of its chips, then Done.
function pickFilter(host, text) {
  act(() => host.querySelector('.lib-fbtn').click())
  const sheet = renderTop()
  expect(chipByText(sheet, text), text).toBeTruthy()
  act(() => chipByText(sheet, text).click())
  act(() => [...sheet.querySelectorAll('button')].find(b => b.textContent === 'Done').click())
}
const isOn = el => el.className.split(/\s+/).includes('on')
// Every row's add button carries the exercise's name, so it tells which exercises are listed.
const listed = host => [...host.querySelectorAll('.list .item button[aria-label]:not(.wd-thumb)')]
  .map(b => b.getAttribute('aria-label'))

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  useUI.setState({ sheets: [], toastMsg: '' })
  useStore.setState({ S: structuredClone(DEF), user: null })
  document.body.innerHTML = ''
})

afterEach(() => {
  act(() => { mounted.splice(0).forEach(root => root.unmount()) })
})

describe('exercise picker type filter', () => {
  it('has one chip row, Filters first, and type and equipment in its sheet', () => {
    exercisePicker(vi.fn())
    const host = renderTop()
    expect(host.querySelectorAll('.chips')).toHaveLength(1)
    expect(host.querySelector('.chips .chip').textContent.trim()).toBe('Filters')
    act(() => host.querySelector('.lib-fbtn').click())
    const sheet = renderTop()
    expect(isOn(chipByText(sheet, 'Any type'))).toBe(true)
    expect(isOn(chipByText(sheet, 'Any equipment'))).toBe(true)
    expect(chipByText(sheet, 'Stretching')).toBeTruthy()
  })

  it('narrows the list to the picked type', () => {
    exercisePicker(vi.fn())
    const host = renderTop()
    pickFilter(host, 'Stretching')
    expect(isOn(chipByText(host, 'Stretching'))).toBe(true)
    const names = listed(host)
    expect(names.length).toBeGreaterThan(0)
    const catOf = new Map(EXDB.map(e => [`Add “${exerciseNameText(e)}”`, e.cat]))
    expect(names.filter(n => catOf.get(n) !== 'stretching')).toEqual([])
  })

  it('keeps the type across a muscle group that has none of it, and picks it back up', () => {
    exercisePicker(vi.fn())
    const host = renderTop()
    pickFilter(host, 'Yoga')
    // Lower arms have no yoga: the row drops the choice for this view instead of listing nothing.
    act(() => chipByText(host, 'Lower arms').click())
    expect(chipByText(host, 'Yoga')).toBeFalsy()
    expect(listed(host).length).toBeGreaterThan(0)
    act(() => chipByText(host, 'Back').click())
    expect(isOn(chipByText(host, 'Yoga'))).toBe(true)
  })
})
