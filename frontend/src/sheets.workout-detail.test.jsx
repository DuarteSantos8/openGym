// @vitest-environment happy-dom
// A past workout's detail sheet. Discord (rubik_97): drop-set weights were counted in the volume
// but never listed, and supersets were not shown at all. Discord 'Improvement ideas': an exercise
// opens its own history from here, and the workout can be copied as text.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { workoutDetailSheet, WorkoutRow } from './sheets.jsx'
import { EXDB } from './lib/exercises-data.js'
import { workoutOption } from './lib/workout-options.test-util.js'

const lifts = EXDB.filter(e => e.bp !== 'cardio' && e.eq === 'barbell').slice(0, 3).map(e => e.id)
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

const workout = (entries, extra = {}) => ({
  id: 'w1', d: '2026-09-15', start: new Date(2026, 8, 15, 17).getTime(), end: new Date(2026, 8, 15, 18).getTime(), name: 'Push',
  vol: 0, prs: [], routineIds: [], entries, ...extra,
})
const done = (w, r, more = {}) => ({ w, r, done: true, ...more })

let toast
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  toast = vi.fn()
  useUI.setState({ sheets: [], toast })
  const S = clone(DEF)
  Object.assign(S, { unit: 'kg', routines: [], workouts: [], active: null })
  useStore.setState({ S, user: null })
  document.body.innerHTML = ''
})
afterEach(() => {
  act(() => { mounted.splice(0).forEach(root => root.unmount()) })
  vi.unstubAllGlobals()
})

describe('workout detail', () => {
  it('lists a drop-set\'s drops and a rest-pause set\'s bursts', () => {
    workoutDetailSheet(workout([
      { id: lifts[0], target: { mode: 'reps' }, sets: [done(100, 8, { type: 'dropset', drops: [{ w: 80, r: 6 }, { w: 60, r: 5 }] })] },
      { id: lifts[1], target: { mode: 'reps' }, sets: [done(60, 16, { type: 'restpause', clusters: [{ r: 4, restSec: 15 }, { r: 2, restSec: 15 }] })] },
    ]))
    const rows = [...mountTopSheet().querySelectorAll('.wd-ex .ss')].map(el => el.textContent)
    expect(rows).toEqual(['100×8 ↘ 80×6 ↘ 60×5', '60×10+4+2'])
  })

  it('keeps a superset together under one label, in a flat and in a combined workout', () => {
    const entries = [
      { id: lifts[0], sg: 'sg1', target: { mode: 'reps' }, sets: [done(40, 10)] },
      { id: lifts[1], sg: 'sg1', target: { mode: 'reps' }, sets: [done(20, 12)] },
      { id: lifts[2], target: { mode: 'reps' }, sets: [done(60, 5)] },
    ]
    workoutDetailSheet(workout(entries))
    let host = mountTopSheet()
    let groups = host.querySelectorAll('.wd-ss')
    expect(groups).toHaveLength(1)
    expect(groups[0].querySelector('.ss-label').textContent).toBe('Superset')
    expect(groups[0].querySelectorAll('.wd-ex')).toHaveLength(2)
    expect(host.querySelectorAll('.wd-ex')).toHaveLength(3)

    useUI.setState({ sheets: [] })
    const combined = entries.map((e, i) => ({ ...e, rid: i < 2 ? 'A' : 'B' }))
    workoutDetailSheet(workout(combined, { routineIds: ['A', 'B'] }))
    host = mountTopSheet()
    expect(host.textContent).toContain('Freestyle')           // routines since deleted
    expect(host.querySelectorAll('.wd-ss .wd-ex')).toHaveLength(2)
  })

  it('shows an unpaired exercise without a superset label', () => {
    workoutDetailSheet(workout([
      { id: lifts[0], sg: 'sg1', target: { mode: 'reps' }, sets: [done(40, 10)] },
      { id: lifts[1], target: { mode: 'reps' }, sets: [done(20, 12)] },
    ]))
    expect(mountTopSheet().querySelector('.wd-ss')).toBeNull()
  })

  it('opens the exercise\'s history from its row', () => {
    const w = workout([{ id: lifts[0], target: { mode: 'reps' }, sets: [done(60, 5)] }])
    useStore.setState(s => ({ S: { ...s.S, workouts: [w] } }))
    workoutDetailSheet(w)
    const row = mountTopSheet().querySelector('.wd-ex')
    // the row is no button (it holds the picture's own button): its text is, stretched over it
    expect(row.getAttribute('role')).toBeNull()
    act(() => { row.querySelector('.tap-main').click() })
    expect(useUI.getState().sheets).toHaveLength(2)
    const history = mountTopSheet()
    expect(history.textContent).toContain('Exercise history')
    expect(history.textContent).toContain('60×5')
  })

  it('opens the exercise\'s description from its thumbnail, not the history (#805)', () => {
    const w = workout([{ id: lifts[0], target: { mode: 'reps' }, sets: [done(60, 5)] }])
    useStore.setState(s => ({ S: { ...s.S, workouts: [w] } }))
    workoutDetailSheet(w)
    const thumb = mountTopSheet().querySelector('.wd-ex .wd-thumb')
    expect(thumb.tagName).toBe('BUTTON')
    act(() => { thumb.click() })
    expect(useUI.getState().sheets).toHaveLength(2)
    const detail = mountTopSheet()
    expect(detail.querySelector('.exdetail-name')).not.toBeNull()
    expect(detail.textContent).not.toContain('Exercise history')
  })

  it('a note that came in meanwhile is not wiped by leaving the untouched note box', () => {
    const w = workout([{ id: lifts[0], target: { mode: 'reps' }, sets: [done(60, 5)] }])
    useStore.setState(s => ({ S: { ...s.S, workouts: [w] } }))
    workoutDetailSheet(w)
    const box = mountTopSheet().querySelector('textarea')
    act(() => { useStore.getState().update(s => { s.workouts[0].note = 'from the watch' }) })
    act(() => { box.focus(); box.blur() })
    expect(useStore.getState().S.workouts[0].note).toBe('from the watch')
    // typed over it here, and taken back again: both are saved
    for (const text of ['typed', '']) {
      act(() => {
        Object.getOwnPropertyDescriptor(box.constructor.prototype, 'value').set.call(box, text)
        box.dispatchEvent(new Event('input', { bubbles: true }))
      })
      act(() => { box.focus(); box.blur() })
      expect(useStore.getState().S.workouts[0].note || '').toBe(text)
    }
  })

  it('copies the workout as text, with the note as it stands in the box', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const w = workout([{ id: lifts[0], target: { mode: 'reps' }, sets: [done(60, 5, { phase: 'warmup' }), done(80, 5)] }])
    useStore.setState(s => ({ S: { ...s.S, workouts: [w] } }))
    workoutDetailSheet(w)
    const host = mountTopSheet()
    const note = host.querySelector('textarea')
    act(() => {
      Object.getOwnPropertyDescriptor(note.constructor.prototype, 'value').set.call(note, 'Good day')
      note.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const option = workoutOption(host, 'Copy as text')
    await act(async () => { option.click() })
    expect(writeText).toHaveBeenCalledTimes(1)
    const text = writeText.mock.calls[0][0]
    expect(text.split('\n')[0]).toMatch(/^Push · /)
    expect(text).toContain('\n80 kg × 5\n')
    expect(text).not.toContain('60×5')
    expect(text.endsWith('\n\nGood day')).toBe(true)
    expect(toast).toHaveBeenCalledWith('Copied')
  })

  // One rule for both: a superset paired across two routines of a combined session is shown apart
  // in the sheet, each under its own routine, and the copied text does not call it a superset.
  it('groups a combined session\'s supersets the same way in the sheet and in the copied text', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const w = workout([
      { id: lifts[0], rid: 'A', sg: 'x', target: { mode: 'reps' }, sets: [done(40, 10)] },
      { id: lifts[1], rid: 'B', sg: 'x', target: { mode: 'reps' }, sets: [done(20, 12)] },
      { id: lifts[2], rid: 'B', target: { mode: 'reps' }, sets: [done(60, 5)] },
    ], { routineIds: ['A', 'B'] })
    useStore.setState(s => ({ S: { ...s.S, workouts: [w] } }))
    workoutDetailSheet(w)
    const host = mountTopSheet()
    expect(host.querySelector('.wd-ss')).toBeNull()
    expect(host.querySelectorAll('.wd-ex')).toHaveLength(3)
    const option = workoutOption(host, 'Copy as text')
    await act(async () => { option.click() })
    expect(writeText.mock.calls[0][0]).not.toContain('Superset')
  })

  it('says so when the clipboard refuses', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: () => Promise.reject(new Error('denied')) } })
    document.execCommand = () => false
    workoutDetailSheet(workout([{ id: lifts[0], target: { mode: 'reps' }, sets: [done(60, 5)] }]))
    const host = mountTopSheet()
    const option = workoutOption(host, 'Copy as text')
    await act(async () => { option.click() })
    expect(toast).toHaveBeenCalledWith('Could not copy')
    delete document.execCommand
  })
})

// #447: the workout as a Garmin .fit activity, saved as a download in the browser.
describe('export as .fit', () => {
  it('saves the saved record as a .fit file named after its day and time', async () => {
    const blobs = []
    const createObjectURL = vi.fn(blob => { blobs.push(blob); return 'blob:fit' })
    vi.stubGlobal('URL', Object.assign(Object.create(URL), { createObjectURL, revokeObjectURL: vi.fn() }))
    const clicked = []
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { clicked.push(this.download) })
    const w = workout([{ id: lifts[0], target: { mode: 'reps' }, sets: [done(60, 5), done(60, 5)] }])
    useStore.setState(s => ({ S: { ...s.S, workouts: [w] } }))
    workoutDetailSheet(w)
    const host = mountTopSheet()
    const option = workoutOption(host, 'Export as .fit file')
    await act(async () => { option.click() })
    expect(clicked).toHaveLength(1)
    expect(clicked[0]).toMatch(/^opengym-2026-09-15-\d{4}\.fit$/)
    const bytes = new Uint8Array(await blobs[0].arrayBuffer())
    expect(String.fromCharCode(...bytes.slice(8, 12))).toBe('.FIT')
    expect(toast).toHaveBeenCalledWith('Saved. Garmin Connect can take it from here.')
    click.mockRestore()
  })

  it('says so when the workout cannot be written', async () => {
    workoutDetailSheet({ id: 'x', name: 'Nowhen', entries: [], prs: [] })
    const host = mountTopSheet()
    const option = workoutOption(host, 'Export as .fit file')
    await act(async () => { option.click() })
    expect(toast).toHaveBeenCalledWith('Could not create the file')
  })
})

describe('workout detail: time per exercise', () => {
  const T0 = workout([]).start   // the fixture's own clock, so the ticks fall inside it in any time zone
  const at = min => T0 + min * 60000
  it('shows how long each exercise took, from its ticks', () => {
    workoutDetailSheet(workout([
      { id: lifts[0], target: { mode: 'reps' }, sets: [done(100, 5, { at: at(4) }), done(100, 5, { at: at(8) })] },
      { id: lifts[1], target: { mode: 'reps' }, sets: [done(60, 8, { at: at(20) })] },
    ]))
    const lines = [...mountTopSheet().querySelectorAll('.wd-ex .grow')].map(el => el.textContent)
    expect(lines[0]).toContain('8 min')
    expect(lines[1]).toContain('12 min')
  })

  it('shows none for a workout without tick times', () => {
    workoutDetailSheet(workout([{ id: lifts[0], target: { mode: 'reps' }, sets: [done(100, 5)] }]))
    expect(mountTopSheet().querySelector('.wd-ex .grow').textContent).not.toContain('min')
  })
})

// v1.4.4 (Discord, seals: "a lot of buttons and options, a huge list"): the sheet shows the
// workout, the note, Edit and Repeat; the rest is one "Workout options" row away, each once.
describe('workout detail: one options row instead of a column of buttons', () => {
  it('shows Edit workout, Repeat today and Workout options, and the tour anchors it points at', () => {
    const w = workout([{ id: lifts[0], target: { mode: 'reps' }, sets: [done(80, 5)] }])
    useStore.setState(s => ({ S: { ...s.S, workouts: [w] } }))
    workoutDetailSheet(w)
    const host = mountTopSheet()
    const buttons = [...host.querySelectorAll('button')].map(b => b.textContent.trim())
    expect(buttons).toContain('Edit workout')
    expect(buttons).toContain('Repeat today')
    for (const label of ['Change date & time', 'Change duration', 'Save as routine', 'Copy as text', 'Share with a friend', 'Share as image', 'Save as PDF', 'Export as .fit file', 'Delete workout'])
      expect(host.textContent, label).not.toContain(label)
    for (const anchor of ['wd-edit', 'wd-note', 'wd-options']) expect(host.querySelector(`[data-tour="${anchor}"]`), anchor).toBeTruthy()
    const row = host.querySelector('[data-tour="wd-options"]')
    expect(row.getAttribute('role')).toBe('button')
    expect(row.getAttribute('tabindex')).toBe('0')
    expect(row.textContent).toContain('Workout options')
  })

  it('opens the options as one menu over the sheet: when, keep, share, and Delete last on its own', () => {
    const w = workout([{ id: lifts[0], target: { mode: 'reps' }, sets: [done(80, 5)] }])
    useStore.setState(s => ({ S: { ...s.S, workouts: [w] } }))
    workoutDetailSheet(w)
    const host = mountTopSheet()
    act(() => host.querySelector('[data-tour="wd-options"]').click())
    expect(useUI.getState().sheets.length).toBe(2)
    const menu = mountTopSheet()
    const groups = [...menu.querySelectorAll('.menu-group')].map(g => [...g.querySelectorAll('.menu-item .tt')].map(e => e.textContent))
    expect(groups).toEqual([
      ['Change date & time', 'Change duration', 'Save as routine'],
      ['Share with a friend', 'Share as image', 'Copy as text', 'Save as PDF', 'Export as .fit file'],
      ['Delete workout'],
    ])
    expect(menu.querySelector('.menu-item.danger .tt').textContent).toBe('Delete workout')
  })

  it('keeps Share as image with the Motivation module off (Discord)', () => {
    const w = workout([{ id: lifts[0], target: { mode: 'reps' }, sets: [done(80, 5)] }])
    useStore.setState(s => ({ S: { ...s.S, workouts: [w], modules: { motivation: false } } }))
    workoutDetailSheet(w)
    const host = mountTopSheet()
    act(() => host.querySelector('[data-tour="wd-options"]').click())
    const menu = mountTopSheet()
    expect([...menu.querySelectorAll('.menu-item .tt')].map(e => e.textContent)).toContain('Share as image')
    useStore.setState(s => ({ S: { ...s.S, modules: {} } }))
  })

  // #2259: the workout showed a trophy on its sets, the list showed no record.
  it('marks the exercise whose set was a record, and the row in the list counts it', () => {
    const before = workout([{ id: lifts[0], target: { mode: 'reps' }, sets: [done(80, 8)] }, { id: lifts[1], target: { mode: 'reps' }, sets: [done(40, 8)] }], { id: 'w0', start: new Date(2026, 8, 10, 17).getTime(), d: '2026-09-10' })
    const w = workout([{ id: lifts[0], target: { mode: 'reps' }, sets: [done(80, 10)] }, { id: lifts[1], target: { mode: 'reps' }, sets: [done(40, 8)] }])
    useStore.setState({ S: { ...useStore.getState().S, workouts: [before, w] } })
    workoutDetailSheet(w)
    expect([...mountTopSheet().querySelectorAll('.wd-ex')].map(el => !!el.querySelector('.tt .pr'))).toEqual([true, false])
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    mounted.push(root)
    act(() => root.render(<><WorkoutRow w={w} onClick={() => {}} /><WorkoutRow w={before} onClick={() => {}} /></>))
    expect([...host.querySelectorAll('.item')].map(el => el.querySelector('.pr')?.textContent || '')).toEqual(['1 PR', ''])
  })
})
