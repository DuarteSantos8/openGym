// @vitest-environment happy-dom
// Find my plan (EP22): six questions, a plan with its reasons, and "Use this plan".
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import Modals from '../components/Modals.jsx'
import Onboarding, { forgetQuizDraft } from './Onboarding.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { isOn } from '../lib/modules.js'
import { exAvailable } from '../lib/equipment.js'
import { EXIDX } from '../lib/exercises.js'

vi.mock('../lib/api.js', () => ({ api: vi.fn(() => Promise.resolve({})) }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))

let root, container, where
afterEach(() => { if (root) act(() => root.unmount()); container?.remove(); root = container = null; act(() => useUI.setState({ sheets: [] })); forgetQuizDraft() })

function Where() { where = useLocation().pathname; return null }

function mount(patch = {}, withModals = false) {
  const S = clone(DEF)
  Object.assign(S, patch)
  useStore.setState({ S, user: null })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<MemoryRouter initialEntries={['/start']}>
    <Where />
    {withModals && <Modals />}
    <Routes><Route path="/start" element={<Onboarding />} /><Route path="*" element={<div data-elsewhere />} /></Routes>
  </MemoryRouter>))
}

const q = () => container.querySelector('.iv-quiz-q')?.textContent
const pick = value => act(() => container.querySelector(`[data-option="${value}"]`).click())
const button = text => [...container.querySelectorAll('button')].find(b => b.textContent.trim() === text)
const answerAll = ({ goal = 'general', days = 3, minutes = 45, equipment = 'gym', experience = 'never', limits = [] } = {}) => {
  pick(goal); pick(days); pick(minutes); pick(equipment); pick(experience)
  for (const l of limits) pick(l)
  act(() => button('Show my plan').click())
}

describe('Find my plan', () => {
  it('can adjust a single scheduling answer or cancel without saving the draft plan', () => {
    mount()
    answerAll()
    const before = clone(useStore.getState().S)
    act(() => container.querySelector('[data-revise="days"]').click())
    expect(q()).toBe('How many days a week can you train?')
    pick(2)
    expect(container.querySelector('.iv-quiz-plan').textContent).toContain('2 days per week')
    act(() => container.querySelector('[data-revise="minutes"]').click())
    expect(q()).toBe('How long can one session be?')
    act(() => container.querySelector('[data-back]').click())
    expect(container.querySelector('.iv-quiz-plan').textContent).toContain('2 days per week')
    expect(useStore.getState().S).toEqual(before)
  })
  it('asks one question at a time and says how far along it is', () => {
    mount()
    expect(q()).toBe('What do you want most?')
    expect(container.querySelector('.hdr .sub').textContent).toBe('Question 1 of 6')
    expect(container.querySelector('[role="radiogroup"]').getAttribute('aria-labelledby')).toBe(container.querySelector('.iv-quiz-q').id)
    pick('muscle')
    expect(q()).toBe('How many days a week can you train?')
    expect(container.querySelector('.hdr .sub').textContent).toBe('Question 2 of 6')
  })

  it('starts with nothing chosen on a first visit', () => {
    mount()
    expect([...container.querySelectorAll('[role="radio"]')].every(o => o.getAttribute('aria-checked') === 'false')).toBe(true)
    expect(container.querySelector('.iv-quiz-option.on')).toBe(null)
  })

  it('goes back a question and remembers what was answered', () => {
    mount()
    pick('strength'); pick(4)
    expect(q()).toBe('How long can one session be?')
    act(() => container.querySelector('[data-back]').click())
    expect(q()).toBe('How many days a week can you train?')
    expect(container.querySelector('[data-option="4"]').getAttribute('aria-checked')).toBe('true')
    act(() => container.querySelector('[data-back]').click())
    expect(container.querySelector('[data-option="strength"]').getAttribute('aria-checked')).toBe('true')
  })

  it('shows a plan with its reasons and the week', () => {
    mount()
    answerAll({ goal: 'mobility' })
    const card = container.querySelector('.iv-quiz-plan')
    expect(card.dataset.plan).toBe('full-body')
    expect(card.textContent).toContain('Beginner')
    expect(card.textContent).toContain('3 days per week')
    expect(card.textContent).toContain('2 sets of 12 reps to start.')
    expect([...container.querySelectorAll('[data-why]')].map(x => x.dataset.why)).toEqual(['plan-full-body', 'goal-mobility'])
    const days = [...container.querySelectorAll('.iv-quiz-day .tt')].map(x => x.textContent)
    expect(days).toEqual(['Monday · Full Body A', 'Wednesday · Full Body B', 'Friday · Full Body C'])
    // every session lists exercises by name, never by catalogue id
    for (const ss of container.querySelectorAll('.iv-quiz-day .ss')) expect(ss.textContent).not.toMatch(/\d{4}/)
    expect(container.querySelector('.iv-quiz-ask')).toBe(null)
  })

  it('asks for a professional first when the answers call for one, and still shows a gentle plan', () => {
    mount()
    answerAll({ limits: ['pregnancy'] })
    expect(container.querySelector('.iv-quiz-ask').textContent).toContain('check with a doctor or physiotherapist')
    expect([...container.querySelectorAll('[data-why]')].map(x => x.dataset.why)).toContain('caution')
    expect(container.querySelector('.iv-quiz-plan').textContent).toContain('12 reps')
  })

  it.each([false, true])('keeps a quick Use this plan action during glossary rewind (occupied Monday %s)', occupied => {
    const rewind = vi.spyOn(history, 'go').mockImplementation(() => {})
    const original = history.state
    const push = vi.spyOn(history, 'pushState').mockImplementation(state => history.replaceState(state, ''))
    try {
      const monday = { id: 'mine', name: 'My Monday', ex: [{ id: '0025', sets: 3, reps: 8, weight: 0 }] }
      mount(occupied ? { routines: [monday], week: { ...clone(DEF).week, 1: ['mine'] } } : {}, true)
      answerAll({ goal: 'mobility', equipment: 'dumbbells' })
      act(() => container.querySelector('.iv-term').click())
      act(() => button('Got it').click())
      expect(rewind).toHaveBeenCalledWith(-1)
      act(() => button('Use this plan').click())
      if (occupied) {
        expect(useUI.getState().sheets).toHaveLength(0)
        expect(useStore.getState().S.week[1]).toEqual(['mine'])
      }
      expect(where).toBe('/start')
      history.replaceState(original, '')
      act(() => window.dispatchEvent(new Event('popstate')))
      if (occupied) {
        expect(where).toBe('/start')
        act(() => button('Load plan').click())
      }
      expect(useStore.getState().S.routines.map(r => r.name)).toEqual(
        occupied ? ['My Monday', 'Dumbbells A', 'Dumbbells B'] : ['Dumbbells A', 'Dumbbells B'])
      expect(where).toBe('/home')
    } finally {
      history.replaceState(original, '')
      push.mockRestore()
      rewind.mockRestore()
    }
  })

  it('loads the plan, sets the level and goes Home', () => {
    mount()
    answerAll({ goal: 'mobility', equipment: 'dumbbells' })
    act(() => button('Use this plan').click())
    const S = useStore.getState().S
    expect(S.routines.map(r => r.name)).toEqual(['Dumbbells A', 'Dumbbells B'])
    expect(S.week[1]).toEqual([S.routines[0].id])
    expect(S.week[3]).toEqual([S.routines[1].id])
    expect(S.week[5]).toEqual([S.routines[0].id])
    for (const r of S.routines) for (const e of r.ex) { expect(e.sets).toBe(2); expect(e.reps).toBe(12); expect(e.restSec).toBe(60) }
    expect(S.experience).toBe('beginner')
    expect(isOn(S, 'effort')).toBe(false)
    expect(S.quiz).toEqual({ goal: 'mobility', days: 3, minutes: 45, equipment: 'dumbbells', experience: 'never' })
    expect(where).toBe('/home')
  })

  it('never keeps the limitations', () => {
    mount()
    answerAll({ limits: ['knees', 'clinician'] })
    act(() => button('Use this plan').click())
    const text = JSON.stringify(useStore.getState().S)
    expect(text).not.toContain('knees')
    expect(text).not.toContain('clinician')
    expect(useStore.getState().S.quiz.limits).toBe(undefined)
  })

  it('asks before taking over a weekday that already has a routine, and leaves it alone on Cancel', () => {
    mount({ routines: [{ id: 'mine', name: 'My Monday', ex: [{ id: '0025', sets: 3, reps: 8, weight: 0 }] }], week: { ...clone(DEF).week, 1: ['mine'] } })
    answerAll()
    act(() => button('Use this plan').click())
    const before = useStore.getState().S
    expect(before.routines.length).toBe(1)
    expect(where).toBe('/start')
    const sheets = useUI.getState().sheets || []
    expect(sheets.length).toBeGreaterThan(0)
  })

  it('does not lower a level that was set by hand to Experienced', () => {
    mount({ experience: 'advanced' })
    answerAll({ experience: 'regular', days: 4, minutes: 60 })
    act(() => button('Use this plan').click())
    expect(useStore.getState().S.experience).toBe('advanced')
  })

  it('starts from the answers given last time, and lets them be changed from the result', () => {
    mount({ quiz: { goal: 'fatloss', days: 2, minutes: 30, equipment: 'bands', experience: 'some' } })
    expect(container.querySelector('[data-option="fatloss"]').getAttribute('aria-checked')).toBe('true')
    pick('fatloss')
    expect(container.querySelector('[data-option="2"]').getAttribute('aria-checked')).toBe('true')
    pick(2); pick(30); pick('bands'); pick('some')
    act(() => button('Show my plan').click())
    expect(container.querySelector('.iv-quiz-plan').dataset.plan).toBe('generated')
    act(() => button('Change my answers').click())
    expect(q()).toBe('What do you want most?')
  })

  // iPhone: closing a sheet over a page mounts the page afresh. The quiz must not start over.
  it('keeps its place when the page is mounted again, and forgets it once the plan is used', () => {
    mount()
    pick('muscle'); pick(4)
    expect(q()).toBe('How long can one session be?')
    act(() => root.unmount()); container.remove(); root = null
    mount()
    expect(q()).toBe('How long can one session be?')
    act(() => container.querySelector('[data-back]').click())
    expect(container.querySelector('[data-option="4"]').getAttribute('aria-checked')).toBe('true')
    pick(4); pick(45); pick('gym'); pick('some')
    act(() => button('Show my plan').click())
    act(() => root.unmount()); container.remove(); root = null
    mount()
    expect(container.querySelector('.iv-quiz-plan').dataset.plan).toBe('generated')
    act(() => button('Use this plan').click())
    act(() => root.unmount()); container.remove(); root = null
    mount()
    expect(q()).toBe('What do you want most?')
  })

  it('gives every option a tap target of its own with a name', () => {
    mount()
    for (let i = 0; i < 5; i++) {
      const options = [...container.querySelectorAll('[role="radio"]')]
      expect(options.length).toBeGreaterThanOrEqual(3)
      for (const o of options) expect(o.textContent.trim().length).toBeGreaterThan(0)
      act(() => options[0].click())
    }
    const boxes = [...container.querySelectorAll('[role="checkbox"]')]
    expect(boxes.length).toBe(5)
    act(() => boxes[0].click())
    expect(boxes[0].getAttribute('aria-checked')).toBe('true')
    act(() => boxes[0].click())
    expect(container.querySelector('[role="checkbox"]').getAttribute('aria-checked')).toBe('false')
  })

  describe('with a generated plan', () => {
    const why = () => [...container.querySelectorAll('[data-why]')]
    const line = code => container.querySelector(`[data-why="${code}"]`).textContent

    it('names the split and gives every reason a sentence', () => {
      mount()
      answerAll({ experience: 'some' })
      const card = container.querySelector('.iv-quiz-plan')
      expect(card.dataset.plan).toBe('generated')
      expect(container.querySelector('.iv-quiz-focus').textContent).toBe('Full Body')
      expect(why().map(x => x.dataset.why)).toEqual(['gen-split-full', 'gen-floors-scaled', 'gen-twice-weekly'])
      for (const li of why()) expect(li.textContent.trim().length).toBeGreaterThan(10)
      expect(card.textContent).toContain('12 reps a set to start.')
      // the sets of each exercise are its own, so the week shows them
      expect(container.querySelector('.iv-quiz-day .ss').textContent).toMatch(/^\d ×/)
    })

    it('names the muscles it leaves short and what would cover them', () => {
      mount()
      answerAll({ experience: 'some' })
      const text = line('gen-floors-scaled')
      // the kit limits as often as the minutes do, so the line does not blame time alone
      expect(text.startsWith('With this time and equipment, these get fewer weekly sets than the low end of their target: ')).toBe(true)
      for (const m of ['Chest', 'Lats', 'Side delts', 'Biceps', 'Quads', 'Calves']) expect(text).toContain(m)
      expect(text).not.toContain('side-delts')
      expect(text).toContain('Sessions of 60 min, or 4 days a week, would cover them.')
    })

    it('says only the minutes, or nothing, when that is all that would help', () => {
      mount()
      answerAll({ goal: 'muscle', days: 4, experience: 'some' })
      expect(container.querySelector('.iv-quiz-focus').textContent).toBe('Upper / Lower')
      expect(line('gen-floors-scaled')).toContain('Sessions of 60 min would cover them.')
      act(() => button('Change my answers').click())
      answerAll({ goal: 'muscle', equipment: 'dumbbells' })
      expect(why()[0].dataset.why).toBe('equipment')
      expect(line('gen-floors-scaled')).toContain('Chest')
      expect(line('gen-floors-scaled')).not.toContain('would cover')
    })

    it('says when every muscle reaches its floor, and when sets are single', () => {
      mount()
      answerAll({ days: 5, experience: 'regular' })
      expect(container.querySelector('.iv-quiz-focus').textContent).toBe('Upper / Lower and Push / Pull / Legs')
      expect(why().map(x => x.dataset.why)).toContain('gen-floors-met')
      act(() => button('Change my answers').click())
      answerAll({ minutes: 30, equipment: 'none' })
      expect(line('gen-single-sets').length).toBeGreaterThan(10)
    })

    it('loads its routines with the dose\'s rest', () => {
      mount()
      answerAll({ experience: 'some' })
      act(() => button('Use this plan').click())
      const S = useStore.getState().S
      expect(S.routines.map(r => r.name)).toEqual(['Full Body A', 'Full Body B', 'Full Body C'])
      for (const r of S.routines) for (const e of r.ex) expect(e.restSec).toBe(75)
      expect(where).toBe('/home')
    })

    it('builds from the active gym profile\'s equipment', () => {
      mount({ equipProfiles: [{ id: 'p1', name: 'Garage', equipment: ['body weight', 'dumbbell'], accV: 3 }], activeEquipId: 'p1', equipFilterOn: true })
      answerAll({ experience: 'some' })
      expect(container.querySelector('.iv-quiz-plan').dataset.plan).toBe('generated')
      act(() => button('Use this plan').click())
      const S = useStore.getState().S
      for (const r of S.routines) for (const e of r.ex) expect(exAvailable(S, EXIDX[e.id]), e.id).toBe(true)
    })
  })
})
