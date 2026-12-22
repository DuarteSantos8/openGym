// @vitest-environment happy-dom
import React, { act } from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { addRoutineToSessionSheet, finishWorkout, logPastWorkoutSheet } from './sheets.jsx'
import { finishCompare } from './lib/finish-compare.js'
import { lastTimeBefore } from './lib/set-trend.js'
import { moveSessionToGym } from './lib/gym-move.ts'
import { todayISO } from './lib/format.ts'
import { pickDate } from './components/DateField.test-util.js'

const mounted = []
function type(el, value) {
  Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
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
const cssSource = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8')

describe('log a past workout', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    // Late in the evening, so the default 18:00 start on today's date is already over: a past
    // session has to have ended before now.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 7, 26, 21, 0))
    useUI.setState({ sheets: [], toasts: [] })
    useStore.setState(s => ({ S: { ...s.S, active: null, routines: [], workouts: [{ id: 'old', d: todayISO(), start: 1, end: 2, name: 'Old', entries: [], prs: [] }] } }))
    document.body.innerHTML = ''
  })
  afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }); vi.useRealTimers() })

  it('refuses while a workout is running', () => {
    const toast = vi.fn()
    useUI.setState({ toast })
    useStore.setState(s => ({ S: { ...s.S, active: { id: 'a', entries: [] } } }))
    logPastWorkoutSheet()
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(toast).toHaveBeenCalledWith('Finish the current workout first.')
  })

  it('asks what to do when the day already has a workout', () => {
    logPastWorkoutSheet()
    const host = mountTopSheet()
    expect(host.querySelector('h3').textContent).toBe('Log a past workout')
    pickDate(host.querySelector('[data-datefield]'), todayISO())
    act(() => { button(host, 'Continue').click() })
    const prompt = mountTopSheet()
    expect(prompt.textContent).toContain('There is already a workout on that day.')
    expect(['Replace', 'Add as second workout', 'Cancel'].map(t => !!button(prompt, t))).toEqual([true, true, true])
    expect(useStore.getState().S.active).toBeNull()
  })

  it('a workout with photos or videos says Replace moves them to the new one', () => {
    const ref = n => ({ kind: 'image', hash: String(n).repeat(64), mime: 'image/webp', size: 10, width: 8, height: 6, at: 1 })
    logPastWorkoutSheet()
    let host = mountTopSheet()
    pickDate(host.querySelector('[data-datefield]'), todayISO())
    act(() => { button(host, 'Continue').click() })
    expect(mountTopSheet().textContent).not.toContain('new workout.')
    useStore.setState(s => ({ S: { ...s.S, workouts: [{ ...s.S.workouts[0], media: [ref(1), ref(2)] }] } }))
    logPastWorkoutSheet()
    host = mountTopSheet()
    pickDate(host.querySelector('[data-datefield]'), todayISO())
    act(() => { button(host, 'Continue').click() })
    expect(mountTopSheet().textContent).toContain('Its 2 photos or videos move to the new workout.')
  })

  // The Date and Start-time rows are the only .lrow rows in the app that pair a title with a
  // fixed-width field and nothing that can give way. A pixel floor under the title column therefore
  // comes straight out of the field: 104px pushed the date input 23px off a 320px screen, calendar
  // picker and all, so there was no way to open the picker on a small phone. The floor has to be the
  // row's own longest word (min-width:auto), which these short titles barely ask for.
  it('gives the date and time fields a title column that can shrink', () => {
    logPastWorkoutSheet()
    const host = mountTopSheet()
    const fields = [...host.querySelectorAll('.lrow .timef')]
    // the date is openGym's own field now (#809), the time is still the system one
    expect(fields.map(i => i.tagName + (i.type ? ':' + i.type : ''))).toEqual(['BUTTON:button', 'INPUT:time'])
    for (const field of fields) expect(field.closest('.lrow').querySelectorAll('.lrow-v')).toHaveLength(0)
    const rule = cssSource.match(/^\.lrow-m\{([^}]*)\}/m)
    expect(rule?.[1]).toContain('min-width:auto')
    expect(rule[1]).not.toMatch(/min-width:\s*[\d.]/)
    // and where even the longest word leaves no room for the field (Polish "Godzina rozpoczęcia"
    // at 320px), the field drops onto its own line rather than over the edge of the card.
    expect(cssSource).toContain('.lrow:has(.timef){flex-wrap:wrap}')
    expect(cssSource).toContain('.lrow>.timef{margin-inline-start:auto}')
  })

  it('starts a backfilled session straight away on a free day', () => {
    logPastWorkoutSheet()
    const host = mountTopSheet()
    pickDate(host.querySelector('[data-datefield]'), '2020-01-02')
    act(() => { button(host, 'Continue').click() })
    const A = useStore.getState().S.active
    expect(A.d).toBe('2020-01-02')
    expect(new Date(A.start).getHours()).toBe(18)
    expect(A.backfill).toEqual({ durationMin: 60, replaceId: null })
  })

  // The same keystroke clamp as the saved workout's duration: a 60 emptied to type 45 read 145.
  it('lets the duration be emptied and retyped, and never starts a session of no length', () => {
    logPastWorkoutSheet()
    const host = mountTopSheet()
    pickDate(host.querySelector('[data-datefield]'), '2020-01-02')
    const field = host.querySelector('input.num')
    act(() => { type(field, '') })
    expect(field.value).toBe('')
    act(() => { type(field, '45') })
    act(() => { button(host, 'Continue').click() })
    expect(useStore.getState().S.active.backfill.durationMin).toBe(45)
  })

  // An exercise kept per gym counts at the gym its rows were built for, so the summary and History
  // hold the same workout against the same last time.
  it('with an exercise kept per gym, it is saved at the active gym', () => {
    const row = '0160'
    const done = (id, d, gym, w) => ({ id, d, start: Date.parse(d + 'T10:00:00Z'), end: Date.parse(d + 'T11:00:00Z'), name: 'Row', prs: [], gym: { id: gym, name: 'Gym ' + gym },
      entries: [{ id: row, target: { sets: 1, reps: 10, weight: w }, sets: [{ w, r: 10, done: true }] }] })
    useStore.setState(s => ({ S: { ...s.S, equipProfiles: ['a', 'b'].map(id => ({ id, name: 'Gym ' + id, equipment: [] })), activeEquipId: 'a', invGym: 'a',
      exGym: { [row]: { split: true, _ts: 1 } }, workouts: [done('w1', '2026-08-03', 'a', 20), done('w2', '2026-08-05', 'b', 30)] } }))
    logPastWorkoutSheet()
    const host = mountTopSheet()
    pickDate(host.querySelector('[data-datefield]'), '2026-08-10')
    act(() => { button(host, 'Continue').click() })
    act(() => useStore.getState().update(s => { s.active.entries = [{ id: row, target: { sets: 1, reps: 10, weight: 22.5 }, sets: [{ w: 22.5, r: 10, done: true }] }] }))
    act(() => finishWorkout())
    const S = useStore.getState().S, w = S.workouts.at(-1)
    expect(w).toMatchObject({ d: '2026-08-10', gym: { id: 'a', name: 'Gym a' } })
    expect(finishCompare(S, w)[0].last.map(s => s.w)).toEqual([20])
    expect(lastTimeBefore(S, w, w.entries[0]).sets[0].w).toBe(20)
  })

  // The gym is settled when it starts: the rows come from its numbers, so they are saved there.
  describe('with an exercise kept per gym and a routine', () => {
    const row = '0160'
    const cfg = w => ({ id: row, sets: 1, reps: 10, weight: w, prog: 'linear', inc: 2.5 })
    const done = (id, d, gym, w) => ({ id, d, start: Date.parse(d + 'T10:00:00Z'), end: Date.parse(d + 'T11:00:00Z'), name: 'Row', routineIds: ['r1'], prs: [], gym: { id: gym, name: 'Gym ' + gym },
      entries: [{ id: row, rid: 'r1', target: cfg(w), planned: { sets: 1, reps: 10, weight: 15 }, sets: [{ w, r: 10, done: true }] }] })
    const begin = (iso, press) => {
      useStore.setState(s => ({ S: { ...s.S, equipProfiles: ['a', 'b'].map(id => ({ id, name: 'Gym ' + id, equipment: [] })), activeEquipId: 'b', invGym: 'b', exWeights: {},
        exGym: { [row]: { split: true, _ts: 1 } }, routines: [{ id: 'r1', name: 'Row', ex: [cfg(15)] }],
        workouts: [done('w1', '2026-08-03', 'a', 20), done('w2', '2026-08-05', 'b', 30), done('w3', '2026-08-10', 'a', 25)] } }))
      logPastWorkoutSheet({ iso, routineIds: ['r1'] })
      for (const text of ['Continue', press].filter(Boolean)) {
        const host = mountTopSheet()
        act(() => { button(host, text).click() })
      }
    }
    const opened = () => useStore.getState().S.active.entries[0].sets.map(s => s.w)
    const finish = () => {
      act(() => useStore.getState().update(s => { s.active.entries[0].sets.forEach(x => { x.done = true }) }))
      act(() => finishWorkout())
      return useStore.getState().S.workouts.find(w => !['w1', 'w2', 'w3'].includes(w.id))
    }

    it('changing the active gym halfway does not move it to the other gym', () => {
      begin('2026-08-12')
      expect(opened()).toEqual([32.5])
      act(() => useStore.getState().update(s => { moveSessionToGym(s, 'a') }))
      expect(useStore.getState().S.activeEquipId).toBe('a')
      expect(opened()).toEqual([32.5])
      expect(finish().gym).toEqual({ id: 'b', name: 'Gym b' })
    })

    it('logged over a workout of another gym, it opens at that gym’s numbers', () => {
      begin('2026-08-10', 'Replace')
      expect(opened()).toEqual([22.5])
      expect(finish().gym).toEqual({ id: 'a', name: 'Gym a' })
    })

    it('a routine added to it lands on that gym’s stack too, not the active one’s', () => {
      begin('2026-08-10', 'Replace')
      act(() => useStore.getState().update(s => {
        s.equipProfiles = s.equipProfiles.map(g => (g.id === 'a' ? { ...g, stackWeights: { [row]: { unit: 'kg', weights: [5, 12, 19, 26], _ts: 5 } } } : g))
        s.routines.push({ id: 'r2', name: 'Row again', ex: [cfg(15)] })
      }))
      act(() => addRoutineToSessionSheet())
      const host = mountTopSheet()
      act(() => { [...host.querySelectorAll('.item')].find(x => x.textContent.includes('Row again')).click() })
      // One step up from last time's 20 on that stack; the active gym has none, and would say 22.5.
      expect(useStore.getState().S.active.entries[1].sets.map(s => s.w)).toEqual([26])
    })
  })

  // An emptied duration is neither the default hour nor a silent minute (QA 1.3.9): nothing
  // starts until a length is typed, and the sheet says so.
  it('an emptied duration starts nothing and asks for a length', () => {
    logPastWorkoutSheet()
    const host = mountTopSheet()
    pickDate(host.querySelector('[data-datefield]'), '2020-01-02')
    act(() => { type(host.querySelector('input.num'), '') })
    expect(host.textContent).toContain('Enter how long it took (at least 1 minute).')
    act(() => { button(host, 'Continue').click() })
    expect(useStore.getState().S.active).toBeFalsy()
    act(() => { type(host.querySelector('input.num'), '1') })
    act(() => { button(host, 'Continue').click() })
    expect(useStore.getState().S.active.backfill.durationMin).toBe(1)
  })

  it('refuses a session that would still be running now, and one longer than a day', () => {
    useUI.setState({ toast: vi.fn() })
    vi.setSystemTime(new Date(2026, 7, 26, 1, 42))
    {
      logPastWorkoutSheet()
      const host = mountTopSheet()
      pickDate(host.querySelector('[data-datefield]'), '2026-08-26')
      act(() => { type(host.querySelector('input[type=time]'), '23:30') })
      act(() => { button(host, 'Continue').click() })
      expect(useStore.getState().S.active).toBeFalsy()
      expect(useUI.getState().toast).toHaveBeenLastCalledWith('That’s still in the future. Try an earlier start.')
      pickDate(host.querySelector('[data-datefield]'), '2026-08-20')
      act(() => { type(host.querySelector('input.num'), '99999') })
      expect(host.textContent).toContain('That’s more than a day. Keep it to 24 hours or less.')
      act(() => { button(host, 'Continue').click() })
      expect(useStore.getState().S.active).toBeFalsy()
      act(() => { type(host.querySelector('input.num'), '90') })
      act(() => { button(host, 'Continue').click() })
      expect(useStore.getState().S.active.d).toBe('2026-08-20')
    }
  })
})
