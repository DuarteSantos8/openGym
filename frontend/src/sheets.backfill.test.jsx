// @vitest-environment happy-dom
import React, { act } from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { logPastWorkoutSheet, finishWorkoutSheet } from './sheets.jsx'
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
// The way the app finishes a workout: the Finish pill opens the sheet, and "Finish and
// save" saves the session. The test drives that sheet, the same entry the app uses.
const finishAndSave = () => {
  act(() => finishWorkoutSheet())
  const sheet = mountTopSheet()
  const item = [...sheet.querySelectorAll('.menu-item')].find(el => el.textContent.trim() === 'Finish and save')
  expect(item).toBeTruthy()
  act(() => item.click())
}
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
    finishAndSave()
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

  // R5: the text read back (components/LogFromText.jsx, lib/log-text.js) opens as the usual
  // backfilled session, every set ticked; only Finish saves it, as any logged past workout.
  describe('from text', () => {
    const typeText = (el, value) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const fromText = (iso, text) => {
      logPastWorkoutSheet()
      const host = mountTopSheet()
      pickDate(host.querySelector('[data-datefield]'), iso)
      act(() => { button(host, 'Log from text').click() })
      const sheet = mountTopSheet()
      expect(sheet.querySelector('h3').textContent).toBe('Log from text')
      typeText(sheet.querySelector('textarea'), text)
      act(() => { button(sheet, 'Continue').click() })
      return sheet
    }

    it('opens what was read on the workout screen, dated as picked, and saves nothing until Finish', () => {
      useStore.setState(s => ({ S: { ...s.S, unit: 'kg', exWeights: {}, customEx: [], exAliases: {} } }))
      fromText('2020-01-02', 'Leg day\n\nSquat 140x5x3\nfelt heavy\nBench 80x8, 80x7\nnonsense here 3x\n\nGood one.')
      expect(useUI.getState().sheets).toHaveLength(0)
      const A = useStore.getState().S.active
      expect(A).toMatchObject({ d: '2020-01-02', name: 'Leg day', note: 'Good one.', routineIds: [], backfill: { durationMin: 60, replaceId: null } })
      expect(A.entries.map(e => e.id)).toEqual(['0043', '0025'])
      expect(A.entries[0]).toMatchObject({ note: 'felt heavy', sets: [{ w: 140, r: 5, done: true }, { w: 140, r: 5, done: true }, { w: 140, r: 5, done: true }] })
      expect(useStore.getState().S.workouts.map(w => w.id)).toEqual(['old'])
      finishAndSave()
      const saved = useStore.getState().S.workouts.find(w => w.d === '2020-01-02')
      expect(saved).toMatchObject({ name: 'Leg day', note: 'Good one.' })
      expect(saved.entries.map(e => [e.id, e.sets.length])).toEqual([['0043', 3], ['0025', 2]])
      expect(useStore.getState().S.active).toBeNull()
    })

    it('names no new record for an exercise left out of statistics (R10) in the summary', () => {
      useStore.setState(s => ({ S: { ...s.S, unit: 'kg', exWeights: {}, customEx: [], exAliases: {}, workouts: [], exStatsOff: { '0043': { off: true, _ts: 1 } } } }))
      fromText('2020-01-02', 'Squat 140x5x3\nBench 80x8')
      finishAndSave()
      const summary = mountTopSheet()
      const prs = [...summary.querySelectorAll('.accent')].map(el => el.textContent).filter(x => x.includes('New PR'))
      expect(prs).toHaveLength(1)
      expect(prs[0].toLowerCase()).toContain('bench')
    })

    // A03: a day written in the text is the day the workout is logged on once the preview
    // confirms it, and the same-day question is asked about that day, not the picked one.
    it('logs on the day the text names, once the preview confirms it', () => {
      useStore.setState(s => ({ S: { ...s.S, unit: 'kg', exWeights: {}, customEx: [], exAliases: {} } }))
      fromText('2020-01-02', '2020-03-04\n\nSquat 140x5x3')
      const A = useStore.getState().S.active
      expect(A.d).toBe('2020-03-04')
      expect(new Date(A.start).getHours()).toBe(18)
      expect(useStore.getState().S.workouts.map(w => w.id)).toEqual(['old'])
    })

    it('asks about the day the text names when that day already has a workout', () => {
      useStore.setState(s => ({ S: { ...s.S, unit: 'kg', exWeights: {}, customEx: [], exAliases: {}, workouts: [{ id: 'other', d: '2020-03-04', start: 1, end: 2, name: 'Other', entries: [], prs: [] }] } }))
      fromText('2020-01-02', '2020-03-04\n\nSquat 140x5x3')
      const prompt = mountTopSheet()
      expect(prompt.textContent).toContain('There is already a workout on that day.')
      act(() => { button(prompt, 'Add as second workout').click() })
      expect(useStore.getState().S.active.d).toBe('2020-03-04')
    })

    // Review finding on PR #245: a day the text names is only known once it is read, so it is
    // checked before the preview closes; a refused day must not throw away what was pasted.
    it('keeps the pasted text when the day it names is refused', () => {
      useStore.setState(s => ({ S: { ...s.S, unit: 'kg', exWeights: {}, customEx: [], exAliases: {} } }))
      logPastWorkoutSheet()
      const host = mountTopSheet()
      pickDate(host.querySelector('[data-datefield]'), '2020-01-02')
      act(() => { type(host.querySelector('input[type=time]'), '23:30') })
      act(() => { button(host, 'Log from text').click() })
      const sheet = mountTopSheet()
      typeText(sheet.querySelector('textarea'), '2026-08-26\n\nSquat 100x5')
      act(() => { button(sheet, 'Continue').click() })
      expect(useStore.getState().S.active).toBeNull()
      expect(sheet.querySelector('textarea').value).toContain('Squat 100x5')
      expect(useUI.getState().sheets.length).toBeGreaterThan(0)
    })

    it('asks about a day that already has a workout first, as Continue does', () => {
      fromText(todayISO(), 'Squat 100x5')
      const prompt = mountTopSheet()
      expect(prompt.textContent).toContain('There is already a workout on that day.')
      act(() => { button(prompt, 'Add as second workout').click() })
      expect(useStore.getState().S.active.entries.map(e => e.id)).toEqual(['0043'])
    })
  })
})
