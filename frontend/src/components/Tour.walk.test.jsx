// @vitest-environment happy-dom
/* Every guided run (the tour and the four tutorials), walked in the real app with nothing but the
   card's own main button, the way someone does who trusts the big green button. Each press has to
   lead somewhere: a new stop, or something the person can see (a sheet opening, an exercise added,
   a day ticked). A stop that comes twice, a disabled button or a press that changes nothing fails.
   The stops point at the real screens here, so an anchor that moved or went away fails too. */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App.jsx'
import { DEF, useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { openTour, closeTour, tourState, readTour, tourSteps } from '../lib/tour.js'
import { _setAnchorWait, _setTapGuard } from './Tour.jsx'

vi.mock('../lib/sound.js', async importOriginal => ({ ...(await importOriginal()), setPlayOnSilent: vi.fn(), setVibrate: vi.fn(), setAlarmBuzzer: vi.fn(), setNativeBuzzer: vi.fn(), beep: vi.fn(), chime: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))
vi.mock('../lib/api.js', async importOriginal => ({ ...(await importOriginal()), api: vi.fn(() => Promise.resolve({})), beacon: vi.fn() }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const clone = o => JSON.parse(JSON.stringify(o))
const wait = ms => act(async () => { await new Promise(r => setTimeout(r, ms)) })
const box = { top: 200, left: 20, width: 120, height: 40, bottom: 240, right: 140, x: 20, y: 200 }
const ownRect = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'getBoundingClientRect')
let host, root, original

const step = () => document.querySelector('.tour')?.getAttribute('data-step') || null
const cardShown = () => { const c = document.querySelector('.tour-card'); return !!c && c.style.visibility !== 'hidden' }
const main = () => document.querySelector('.tour-acts .btn.primary')
// What the person can see change: the stop, the screen, the sheets, the button, the plan itself.
const picture = () => {
  const S = useStore.getState().S
  return JSON.stringify([step(), location.hash, useUI.getState().sheets.length, main()?.textContent,
    S.routines, S.week, S.rotation?.sequence, (S.customEx || []).length, S.active?.entries?.map(e => e.sets.map(s => !!s.done))])
}
const until = async (ok, ms = 6000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms;) { if (ok()) return true; await wait(25) }
  return ok()
}

async function start(flow, { state = {}, hash = '#/home', view } = {}) {
  if (view) localStorage.setItem('gym_plan_view', view)
  useStore.setState({ S: { ...clone(DEF), sound: false, ...state }, user: null, ready: true, boot: vi.fn() })
  window.location.hash = hash
  await act(async () => { root.render(<App />) })
  await act(async () => { openTour(flow === 'tour' ? { kind: 'run', at: null } : { kind: 'run', at: null, flow }) })
  expect(await until(() => step() && cardShown()), 'the first stop shows').toBe(true)
}

/** Presses the main button until the run is over; the stops it went through, in order. */
async function walk() {
  const stops = [step()]
  let presses = 0
  while (tourState()) {
    expect(++presses, 'a run without an end: ' + stops.join(' → ')).toBeLessThan(60)
    const at = step(), before = picture()
    expect(main(), at + ' has a main button').toBeTruthy()
    expect(main().disabled, at + ': the main button can be pressed').toBe(false)
    await act(async () => { main().click() })
    expect(await until(() => !tourState() || (cardShown() && picture() !== before)), at + ': “' + main()?.textContent + '” led nowhere').toBe(true)
    await wait(60)
    await until(() => !tourState() || cardShown())
    if (!tourState()) break
    if (step() !== at) {
      expect(stops, at + ' led back to ' + step()).not.toContain(step())
      stops.push(step())
    }
  }
  return stops
}

beforeEach(() => {
  original = useStore.getState()
  localStorage.clear()
  localStorage.setItem('gym_guest', '1')
  _setAnchorWait(400)
  _setTapGuard(0)
  window.scrollTo = vi.fn()
  // Not a spy: vi.spyOn records every call with its element, gigabytes of them over these walks.
  HTMLElement.prototype.getBoundingClientRect = () => box
  useUI.setState({ sheets: [], work: null, timer: null })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => { closeTour() })
  await act(async () => root.unmount())
  host.remove()
  useStore.getState().leaveTourSandbox()
  useUI.getState().stopRest()
  useUI.setState({ sheets: [] })
  useStore.setState(original)
  if (ownRect) Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', ownRect)
  else delete HTMLElement.prototype.getBoundingClientRect
  vi.restoreAllMocks()
  localStorage.clear()
})

const LIVED = {
  routines: [{ id: 'mine', name: 'Push', ex: [{ id: '0025', sets: 3, reps: 8, weight: 40 }] }],
  week: { 1: ['mine'] },
  workouts: [{ id: 'w1', name: 'Push', d: '2026-12-01', start: 1, end: 2, entries: [{ id: '0025', sets: [{ w: 40, r: 8, done: true }] }] }],
  bodyweight: [{ d: '2026-12-01', w: 75, t: 1 }],
}

describe('the main button alone walks every run to its end', () => {
  for (const [who, state] of [['a new profile', {}], ['a profile with history', LIVED]]) {
    it('the tour, for ' + who, async () => {
      await start('tour', { state })
      const real = useStore.getState().S
      const stops = await walk()
      expect(stops).toEqual(tourSteps({ rest: true }).map(s => s.id))
      expect(stops).toContain('rest')   // the tick was a real one, so the timer runs
      expect(useStore.getState().tourSandbox).toBe(false)
      expect(useStore.getState().S.workouts).toEqual(real.workouts)
      expect(useStore.getState().S.routines).toEqual(real.routines)
      expect(readTour().done).toBeGreaterThan(0)
    }, 60000)
    it('Create your own exercise, for ' + who, async () => {
      await start('custom', { state })
      const stops = await walk()
      expect(stops.at(-1)).toBe('c-done')
      expect(stops).toContain('c-save')
      expect(useStore.getState().S.customEx || []).toEqual([])   // no name typed: nothing made
      expect(readTour().tutorials.custom).toBeGreaterThan(0)
    }, 60000)
    it('Edit your data, for ' + who, async () => {
      await start('edit', { state })
      const before = clone(useStore.getState().S.workouts).filter(w => w.id !== 'tour-sample-workout')
      const stops = await walk()
      expect(stops).toEqual(expect.arrayContaining(['e-weighins', 'e-weighin', 'e-row', 'e-edit', 'e-options', 'e-done']))
      expect(useStore.getState().S.workouts).toEqual(before)
    }, 60000)
    it('Export & import, for ' + who, async () => {
      await start('backup', { state })
      expect((await walk()).at(-1)).toBe('b-done')
    }, 60000)
  }
  for (const [name, opts, days] of [
    ['a new profile', {}],
    ['a profile that has a plan', { state: LIVED }],
    ['Plan left on Routines', { view: 'routines', hash: '#/plan' }],
    ['a profile that trains in a loop', { state: { scheduleMode: 'rotation', rotation: { id: 'rot', sequence: [] } } }, 'loop'],
  ]) it('Build your first plan, for ' + name, async () => {
    await start('plan', opts)
    const had = useStore.getState().S.routines.map(r => r.id)
    const stops = await walk()
    expect(stops).toContain('p-new')
    expect(stops.at(-1)).toBe('p-done')
    const S = useStore.getState().S
    const made = S.routines.filter(r => !had.includes(r.id))
    expect(made).toHaveLength(1)
    expect(made[0].ex).toHaveLength(1)
    const on = days === 'loop' ? S.rotation.sequence : Object.values(S.week).flat()
    expect(on).toContain(made[0].id)
    expect(on.filter(id => had.includes(id))).toEqual(had)   // nothing already planned was moved
  }, 60000)
})

// A loop another device or tool planned can only be read here: no Add button, nothing to pick.
it('Build your first plan ends without a day when somebody else runs the loop', async () => {
  const queue = { ids: ['mine'], startsOn: '2026-12-21', label: 'Coach' }
  await start('plan', { state: { ...LIVED, week: {}, scheduleMode: 'rotation', queue } })
  const stops = await walk()
  expect(stops).toContain('p-back')
  expect(stops).not.toContain('p-loop')
  expect(stops.at(-1)).toBe('p-done')
  expect(useStore.getState().S.queue).toEqual(queue)
}, 60000)

const typeName = async v => {
  const el = document.querySelector('[data-tour="cx-name"]')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const press = async label => {
  const b = label ? [...document.querySelectorAll('.tour-card button')].find(x => x.textContent === label) : main()
  expect(b, label).toBeTruthy()
  const at = step()
  await act(async () => { b.click() })
  await until(() => !tourState() || step() !== at)
  await until(() => !tourState() || cardShown())
}
const goTo = async id => { for (let n = 0; n < 30 && tourState() && step() !== id; n++) await press(); expect(step()).toBe(id) }

describe('what the last cards say is what happened', () => {
  it('Later on the day step leaves the routine without a day, and says so', async () => {
    await start('plan')
    for (let n = 0; n < 40 && step() !== 'p-day'; n++) { const was = picture(); await act(async () => { main().click() }); await until(() => picture() !== was && cardShown()); await wait(60) }
    expect(step()).toBe('p-day')
    await press('Later')
    expect(step()).toBe('p-done')
    expect(useStore.getState().S.week).toEqual({})
    expect(document.querySelector('.tour-card').textContent).toContain('Give it a day whenever you like.')
    expect(document.querySelector('.tour-card').textContent).not.toContain('Home shows it')
  }, 60000)
  it('with the form filled in the main button creates the exercise, and the end says it is there', async () => {
    await start('custom')
    await goTo('c-name')
    await typeName('My weird machine')
    for (const a of ['cx-bp', 'cx-eq']) await act(async () => { document.querySelector(`[data-tour="${a}"] .chip`).click() })
    await goTo('c-save')
    expect(main().textContent).toBe('Create exercise')
    await press()
    expect(useStore.getState().S.customEx.map(c => c.n)).toEqual(['My weird machine'])
    await goTo('c-done')
    expect(document.querySelector('.tour-card').textContent).toContain('Search finds your exercises')
  }, 60000)
  it('Pick a plan opens the starter plans, for real', async () => {
    await start('tour')
    await act(async () => { closeTour() })
    await act(async () => { openTour({ kind: 'run', at: 'done' }) })
    await until(cardShown)
    await press('Pick a plan')
    expect(await until(() => document.querySelector('.sheet [data-plan]'))).toBeTruthy()
    expect(location.hash).toBe('#/home')
  }, 60000)
})

// What the browser's back does to a stop that speaks about a sheet: the sheet goes, the address stays.
describe('a sheet closed under its stop takes the card along', () => {
  const closeSheets = async () => { const at = step(); await act(async () => { useUI.getState().closeAll() }); await until(() => step() !== at && cardShown(), 1500) }
  it('the weigh-ins', async () => {
    await start('edit', { state: LIVED })
    await goTo('e-weighins')
    await act(async () => { main().click() })
    await until(() => step() === 'e-weighin' && cardShown())
    expect(step()).toBe('e-weighin')
    await closeSheets()
    expect(step()).toBe('e-weighins')
  }, 60000)
  it('the page of the exercise just made', async () => {
    await start('custom')
    await goTo('c-name')
    await typeName('My weird machine')
    for (const a of ['cx-bp', 'cx-eq']) await act(async () => { document.querySelector(`[data-tour="${a}"] .chip`).click() })
    await goTo('c-unit')
    await closeSheets()
    expect(step()).toBe('c-done')
    expect(useStore.getState().S.customEx).toHaveLength(1)
  }, 60000)
})
