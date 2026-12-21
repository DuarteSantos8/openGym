// @vitest-environment happy-dom
// The ways into the Coach: the pill on the tab screens, the routine editor, a workout's exercise
// card, and from the workout's sheet on to the chat. All behind the same gate.
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CoachButton, { useCoachEntryScope } from './CoachButton.jsx'
import RestTimer from './RestTimer.jsx'
import WorkoutCoachSheet from './WorkoutCoachSheet.jsx'
import CoachChat from '../views/CoachChat.jsx'
import RoutineEdit from '../views/RoutineEdit.jsx'
import Workout from '../views/Workout.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { setNav } from '../lib/nav.js'
import { CONSENT_VERSION } from '../lib/coach.js'

vi.mock('../lib/sound.js', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', async original => ({ ...(await original()), api: vi.fn(() => Promise.resolve({})), beacon: vi.fn() }))
vi.mock('../lib/coach-api.js', async original => ({
  ...(await original()),
  useCoachStatus: () => ({ job: null, pending: null, cap: null, loading: false, lastError: null, last: null, refresh: () => {} }),
  recheckCadence: () => Promise.resolve(),
}))

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const BENCH = '0025'
let host, root, path = ''

function Where() { path = useLocation().pathname; return null }
function mount(el, at = '/home', pattern = '*') {
  act(() => root.render(
    <MemoryRouter initialEntries={[at]}><Where /><Routes><Route path={pattern} element={el} /></Routes></MemoryRouter>,
  ))
}

function setUp({ coach = true, module = true, consent = true, active = false, view = 'cards' } = {}) {
  const S = structuredClone(DEF)
  S.modules = { ...S.modules, coach: module }
  S.routines = [{ id: 'r1', name: 'Push Day', ex: [{ id: BENCH, sets: 3, reps: 5, weight: 80 }] }]
  S.coach = { chat: [], log: [], snapshots: [], profile: { goal: 'muscle' }, consent: consent ? { agreedAt: 1, version: CONSENT_VERSION } : null }
  if (active) {
    S.active = {
      id: 'a1', d: '2026-09-28', start: Date.now(), routineId: 'r1', name: 'Push Day', bw: null, cur: 0, workoutView: view,
      entries: [{ id: BENCH, rid: 'r1', target: { sets: 3, reps: 5, weight: 80 }, sets: [{ w: 80, r: 5, done: false }] }],
    }
  }
  useStore.setState({ S, ready: true, user: { id: 'u' }, config: { coach: { enabled: coach } } })
}

const pill = () => host.querySelector('#coach-fab')
const click = el => act(() => { el.click() })

beforeEach(() => {
  window.scrollTo = () => {}
  useUI.setState({ coachEntry: null, sheets: [] })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  setNav(() => {})
})

describe('the floating Coach button', () => {
  it.each(['/home', '/plan', '/workout', '/stats', '/library'])('is on %s and opens the chat', p => {
    setUp()
    mount(<CoachButton path={p} />, p)
    expect(pill()?.textContent).toBe('Coach')
    expect(document.body.classList.contains('coach-fab-on')).toBe(true)
    click(pill())
    expect(path).toBe('/coach')
    expect(useUI.getState().coachEntry).toEqual({ from: p, draft: '' })
  })

  it.each([
    ['no Coach on the server', { coach: false }, '/home'],
    ['the module switched off', { module: false }, '/home'],
    ['a screen that is not a tab', {}, '/settings'],
  ])('stays away with %s', (_, opts, p) => {
    setUp(opts)
    mount(<CoachButton path={p} />, p)
    expect(pill()).toBeNull()
    expect(document.body.classList.contains('coach-fab-on')).toBe(false)
  })
})

describe('the routine editor', () => {
  const button = () => host.querySelector('[data-coach-routine]')

  it('opens the chat with a message about the routine begun, and sends nothing', () => {
    setUp()
    mount(<RoutineEdit />, '/plan/r/r1', '/plan/r/:id')
    click(button())
    expect(useUI.getState().coachEntry).toEqual({ from: '/plan/r/r1', draft: 'Routine “Push Day”: ' })
    expect(useStore.getState().S.coach.chat).toEqual([])
  })

  it('has no button without a Coach', () => {
    setUp({ coach: false })
    mount(<RoutineEdit />, '/plan/r/r1', '/plan/r/:id')
    expect(button()).toBeNull()
  })
})

describe('the chat', () => {
  it('starts with the message begun and leads back where it was opened from', () => {
    setUp()
    useUI.setState({ coachEntry: { from: '/plan/r/r1', draft: 'Routine “Push Day”: ' } })
    mount(<CoachChat />, '/coach')
    expect(host.querySelector('textarea')?.value).toBe('Routine “Push Day”: ')
    // the message is used up, the way back is not
    expect(useUI.getState().coachEntry).toEqual({ from: '/plan/r/r1', draft: '' })
    expect(host.querySelector('.chat-hdr .iconbtn')?.getAttribute('data-back')).toBe('/plan/r/r1')
  })

  it('keeps the way back and the unsent text through Edit my answers', () => {
    setUp()
    useUI.setState({ coachEntry: { from: '/stats', draft: 'half a question' } })
    mount(<CoachChat />, '/coach')
    click(host.querySelector('.chat-hdr .iconbtn:last-child'))
    const menu = document.createElement('div')
    const menuRoot = createRoot(menu)
    act(() => menuRoot.render(useUI.getState().sheets.at(-1).render(() => {})))
    click([...menu.querySelectorAll('button, [role="button"]')].find(b => b.textContent.includes('Edit my answers')))
    expect(useUI.getState().coachEntry).toEqual({ from: '/stats', draft: 'half a question' })
    act(() => menuRoot.unmount())
  })

  it('waits with the message through the intake, and drops it once the Coach is left', () => {
    setUp({ consent: false })
    const entry = { from: '/plan/r/r1', draft: 'Routine “Push Day”: ' }
    useUI.setState({ coachEntry: entry })
    function Scope({ at }) { useCoachEntryScope(at); return null }
    for (const at of ['/coach', '/coach/intake', '/coach/setup']) {
      mount(<Scope at={at} />)
      expect(useUI.getState().coachEntry).toEqual(entry)
    }
    mount(<Scope at="/plan" />)
    expect(useUI.getState().coachEntry).toBeNull()
  })
})

describe('during a workout', () => {
  const onCard = () => host.querySelector('[data-coach-exercise]')

  it.each(['cards', 'list', 'focus'])('the %s layout opens the Coach sheet in one tap', view => {
    setUp({ active: true, view })
    mount(<Workout />, '/workout')
    click(onCard())
    expect(useUI.getState().sheets).toHaveLength(1)
  })

  it.each([
    ['before the data-sharing agreement', { consent: false }],
    ['with no Coach', { coach: false }],
    ['with the module off', { module: false }],
  ])('has no button %s', (_, opts) => {
    setUp({ active: true, ...opts })
    mount(<Workout />, '/workout')
    expect(onCard()).toBeNull()
  })

  it('the sheet leads on to the chat', () => {
    setUp({ active: true })
    const to = []
    setNav(p => { to.push(p) })
    const close = vi.fn()
    mount(<WorkoutCoachSheet entryIdx={0} close={close} />, '/workout')
    click(host.querySelector('[data-coach-chat]'))
    expect(close).toHaveBeenCalled()
    expect(to).toEqual(['/coach'])
    expect(useUI.getState().coachEntry).toEqual({ from: '/workout', draft: '' })
  })
})

describe('a hold counting in when the workout screen goes away', () => {
  const owner = { idx: 0, i: 0, id: BENCH, plan: 30, label: 'Plank' }
  const hooks = () => ({ startHold: vi.fn(), focus: vi.fn() })
  const ui = () => useUI.getState()
  beforeEach(() => { setUp({ active: true }); vi.useFakeTimers() })
  afterEach(() => { act(() => ui().stopCountIn()); vi.useRealTimers() })

  it('stops, and starts the hold once the screen is back', () => {
    const h = hooks()
    const unbind = ui().bindAuto(h)
    act(() => ui().startCountIn(owner))
    act(() => unbind())
    act(() => { vi.advanceTimersByTime(10000) })
    act(() => { ui().resumeCountIn(); ui().goNow(); ui().restartHold() })
    expect(ui().countIn).toMatchObject({ away: true, paused: true })
    const back = hooks()
    let done
    act(() => { done = ui().bindAuto(back) })
    act(() => { vi.advanceTimersByTime(10000) })
    expect(h.startHold).not.toHaveBeenCalled()
    expect(back.startHold).toHaveBeenCalledWith(owner, expect.any(Number))
    done()
  })

  it('stays paused on return when it was paused by hand', () => {
    const unbind = ui().bindAuto(hooks())
    act(() => ui().startCountIn(owner))
    act(() => ui().pauseCountIn())
    act(() => unbind())
    let done
    act(() => { done = ui().bindAuto(hooks()) })
    expect(ui().countIn).toMatchObject({ paused: true })
    expect(ui().countIn.away).toBeUndefined()
    done()
  })

  it('offers only the way back on the timer bar meanwhile', () => {
    const to = []
    setNav(p => { to.push(p) })
    const unbind = ui().bindAuto(hooks())
    act(() => ui().startCountIn(owner))
    act(() => unbind())
    mount(<RestTimer />, '/coach')
    expect(host.querySelector('#timer').classList.contains('auto')).toBe(false)
    const buttons = [...host.querySelectorAll('#timer button')]
    expect(buttons.map(b => b.textContent)).toEqual(['Workout'])
    click(buttons[0])
    expect(to).toEqual(['/workout'])
  })
})
