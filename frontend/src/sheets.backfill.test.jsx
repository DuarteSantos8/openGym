// @vitest-environment happy-dom
import React, { act } from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { logPastWorkoutSheet, finishWorkoutNow } from './sheets.jsx'
import { todayISO } from './lib/format.js'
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

  it.each([
    ['2026-01-08', 102.5, undefined],
    ['2026-01-22', 90, { days: 21, factor: 0.9 }],
  ])('uses the selected date %s for layoff when starting a planned backfill', (iso, weight, layoff) => {
    const cfg = { id: '0025', mode: 'reps', sets: 3, reps: 5, weight: 100, inc: 2.5, prog: 'linear', layoff: { gapDays: 10 } }
    const routine = { id: 'strength', name: 'Strength', ex: [cfg] }
    const logged = { id: 'jan1', d: '2026-01-01', start: 1, end: 2, routineIds: [routine.id], entries: [{ id: cfg.id, rid: routine.id, target: cfg, sets: Array.from({ length: 3 }, () => ({ w: 100, r: 5, done: true })) }] }
    const later = { ...logged, id: 'later', d: '2026-02-01', entries: [{ ...logged.entries[0], sets: Array.from({ length: 3 }, () => ({ w: 150, r: 5, done: true })) }] }
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg', exWeights: {}, routines: [routine], workouts: [logged, later] } }))
    logPastWorkoutSheet({ iso, routineIds: [routine.id] })
    const host = mountTopSheet()
    act(() => { button(host, 'Continue').click() })
    const A = useStore.getState().S.active
    expect(A.d).toBe(iso)
    expect(A.entries[0].plan.layoff).toEqual(layoff)
    expect(A.entries[0].sets.filter(s => !s.warmup && s.phase !== 'warmup').map(s => s.w)).toEqual(Array(3).fill(weight))
  })

  it('consumes a one-time coach target when finishing a backfilled workout', () => {
    const iso = '2026-01-08'
    const cfg = { id: '0025', mode: 'reps', sets: 2, reps: 5, weight: 60, prog: 'off' }
    const routine = { id: 'r-once', name: 'Once', ex: [cfg] }
    const target = { rid: routine.id, d: iso, unit: 'kg', ex: [{ id: cfg.id, rows: [{ w: 35, r: 8 }] }], _ts: 1 }
    useStore.setState(s => ({ S: { ...s.S, active: null, workouts: [], routines: [routine], startFrom: 'plan', sessionTargets: { once: target } } }))
    logPastWorkoutSheet({ iso, routineIds: [routine.id] })
    const host = mountTopSheet()
    act(() => { button(host, 'Continue').click() })
    expect(useStore.getState().S.active.entries[0].sessionTarget?.id).toBe('once')
    expect(useStore.getState().S.active.entries[0].sets.map(s => [s.w, s.r])).toEqual([[35, 8]])
    act(() => useStore.setState(s => ({ S: { ...s.S, active: { ...s.S.active, entries: s.S.active.entries.map(e => ({ ...e, sets: e.sets.map(row => ({ ...row, done: true })) })) } } })))
    act(() => finishWorkoutNow())
    const saved = useStore.getState().S.workouts.find(w => w.d === iso)
    expect(saved).toBeTruthy()
    expect(useStore.getState().S.sessionTargets.once.used).toBe(saved.id)
    logPastWorkoutSheet({ iso, routineIds: [routine.id] })
    const secondHost = mountTopSheet()
    act(() => { button(secondHost, 'Continue').click() })
    const prompt = mountTopSheet()
    act(() => { button(prompt, 'Add as second workout').click() })
    const second = useStore.getState().S.active.entries[0]
    expect(second.sessionTarget).toBeFalsy()
    expect(second.sets.map(s => [s.w, s.r])).toEqual([[60, 5], [60, 5]])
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
