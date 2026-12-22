// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import RoutineGroups from './RoutineGroups.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true
let host, root
beforeEach(() => { localStorage.clear(); host = document.createElement('div'); document.body.append(host); root = createRoot(host) })
afterEach(() => { act(() => root.unmount()); host.remove() })

const R = (id, folder, over) => ({ id, name: id, ex: [], folder, ...over })
const list = [R('old', 'Archive'), R('a', 'Block 1'), R('b'), R('star', 'Block 1', { fav: true })]
const show = props => act(() => root.render(<RoutineGroups row={(r, folder) => <p key={r.id}>{r.name}{folder && ' in ' + folder}</p>} {...props} />))
const rows = () => [...host.querySelectorAll('p')].map(e => e.textContent)
const head = name => [...host.querySelectorAll('.plan-folder')].find(e => e.querySelector('.grow').textContent === name)
const type = v => act(() => {
  const input = host.querySelector('input')
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, v)
  input.dispatchEvent(new Event('input', { bubbles: true }))
})

describe('RoutineGroups (#2091)', () => {
  it('lists starred and loose first, then folders, the archive last and folded', () => {
    show({ routines: list })
    expect(rows()).toEqual(['star', 'b', 'a'])
    expect(host.querySelector('input')).toBeNull()
    act(() => head('Archive').click())
    expect(rows()).toEqual(['star', 'b', 'a', 'old'])
    // The archive folds again next time; an ordinary folder stays as it was left.
    act(() => head('Block 1').click())
    act(() => root.unmount()); root = createRoot(host)
    show({ routines: list })
    expect(rows()).toEqual(['star', 'b'])
  })
  it('opens a folder holding what is chosen, and keeps it open when that is unticked', () => {
    show({ routines: list, chosen: ['old'] })
    expect(rows()).toContain('old')
    show({ routines: list, chosen: [] })
    expect(rows()).toContain('old')
  })
  it('searches from six routines on, folded folders and routines listed elsewhere included (#2108)', () => {
    const more = [...list, R('five'), R('today')]
    show({ routines: more.slice(0, 5), searchIn: more })
    type('old')
    expect(rows()).toEqual(['old in Archive'])
    type('today')
    expect(rows()).toEqual(['today'])
    type('nope')
    expect(host.querySelector('[role="status"]').textContent).toBe('Nothing matches that. Try fewer words.')
    act(() => host.querySelector('.clear').click())
    expect(rows()).toEqual(['star', 'b', 'five', 'today', 'a'].filter(x => x !== 'today'))
  })
})
