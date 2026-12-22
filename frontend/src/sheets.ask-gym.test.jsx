// @vitest-environment happy-dom
// "Ask which gym when I start" (#2014): the gym is asked before the session is built, so its weights
// are the ones for that place. Off by default; the answer is asked once and stands.
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'
import { bindUI } from './components/ui.jsx'
import { EXDB, registerCustom } from './lib/exercises.ts'
import { setNav } from './lib/nav.js'
import { switchGym } from './lib/gym-inventory.ts'

const auto = vi.hoisted(() => vi.fn())
const said = vi.hoisted(() => vi.fn())
vi.mock('./lib/gym-auto.js', () => ({ autoGymHere: auto, gymSaid: said }))
import { beginWorkout, repeatWorkout, startBuiltSession, startFlow } from './sheets.jsx'

const CURL = EXDB.find(e => e.eq === 'dumbbell' && /curl/.test(e.n)).id
const clone = v => JSON.parse(JSON.stringify(v))
const S = () => useStore.getState().S
const sheets = () => useUI.getState().sheets
const mounted = []
function mountTopSheet() {
  const sheet = sheets().at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const rows = host => [...host.querySelectorAll('.menu-item')]
const pick = (host, name) => act(() => rows(host).find(r => r.querySelector('.tt').textContent === name).click())
const weights = () => S().active.entries[0].sets.map(r => r.w)

// Two gyms with other dumbbells: 12 kg is there at home, the big gym steps from 10 to 15.
const bells = weights => ({ kg: { weights, _ts: 1 } })
const gym = (id, name, own) => ({ id, name, equipment: ['dumbbell'], plates: {}, dumbbells: bells(own), barDefaults: {}, stackWeights: {} })
const HOME = [6, 8, 10, 12, 14], BIG = [5, 10, 15, 20]
function install(extra = {}) {
  useStore.setState({ user: null, S: { ...clone(DEF),
    routines: [{ id: 'A', name: 'Arms', emoji: 'dumbbell', ex: [{ id: CURL, sets: 2, reps: 8, weight: 12, warmup: 0 }] }],
    week: {}, dayPlan: {}, active: null, workouts: [], weighIn: false,
    equipProfiles: [gym('home', 'Home', HOME), gym('big', 'Big gym', BIG)],
    activeEquipId: 'home', invGym: 'home', dumbbells: bells(HOME), askGym: true, ...extra } })
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  bindUI(useUI)
  setNav(() => {})
  auto.mockClear()
  said.mockClear()
  useUI.setState({ sheets: [], toasts: [] })
})
afterEach(() => {
  mounted.splice(0).forEach(r => act(() => r.unmount()))
  document.body.innerHTML = ''
})

describe('asking which gym on Start', () => {
  it('is off until switched on, and has nothing to ask with one gym', () => {
    install({ askGym: undefined })
    act(() => startFlow(['A']))
    expect(sheets()).toHaveLength(0)
    expect(S().active).not.toBeNull()
    expect(auto).toHaveBeenCalledTimes(1)
    install({ equipProfiles: [gym('home', 'Home', HOME)] })
    act(() => startFlow(['A']))
    expect(sheets()).toHaveLength(0)
    expect(S().active).not.toBeNull()
  })

  it('lists the gyms with the active one ticked, and starts nothing until one is picked', () => {
    install()
    act(() => startFlow(['A']))
    expect(S().active).toBeNull()
    const host = mountTopSheet()
    expect(host.querySelector('h3').textContent).toBe('Where are we training?')
    expect(rows(host).map(r => r.querySelector('.tt').textContent)).toEqual(['Home', 'Big gym'])
    expect(rows(host).map(r => !!r.querySelector('.is-on'))).toEqual([true, false])
    act(() => useUI.getState().closeSheet(sheets().at(-1).id))
    expect(S().active).toBeNull()
    expect(S().activeEquipId).toBe('home')
  })

  it('builds the session with the dumbbells of the gym picked', () => {
    install()
    act(() => startFlow(['A']))
    pick(mountTopSheet(), 'Home')
    expect(weights()).toEqual([12, 12])
    expect(S().active.gym).toMatchObject({ id: 'home' })
    install()
    act(() => startFlow(['A']))
    pick(mountTopSheet(), 'Big gym')
    expect(S().activeEquipId).toBe('big')
    expect(S().active.gym).toMatchObject({ id: 'big' })
    expect(weights().every(w => BIG.includes(w))).toBe(true)
  })

  it('the answer stands: the phone’s location does not switch it back', () => {
    install()
    act(() => startFlow(['A']))
    pick(mountTopSheet(), 'Big gym')
    expect(auto).not.toHaveBeenCalled()
    expect(said).toHaveBeenCalledTimes(1)
  })

  it('the check-in offers what the gym picked can lighten, not the one made active meanwhile', () => {
    const offered = with10 => {
      // The curl is kept per gym and has a weight at `with10` only.
      install({ dailyForm: true, exGym: { [CURL]: { split: true, _ts: 1 } },
        routines: [{ id: 'A', name: 'Arms', ex: [{ id: CURL, sets: 2, reps: 8, weight: 0, warmup: 0 }] }],
        workouts: [{ id: 'w', d: '2026-11-02', start: 1, end: 2, routineIds: ['A'], gym: { id: with10, name: with10 }, entries: [{ id: CURL, rid: 'A', sets: [{ w: 10, r: 8, done: true }, { w: 10, r: 8, done: true }] }] }] })
      act(() => useStore.getState().update(s => { switchGym(s, 'big') }))
      // Home was picked before that: the preview starts it like this.
      act(() => startFlow(['A'], { gymAsked: true, gym: 'home' }))
      const host = mountTopSheet()
      const answer = row => act(() => host.querySelectorAll('.dfc-scale')[row].querySelector('button').click())
      answer(0); answer(1)
      return [...host.querySelectorAll('.dfc-light button')].map(b => b.textContent.trim())
    }
    expect(offered('home')).toContain('10% lighter')
    expect(offered('big')).not.toContain('10% lighter')
  })

  it('comes before the check-in and the weigh-in, and is asked once', () => {
    install({ dailyForm: true, weighIn: true })
    act(() => startFlow(['A']))
    pick(mountTopSheet(), 'Big gym')
    expect(sheets()).toHaveLength(1)
    const checkin = mountTopSheet()
    expect(checkin.querySelector('h3').textContent).toBe('How are you today?')
    act(() => [...checkin.querySelectorAll('button')].find(b => b.textContent.trim() === 'Skip for today').click())
    expect(sheets()).toHaveLength(1)
    const weigh = mountTopSheet()
    expect(weigh.textContent).not.toContain('Where are we training?')
    act(() => [...weigh.querySelectorAll('button')].find(b => b.textContent.trim() === 'Start without weighing in').click())
    expect(S().active.gym).toMatchObject({ id: 'big' })
    expect(auto).not.toHaveBeenCalled()
  })

  it('a workout that began on the watch meanwhile keeps its gym', () => {
    install()
    act(() => startFlow(['A']))
    const host = mountTopSheet()
    act(() => beginWorkout(['A'], null, { id: 'watch' }))
    pick(host, 'Big gym')
    expect(S().active.id).toBe('watch')
    expect(S().activeEquipId).toBe('home')
    expect(S().active.gym).toMatchObject({ id: 'home' })
  })

  it('a gym deleted elsewhere while it is open is not started at: it asks again, from those left', () => {
    const cabin = gym('cabin', 'Cabin', HOME)
    install({ equipProfiles: [gym('home', 'Home', HOME), gym('big', 'Big gym', BIG), cabin] })
    act(() => startFlow(['A']))
    const host = mountTopSheet()
    act(() => useStore.getState().update(s => { s.equipProfiles = s.equipProfiles.filter(g => g.id !== 'big') }))
    pick(host, 'Big gym')
    expect(S().active).toBeNull()
    expect(said).not.toHaveBeenCalled()
    const again = mountTopSheet()
    expect(rows(again).map(r => r.querySelector('.tt').textContent)).toEqual(['Home', 'Cabin'])
    pick(again, 'Cabin')
    expect(S().active.gym).toMatchObject({ id: 'cabin' })
  })

  it('and with only one left it asks too, so nobody starts at a gym they did not pick', () => {
    install()
    act(() => startFlow(['A']))
    const host = mountTopSheet()
    act(() => useStore.getState().update(s => { s.equipProfiles = s.equipProfiles.filter(g => g.id !== 'big') }))
    pick(host, 'Big gym')
    expect(S().active).toBeNull()
    const again = mountTopSheet()
    expect(rows(again).map(r => r.querySelector('.tt').textContent)).toEqual(['Home'])
    pick(again, 'Home')
    expect(S().active.gym).toMatchObject({ id: 'home' })
    expect(sheets()).toHaveLength(0)
  })

  it('with none left there is nothing to ask, so it starts', () => {
    install()
    act(() => startFlow(['A']))
    const host = mountTopSheet()
    act(() => useStore.getState().update(s => { s.equipProfiles = []; s.activeEquipId = null }))
    pick(host, 'Big gym')
    expect(sheets()).toHaveLength(0)
    expect(S().active).not.toBeNull()
  })

  // Picked, then deleted on another device while the preview, the check-in or the weigh-in is open.
  const drop = id => act(() => useStore.getState().update(s => { s.equipProfiles = s.equipProfiles.filter(g => g.id !== id); s.activeEquipId = s.equipProfiles[0]?.id ?? null }))
  const noWeighIn = () => {
    const weigh = mountTopSheet()
    act(() => [...weigh.querySelectorAll('button')].find(b => b.textContent.trim() === 'Start without weighing in').click())
  }
  const askedAgain = () => {
    expect(S().active).toBeNull()
    expect(sheets()).toHaveLength(1)
    const again = mountTopSheet()
    expect(again.querySelector('h3').textContent).toBe('Where are we training?')
    expect(rows(again).map(r => r.querySelector('.tt').textContent)).toEqual(['Home'])
    pick(again, 'Home')
    // Straight in: nothing you answered already is asked twice.
    expect(sheets()).toHaveLength(0)
    expect(S().active.gym).toMatchObject({ id: 'home' })
    expect(weights().every(w => HOME.includes(w))).toBe(true)
    expect(auto).not.toHaveBeenCalled()
  }

  it('a gym deleted elsewhere during the weigh-in is asked again, and a lighter day stays one', () => {
    install({ weighIn: true })
    act(() => startFlow(['A'], { checked: true, lighter: 'sets' }))
    pick(mountTopSheet(), 'Big gym')
    drop('big')
    noWeighIn()
    askedAgain()
    expect(S().active.lighter).toBe('sets')
    expect(weights()).toHaveLength(1)
  })

  it('and so it is for "Repeat today" and a built session', () => {
    const w = { id: 'w', d: '2026-12-01', name: 'Arms', entries: [{ id: CURL, sets: [{ w: 12, r: 8, done: true }], target: { id: CURL, sets: 1, reps: 8, weight: 12 } }] }
    for (const start of [() => repeatWorkout(w), () => startBuiltSession([{ id: CURL, sets: 2, reps: 8, weight: 12 }], 'Built')]) {
      install({ weighIn: true, workouts: [w] })
      act(() => start())
      pick(mountTopSheet(), 'Big gym')
      drop('big')
      noWeighIn()
      askedAgain()
    }
  })

  it('"Repeat today" starts nothing when its last exercise was deleted during the weigh-in', () => {
    const own = { id: 'own1', n: 'My lift', bp: 'back', eq: 'barbell' }
    install({ weighIn: true, askGym: false, customEx: [own] })
    registerCustom([own])
    act(() => repeatWorkout({ id: 'w', d: '2026-12-01', name: 'Mine', entries: [{ id: 'own1', sets: [{ w: 12, r: 8, done: true }], target: { id: 'own1', sets: 1, reps: 8, weight: 12 } }] }))
    expect(sheets()).toHaveLength(1)
    registerCustom([])
    noWeighIn()
    expect(S().active).toBeNull()
  })

  it('a gym still there but no longer the active one is gone back to, without asking', () => {
    const w = { id: 'w', d: '2026-12-01', name: 'Arms', entries: [{ id: CURL, sets: [{ w: 12, r: 8, done: true }], target: { id: CURL, sets: 1, reps: 8, weight: 12 } }] }
    for (const start of [() => startFlow(['A']), () => repeatWorkout(w), () => startBuiltSession([{ id: CURL, sets: 2, reps: 8, weight: 12 }], 'Built')]) {
      install({ weighIn: true, workouts: [w] })
      act(() => start())
      pick(mountTopSheet(), 'Big gym')
      act(() => useStore.getState().update(s => { switchGym(s, 'home') }))
      noWeighIn()
      expect(sheets()).toHaveLength(0)
      expect(S().activeEquipId).toBe('big')
      expect(S().active.gym).toMatchObject({ id: 'big' })
      expect(weights().every(x => BIG.includes(x))).toBe(true)
    }
  })

  it('with none left by then it starts, as there is nothing to ask', () => {
    install({ weighIn: true })
    act(() => startFlow(['A']))
    pick(mountTopSheet(), 'Big gym')
    act(() => useStore.getState().update(s => { s.equipProfiles = []; s.activeEquipId = null }))
    noWeighIn()
    expect(sheets()).toHaveLength(0)
    expect(S().active).not.toBeNull()
  })

  it('a start from the watch is never asked', () => {
    install()
    act(() => beginWorkout(['A'], null, { id: 'watch' }))
    expect(sheets()).toHaveLength(0)
    expect(S().active.gym).toMatchObject({ id: 'home' })
    expect(auto).toHaveBeenCalledTimes(1)
  })

  it('"Repeat today" asks too, and does not when there is nothing to repeat', () => {
    install()
    const done = { id: 'w', d: '2026-09-10', start: 1, end: 2, name: 'Arms', routineIds: [], prs: [],
      entries: [{ id: CURL, target: { mode: 'reps', reps: 8, weight: 12 }, sets: [{ w: 12, r: 8, done: true }] }] }
    act(() => repeatWorkout(done))
    expect(S().active).toBeNull()
    pick(mountTopSheet(), 'Big gym')
    expect(S().active).toMatchObject({ name: 'Arms', gym: { id: 'big' } })
    expect(weights().every(w => BIG.includes(w))).toBe(true)
    expect(auto).not.toHaveBeenCalled()
    install()
    useUI.setState({ sheets: [] })
    act(() => repeatWorkout({ ...done, entries: [{ id: 'deleted-custom', target: {}, sets: [{ w: 1, r: 1, done: true }] }] }))
    expect(sheets()).toHaveLength(0)
  })

  it('a session put together by the builder or the Coach asks too', () => {
    install()
    act(() => startBuiltSession([{ id: CURL, sets: 2, mode: 'reps', reps: 8, weight: 12 }], 'Quick arms'))
    expect(S().active).toBeNull()
    pick(mountTopSheet(), 'Big gym')
    expect(S().active).toMatchObject({ name: 'Quick arms', gym: { id: 'big' } })
    expect(auto).not.toHaveBeenCalled()
  })
})
