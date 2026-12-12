// @vitest-environment happy-dom
// One submission saving every reviewed session from one pasted text (A05 continuation): the
// Log all path of LogPastWorkout, wired to lib/log-text-sessions.js saveLogTextSessions.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { logPastWorkoutSheet, finishWorkoutSheet } from './sheets.jsx'
import { todayISO } from './lib/format.js'
import { pickDate } from './components/DateField.test-util.js'
import { _setLangState } from './lib/i18n-core.js'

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
// The way the app finishes a workout: the Finish pill opens the sheet, and "Finish and
// save" saves the session. The test drives that sheet, the same entry the app uses.
const finishAndSave = () => {
  act(() => finishWorkoutSheet())
  const sheet = mountTopSheet()
  const item = [...sheet.querySelectorAll('.menu-item')].find(el => el.textContent.trim() === 'Finish and save')
  expect(item).toBeTruthy()
  act(() => item.click())
}
const typeText = (el, value) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
function type(el, value) {
  Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
// Open LogPastWorkout on `iso`, open Log from text over it, paste `text`. Returns both sheets.
const openLogAll = (iso, text) => {
  logPastWorkoutSheet()
  const host = mountTopSheet()
  pickDate(host.querySelector('[data-datefield]'), iso)
  act(() => { button(host, 'Log from text').click() })
  const sheet = mountTopSheet()
  expect(sheet.querySelector('h3').textContent).toBe('Log from text')
  typeText(sheet.querySelector('textarea'), text)
  return { host, sheet }
}
const logAll = sheet => {
  const btn = button(sheet, 'Log all workouts')
  expect(btn).toBeTruthy()
  act(() => { btn.click() })
}
// The review opened for sessions that need a decision: its rows in order, and choosing New.
const reviewRows = host => {
  expect(host.querySelector('[data-log-decisions]')).toBeTruthy()
  return [...host.querySelectorAll('[data-log-decision]')]
}
const decideNew = row => act(() => { row.querySelector('input[type="radio"][value="new"]').click() })

describe('log every session at once', () => {
  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 7, 26, 21, 0))
    useUI.setState({ sheets: [], toasts: [] })
    useStore.setState(s => ({ S: { ...s.S, unit: 'kg', active: null, routines: [], workouts: [], customEx: [], exAliases: {}, exWeights: {} } }))
    document.body.innerHTML = ''
  })
  afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }); vi.useRealTimers() })

  it('one submission saves several sessions, each its own workout', () => {
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nBench 80x8')
    logAll(sheet)
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Workouts logged')
    expect(summary.textContent).toContain('Saved 2 of 2')
    expect(useStore.getState().S.active).toBeNull()
    const saved = useStore.getState().S.workouts
    expect(saved).toHaveLength(2)
    expect(saved.map(w => w.d)).toEqual(['2020-01-02', '2020-01-03'])
    expect(saved[0].entries.map(e => e.id)).toEqual(['0043'])
    expect(saved[1].entries.map(e => e.id)).toEqual(['0025'])
    expect(saved[0].id).not.toBe(saved[1].id)
    expect(summary.textContent).not.toContain('Try again')
  })

  it('asks per session when its day already has a workout', () => {
    useStore.setState(s => ({ S: { ...s.S, workouts: [{ id: 'old', d: '2020-01-03', start: 1, end: 2, name: 'Old', entries: [], prs: [] }] } }))
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nBench 80x8')
    logAll(sheet)
    const prompt = mountTopSheet()
    expect(prompt.textContent).toContain('There is already a workout on that day.')
    expect(prompt.textContent).toContain('Workout 2 of 2')
    act(() => { button(prompt, 'Add as second workout').click() })
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Saved 2 of 2')
    const saved = useStore.getState().S.workouts
    expect(saved.filter(w => w.d === '2020-01-03')).toHaveLength(2)
    expect(saved.filter(w => w.d === '2020-01-02')).toHaveLength(1)
  })

  // Cancelling before the commit replaced cancel-as-skip: backing out of any same-day
  // question writes nothing at all, including the session already answered Replace.
  it('cancelling any same-day question writes nothing, including an answered Replace', () => {
    useStore.setState(s => ({ S: { ...s.S, workouts: [
      { id: 'keep', d: '2020-01-02', start: 1, end: 2, name: 'Old legs', entries: [], prs: [] },
      { id: 'drop', d: '2020-01-03', start: 3, end: 4, name: 'Old push', entries: [], prs: [] },
    ] } }))
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nBench 80x8')
    logAll(sheet)
    const first = mountTopSheet()
    expect(first.textContent).toContain('Workout 1 of 2')
    act(() => { button(first, 'Replace').click() })
    const second = mountTopSheet()
    expect(second.textContent).toContain('Workout 2 of 2')
    act(() => { button(second, 'Cancel').click() })
    const saved = useStore.getState().S.workouts
    expect(saved.find(w => w.id === 'keep')).toBeTruthy()
    expect(saved.find(w => w.id === 'drop')).toBeTruthy()
    expect(saved).toHaveLength(2)
    expect(useStore.getState().S.active).toBeNull()
    expect(sheet.querySelector('textarea').value).toContain('Squat 100x5')
  })

  it('a failed session leaves the others saved, is reported, and keeps the pasted text', () => {
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nblah blah 3x')
    logAll(sheet)
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Saved 1 of 2')
    expect(summary.textContent).toContain('Workout 2 of 2')
    expect(summary.textContent).toContain('Try again')
    const saved = useStore.getState().S.workouts
    expect(saved).toHaveLength(1)
    expect(saved[0].d).toBe('2020-01-02')
    expect(sheet.querySelector('textarea').value).toContain('blah blah 3x')
  })

  it('a retry writes nothing twice', () => {
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nblah blah 3x')
    logAll(sheet)
    const first = mountTopSheet()
    expect(useStore.getState().S.workouts).toHaveLength(1)
    const firstId = useStore.getState().S.workouts[0].id
    act(() => { button(first, 'Try again').click() })
    const second = mountTopSheet()
    expect(second.textContent).toContain('Saved 1 of 2')
    expect(useStore.getState().S.workouts).toHaveLength(1)
    expect(useStore.getState().S.workouts[0].id).toBe(firstId)
    act(() => { button(second, 'Done').click() })
    logAll(sheet)
    const third = mountTopSheet()
    expect(third.textContent).toContain('Saved 1 of 2')
    const saved = useStore.getState().S.workouts
    expect(saved).toHaveLength(1)
    expect(saved[0].id).toBe(firstId)
  })

  it('a second submission while one is running does nothing', () => {
    useStore.setState(s => ({ S: { ...s.S, workouts: [{ id: 'old', d: '2020-01-02', start: 1, end: 2, name: 'Old', entries: [], prs: [] }] } }))
    const { sheet } = openLogAll('2020-01-09', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nBench 80x8')
    logAll(sheet)
    expect(useUI.getState().sheets).toHaveLength(3)
    const prompt = mountTopSheet()
    expect(prompt.textContent).toContain('There is already a workout on that day.')
    logAll(sheet)
    expect(useUI.getState().sheets).toHaveLength(3)
    act(() => { button(prompt, 'Add as second workout').click() })
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Saved 2 of 2')
    expect(useStore.getState().S.workouts.filter(w => w.d === '2020-01-02')).toHaveLength(2)
  })

  it('a later import of the same text is a new import, not the earlier one\u2019s saved workouts', () => {
    const text = '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nBench 80x8'
    const first = openLogAll('2020-01-02', text)
    logAll(first.sheet)
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Saved 2 of 2')
    act(() => { button(summary, 'Done').click() })
    expect(useStore.getState().S.workouts).toHaveLength(2)
    // A new Log a past workout with the very same text: its sessions are new sessions, each on a
    // day that now holds one, never the earlier import's workouts reported as already saved.
    const second = openLogAll('2020-01-02', text)
    logAll(second.sheet)
    const prompt = mountTopSheet()
    expect(prompt.textContent).toContain('There is already a workout on that day.')
    act(() => { button(prompt, 'Add as second workout').click() })
    const next = mountTopSheet()
    expect(next.textContent).toContain('There is already a workout on that day.')
    act(() => { button(next, 'Add as second workout').click() })
    const again = mountTopSheet()
    expect(again.textContent).toContain('Saved 2 of 2')
    expect(useStore.getState().S.workouts).toHaveLength(4)
  })

  it('two sessions on one occupied day are never both pointed at the same workout', () => {
    useStore.setState(s => ({ S: { ...s.S, workouts: [{ id: 'old', d: '2020-01-03', start: 1, end: 2, name: 'Old', entries: [], prs: [] }] } }))
    const { sheet } = openLogAll('2020-01-02', '2020-01-03\n\nSquat 100x5\n\n2020-01-03\n\nBench 80x8')
    logAll(sheet)
    const first = mountTopSheet()
    expect(first.textContent).toContain('Workout 1 of 2')
    act(() => { button(first, 'Replace').click() })
    // Nothing is written until every question is answered, so the only workout on that day is
    // still there: it must not be offered to the second session as well.
    const second = mountTopSheet()
    expect(second.textContent).toContain('Workout 2 of 2')
    expect(button(second, 'Replace')).toBeFalsy()
    act(() => { button(second, 'Add as second workout').click() })
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Saved 2 of 2')
    const saved = useStore.getState().S.workouts
    expect(saved.find(w => w.id === 'old')).toBeFalsy()
    expect(saved.filter(w => w.d === '2020-01-03')).toHaveLength(2)
  })

  it('a same-day pick whose workout is gone is asked again, not retried into the same failure', () => {
    useStore.setState(s => ({ S: { ...s.S, workouts: [
      { id: 'old', d: '2020-01-03', start: 1, end: 2, name: 'Old', entries: [], prs: [] },
      { id: 'other', d: '2020-01-03', start: 3, end: 4, name: 'Other', entries: [], prs: [] },
    ] } }))
    const { sheet } = openLogAll('2020-01-02', '2020-01-03\n\nblah blah 100x5\n\n2020-01-04\n\nBench 80x8')
    logAll(sheet)
    const prompt = mountTopSheet()
    expect(prompt.textContent).toContain('Workout 1 of 2')
    act(() => { button(prompt, 'Replace \u00b7 Old').click() })
    // The session that would replace it has nothing understood, so nothing is written for it.
    const first = mountTopSheet()
    expect(first.textContent).toContain('Saved 1 of 2')
    act(() => { button(first, 'Done').click() })
    // The chosen workout is gone (deleted here, as another device or a sync could do).
    useStore.setState(s => ({ S: { ...s.S, workouts: s.S.workouts.filter(w => w.id !== 'old') } }))
    logAll(sheet)
    // The stored pick names a workout that no longer exists: the question is asked again.
    const again = mountTopSheet()
    expect(again.textContent).toContain('There is already a workout on that day.')
    // Only the workout that is still there is offered, and it is the one named.
    expect(again.querySelectorAll('button.btn.danger')).toHaveLength(1)
    act(() => { button(again, 'Replace').click() })
    const summary = mountTopSheet()
    // The session still has nothing understood, so it fails again for its own reason, never
    // "Replacement workout no longer exists", and the workout it was pointed at stays.
    expect(summary.textContent).toContain('Saved 1 of 2')
    expect(summary.textContent).not.toContain('Replacement workout no longer exists')
    expect(useStore.getState().S.workouts.find(w => w.id === 'other')).toBeTruthy()
  })

  it('single-session importing behaves exactly as before', () => {
    const { sheet } = openLogAll('2020-01-02', 'Leg day\n\nSquat 140x5x3')
    expect(sheet.querySelector('[data-log-text-sessions]')).toBeNull()
    expect(button(sheet, 'Log all workouts')).toBeFalsy()
    act(() => { button(sheet, 'Continue').click() })
    expect(useUI.getState().sheets).toHaveLength(0)
    const A = useStore.getState().S.active
    expect(A).toMatchObject({ d: '2020-01-02', name: 'Leg day', routineIds: [] })
    expect(useStore.getState().S.workouts).toEqual([])
    finishAndSave()
    expect(useStore.getState().S.workouts).toHaveLength(1)
    expect(useStore.getState().S.active).toBeNull()
  })

  it('writes nothing until every session’s day passes', () => {
    useUI.setState({ toast: vi.fn() })
    logPastWorkoutSheet()
    const host = mountTopSheet()
    pickDate(host.querySelector('[data-datefield]'), '2020-01-02')
    act(() => { type(host.querySelector('input[type=time]'), '23:30') })
    act(() => { button(host, 'Log from text').click() })
    const sheet = mountTopSheet()
    typeText(sheet.querySelector('textarea'), '2020-01-02\n\nSquat 100x5\n\n2026-08-26\n\nBench 80x8')
    logAll(sheet)
    expect(useStore.getState().S.workouts).toEqual([])
    expect(useStore.getState().S.active).toBeNull()
    expect(sheet.querySelector('textarea').value).toContain('Bench 80x8')
    expect(useUI.getState().toast).toHaveBeenCalled()
  })

  it('removing a failed session after a partial save writes nothing twice', () => {
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nblah blah 100x5\n\n2020-01-04\n\nBench 80x8')
    logAll(sheet)
    const first = mountTopSheet()
    expect(first.textContent).toContain('Saved 2 of 3')
    expect(useStore.getState().S.workouts).toHaveLength(2)
    act(() => { button(first, 'Done').click() })
    typeText(sheet.querySelector('textarea'), '2020-01-02\n\nSquat 100x5\n\n2020-01-04\n\nBench 80x8')
    logAll(sheet)
    let top = mountTopSheet()
    while (top.textContent.includes('There is already a workout on that day.')) {
      act(() => { button(top, 'Add as second workout').click() })
      top = mountTopSheet()
    }
    expect(top.textContent).toContain('Workouts logged')
    expect(useStore.getState().S.workouts).toHaveLength(2)
  })

  it('shows a failed session reason in the language on screen, not raw English', () => {
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nblah blah 3x')
    _setLangState('de', { 'Nothing understood yet.': 'Noch nichts verstanden.' }, null, null)
    try {
      logAll(sheet)
      const summary = mountTopSheet()
      expect(summary.textContent).toContain('Noch nichts verstanden.')
      expect(summary.textContent).not.toContain('Cannot log a session with no understood exercises')
    } finally {
      _setLangState('en', {}, null, null)
    }
  })

  // A saved session has left the text, so the repaired failure is a question for the person
  // rather than a silent import: choosing New imports it, and the removed day stays saved.
  it('removing a saved session asks about the repaired failure, which is imported as new', () => {
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nblah blah 100x5\n\n2020-01-04\n\nBench 80x8')
    logAll(sheet)
    const first = mountTopSheet()
    expect(first.textContent).toContain('Saved 2 of 3')
    expect(useStore.getState().S.workouts).toHaveLength(2)
    act(() => { button(first, 'Done').click() })
    typeText(sheet.querySelector('textarea'), '2020-01-03\n\nBench 60x8\n\n2020-01-04\n\nBench 80x8')
    logAll(sheet)
    const review = mountTopSheet()
    const rows = reviewRows(review)
    expect(rows).toHaveLength(2)
    expect(rows[0].querySelectorAll('input[type="radio"]')).not.toHaveLength(0)
    expect(rows[1].querySelectorAll('input[type="radio"]')).toHaveLength(0)
    decideNew(rows[0])
    act(() => { button(review, 'Import').click() })
    const second = mountTopSheet()
    expect(second.textContent).not.toContain('stay as they are')
    expect(second.textContent).toContain('Workouts logged')
    expect(second.textContent).toContain('Saved 2 of 2')
    const saved = useStore.getState().S.workouts
    expect(saved).toHaveLength(3)
    expect(saved.map(w => w.d).sort()).toEqual(['2020-01-02', '2020-01-03', '2020-01-04'])
  })

  it('an edited session moved to an empty day is asked about, then imported as new', () => {
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nblah blah 100x5\n\n2020-01-04\n\nBench 80x8')
    logAll(sheet)
    const first = mountTopSheet()
    expect(first.textContent).toContain('Saved 2 of 3')
    expect(useStore.getState().S.workouts).toHaveLength(2)
    act(() => { button(first, 'Done').click() })
    // The saved squat day is edited and moved to an empty day; the failed session stays failed.
    typeText(sheet.querySelector('textarea'), '2020-01-05\n\nSquat 120x5\n\n2020-01-03\n\nblah blah 100x5\n\n2020-01-04\n\nBench 80x8')
    logAll(sheet)
    // The saved squat day left the text: the edited session is asked about, never written in silence.
    const review = mountTopSheet()
    const rows = reviewRows(review)
    expect(rows).toHaveLength(3)
    expect(rows[0].querySelectorAll('input[type="radio"]')).not.toHaveLength(0)
    expect(rows[1].querySelectorAll('input[type="radio"]')).toHaveLength(0)
    expect(rows[2].querySelectorAll('input[type="radio"]')).toHaveLength(0)
    decideNew(rows[0])
    act(() => { button(review, 'Import').click() })
    const second = mountTopSheet()
    expect(second.textContent).not.toContain('stay as they are')
    expect(second.textContent).toContain('Workouts logged')
    expect(second.textContent).toContain('Saved 2 of 3')
    // The old squat day stays, and the edited text is imported as its own workout.
    const saved = useStore.getState().S.workouts
    expect(saved).toHaveLength(3)
    expect(saved.map(w => w.d).sort()).toEqual(['2020-01-02', '2020-01-04', '2020-01-05'])
  })
})
