// @vitest-environment happy-dom
// A date can hold several routines (Discord 2026-12-06: picking a second one unticked the first).
// The day sheet toggles each row like the weekday sheet (DayAssign): S.dayPlan[iso] keeps the
// first pick, the one string older apps read, and S.dayPlanIds[iso] the whole list, only when
// there are two or more (lib/day-pick.ts).
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { dayOverrideSheet } from './sheets.jsx'
import { todayISO, isoOf, fmtDate } from './lib/format.ts'

const routines = [
  { id: 'a', name: 'Push', emoji: null, ex: [{ id: '0025' }] },
  { id: 'b', name: 'Pull', emoji: null, ex: [{ id: '0025' }] },
  { id: 'c', name: 'Core', emoji: null, ex: [{ id: '0025' }] },
]
const daysFromToday = n => { const d = new Date(todayISO() + 'T12:00:00'); d.setDate(d.getDate() + n); return isoOf(d) }
const DAY = daysFromToday(3)
const WD = new Date(DAY + 'T12:00:00').getDay()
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
const rowOf = (host, name) => [...host.querySelectorAll('.item')].find(el => el.querySelector('.tt')?.textContent === name)
const tap = (host, name) => act(() => rowOf(host, name).click())
const ticked = host => routines.map(r => r.name).filter(n => rowOf(host, n)?.querySelector('.accent'))
const done = host => act(() => [...host.querySelectorAll('button')].find(b => b.textContent === 'Done').click())
const setS = (over = {}) => useStore.setState(s => ({ S: { ...s.S, routines, week: {}, dayPlan: {}, dayPlanIds: undefined, workouts: [], active: null, queue: null, ...over }, user: null }))
const S = () => useStore.getState().S

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  useUI.setState({ sheets: [], toastMsg: '' })
  document.body.innerHTML = ''
})
afterEach(() => { act(() => { mounted.splice(0).forEach(r => r.unmount()) }) })

describe('Day sheet: several routines on one date', () => {
  it('a second pick keeps the first: dayPlan holds the first, dayPlanIds both', () => {
    setS()
    dayOverrideSheet(DAY)
    const host = renderTop()
    tap(host, 'Push')
    expect(S().dayPlan[DAY]).toBe('a')
    expect(S().dayPlanIds?.[DAY]).toBeUndefined()
    tap(host, 'Core')
    expect(S().dayPlan[DAY]).toBe('a')
    expect(S().dayPlanIds[DAY]).toEqual(['a', 'c'])
    expect(ticked(host)).toEqual(['Push', 'Core'])
    expect(rowOf(host, 'Push').getAttribute('aria-pressed')).toBe('true')
    expect(useUI.getState().sheets).toHaveLength(1)
    done(host)
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(useUI.getState().toastMsg).toBe(`Push + Core planned for ${fmtDate(DAY)}`)
  })

  it('unticking back to one drops the list; unticking the first moves the next one into dayPlan', () => {
    setS({ dayPlan: { [DAY]: 'a' }, dayPlanIds: { [DAY]: ['a', 'b', 'c'] } })
    dayOverrideSheet(DAY)
    const host = renderTop()
    expect(ticked(host)).toEqual(['Push', 'Pull', 'Core'])
    tap(host, 'Push')
    expect(S().dayPlan[DAY]).toBe('b')
    expect(S().dayPlanIds[DAY]).toEqual(['b', 'c'])
    tap(host, 'Core')
    expect(S().dayPlan[DAY]).toBe('b')
    expect(S().dayPlanIds).toBeUndefined()
  })

  it('unticking everything rests the day; landing on the weekly plan again clears the override', () => {
    setS({ week: { [WD]: ['a'] } })
    dayOverrideSheet(DAY)
    const host = renderTop()
    expect(ticked(host)).toEqual(['Push'])
    tap(host, 'Pull')
    expect(S().dayPlanIds[DAY]).toEqual(['a', 'b'])
    tap(host, 'Pull')
    expect(S().dayPlan[DAY]).toBeUndefined()
    expect(S().dayPlanIds).toBeUndefined()
    tap(host, 'Push')
    expect(S().dayPlan[DAY]).toBe('rest')
    done(host)
    expect(useUI.getState().toastMsg).toBe(`${fmtDate(DAY)} set to rest`)
  })

  it('Back to weekly plan clears both fields', () => {
    setS({ dayPlan: { [DAY]: 'a' }, dayPlanIds: { [DAY]: ['a', 'b'] } })
    dayOverrideSheet(DAY)
    tap(renderTop(), 'Back to weekly plan')
    expect(S().dayPlan[DAY]).toBeUndefined()
    expect(S().dayPlanIds).toBeUndefined()
    expect(useUI.getState().toastMsg).toBe('Back to weekly plan')
  })

  it('an older app changed the day: the stale list is ignored, and dropped on the next pick', () => {
    // 1.4.6 rewrote dayPlan alone ('c'); the list still starts with 'a'.
    const other = daysFromToday(4)
    setS({ dayPlan: { [DAY]: 'c', [other]: 'b' }, dayPlanIds: { [DAY]: ['a', 'b'] } })
    dayOverrideSheet(DAY)
    expect(ticked(renderTop())).toEqual(['Core'])
    dayOverrideSheet(other)
    const host = renderTop()
    tap(host, 'Push')
    expect(S().dayPlanIds).toEqual({ [other]: ['b', 'a'] })
  })

  it('an older-app state (dayPlan string only) reads as one routine, as before', () => {
    setS({ dayPlan: { [DAY]: 'b' } })
    dayOverrideSheet(DAY)
    const host = renderTop()
    expect(ticked(host)).toEqual(['Pull'])
    expect(host.querySelector('.muted.small').textContent).toContain('changed for this day')
  })
})
