// @vitest-environment happy-dom
// Discord 'Weight': "click on the body weight log to see the weight history and weekly average".
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { bwSheet, weighInsSheet } from './sheets.jsx'
import { pickDate } from './components/DateField.test-util.js'
import { todayISO } from './lib/format.ts'

const clone = v => JSON.parse(JSON.stringify(v))
const mounted = []
function mountTopSheet() {
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const button = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)

// Two Monday-started weeks: 31 Aug – 6 Sep and 7 – 13 Sep 2026.
const LOG = [
  { d: '2026-09-01', w: 81, t: 1 }, { d: '2026-09-03', w: 80, t: 2 },
  { d: '2026-09-07', w: 80.5, t: 3 }, { d: '2026-09-09', w: 79.5, t: 4 }, { d: '2026-09-13', w: 79, t: 5 },
]
function install(extra = {}) {
  const S = clone(DEF)
  Object.assign(S, { unit: 'kg', bodyweight: clone(LOG), weekStart: 1, targetW: null }, extra)
  useStore.setState({ S, user: null })
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  useUI.setState({ sheets: [] })
  document.body.innerHTML = ''
  install()
})
afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }) })

describe('weigh-ins sheet', () => {
  it('lists every weigh-in under its week, newest first, with the week\'s average and change', () => {
    weighInsSheet()
    const host = mountTopSheet()
    expect(host.querySelector('h3').textContent).toBe('Weigh-ins')
    expect(host.textContent).toContain('5 weigh-ins')
    expect(host.querySelector('.chart svg')).toBeTruthy()
    const weeks = [...host.querySelectorAll('[data-week]')]
    expect(weeks.map(w => w.dataset.week)).toEqual(['2026-09-07', '2026-08-31'])
    expect(weeks[0].textContent).toContain('Average 79.7 kg')
    expect(weeks[0].textContent).toContain('0.8')             // down from 80.5 the week before
    expect(weeks[1].textContent).toContain('Average 80.5 kg')
    expect(weeks[0].querySelectorAll('button[aria-label^="Delete weigh-in, "]')).toHaveLength(3)
    // Every weigh-in's bin says which one it deletes (P4): no two share a name.
    const bins = [...host.querySelectorAll('button[aria-label^="Delete weigh-in, "]')].map(b => b.getAttribute('aria-label'))
    expect(new Set(bins).size).toBe(bins.length)
    expect(weeks[1].querySelectorAll('button[aria-label^="Delete weigh-in, "]')).toHaveLength(2)
  })

  it('follows a Sunday week start', () => {
    install({ weekStart: 0 })
    weighInsSheet()
    expect([...mountTopSheet().querySelectorAll('[data-week]')].map(w => w.dataset.week)).toEqual(['2026-09-13', '2026-09-06', '2026-08-30'])
  })

  // The list is months of history scrolled on a phone: a stray tap on a trash button there must
  // not take a past weigh-in with it, so the list asks first.
  it('deletes a weigh-in from the list once that is confirmed', () => {
    weighInsSheet()
    const host = mountTopSheet()
    act(() => { host.querySelector('[data-week="2026-08-31"] button[aria-label^="Delete weigh-in, "]').click() })
    expect(useStore.getState().S.bodyweight).toHaveLength(5)
    expect(useUI.getState().sheets).toHaveLength(2)
    const ask = mountTopSheet()
    expect(ask.querySelector('h3').textContent).toBe('Delete weigh-in?')
    expect(ask.textContent).toContain('80 kg')
    act(() => { button(ask, 'Delete').click() })
    expect(useStore.getState().S.bodyweight.map(b => b.d)).toEqual(['2026-09-01', '2026-09-07', '2026-09-09', '2026-09-13'])
    expect(host.textContent).toContain('4 weigh-ins')
  })

  it('keeps the weigh-in when the question is cancelled', () => {
    weighInsSheet()
    const host = mountTopSheet()
    act(() => { host.querySelector('[data-week="2026-08-31"] button[aria-label^="Delete weigh-in, "]').click() })
    const ask = mountTopSheet()
    act(() => { button(ask, 'Cancel').click() })
    expect(useUI.getState().sheets).toHaveLength(1)
    expect(useStore.getState().S.bodyweight).toHaveLength(5)
  })

  // The log sheet's recent three are the ones just typed: a typo there still goes in one tap.
  it('still deletes one of the log sheet\'s recent weigh-ins in one tap', () => {
    bwSheet()
    const log = mountTopSheet()
    act(() => { log.querySelector('button[aria-label^="Delete weigh-in, "]').click() })
    expect(useUI.getState().sheets).toHaveLength(1)
    expect(useStore.getState().S.bodyweight).toHaveLength(4)
  })

  // The next row moves up under the finger, and Undo only brings back the last one deleted.
  it('a double tap on a bin deletes one weigh-in, a later tap the next', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10_000)
    try {
      bwSheet()
      const log = mountTopSheet()
      const tap = () => act(() => { log.querySelector('button[aria-label^="Delete weigh-in, "]').click() })
      tap(); now.mockReturnValue(Date.now() + 120); tap()
      expect(useStore.getState().S.bodyweight.map(b => b.d)).toEqual(['2026-09-01', '2026-09-03', '2026-09-07', '2026-09-09'])
      now.mockReturnValue(Date.now() + 500); tap()
      expect(useStore.getState().S.bodyweight.map(b => b.d)).toEqual(['2026-09-01', '2026-09-03', '2026-09-07'])
    } finally { now.mockRestore() }
  })

  it('has an empty state', () => {
    install({ bodyweight: [] })
    weighInsSheet()
    const host = mountTopSheet()
    expect(host.querySelector('.empty')).toBeTruthy()
    expect(host.querySelector('.chart')).toBeNull()
  })

  it('is reached from the log sheet once there are more weigh-ins than its recent three', () => {
    bwSheet()
    const log = mountTopSheet()
    expect(log.querySelectorAll('button[aria-label^="Delete weigh-in, "]')).toHaveLength(3)
    const all = button(log, 'All weigh-ins')
    expect(all).toBeTruthy()
    act(() => { all.click() })
    expect(mountTopSheet().querySelector('h3').textContent).toBe('Weigh-ins')

    useUI.setState({ sheets: [] })
    install({ bodyweight: clone(LOG).slice(0, 2) })
    bwSheet()
    expect(button(mountTopSheet(), 'All weigh-ins')).toBeUndefined()
  })
})

// A weigh-in can be logged for an earlier day, the way measurements can.
describe('log sheet date', () => {
  const setDate = (host, value) => pickDate(host.querySelector('[data-datefield]'), value)

  it('logs a weigh-in for an earlier day, in date order', () => {
    bwSheet()
    const log = mountTopSheet()
    setDate(log, '2026-09-05')
    act(() => { button(log, 'Save').click() })
    const bw = useStore.getState().S.bodyweight
    expect(bw.map(b => b.d)).toEqual(['2026-09-01', '2026-09-03', '2026-09-05', '2026-09-07', '2026-09-09', '2026-09-13'])
    expect(bw.find(b => b.d === '2026-09-05')).toMatchObject({ w: 79 })
    expect(useUI.getState().sheets).toHaveLength(0)
  })

  // #859: a day can hold several weigh-ins. An earlier day starts on 08:00 when its own has no time.
  it('adds a second weigh-in to an earlier day, at 08:00, and the day keeps its morning value', () => {
    bwSheet()
    const log = mountTopSheet()
    setDate(log, '2026-09-03')
    expect(log.querySelector('input[type="time"]').value).toBe('08:00')
    act(() => { button(log, 'Save').click() })
    const day = useStore.getState().S.bodyweight.find(b => b.d === '2026-09-03')
    expect(day.ins.map(r => [r.at, r.w])).toEqual([[null, 80], ['08:00', 79]])
    expect(day.w).toBe(80)
    expect(useStore.getState().S.bodyweight).toHaveLength(5)
    expect(useUI.getState().toastMsg).toBe('Weight saved')
  })

  it('does not take a day after today', () => {
    const d = new Date(); d.setDate(d.getDate() + 1)
    bwSheet()
    const log = mountTopSheet()
    expect(setDate(log, d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'))).toBe(false)
    expect(log.querySelector('[data-datefield]').value).toBe(todayISO())
  })

  it('has no date on the weigh-in before a workout', () => {
    bwSheet({ required: true })
    expect(mountTopSheet().querySelector('[data-datefield]')).toBeNull()
  })
})

// #1647: where each weigh-in came from, and how long ago, as one muted line under its date.
describe('the source of a weigh-in', () => {
  const day = (ago, extra) => {
    const d = new Date(); d.setDate(d.getDate() - ago)
    return { d: d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'), ...extra }
  }
  const sourced = () => [
    day(9, { w: 82, t: 1, ins: [{ id: 'a', at: null, w: 82, t: 1, src: 'import' }] }),
    day(5, { w: 81, t: 2, ins: [{ id: 'b', at: '07:00', w: 81, t: 2, src: 'hc', sid: 'x' }] }),
    day(3, { w: 80.5, t: 3, ins: [{ id: 'c', at: '07:10', w: 80.5, t: 3, src: 'health' }] }),
    day(1, { w: 80, t: 4, ins: [{ id: 'd', at: '07:20', w: 80, t: 4, src: 'ah', sid: 'y' }] }),
    day(0, { w: 79.8, t: 5, ins: [{ id: 'e', at: null, w: 79.8, t: 5 }] }),
  ]
  const lines = host => Object.fromEntries([...host.querySelectorAll('[data-reading]')].map(r => [r.dataset.reading, r.querySelector('.bw-src-line').textContent]))

  it('says Apple Health, Health Connect, an import or Manual, with the age', () => {
    install({ bodyweight: sourced() })
    weighInsSheet()
    const l = lines(mountTopSheet())
    expect(l.a).toBe('From an import · last week')
    expect(l.b).toMatch(/^From Health Connect · \d+ days ago$/)
    expect(l.d).toMatch(/^From Apple Health · (yesterday|\d+ hours ago)$/)
    expect(l.e).toBe('Manual · today')
    // an older version's 'health' mark cannot tell the hubs apart: the heart and the age only
    expect(l.c).toMatch(/^\d+ days ago$/)
  })

  it('names the source to a screen reader on the edit button', () => {
    install({ bodyweight: sourced() })
    weighInsSheet()
    const row = mountTopSheet().querySelector('[data-reading="b"]')
    expect(row.querySelector('.bw-when-btn').getAttribute('aria-label')).toContain('From Health Connect')
  })

  it('the check-in before a workout lists the recent weigh-ins with their source too', () => {
    install({ bodyweight: sourced() })
    bwSheet({ required: true })
    const host = mountTopSheet()
    expect(host.textContent).toContain('Recent weigh-ins')
    expect(Object.keys(lines(host))).toEqual(['e', 'd', 'c'])
    expect(lines(host).e).toBe('Manual · today')
  })
})
