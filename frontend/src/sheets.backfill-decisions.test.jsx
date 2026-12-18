// @vitest-environment happy-dom
// Choosing explicitly for every session the core cannot match on its own: the Log all path of
// LogPastWorkout wired to lib/log-text-reconcile.js. A session reported as unmatched or
// ambiguous is a question for the person (new, replace a saved workout, or skip), asked before
// anything is written; confidently matched unchanged sessions are processed without asking.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { logPastWorkoutSheet, finishWorkoutSheet } from './sheets.jsx'
import { pickDate } from './components/DateField.test-util.js'
import { fmtDate } from './lib/format.js'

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
const closeTopSheet = () => {
  const top = useUI.getState().sheets.at(-1)
  act(() => { useUI.getState().closeSheet(top.id) })
}
// The review opened for sessions that need a decision, and its rows in order.
const decisionsOf = host => {
  expect(host.querySelector('[data-log-decisions]')).toBeTruthy()
  return [...host.querySelectorAll('[data-log-decision]')]
}
const decide = (row, action) => {
  const radio = row.querySelector(`input[type="radio"][value="${action}"]`)
  expect(radio).toBeTruthy()
  act(() => { radio.click() })
}
const replacePick = (row, id) => {
  const sel = row.querySelector('[data-log-replace-pick]')
  expect(sel).toBeTruthy()
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, id)
    sel.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
const importButton = host => button(host, 'Import')
const saved = () => useStore.getState().S.workouts

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 7, 26, 21, 0))
  useUI.setState({ sheets: [], toasts: [] })
  useStore.setState(s => ({ S: { ...s.S, unit: 'kg', active: null, routines: [], workouts: [], customEx: [], exAliases: {}, exWeights: {} } }))
  document.body.innerHTML = ''
})
afterEach(() => { act(() => { mounted.splice(0).forEach(root => root.unmount()) }); vi.useRealTimers() })

describe('explicit decisions for sessions the core reports', () => {
  // Open review finding: after a partial save, a genuinely new session that reused an
  // exercise from a removed saved session was silently skipped (warned about as an edited
  // orphan, then never saved). A saved session has left the text, so the new session is now a
  // question for the person; choosing New imports it, with no silent skip.
  it('imports a new session reusing an exercise from a removed saved session, instead of skipping it', () => {
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nblah blah 100x5\n\n2020-01-04\n\nBench 80x8')
    logAll(sheet)
    const first = mountTopSheet()
    expect(first.textContent).toContain('Saved 2 of 3')
    act(() => { button(first, 'Done').click() })
    // The saved squat day is gone from the text; a new squat session reuses its exercise.
    typeText(sheet.querySelector('textarea'), '2020-01-05\n\nSquat 110x5\n\n2020-01-04\n\nBench 80x8')
    logAll(sheet)
    // The saved squat day left the text: the new session is asked about, the untouched one is not.
    const review = mountTopSheet()
    const rows = decisionsOf(review)
    expect(rows).toHaveLength(2)
    expect(rows[0].querySelectorAll('input[type="radio"]')).not.toHaveLength(0)
    expect(rows[1].querySelectorAll('input[type="radio"]')).toHaveLength(0)
    decide(rows[0], 'new')
    act(() => { importButton(review).click() })
    const summary = mountTopSheet()
    expect(summary.textContent).not.toContain('stay as they are')
    expect(summary.textContent).toContain('Workouts logged')
    expect(summary.textContent).toContain('Saved 2 of 2')
    expect(saved().map(w => w.d).sort()).toEqual(['2020-01-02', '2020-01-04', '2020-01-05'])
    expect(saved().find(w => w.d === '2020-01-05').entries.map(e => e.id)).toEqual(['0043'])
  })

  it('asks per session for two identical sessions, and imports both when both are new', () => {
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-02\n\nSquat 100x5')
    logAll(sheet)
    const review = mountTopSheet()
    const rows = decisionsOf(review)
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(row.querySelectorAll('input[type="radio"]')).not.toHaveLength(0)
    expect(importButton(review).disabled).toBe(true)
    decide(rows[0], 'new')
    decide(rows[1], 'new')
    expect(importButton(review).disabled).toBe(false)
    act(() => { importButton(review).click() })
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Saved 2 of 2')
    expect(saved()).toHaveLength(2)
    expect(saved().map(w => w.d)).toEqual(['2020-01-02', '2020-01-02'])
    expect(saved()[0].id).not.toBe(saved()[1].id)
  })

  it('asks again when ambiguous rows are replaced by different sessions', () => {
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-02\n\nSquat 100x5')
    logAll(sheet)
    const first = mountTopSheet()
    const rows = decisionsOf(first)
    decide(rows[0], 'new')
    decide(rows[1], 'new')
    act(() => { importButton(first).click() })
    expect(mountTopSheet().textContent).toContain('Saved 2 of 2')
    expect(saved()).toHaveLength(2)
    // Different twins take the same ambiguous rows: the old decisions must not apply.
    typeText(sheet.querySelector('textarea'), '2020-01-03\n\nBench 80x8\n\n2020-01-03\n\nBench 80x8')
    logAll(sheet)
    const review = mountTopSheet()
    const again = decisionsOf(review)
    expect(again).toHaveLength(2)
    expect([...review.querySelectorAll('input[type="radio"]')].some(r => r.checked)).toBe(false)
    expect(importButton(review).disabled).toBe(true)
    decide(again[0], 'new')
    decide(again[1], 'new')
    act(() => { importButton(review).click() })
    expect(mountTopSheet().textContent).toContain('Saved 2 of 2')
    expect(saved()).toHaveLength(4)
  })

  it('stays disabled until every unresolved session has a decision', () => {
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-02\n\nSquat 100x5')
    logAll(sheet)
    const review = mountTopSheet()
    const rows = decisionsOf(review)
    expect(importButton(review).disabled).toBe(true)
    expect(review.textContent).toContain('Decide for every workout to continue.')
    decide(rows[0], 'new')
    expect(importButton(review).disabled).toBe(true)
    decide(rows[1], 'skip')
    expect(importButton(review).disabled).toBe(false)
    act(() => { importButton(review).click() })
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Saved 1 of 2')
    expect(summary.textContent).toContain('Skipped')
    expect(saved()).toHaveLength(1)
  })

  it('a replace without a picked workout, or two replaces of one workout, keep the import disabled', () => {
    useStore.setState(s => ({ S: { ...s.S, workouts: [{ id: 'old', d: '2020-01-09', start: 1, end: 2, name: 'Old', entries: [], prs: [] }] } }))
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-02\n\nSquat 100x5')
    logAll(sheet)
    const review = mountTopSheet()
    const rows = decisionsOf(review)
    decide(rows[0], 'replace')
    decide(rows[1], 'new')
    // No workout picked for the replace yet: nothing can be written.
    expect(importButton(review).disabled).toBe(true)
    replacePick(rows[0], 'old')
    expect(importButton(review).disabled).toBe(false)
    // Both rows replacing the same saved workout would write it twice.
    decide(rows[1], 'replace')
    replacePick(rows[1], 'old')
    expect(importButton(review).disabled).toBe(true)
    expect(review.textContent).toContain('Two sessions would write to the same workout. Pick different targets.')
    decide(rows[1], 'new')
    expect(importButton(review).disabled).toBe(false)
    act(() => { importButton(review).click() })
    expect(mountTopSheet().textContent).toContain('Saved 2 of 2')
    expect(saved().find(w => w.id === 'old')).toBeFalsy()
    expect(saved()).toHaveLength(2)
  })

  it('cancelling the review writes nothing', () => {
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-02\n\nSquat 100x5')
    logAll(sheet)
    const before = useUI.getState().sheets.length
    const review = mountTopSheet()
    const rows = decisionsOf(review)
    decide(rows[0], 'new')
    act(() => { button(review, 'Cancel').click() })
    expect(saved()).toEqual([])
    expect(useStore.getState().S.active).toBeNull()
    expect(useUI.getState().sheets.length).toBe(before - 1)
    expect(sheet.querySelector('textarea').value).toContain('Squat 100x5')
  })
})

describe('replace decisions', () => {
  it('asks again if a same-day target changes while the choice is open', () => {
    const target = { id: 'old', name: 'Original', d: '2020-01-02', entries: [] }
    useStore.setState(s => ({ S: { ...s.S, workouts: [target] } }))
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nBench 80x8')
    logAll(sheet)
    const prompt = mountTopSheet()
    const edited = { ...target, name: 'Updated' }
    act(() => { useStore.setState(s => ({ S: { ...s.S, workouts: [edited] } })) })
    act(() => { button(prompt, 'Replace').click() })
    expect(saved()).toEqual([edited])
    logAll(sheet)
    expect(mountTopSheet().textContent).toContain('Updated')
  })

  it('shows differing set values and requires a new review after the target is edited in another tab', () => {
    const record = (id, w) => ({ id, d: '2020-01-01', entries: [{ id: '0043', sets: [{ w, r: 5, done: true }] }] })
    const original = [record('light', 60), record('heavy', 100)]
    useStore.setState(s => ({ S: { ...s.S, workouts: original } }))
    const { sheet } = openLogAll('2020-01-02', 'Squat 100x5\n\n2020-01-03\n\nBench 80x8')
    logAll(sheet)
    const review = mountTopSheet()
    const [row] = decisionsOf(review)
    decide(row, 'replace')
    replacePick(row, 'heavy')
    const preview = row.querySelector('[data-log-replace-compare]').firstElementChild.textContent
    const edited = [original[0], record('heavy', 110)]
    act(() => { useStore.setState(s => ({ S: { ...s.S, workouts: edited } })) })
    act(() => { importButton(review).click() })
    expect(saved()).toEqual(edited)
    expect(preview).toContain('100')
    logAll(sheet)
    const next = mountTopSheet()
    expect(importButton(next).disabled).toBe(true)
    expect(next.querySelector('[data-log-replace-pick]')).toBeNull()
  })

  it('discards the review if the account changed even when a target id still exists', () => {
    const user = useStore.getState().user
    const target = { id: 'target', d: '2020-01-01', entries: [] }
    useStore.setState(s => ({ S: { ...s.S, workouts: [target] } }))
    const { sheet } = openLogAll('2020-01-02', 'Squat 100x5\n\n2020-01-03\n\nBench 80x8')
    logAll(sheet)
    const review = mountTopSheet()
    const [row] = decisionsOf(review)
    decide(row, 'replace')
    replacePick(row, 'target')
    try {
      act(() => { useStore.setState({ user: { id: 'other' } }) })
      act(() => { importButton(review).click() })
      expect(saved()).toEqual([target])
      expect(useUI.getState().sheets).toHaveLength(0)
    } finally {
      act(() => { useStore.setState({ user }) })
    }
  })

  it('identifies unnamed twins by date, exercise, completed sets, local time and a stable tie-breaker', () => {
    const entries = [{ id: '0043', sets: [{ done: true }, { done: false }] }]
    const records = [undefined, '  ', null, 42, '  My session  '].map((name, i) => ({
      id: 'target-' + i, name, d: '2020-01-01', entries, start: +new Date(2020, 0, 1, i === 2 ? 14 : 9, 15),
    }))
    useStore.setState(s => ({ S: { ...s.S, workouts: records } }))
    const before = JSON.stringify(saved())
    const { sheet } = openLogAll('2020-01-02', 'Squat 100x5\n\n2020-01-03\n\nBench 80x8')
    logAll(sheet)
    const review = mountTopSheet()
    const [row] = decisionsOf(review)
    decide(row, 'replace')
    const select = row.querySelector('[data-log-replace-pick]')
    expect(select.value).toBe('')
    const labels = [...select.options].slice(1).map(o => o.textContent)
    expect(new Set(labels).size).toBe(records.length)
    for (const label of labels.slice(0, 4)) {
      expect(label).toContain('Freestyle')
      expect(label).toContain('2020')
      expect(label).toMatch(/squat/i)
      expect(label).toContain('1 set')
      expect(label).toContain(':15')
    }
    expect(labels[4]).toContain('My session')
    expect(labels[4]).not.toContain('  My session  ')
    replacePick(row, 'target-1')
    expect(row.querySelector('[data-log-replace-compare]').textContent).toContain(labels[1])
    act(() => { button(review, 'Cancel').click() })
    expect(JSON.stringify(saved())).toBe(before)
  })

  it('explains why there is no replacement choice with empty history', () => {
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-02\n\nSquat 100x5')
    logAll(sheet)
    const [row] = decisionsOf(mountTopSheet())
    expect(row.querySelector('input[value="replace"]').disabled).toBe(true)
    expect(row.textContent).toContain('No workouts yet.')
  })

  it('lands on the chosen workout and touches nothing else', () => {
    useStore.setState(s => ({ S: { ...s.S, workouts: [
      { id: 'keep', d: '2020-01-02', start: 1, end: 2, name: 'Old legs', entries: [], prs: [] },
      { id: 'drop', d: '2020-01-03', start: 3, end: 4, name: 'Old push', entries: [], prs: [] },
    ] } }))
    // The first session names no day, so it resolves on the picked day and needs a decision.
    const { sheet } = openLogAll('2020-01-02', 'Squat 100x5\n\n2020-01-03\n\nBench 80x8')
    logAll(sheet)
    const review = mountTopSheet()
    const rows = decisionsOf(review)
    expect(rows).toHaveLength(2)
    expect(rows[0].querySelectorAll('input[type="radio"]')).not.toHaveLength(0)
    expect(rows[1].querySelectorAll('input[type="radio"]')).toHaveLength(0)
    decide(rows[0], 'replace')
    // The existing workout and the edited session side by side, saying what replacing does.
    replacePick(rows[0], 'drop')
    const compare = rows[0].querySelector('[data-log-replace-compare]')
    expect(compare).toBeTruthy()
    expect(compare.textContent).toContain('Existing workout')
    expect(compare.textContent).toContain('Edited session')
    expect(compare.textContent).toContain('Old push')
    expect(rows[0].textContent).toContain('Replacing re-logs the sets.')
    act(() => { importButton(review).click() })
    // The matched bench day lands on its occupied day through the same-day question.
    const sameDay = mountTopSheet()
    expect(sameDay.textContent).toContain('Workout 2 of 2')
    act(() => { button(sameDay, 'Add as second workout').click() })
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Saved 2 of 2')
    expect(summary.querySelector('[data-log-all-replaced]')).toBeTruthy()
    expect(saved().find(w => w.id === 'drop')).toBeFalsy()
    expect(saved().find(w => w.id === 'keep')).toBeTruthy()
    expect(saved().filter(w => w.d === '2020-01-02')).toHaveLength(2)
    expect(saved().filter(w => w.d === '2020-01-03')).toHaveLength(1)
    const squat = saved().find(w => w.d === '2020-01-02' && w.id !== 'keep')
    expect(squat.entries.map(e => e.id)).toEqual(['0043'])
  })

  it('replaces across days, carrying the photos, videos and note onto the new record', () => {
    const ref = n => ({ kind: 'image', hash: String(n).repeat(64), mime: 'image/webp', size: 10, width: 8, height: 6, at: 1 })
    useStore.setState(s => ({ S: { ...s.S, workouts: [
      { id: 'old', d: '2020-01-06', start: 1, end: 2, name: 'Old press', note: 'felt the knee', media: [ref(3)], entries: [], prs: [] },
    ] } }))
    // A session naming two days resolves on the picked day and needs a decision.
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-06\n2020-01-07\n\nBench 80x8')
    logAll(sheet)
    const review = mountTopSheet()
    const rows = decisionsOf(review)
    decide(rows[1], 'replace')
    replacePick(rows[1], 'old')
    act(() => { importButton(review).click() })
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Saved 2 of 2')
    expect(saved().find(w => w.id === 'old')).toBeFalsy()
    expect(saved()).toHaveLength(2)
    const moved = saved().find(w => w.d === '2020-01-02' && w.entries.some(e => e.id === '0025'))
    expect(moved.note).toContain('felt the knee')
    expect((moved.media || []).length).toBe(1)
  })

  it('a new decision on an occupied day still asks the same-day question', () => {
    useStore.setState(s => ({ S: { ...s.S, workouts: [{ id: 'old', d: '2020-01-02', start: 1, end: 2, name: 'Old', entries: [], prs: [] }] } }))
    const { sheet } = openLogAll('2020-01-02', 'Squat 100x5\n\n2020-01-03\n\nBench 80x8')
    logAll(sheet)
    const review = mountTopSheet()
    const rows = decisionsOf(review)
    decide(rows[0], 'new')
    act(() => { importButton(review).click() })
    const sameDay = mountTopSheet()
    expect(sameDay.textContent).toContain('There is already a workout on that day.')
    expect(sameDay.textContent).toContain('Workout 1 of 2')
    act(() => { button(sameDay, 'Add as second workout').click() })
    expect(mountTopSheet().textContent).toContain('Saved 2 of 2')
    expect(saved().filter(w => w.d === '2020-01-02')).toHaveLength(2)
  })

  it('a same-day question never offers a workout an explicit decision already replaces', () => {
    useStore.setState(s => ({ S: { ...s.S, workouts: [{ id: 'old', d: '2020-01-03', start: 1, end: 2, name: 'Old', entries: [], prs: [] }] } }))
    // The first session names no day, so it resolves on the picked day and needs a decision.
    const { sheet } = openLogAll('2020-01-03', 'Squat 100x5\n\n2020-01-03\n\nBench 80x8')
    logAll(sheet)
    const review = mountTopSheet()
    const rows = decisionsOf(review)
    expect(rows).toHaveLength(2)
    decide(rows[0], 'replace')
    replacePick(rows[0], 'old')
    act(() => { importButton(review).click() })
    // The review's collision check knows nothing of same-day picks: the question for the other
    // session must not offer the workout the first one is already replacing.
    const sameDay = mountTopSheet()
    expect(sameDay.textContent).toContain('Workout 2 of 2')
    expect(button(sameDay, 'Replace')).toBeFalsy()
    act(() => { button(sameDay, 'Add as second workout').click() })
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Saved 2 of 2')
    expect(saved().find(w => w.id === 'old')).toBeFalsy()
    expect(saved().filter(w => w.d === '2020-01-03')).toHaveLength(2)
  })

  it('overlapping days are decided independently', () => {
    // Both sessions land on the picked day: one dateless, one naming it.
    const { sheet } = openLogAll('2020-01-02', 'Squat 100x5\n\n2020-01-02\n\nBench 80x8')
    logAll(sheet)
    const review = mountTopSheet()
    const rows = decisionsOf(review)
    expect(rows[0].querySelectorAll('input[type="radio"]')).not.toHaveLength(0)
    expect(rows[1].querySelectorAll('input[type="radio"]')).toHaveLength(0)
    decide(rows[0], 'new')
    act(() => { importButton(review).click() })
    expect(mountTopSheet().textContent).toContain('Saved 2 of 2')
    expect(saved()).toHaveLength(2)
    expect(saved().map(w => w.d)).toEqual(['2020-01-02', '2020-01-02'])
    expect(saved()[0].id).not.toBe(saved()[1].id)
  })
})

describe('editing and resubmitting', () => {
  it('shared exercises do not confuse the import', () => {
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\nBench 80x8\n\n2020-01-03\n\nblah blah 100x5')
    logAll(sheet)
    const first = mountTopSheet()
    expect(first.textContent).toContain('Saved 1 of 2')
    act(() => { button(first, 'Done').click() })
    // The failed day is repaired with an exercise the saved day already holds.
    typeText(sheet.querySelector('textarea'), '2020-01-02\n\nSquat 100x5\nBench 80x8\n\n2020-01-03\n\nBench 60x8')
    logAll(sheet)
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Saved 2 of 2')
    expect(saved().map(w => w.d).sort()).toEqual(['2020-01-02', '2020-01-03'])
  })

  it('a deleted session stays deleted on resubmission', () => {
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nblah blah 100x5\n\n2020-01-04\n\nBench 80x8')
    logAll(sheet)
    const first = mountTopSheet()
    expect(first.textContent).toContain('Saved 2 of 3')
    act(() => { button(first, 'Done').click() })
    typeText(sheet.querySelector('textarea'), '2020-01-02\n\nSquat 100x5\n\n2020-01-04\n\nBench 80x8')
    logAll(sheet)
    // The saved days are recognised; nothing asks, nothing is written twice.
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Workouts logged')
    expect(summary.textContent).toContain('Saved 2 of 2')
    expect(summary.querySelectorAll('[data-log-all-unchanged]')).toHaveLength(2)
    expect(saved()).toHaveLength(2)
  })

  it('reordered sessions keep their identity', () => {
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nBench 80x8\n\n2020-01-04\n\nblah blah 100x5')
    logAll(sheet)
    const first = mountTopSheet()
    expect(first.textContent).toContain('Saved 2 of 3')
    act(() => { button(first, 'Done').click() })
    typeText(sheet.querySelector('textarea'), '2020-01-03\n\nBench 80x8\n\n2020-01-02\n\nSquat 100x5\n\n2020-01-04\n\nblah blah 100x5')
    logAll(sheet)
    // Same sessions, another order: nothing asks.
    expect(mountTopSheet().textContent).toContain('Workouts logged')
    expect(saved()).toHaveLength(2)
    logAll(sheet)
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Saved 2 of 3')
    expect(saved()).toHaveLength(2)
  })

  it('ids survive the text sheet being reopened', () => {
    const { host, sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nblah blah 100x5')
    logAll(sheet)
    const first = mountTopSheet()
    expect(first.textContent).toContain('Saved 1 of 2')
    act(() => { button(first, 'Done').click() })
    closeTopSheet()
    expect(host.querySelector('h3').textContent).toBe('Log a past workout')
    act(() => { button(host, 'Log from text').click() })
    const again = mountTopSheet()
    typeText(again.querySelector('textarea'), '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nblah blah 100x5')
    logAll(again)
    // Both sessions are recognised across the reopening: no review, no same-day question.
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Workouts logged')
    expect(summary.textContent).toContain('Saved 1 of 2')
    expect(saved()).toHaveLength(1)
  })

  it('a repeated submission writes nothing twice and does not ask again', () => {
    const { sheet } = openLogAll('2020-01-02', 'Squat 100x5\n\n2020-01-03\n\nblah blah 100x5')
    logAll(sheet)
    const review = mountTopSheet()
    const rows = decisionsOf(review)
    decide(rows[0], 'new')
    act(() => { importButton(review).click() })
    const first = mountTopSheet()
    expect(first.textContent).toContain('Saved 1 of 2')
    const id = saved()[0].id
    act(() => { button(first, 'Done').click() })
    logAll(sheet)
    // Both sessions are recognised, decisions included: straight to the summary.
    const second = mountTopSheet()
    expect(second.textContent).toContain('Workouts logged')
    expect(second.textContent).toContain('Saved 1 of 2')
    expect(saved()).toHaveLength(1)
    expect(saved()[0].id).toBe(id)
  })

  it('a second submission while the review is open does nothing', () => {
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-02\n\nSquat 100x5')
    logAll(sheet)
    expect(useUI.getState().sheets).toHaveLength(3)
    const review = mountTopSheet()
    decisionsOf(review)
    logAll(sheet)
    expect(useUI.getState().sheets).toHaveLength(3)
    const rows = decisionsOf(review)
    decide(rows[0], 'new')
    decide(rows[1], 'new')
    act(() => { importButton(review).click() })
    expect(mountTopSheet().textContent).toContain('Saved 2 of 2')
    expect(saved()).toHaveLength(2)
  })

  it('a failed save is reported with its reason and stays retryable', () => {
    const { sheet } = openLogAll('2020-01-02', 'Squat 100x5\n\n2020-01-03\n\nblah blah 3x')
    logAll(sheet)
    const review = mountTopSheet()
    decide(decisionsOf(review)[0], 'new')
    act(() => { importButton(review).click() })
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Saved 1 of 2')
    expect(summary.textContent).toContain('Nothing understood yet.')
    expect(summary.querySelector('[data-log-all-failed]')).toBeTruthy()
    expect(sheet.querySelector('textarea').value).toContain('blah blah 3x')
    act(() => { button(summary, 'Try again').click() })
    expect(mountTopSheet().textContent).toContain('Saved 1 of 2')
    expect(saved()).toHaveLength(1)
  })
})

describe('the summary and the single session', () => {
  it('reports what happened by kind: new, replaced, unchanged, skipped and failed', () => {
    useStore.setState(s => ({ S: { ...s.S, workouts: [{ id: 'old', d: '2020-01-06', start: 1, end: 2, name: 'Old', entries: [], prs: [] }] } }))
    const { sheet } = openLogAll('2020-01-02',
      'Squat 100x5\n\n2020-01-03\n\nBench 80x8\n\n2020-01-06\n2020-01-07\n\nBench 60x8\n\n2199-01-01\n\nSquat 90x5\n\n2020-01-08\n\nblah blah 3x')
    logAll(sheet)
    const review = mountTopSheet()
    const rows = decisionsOf(review)
    expect(rows).toHaveLength(5)
    decide(rows[0], 'new')
    expect(rows[1].querySelectorAll('input[type="radio"]')).toHaveLength(0)
    decide(rows[2], 'replace')
    replacePick(rows[2], 'old')
    decide(rows[3], 'skip')
    // The last session is matched but understands nothing: it fails without asking.
    expect(rows[4].querySelectorAll('input[type="radio"]')).toHaveLength(0)
    act(() => { importButton(review).click() })
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Saved 3 of 5')
    expect(summary.querySelector('[data-log-all-new]')).toBeTruthy()
    expect(summary.querySelector('[data-log-all-replaced]')).toBeTruthy()
    expect(summary.querySelector('[data-log-all-unchanged]')).toBeTruthy()
    expect(summary.querySelector('[data-log-all-skipped]')).toBeTruthy()
    expect(summary.querySelector('[data-log-all-failed]')).toBeTruthy()
    expect(summary.querySelector('[data-log-all-new]').textContent).toContain('New workout')
    expect(summary.querySelector('[data-log-all-replaced]').textContent).toContain('Replaced')
    expect(summary.querySelector('[data-log-all-unchanged]').textContent).toContain('Unchanged')
    expect(button(summary, 'Try again')).toBeTruthy()
    expect(saved().find(w => w.id === 'old')).toBeFalsy()
    expect(saved()).toHaveLength(3)
  })

  // Identity-anchored days replaced the corrected-day decision: the preview holds the
  // correction while the row has no decision, so identity stays the text day (no review)
  // and the held day resolves after the decisions, landing on the corrected day.
  it('a held correction resolves after the decisions, and lands on the corrected day', async () => {
    const { pickDate: pick } = await import('./components/DateField.test-util.js')
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nBench 80x8')
    const tabs = () => [...sheet.querySelectorAll('[data-log-text-sessions] button')]
    expect(pick(sheet.querySelector('[data-log-text-date] [data-datefield]'), '2020-01-09')).toBe(true)
    expect(tabs()).toHaveLength(2)
    logAll(sheet)
    expect(mountTopSheet().textContent).toContain('Saved 2 of 2')
    expect(saved().map(w => w.d).sort()).toEqual(['2020-01-03', '2020-01-09'])
  })

  it('single-session importing behaves exactly as today', () => {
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
})

describe('a corrected day and identity', () => {
  // Codex finding: a session saved with a corrected day lost its identity when another session
  // was repaired, because the preview sent the corrected day as `iso` once the row was matched
  // and the parsed day while it was not. Identity must not depend on whether the correction is
  // held or applied.
  it('a saved session with a corrected day is not imported again when another session is repaired', async () => {
    const { pickDate: pick } = await import('./components/DateField.test-util.js')
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nblah blah 100x5')
    expect(pick(sheet.querySelector('[data-log-text-date] [data-datefield]'), '2020-01-09')).toBe(true)
    logAll(sheet)
    const first = mountTopSheet()
    expect(first.textContent).toContain('Saved 1 of 2')
    expect(saved().map(w => w.d)).toEqual(['2020-01-09'])
    act(() => { button(first, 'Done').click() })
    // Only the failed session is repaired; the corrected one is untouched.
    typeText(sheet.querySelector('textarea'), '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nBench 80x8')
    logAll(sheet)
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Saved 2 of 2')
    expect(saved().map(w => w.d).sort()).toEqual(['2020-01-03', '2020-01-09'])
  })
})

describe('a saved session whose day is corrected afterwards', () => {
  // Codex finding on 8a6d43cee: after a partial save, correcting a saved session's day in the
  // retained preview was silently ignored on resubmission. Identity and the saved outcome were
  // unchanged, so the row was reported as already saved and the correction was dropped.
  it('is asked about, not reported as already saved', async () => {
    const { pickDate: pick } = await import('./components/DateField.test-util.js')
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nblah blah 100x5')
    logAll(sheet)
    const first = mountTopSheet()
    expect(first.textContent).toContain('Saved 1 of 2')
    const savedId = saved()[0].id
    act(() => { button(first, 'Done').click() })
    // The failed session is repaired, and the saved squat day is corrected to January 9.
    typeText(sheet.querySelector('textarea'), '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nBench 80x8')
    expect(pick(sheet.querySelector('[data-log-text-date] [data-datefield]'), '2020-01-09')).toBe(true)
    logAll(sheet)
    // The saved workout no longer satisfies the revised submission: the person decides.
    const review = mountTopSheet()
    const rows = decisionsOf(review)
    expect(rows).toHaveLength(2)
    expect(rows[0].querySelectorAll('input[type="radio"]')).not.toHaveLength(0)
    expect(rows[1].querySelectorAll('input[type="radio"]')).toHaveLength(0)
    decide(rows[0], 'replace')
    replacePick(rows[0], savedId)
    // The review shows the day that will be written, not the day the text names: the comparison
    // must not hide the only value that changed.
    expect(rows[0].textContent).toContain(fmtDate('2020-01-09', true, true))
    const compare = rows[0].querySelector('[data-log-replace-compare]')
    expect(compare.textContent).toContain(fmtDate('2020-01-02', true, true))
    expect(compare.textContent).toContain(fmtDate('2020-01-09', true, true))
    act(() => { importButton(review).click() })
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Saved 2 of 2')
    expect(saved().map(w => w.d).sort()).toEqual(['2020-01-03', '2020-01-09'])
  })

  it('can be imported as another workout, and is not asked again afterwards', async () => {
    const { pickDate: pick } = await import('./components/DateField.test-util.js')
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nblah blah 100x5')
    logAll(sheet)
    const first = mountTopSheet()
    expect(first.textContent).toContain('Saved 1 of 2')
    act(() => { button(first, 'Done').click() })
    // The failed session stays failed, so the sheet stays open for a second submission.
    expect(pick(sheet.querySelector('[data-log-text-date] [data-datefield]'), '2020-01-09')).toBe(true)
    logAll(sheet)
    const review = mountTopSheet()
    decide(decisionsOf(review)[0], 'new')
    act(() => { importButton(review).click() })
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Saved 1 of 2')
    // The old workout stays, and the corrected day is a second one.
    expect(saved().map(w => w.d).sort()).toEqual(['2020-01-02', '2020-01-09'])
    act(() => { button(summary, 'Done').click() })
    logAll(sheet)
    // Nothing changed since: no question, nothing written twice.
    const again = mountTopSheet()
    expect(again.textContent).toContain('Workouts logged')
    expect(again.textContent).toContain('Saved 1 of 2')
    expect(saved().map(w => w.d).sort()).toEqual(['2020-01-02', '2020-01-09'])
  })

  it('is asked again when its day is corrected a second time', async () => {
    const { pickDate: pick } = await import('./components/DateField.test-util.js')
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nblah blah 100x5')
    logAll(sheet)
    const first = mountTopSheet()
    expect(first.textContent).toContain('Saved 1 of 2')
    act(() => { button(first, 'Done').click() })
    expect(pick(sheet.querySelector('[data-log-text-date] [data-datefield]'), '2020-01-09')).toBe(true)
    logAll(sheet)
    const review = mountTopSheet()
    decide(decisionsOf(review)[0], 'new')
    act(() => { importButton(review).click() })
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Saved 1 of 2')
    act(() => { button(summary, 'Done').click() })
    // A second correction: the answer was for January 9, not for this.
    expect(pick(sheet.querySelector('[data-log-text-date] [data-datefield]'), '2020-01-12')).toBe(true)
    logAll(sheet)
    const second = mountTopSheet()
    decide(decisionsOf(second)[0], 'skip')
    act(() => { importButton(second).click() })
    const last = mountTopSheet()
    expect(last.textContent).toContain('Saved 0 of 2')
    expect(saved().map(w => w.d).sort()).toEqual(['2020-01-02', '2020-01-09'])
  })

  it('can be left as it is, and is not asked again afterwards', async () => {
    const { pickDate: pick } = await import('./components/DateField.test-util.js')
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nblah blah 100x5')
    logAll(sheet)
    const first = mountTopSheet()
    expect(first.textContent).toContain('Saved 1 of 2')
    act(() => { button(first, 'Done').click() })
    expect(pick(sheet.querySelector('[data-log-text-date] [data-datefield]'), '2020-01-09')).toBe(true)
    logAll(sheet)
    const review = mountTopSheet()
    decide(decisionsOf(review)[0], 'skip')
    act(() => { importButton(review).click() })
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Saved 0 of 2')
    expect(summary.textContent).toContain('Skipped')
    expect(saved().map(w => w.d)).toEqual(['2020-01-02'])
    act(() => { button(summary, 'Done').click() })
    logAll(sheet)
    // The answer stands for the corrected submission: no question, nothing written.
    const again = mountTopSheet()
    expect(again.textContent).toContain('Workouts logged')
    expect(again.textContent).toContain('Saved 0 of 2')
    expect(saved().map(w => w.d)).toEqual(['2020-01-02'])
  })
})

describe('a session edited after it was saved', () => {
  // Codex finding on cc5fb92d3: content registered since the last submission (the preview
  // registers what is typed, and the submission registered what was read before reconciling)
  // made an edited session look already seen, so the review was bypassed and a second workout
  // was written beside the record it was edited from.
  it('is reviewed, so it can replace the record it was edited from', () => {
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nblah blah 100x5')
    logAll(sheet)
    const first = mountTopSheet()
    expect(first.textContent).toContain('Saved 1 of 2')
    const savedId = saved()[0].id
    act(() => { button(first, 'Done').click() })
    // The saved squat session is edited: another day, other reps. The failed one is untouched.
    typeText(sheet.querySelector('textarea'), '2020-01-05\n\nSquat 120x5\n\n2020-01-03\n\nblah blah 100x5')
    logAll(sheet)
    const review = mountTopSheet()
    const rows = decisionsOf(review)
    expect(rows).toHaveLength(2)
    expect(rows[0].querySelectorAll('input[type="radio"]')).not.toHaveLength(0)
    expect(rows[1].querySelectorAll('input[type="radio"]')).toHaveLength(0)
    decide(rows[0], 'replace')
    replacePick(rows[0], savedId)
    act(() => { importButton(review).click() })
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Saved 1 of 2')
    expect(saved().map(w => w.d)).toEqual(['2020-01-05'])
  })
})

describe('a day anchored to a replacement in a cancelled submission', () => {
  // Codex finding on b3e147aec: a cancelled submission had already stored the day it resolved in
  // the replacement's anchor, and that anchor then won over the text's own day on a later edit.
  it('does not override the day of a later edit', () => {
    useStore.setState(s => ({ S: { ...s.S, workouts: [{ id: 'old', d: '2020-01-03', start: 1, end: 2, name: 'Old', entries: [], prs: [] }] } }))
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nblah blah 100x5')
    logAll(sheet)
    const first = mountTopSheet()
    expect(first.textContent).toContain('There is already a workout on that day.')
    act(() => { button(first, 'Add as second workout').click() })
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Saved 1 of 2')
    const savedId = saved().find(w => w.d === '2020-01-02').id
    act(() => { button(summary, 'Done').click() })
    // The saved squat is edited to January 5 and replaces its own record; the other session's
    // same-day question is then cancelled, so nothing is written.
    typeText(sheet.querySelector('textarea'), '2020-01-05\n\nSquat 120x5\n\n2020-01-03\n\nblah blah 100x5')
    logAll(sheet)
    const review = mountTopSheet()
    const rows = decisionsOf(review)
    decide(rows[0], 'replace')
    replacePick(rows[0], savedId)
    act(() => { importButton(review).click() })
    const prompt = mountTopSheet()
    expect(prompt.textContent).toContain('There is already a workout on that day.')
    act(() => { button(prompt, 'Cancel').click() })
    expect(saved().map(w => w.d).sort()).toEqual(['2020-01-02', '2020-01-03'])
    // The text date changes to January 6 and the same workout is chosen again.
    typeText(sheet.querySelector('textarea'), '2020-01-06\n\nSquat 120x5\n\n2020-01-03\n\nblah blah 100x5')
    logAll(sheet)
    const again = mountTopSheet()
    const asked = decisionsOf(again)
    expect(asked[0].textContent).toContain(fmtDate('2020-01-06', true, true))
    decide(asked[0], 'replace')
    replacePick(asked[0], savedId)
    act(() => { importButton(again).click() })
    const second = mountTopSheet()
    act(() => { button(second, 'Add as second workout').click() })
    const last = mountTopSheet()
    expect(last.textContent).toContain('Saved 1 of 2')
    expect(saved().map(w => w.d).sort()).toEqual(['2020-01-03', '2020-01-06'])
  })
})

describe('a saved outcome whose workout is gone', () => {
  // Codex finding on 182459312: an earlier successful outcome can outlive the workout it names
  // (a replacement removes it), so the row was reported as saved and silently skipped.
  it('is asked about when its workout was replaced by another submission', () => {
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nblah blah 100x5')
    logAll(sheet)
    const first = mountTopSheet()
    expect(first.textContent).toContain('Saved 1 of 2')
    const savedId = saved()[0].id
    act(() => { button(first, 'Done').click() })
    // The squat is edited to January 5 and replaces its own January 2 record.
    typeText(sheet.querySelector('textarea'), '2020-01-05\n\nSquat 120x5\n\n2020-01-03\n\nblah blah 100x5')
    logAll(sheet)
    const review = mountTopSheet()
    const rows = decisionsOf(review)
    decide(rows[0], 'replace')
    replacePick(rows[0], savedId)
    act(() => { importButton(review).click() })
    const second = mountTopSheet()
    expect(second.textContent).toContain('Saved 1 of 2')
    expect(saved().map(w => w.d)).toEqual(['2020-01-05'])
    act(() => { button(second, 'Done').click() })
    // The original text comes back and the failed session is repaired.
    typeText(sheet.querySelector('textarea'), '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nBench 80x8')
    logAll(sheet)
    // The January 2 outcome names a workout that no longer exists: it is asked about again.
    const again = mountTopSheet()
    const asked = decisionsOf(again)
    expect(asked[0].querySelectorAll('input[type="radio"]')).not.toHaveLength(0)
    decide(asked[0], 'new')
    decide(asked[1], 'new')
    act(() => { importButton(again).click() })
    const last = mountTopSheet()
    expect(last.textContent).toContain('Saved 2 of 2')
    expect(saved().map(w => w.d).sort()).toEqual(['2020-01-02', '2020-01-03', '2020-01-05'])
  })

  it('is asked about when its workout was deleted', () => {
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nblah blah 100x5')
    logAll(sheet)
    const first = mountTopSheet()
    expect(first.textContent).toContain('Saved 1 of 2')
    act(() => { button(first, 'Done').click() })
    // The saved workout is gone (deleted here, as another device or a sync could do).
    useStore.setState(s => ({ S: { ...s.S, workouts: [] } }))
    logAll(sheet)
    const review = mountTopSheet()
    const rows = decisionsOf(review)
    expect(rows[0].querySelectorAll('input[type="radio"]')).not.toHaveLength(0)
    decide(rows[0], 'skip')
    act(() => { importButton(review).click() })
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Saved 0 of 2')
    expect(saved()).toEqual([])
  })
})

describe('a review that is cancelled', () => {
  // Codex finding on 9a2ce4370: the registry was advanced before the review was accepted, so
  // cancelling the review and submitting the same text again treated the edited session as
  // already seen and imported another workout without offering to replace the original.
  it('asks again when the same text is submitted after the review was cancelled', () => {
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-03\n\nblah blah 100x5')
    logAll(sheet)
    const first = mountTopSheet()
    expect(first.textContent).toContain('Saved 1 of 2')
    act(() => { button(first, 'Done').click() })
    // The saved squat session is edited to another day; the failed session stays failed.
    typeText(sheet.querySelector('textarea'), '2020-01-05\n\nSquat 120x5\n\n2020-01-03\n\nblah blah 100x5')
    logAll(sheet)
    const review = mountTopSheet()
    expect(review.querySelector('[data-log-decisions]')).toBeTruthy()
    act(() => { button(review, 'Cancel').click() })
    expect(saved().map(w => w.d)).toEqual(['2020-01-02'])
    // Nothing was decided, so the same text asks again rather than importing in silence.
    logAll(sheet)
    const again = mountTopSheet()
    const rows = decisionsOf(again)
    expect(rows[0].querySelectorAll('input[type="radio"]')).not.toHaveLength(0)
    decide(rows[0], 'skip')
    act(() => { importButton(again).click() })
    const summary = mountTopSheet()
    expect(summary.textContent).toContain('Saved 0 of 2')
    expect(saved().map(w => w.d)).toEqual(['2020-01-02'])
  })
})

describe('sequencing: nothing before every decision, same-day after', () => {
  it('writes nothing while any decision is unresolved', () => {
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-02\n\nSquat 100x5')
    logAll(sheet)
    const review = mountTopSheet()
    const rows = decisionsOf(review)
    expect(rows).toHaveLength(2)
    // The review is open and one decision is still missing: nothing may be written.
    expect(saved()).toEqual([])
    expect(useStore.getState().S.active).toBeNull()
    decide(rows[0], 'new')
    expect(importButton(review).disabled).toBe(true)
    expect(saved()).toEqual([])
    act(() => { button(review, 'Cancel').click() })
    expect(saved()).toEqual([])
    expect(sheet.querySelector('textarea').value).toContain('Squat 100x5')
  })

  it('asks the same-day question after the decisions, not before', () => {
    useStore.setState(s => ({ S: { ...s.S, workouts: [{ id: 'old', d: '2020-01-02', start: 1, end: 2, name: 'Old', entries: [], prs: [] }] } }))
    const { sheet } = openLogAll('2020-01-02', '2020-01-02\n\nSquat 100x5\n\n2020-01-02\n\nSquat 100x5')
    logAll(sheet)
    // First the decisions review, never the same-day question.
    const review = mountTopSheet()
    expect(review.querySelector('[data-log-decisions]')).toBeTruthy()
    expect(review.textContent).not.toContain('There is already a workout on that day.')
    const rows = decisionsOf(review)
    decide(rows[0], 'new')
    decide(rows[1], 'new')
    act(() => { importButton(review).click() })
    // Only now, with every decision resolved, the occupied day asks.
    const sameDay = mountTopSheet()
    expect(sameDay.textContent).toContain('There is already a workout on that day.')
    act(() => { button(sameDay, 'Add as second workout').click() })
    const second = mountTopSheet()
    if (second.textContent.includes('There is already a workout on that day.')) {
      act(() => { button(second, 'Add as second workout').click() })
      expect(mountTopSheet().textContent).toContain('Saved 2 of 2')
    } else {
      expect(second.textContent).toContain('Saved 2 of 2')
    }
    expect(saved().filter(w => w.d === '2020-01-02')).toHaveLength(3)
  })
})
