// @vitest-environment happy-dom
import { LANGS, DERIVED_LOCALES } from './lib/i18n-core.ts'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { swapActiveWorkoutExercise, finishWorkoutNow } from './sheets.jsx'
import { EXDB, EXIDX, registerCustom } from './lib/exercises.ts'
import { editCompletedSession, saveWorkoutEdit } from './lib/session-edit.js'
import { DEF, useStore } from './store/useStore.js'
import { useUI } from './store/useUI.js'

const clone = value => JSON.parse(JSON.stringify(value))
const ids = EXDB.slice(0, 3).map(exercise => exercise.id)
const mounted = []

function renderTop() {
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}

function entry(id, done = false) {
  return {
    id,
    target: { mode: 'reps', sets: 1, reps: 5, weight: 40 },
    sets: [{ w: 40, r: 5, done }]
  }
}

function installActive() {
  const S = clone(DEF)
  S.active = {
    id: 'swap-test', d: '2026-08-27', start: Date.now(), routineId: null,
    name: 'Swap test', bw: null, cur: 1,
    entries: [entry(ids[0]), entry(ids[0]), entry(ids[1])]
  }
  useStore.setState({ S, user: null })
}

function submitSwap(index, exercise, config) {
  swapActiveWorkoutExercise(index)
  const picker = useUI.getState().sheets.at(-1)
  const pickerView = picker.render(picker.close)
  act(() => pickerView.props.onPick(exercise))
  const configSheet = useUI.getState().sheets.at(-1)
  const configView = configSheet.render(configSheet.close)
  act(() => configView.props.onSave(config))
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  localStorage.clear()
  useUI.getState().stopRest()
  useUI.getState().stopWork()
  useUI.setState({ sheets: [], timer: null, work: null })
  installActive()
})

afterEach(() => {
  act(() => { mounted.splice(0).forEach(root => root.unmount()) })
})

describe('active exercise swap sheet flow', () => {
  it('invalidates a timed callback and replaces only the selected duplicate', () => {
    const callback = vi.fn()
    useUI.getState().startWork(5, 'Hold', callback)

    submitSwap(1, EXDB[2], { mode: 'reps', sets: 2, reps: 8, weight: 30, note: 'New target' })
    vi.advanceTimersByTime(10_000)

    const active = useStore.getState().S.active
    expect(useUI.getState().work).toBeNull()
    expect(callback).not.toHaveBeenCalled()
    expect(active.entries.map(value => value.id)).toEqual([ids[0], ids[2], ids[1]])
    expect(active.entries[1].target).toMatchObject({ mode: 'reps', sets: 2, reps: 8, weight: 30, note: 'New target' })
    expect(active.entries[0].sets).toEqual([{ w: 40, r: 5, done: false }])
    expect(active.entries[2].sets).toEqual([{ w: 40, r: 5, done: false }])
    expect(active.cur).toBe(1)
  })
})

// Discord, tharun_01: swapping an exercise while resting took the countdown and its Skip away
// until the next set. The rest is not the swap's business: it keeps running, pointing at its set.
describe('a rest running through a swap', () => {
  it('keeps running when the next exercise is replaced in place', () => {
    useUI.getState().startRest(90, 0, { forSet: 0 })
    submitSwap(1, EXDB[2], { mode: 'reps', sets: 2, reps: 8, weight: 30 })
    const rest = useUI.getState().timer
    expect(rest).not.toBeNull()
    expect(rest.ready).toBeFalsy()
    expect(rest.forIdx).toBe(0)
    expect(rest.forSet).toBe(0)
  })

  it('follows its set when the replacement is inserted before it', () => {
    const S = useStore.getState().S
    useStore.setState({ S: { ...S, active: { ...S.active, entries: [entry(ids[0], true), entry(ids[1], true), entry(ids[2])] } } })
    useUI.getState().startRest(90, 1, { forSet: 0 })
    submitSwap(0, EXDB[2], { mode: 'reps', sets: 1, reps: 8, weight: 30 })
    const choice = useUI.getState().sheets.at(-1)
    act(() => choice.render(choice.close).props.onKeep())
    expect(useStore.getState().S.active.entries.map(e => e.id)).toEqual([ids[0], ids[2], ids[1], ids[2]])
    const rest = useUI.getState().timer
    expect(rest).not.toBeNull()
    expect(rest.forIdx).toBe(2)
    expect(rest.forSet).toBe(0)
  })
})

// A slot of a routine kept out of progression (rehab, deload) stays out when it is swapped,
// whether the replacement takes its place or, beside logged sets, goes in after it.
describe('swapping an exercise kept out of progression', () => {
  const install = done => {
    const S = clone(DEF)
    S.routines = [{ id: 'rehab', name: 'Rehab', excludeFromProgression: true, ex: [] }]
    S.active = {
      id: 'swap-noprog', d: '2026-08-27', start: Date.now(), routineIds: ['rehab'], name: 'Rehab', bw: null, cur: 0,
      entries: [{ ...entry(ids[0], done), rid: 'rehab', noProg: true }],
    }
    useStore.setState({ S, user: null })
  }

  it('keeps it out when the replacement takes the slot', () => {
    install(false)
    submitSwap(0, EXDB[2], { mode: 'reps', sets: 1, reps: 12, weight: 10 })
    const [swapped] = useStore.getState().S.active.entries
    expect(swapped).toMatchObject({ id: ids[2], rid: 'rehab', noProg: true })
    expect(swapped.plan.kind).toBe('off')
  })

  it('keeps it out when the replacement goes in after logged sets', () => {
    install(true)
    submitSwap(0, EXDB[2], { mode: 'reps', sets: 1, reps: 12, weight: 10 })
    const choice = useUI.getState().sheets.at(-1)
    act(() => choice.render(choice.close).props.onKeep())
    const entries = useStore.getState().S.active.entries
    expect(entries.map(e => e.id)).toEqual([ids[0], ids[2]])
    expect(entries[1]).toMatchObject({ rid: 'rehab', noProg: true })
    expect(entries[1].plan.kind).toBe('off')
  })
})

describe('active exercise swap locale coverage', () => {
  const required = [
    'Swap exercise',
    'Swap exercise?',
    'Logged sets stay with the original exercise. Choose where the replacement belongs.',
    'Keep replacement in this group',
    'Insert after this group',
    'Logged sets stay with the original exercise. The replacement will be inserted afterward.',
    'Sets are already logged on {0}.',
    'Move logged sets to {0}',
    'Keep them on {0}'
  ]
  const packs = import.meta.glob('./locales/*.js', { eager: true, import: 'default' })

  it('defines every new prompt in all twelve locale packs', () => {
    // Minus English (the source language) and minus any derived locale, which transforms its
    // base language's pack at load time instead of shipping one.
    const packed = Object.keys(LANGS).filter(code => code !== 'en' && !DERIVED_LOCALES[code])
    expect(Object.keys(packs)).toHaveLength(packed.length)
    Object.entries(packs).forEach(([path, pack]) => {
      required.forEach(key => expect(pack, `${path} is missing ${key}`).toHaveProperty(key))
    })
  })
})

// QA 1.3.9: the swap borrowed the routine editor's words — "Add exercise" over the picker and
// "Add to routine" on the confirm — while it changes only today's session.
describe('swap wording', () => {
  it('titles the picker as a swap and confirms into this workout', () => {
    swapActiveWorkoutExercise(1)
    const picker = useUI.getState().sheets.at(-1)
    const pickerView = picker.render(picker.close)
    expect(pickerView.props.title).toBe('Swap exercise')
    act(() => pickerView.props.onPick(EXDB[2]))
    const configSheet = useUI.getState().sheets.at(-1)
    const configView = configSheet.render(configSheet.close)
    expect(configView.props.saveLabel).toBe('Use in this workout')
  })

  it('renders the swap icon on exercise card action buttons (#561)', () => {
    swapActiveWorkoutExercise(1)
    const host = renderTop()
    const icon = host.querySelector('.list .item .iconbtn.chev svg')
    expect(icon).not.toBeNull()
    expect(icon?.getAttribute('data-icon')).toBe('swap')
  })
})

describe('a free swap keeps the slot\'s sets, reps and rest (Discord)', () => {
  const pick = (index, exercise) => {
    swapActiveWorkoutExercise(index)
    const picker = useUI.getState().sheets.at(-1)
    act(() => picker.render(picker.close).props.onPick(exercise, true))
  }
  it('the "+" swap opens at the slot\'s plan, at the new exercise\'s own weight', () => {
    useStore.getState().update(s => {
      Object.assign(s.active.entries[1].target, { sets: 4, reps: 12, repsMin: 8, restSec: 150, weight: 80 })
      s.active.entries[1].planned = { sets: 4, reps: 12, repsMin: 8 }
    })
    pick(1, EXDB.find(e => e.id === '0150'))
    const swapped = useStore.getState().S.active.entries[1]
    expect(swapped.id).toBe('0150')
    expect(swapped.target).toMatchObject({ sets: 4, reps: 12, repsMin: 8, restSec: 150 })
    expect(swapped.target.weight).not.toBe(80)
    expect(swapped.sets.filter(x => x.w === 80)).toEqual([])
  })
  it('the settings sheet opens at those numbers too', () => {
    useStore.getState().update(s => { Object.assign(s.active.entries[1].target, { sets: 4, reps: 6, restSec: 120 }) })
    swapActiveWorkoutExercise(1)
    const picker = useUI.getState().sheets.at(-1)
    act(() => picker.render(picker.close).props.onPick(EXDB.find(e => e.id === '0150')))
    const view = useUI.getState().sheets.at(-1).render(() => {})
    expect(view.props.initial).toMatchObject({ sets: 4, reps: 6, restSec: 120 })
  })
  it('reps to a hold keeps the hold\'s own start, as before', () => {
    pick(1, EXDB.find(e => e.id === '10565'))
    expect(useStore.getState().S.active.entries[1].target).toMatchObject({ mode: 'time', sec: 45 })
  })
})

// Logged on the wrong exercise: Swap can take the sets along when they read the same there.
describe('moving logged sets with a swap', () => {
  const DEADLIFT = '0032', RDL = '0085', PULLDOWN = '0198', ASSISTED = '0017'
  const lift = (id, { sg, rows } = {}) => ({
    id, ...(sg ? { sg } : {}),
    target: { mode: 'reps', sets: 2, reps: 5, weight: 100 },
    sets: rows || [{ w: 140, r: 5, done: true, sid: 's1' }, { w: 140, r: 5, done: true, sid: 's2' }]
  })
  const install = entries => {
    const S = clone(DEF)
    S.active = { id: 'move-test', d: '2026-12-02', start: Date.now(), routineId: null, name: 'Legs', bw: null, cur: 0, entries }
    useStore.setState({ S, user: null })
  }
  const swapTo = (index, id) => submitSwap(index, EXDB.find(e => e.id === id), { mode: 'reps', sets: 3, reps: 8, weight: 60 })
  const top = () => { const sheet = useUI.getState().sheets.at(-1); return sheet.render(sheet.close) }

  it('offers both choices and moves the rows in place', () => {
    install([lift(RDL), lift(DEADLIFT, { rows: [{ w: 90, r: 8, done: true }] })])
    swapTo(0, DEADLIFT)
    const choice = top()
    expect(choice.props.from).toBe('Barbell Romanian Deadlift')
    expect(choice.props.to).toBe('Barbell Deadlift')
    const host = renderTop()
    expect(host.textContent).toContain('Move logged sets to Barbell Deadlift')
    expect(host.textContent).toContain('Keep them on Barbell Romanian Deadlift')
    act(() => choice.props.onMove())

    const { entries } = useStore.getState().S.active
    expect(entries.map(e => e.id)).toEqual([DEADLIFT, DEADLIFT])
    expect(entries[0].sets).toEqual([{ w: 140, r: 5, done: true, sid: 's1' }, { w: 140, r: 5, done: true, sid: 's2' }])
    // The deadlift's own prescription (what the config said), not the RDL's.
    expect(entries[0].target).toMatchObject({ mode: 'reps', sets: 3, reps: 8, weight: 60 })
  })

  it('finishes with the records and kept weights on the exercise that was done', () => {
    // Earlier: deadlift 150, RDL 80. Today, logged the wrong way round: the 140s on the RDL.
    const S = clone(DEF)
    S.workouts = [{ id: 'before', d: '2026-11-25', start: 1, end: 2, entries: [
      { id: DEADLIFT, sets: [{ w: 150, r: 3, done: true }], target: { mode: 'reps' } },
      { id: RDL, sets: [{ w: 80, r: 8, done: true }], target: { mode: 'reps' } },
    ], prs: [DEADLIFT, RDL] }]
    S.exWeights = { [DEADLIFT]: { w: 150, d: '2026-11-25' }, [RDL]: { w: 80, d: '2026-11-25' } }
    S.active = { id: 'today', d: '2026-12-02', start: Date.now() - 60000, routineId: null, name: 'Legs', bw: null, cur: 0,
      entries: [lift(RDL, { rows: [{ w: 140, r: 5, done: true }] }), lift(DEADLIFT, { rows: [{ w: 90, r: 8, done: true }] })] }
    useStore.setState({ S, user: null })
    swapTo(0, DEADLIFT)
    act(() => top().props.onMove())
    swapTo(1, RDL)
    act(() => top().props.onMove())
    act(() => finishWorkoutNow())

    const after = useStore.getState().S
    const saved = after.workouts.at(-1)
    expect(saved.entries.map(e => [e.id, e.sets.map(x => x.w)])).toEqual([[DEADLIFT, [140]], [RDL, [90]]])
    // 140 is no deadlift record; 90 is an RDL one. Nothing lifted 140 on the RDL.
    expect(saved.prs).toEqual([RDL])
    expect(after.exWeights[DEADLIFT]).toEqual({ w: 150, d: '2026-11-25' })
    expect(after.exWeights[RDL]).toEqual({ w: 90, d: '2026-12-02' })
  })

  it('keeps a superset member in its group without asking where it belongs', () => {
    install([lift(RDL, { sg: 'pair' }), lift(PULLDOWN, { sg: 'pair' })])
    swapTo(0, DEADLIFT)
    act(() => top().props.onMove())
    const { entries } = useStore.getState().S.active
    expect(entries.map(e => [e.id, e.sg])).toEqual([[DEADLIFT, 'pair'], [PULLDOWN, 'pair']])
  })

  it('still asks keep-or-detach when a superset member keeps its sets', () => {
    install([lift(RDL, { sg: 'pair' }), lift(PULLDOWN, { sg: 'pair' })])
    swapTo(0, DEADLIFT)
    act(() => top().props.onKeep())
    const host = renderTop()
    expect(host.textContent).toContain('Keep replacement in this group')
    expect(host.textContent).toContain('Insert after this group')
  })

  it('shows only the old confirmation when the rows would mean something else', () => {
    install([lift(PULLDOWN)])
    swapTo(0, ASSISTED)
    const confirm = top()
    expect(confirm.props).not.toHaveProperty('onMove')
    expect(confirm.props.message).toBe('Logged sets stay with the original exercise. The replacement will be inserted afterward.')
  })

  it('leaves a running rest on its set', () => {
    install([lift(RDL), lift(PULLDOWN)])
    useUI.getState().startRest(90, 0, { forSet: 1 })
    swapTo(0, DEADLIFT)
    act(() => top().props.onMove())
    const rest = useUI.getState().timer
    expect(rest.forIdx).toBe(0)
    expect(rest.forSet).toBe(1)
  })
})

// A saved workout's Save keeps only what the entry carries (session-edit.js draftRecord), so the
// move writes what a finish would: a custom exercise's muscles, a gym split's brand.
describe('moving logged sets in a saved workout', () => {
  const RDL = '0085'
  const CUSTOM = { id: 'cx-trap', n: 'Trap bar pull', bp: 'upper legs', eq: 'barbell', target: 'glutes', custom: true }
  afterEach(() => registerCustom([]))

  const editOpen = (extra = {}) => {
    const S = clone(DEF)
    Object.assign(S, extra)
    S.workouts = [{ id: 'w1', d: '2026-12-02', start: 1000, end: 2000, gym: { id: 'g1', name: 'Home' }, prs: [],
      entries: [{ id: RDL, target: { mode: 'reps', sets: 1, reps: 5 }, sets: [{ w: 140, r: 5, done: true }] }] }]
    useStore.setState({ S, user: null })
    useStore.getState().update(s => { editCompletedSession(s, 'w1') }, true)
  }
  const moveTo = ex => {
    submitSwap(0, ex, { mode: 'reps', sets: 1, reps: 5, weight: 0 })
    const choice = useUI.getState().sheets.at(-1)
    act(() => choice.render(choice.close).props.onMove())
    useStore.getState().update(s => { saveWorkoutEdit(s) }, true)
    return useStore.getState().S.workouts[0].entries[0]
  }

  it('saves a custom exercise with its own muscles', () => {
    editOpen({ customEx: [CUSTOM] })
    registerCustom([CUSTOM])
    const saved = moveTo(EXIDX[CUSTOM.id])
    expect(saved.id).toBe(CUSTOM.id)
    expect(saved.sets.map(x => x.w)).toEqual([140])
    expect(saved.muscleSnapshot).toMatchObject({ n: 'Trap bar pull' })
  })

  it('saves the brand an exercise kept per gym is done on at the workout gym', () => {
    const DEADLIFT = '0032'
    editOpen({ exGym: { [DEADLIFT]: { split: true, brands: { g1: 'Eleiko' } } } })
    const saved = moveTo(EXDB.find(e => e.id === DEADLIFT))
    expect(saved).toMatchObject({ id: DEADLIFT, brand: 'Eleiko' })
  })
})
