// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

// What the Coach offers in a chat answer is a card that opens a preview, and nothing happens until
// "yes" there. CoachActions.test.jsx pins what yes does; this pins the other half: leaving the
// preview any other way (its Cancel, the sheet closed by the scrim or Escape, the question left
// unanswered) changes no state, in memory or in what is saved on the device, and starts nothing.
// The confirmation is the app's own (sheets.jsx confirmSheet), rendered and clicked for real. Only the
// screens that would start a workout, or open a form of their own, are stand-ins.
const started = vi.hoisted(() => ({ startBuiltSession: vi.fn(), startFlow: vi.fn(), customExSheet: vi.fn(), exerciseDetailSheet: vi.fn() }))
const LIBRARY = vi.hoisted(() => ({
  opengym_plan: 1, name: 'Library plan', unit: 'kg', week: { 1: ['lib1'] }, customEx: [],
  routines: [{ id: 'lib1', name: 'Library push', ex: [{ id: '0025', sets: 3, reps: 5, weight: 40 }] }]
}))
vi.mock('../sheets.jsx', async importOriginal => ({ ...(await importOriginal()), ...started }))
vi.mock('../lib/routine-library.js', () => ({ importBundle: vi.fn(async id => (id === 'gone' ? null : structuredClone(LIBRARY))) }))
const { useStore } = await import('../store/useStore.js')
const { useUI } = await import('../store/useUI.js')
const { bindUI } = await import('./ui.jsx')
const { runAction } = await import('./CoachActions.jsx')

const MEAL = { type: 'meal', day: '2026-12-13', meal: 'lunch', items: [{ label: 'Oats', amount: 80, unit: 'g', energyKcal: 300, proteinG: 10 }] }
const CARDS = {
  workout: { type: 'workout', name: 'Quick one', items: [{ id: '0662', sets: 2, reps: 15 }, { id: '0463', sets: 3, sec: 40 }] },
  start: { type: 'start', routineId: 'r1' },
  note: { type: 'note', text: 'Left knee is sensitive.' },
  meal: MEAL
}

const dump = () => Object.fromEntries(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).map(k => [k, localStorage.getItem(k)]))
const snapshot = () => ({ S: structuredClone(useStore.getState().S), saved: dump(), toasts: useUI.getState().toast.mock.calls.length })

const mounted = []
function renderTop() {
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push([root, host])
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return { host, sheet }
}
const buttonIn = (host, label) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === label)
// Opens the sheet that was just asked for and presses one of its buttons.
const answer = label => { const { host } = renderTop(); act(() => buttonIn(host, label).click()) }

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  bindUI(useUI)
  Object.values(started).forEach(f => f.mockReset())
  localStorage.clear()
  useStore.setState(s => {
    const S = {
      ...s.S, active: null, unit: 'kg',
      routines: [{ id: 'r1', name: 'Legs', ex: [] }, { id: 'r2', name: 'Push', ex: [] }],
      week: { 1: ['r1'] }, dayPlan: {},
      modules: { ...(s.S.modules || {}), nutrition: true },
      coach: { profile: { notes: 'likes squats' }, share: { nutrition: true }, chat: [{ id: 'c1', role: 'coach', kind: 'text', text: 'Here it is.', actions: [MEAL] }] }
    }
    delete S.nutritionEntries
    return { S }
  })
  useStore.getState().update(() => {})      // writes the state to the device, so a later write would show
  useUI.setState({ sheets: [], toast: vi.fn() })
  document.body.innerHTML = ''
})
afterEach(() => { act(() => { mounted.splice(0).forEach(([root, host]) => { root.unmount(); host.remove() }) }) })

describe('the previews that ask before they act', () => {
  it('the device holds the state to begin with, so "nothing was written" can be told', () => {
    expect(JSON.parse(localStorage.getItem('gym_state_v1')).coach.profile.notes).toBe('likes squats')
  })

  describe.each(Object.entries(CARDS))('the %s card', (type, card) => {
    it('Cancel closes the preview and leaves everything as it was', () => {
      const before = snapshot()
      runAction(card)
      const { host, sheet } = renderTop()
      expect(host.textContent).toMatch(/Cancel/)
      act(() => buttonIn(host, 'Cancel').click())
      expect(useUI.getState().sheets.find(s => s.id === sheet.id)).toBeUndefined()
      expect(snapshot()).toEqual(before)
      expect(started.startBuiltSession).not.toHaveBeenCalled()
      expect(started.startFlow).not.toHaveBeenCalled()
    })

    it('closing the sheet any other way leaves everything as it was', () => {
      const before = snapshot()
      runAction(card)
      const { sheet } = renderTop()
      act(() => useUI.getState().closeSheet(sheet.id))
      expect(snapshot()).toEqual(before)
      expect(started.startBuiltSession).not.toHaveBeenCalled()
      expect(started.startFlow).not.toHaveBeenCalled()
    })

    it('leaving it open and unanswered leaves everything as it was', () => {
      const before = snapshot()
      runAction(card)
      renderTop()
      expect(snapshot()).toEqual(before)
      expect(started.startBuiltSession).not.toHaveBeenCalled()
      expect(started.startFlow).not.toHaveBeenCalled()
    })
  })

  it('"yes" on the same previews does act (so the checks above can fail)', () => {
    const notes = () => useStore.getState().S.coach.profile.notes
    runAction(CARDS.note)
    answer('Remember')
    expect(notes()).toBe('likes squats\nLeft knee is sensitive.')
    expect(JSON.parse(localStorage.getItem('gym_state_v1')).coach.profile.notes).toBe(notes())

    runAction(CARDS.start)
    answer('Start')
    expect(started.startFlow).toHaveBeenCalledWith(['r1'])

    runAction(CARDS.workout)
    answer('Start')
    expect(started.startBuiltSession).toHaveBeenCalledTimes(1)

    runAction(CARDS.meal)
    answer('Add to diary')
    expect(Object.keys(useStore.getState().S.nutritionEntries || {}).length).toBeGreaterThan(0)
  })
})

describe('the previews that open a screen of their own', () => {
  it('an exercise offered to add is a form: opened, not saved, and its saved-callback is only the form’s to call', () => {
    const before = snapshot()
    runAction({ type: 'exercise', name: 'Towel row', bp: 'back', mode: 'reps' })
    expect(started.customExSheet).toHaveBeenCalledTimes(1)
    expect(started.customExSheet.mock.calls[0][2]).toBe('Towel row')
    expect(snapshot()).toEqual(before)
  })

  it('how an exercise is done is only shown', () => {
    const before = snapshot()
    runAction({ type: 'show', exId: '0043' })
    expect(started.exerciseDetailSheet).toHaveBeenCalledTimes(1)
    expect(snapshot()).toEqual(before)
  })

  it('a library plan opens the plan preview, and Cancel there leaves the routines, the week and the device as they were', async () => {
    const before = snapshot()
    await runAction({ type: 'import', libraryId: 'lib1', title: 'Library plan' })
    expect(useUI.getState().sheets).toHaveLength(1)
    const { host, sheet } = renderTop()
    expect(host.textContent).toContain('Import “Library plan”')
    expect(host.textContent).toContain('These are added as new routines. Nothing you already have is touched.')
    expect(snapshot()).toEqual(before)                       // the preview alone writes nothing
    act(() => buttonIn(host, 'Cancel').click())
    expect(useUI.getState().sheets.find(s => s.id === sheet.id)).toBeUndefined()
    expect(snapshot()).toEqual(before)
    expect(useStore.getState().S.routines.map(r => r.name)).toEqual(['Legs', 'Push'])
    expect(useStore.getState().S.week).toEqual({ 1: ['r1'] })
  })

  it('a library plan that is gone says so and opens nothing', async () => {
    const before = snapshot()
    await runAction({ type: 'import', libraryId: 'gone', title: 'Old plan' })
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(useUI.getState().toast).toHaveBeenCalledWith('That plan isn’t in the library any more.')
    expect({ ...snapshot(), toasts: 0 }).toEqual({ ...before, toasts: 0 })
  })
})
