import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { parseHTML } from 'linkedom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CoachChat from './CoachChat.jsx'
import { CONSENT_VERSION } from '../lib/coach.js'
import { resolvePending } from '../lib/coach-api.js'
import { confirmSheet } from '../sheets.jsx'

// A plan or a review the Coach proposes is a card with a preview. Looking at it, paging through it
// and leaving it unanswered change nothing: no routines, no week, no rotation or planner queue.
// Discarding or dismissing it asks first, and only the answer "yes" writes anything, by design a
// decline record (the log entry and the chat line that say it was turned down) and nothing else.
// What applying does is in CoachChat.test.jsx.
const mocks = vi.hoisted(() => {
  const state = { S: null, pending: null, nav: vi.fn(), toast: vi.fn(), openSheet: vi.fn(), refresh: vi.fn() }
  state.storeSnapshot = () => ({
    S: state.S,
    user: { id: 'u1' },
    ready: true,
    config: { coach: { enabled: true } },
    coachLocal: null,
    update: mut => mut(state.S),
  })
  state.uiSnapshot = () => ({ toast: state.toast, openSheet: state.openSheet })
  return state
})

vi.mock('../store/useStore.js', () => {
  const useStore = selector => selector(mocks.storeSnapshot())
  useStore.getState = mocks.storeSnapshot
  return { useStore }
})
vi.mock('../store/useUI.js', () => {
  const useUI = selector => selector ? selector(mocks.uiSnapshot()) : mocks.uiSnapshot()
  useUI.getState = mocks.uiSnapshot
  return { useUI }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.nav }))
vi.mock('../lib/coach-api.js', () => ({
  useCoachStatus: () => ({ pending: mocks.pending, job: null, cap: null, loading: false, lastError: null, last: null, refresh: mocks.refresh, maxMessageLen: 2200 }),
  resolvePending: vi.fn(() => Promise.resolve({})),
  askCoach: vi.fn(),
  refinePlan: vi.fn(() => Promise.resolve({})),
  requestReview: vi.fn(() => Promise.resolve({})),
  requestDebrief: vi.fn(() => Promise.resolve({})),
  cohortStats: vi.fn(() => Promise.resolve({ ok: false, enabled: true, sharing: false })),
  setCohortShare: vi.fn(() => Promise.resolve({ ok: true, sharing: true })),
  JOB_ERRORS: { internal: 'x' },
  ensureAiConsent: vi.fn(() => Promise.resolve(true)),
  isDeclined: e => e?.code === 'declined',
  awaitedJob: () => null,
  settleAwaited: vi.fn(),
}))
vi.mock('../sheets.jsx', () => ({ startFlow: vi.fn(), confirmSheet: vi.fn() }))
vi.mock('../lib/api.js', () => ({
  api: vi.fn(() => Promise.resolve({})),
  IS_APPLE: false, IS_ANDROID: false, BIO: 'biometrics',
}))
vi.mock('../coach.css', () => ({}))

let dom, root, container

const bundle = week => ({
  opengym_plan: 1, name: 'Coach plan', summary: 'a plan',
  week,
  routines: [
    { id: 'x1', name: 'Full body A', emoji: '💪', why: 'first', ex: [{ id: '0001', sets: 3, reps: 10, mode: 'reps', why: 'because' }] },
    { id: 'x2', name: 'Full body B', emoji: '🏋️', ex: [{ id: '0002', sets: 3, reps: 8, mode: 'reps' }] }
  ],
  customEx: [],
})

// A person with a plan of their own, so that anything the card changed would show.
const base = () => ({
  unit: 'kg', lang: 'en', customEx: [], bodyweight: [], exWeights: {}, dayPlan: {},
  workouts: [{ id: 'w1', d: '2026-12-10', name: 'Monday', ex: [{ id: '0662', sets: [{ w: 60, r: 8, done: true }] }] }],
  routines: [
    { id: 'old', name: 'Monday', ex: [{ id: '0662', sets: 2, reps: 8 }] },
    { id: 'old2', name: 'Thursday', ex: [{ id: '0001', sets: 3, reps: 5 }] },
  ],
  week: { 1: ['old'], 4: ['old2'] },
  coach: {
    consent: { agreedAt: '2026-07-01T00:00:00Z', version: CONSENT_VERSION },
    profile: { goal: 'muscle', experience: 'new', daysPerWeek: 3, sessionMin: 60, preferredDays: [1, 3, 5], equipment: [] },
    log: [], snapshots: [], chat: [{ id: 'c1', role: 'user', kind: 'intake', at: 1 }], timings: []
  },
})
// The three ways a plan can be in place: a week, a rotation the Coach manages, a planner's queue.
const SCENES = {
  'a weekly schedule': S => S,
  'a rotation': S => Object.assign(S, {
    scheduleMode: 'rotation', rotation: { id: 'rot1', sequence: ['old', 'old2'], label: 'Rotation' },
    queue: { ids: ['old', 'old2'], since: 1, startsOn: '2026-12-14', label: 'Rotation', rotationId: 'rot1' }
  }),
  'a planner queue of their own': S => Object.assign(S, {
    scheduleMode: 'rotation', queue: { ids: ['old', 'old2'], since: 1, startsOn: '2026-12-14', label: 'Planner' }
  }),
}

function installDom() {
  const parsed = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>')
  dom = parsed.window
  globalThis.window = dom
  globalThis.document = dom.document
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.navigator })
  for (const key of ['HTMLElement', 'Node', 'Element', 'Event', 'Blob']) globalThis[key] = dom[key]
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  container = document.getElementById('root')
  root = createRoot(container)
}
async function mount(pending, S) {
  mocks.S = S
  mocks.pending = pending
  installDom()
  await act(async () => { root.render(React.createElement(CoachChat, {})) })
}
const byText = re => [...container.querySelectorAll('button')].find(b => re.test(b.textContent || ''))
async function click(el) {
  expect(el).toBeTruthy()
  await act(async () => { el.dispatchEvent(new dom.Event('click', { bubbles: true })) })
}
const sans = (S, ...keys) => { const c = structuredClone(S); for (const k of keys) delete c.coach[k]; return c }

beforeEach(() => { vi.clearAllMocks() })
afterEach(async () => {
  if (root) { await act(async () => { root.unmount() }); root = null }
  container = null; dom = null
})

const PLAN = () => ({ id: 'p1', kind: 'create', bundle: bundle({ 1: ['x1'], 3: ['x2'] }) })
const REVIEW = () => ({ id: 'r1', kind: 'review', summary: 'a reading', evidence: { sessions: 4 }, changes: [
  { id: 'a', type: 'week', target: { weekday: 1 }, before: null, after: null, why: 'rest' },
  { id: 'b', type: 'add-routine', target: {}, before: null, after: { name: 'Legs', ex: [{ id: '0001', sets: 3, reps: 10 }] }, why: 'legs' }
] })

describe.each(Object.entries(SCENES))('a proposed plan, with %s in place', (_, scene) => {
  const open = async () => {
    const S = scene(base())
    const before = structuredClone(S)
    await mount(PLAN(), S)
    expect(byText(/Import this plan/)).toBeTruthy()
    return { S, before }
  }

  it('paging through its routines and flipping its schedule switch change nothing', async () => {
    const { S, before } = await open()
    await click([...container.querySelectorAll('.pcard-tab')][1])
    const sw = container.querySelector('[role="switch"]')
    if (sw) { await click(sw); await click(sw) }
    expect(S).toEqual(before)
    expect(resolvePending).not.toHaveBeenCalled()
    expect(confirmSheet).not.toHaveBeenCalled()
    expect(mocks.refresh).not.toHaveBeenCalled()
    expect(mocks.toast).not.toHaveBeenCalled()
  })

  it('Discard asks first, and an unanswered question changes nothing', async () => {
    const { S, before } = await open()
    await click(byText(/^Discard$/))
    expect(confirmSheet).toHaveBeenCalledTimes(1)
    expect(confirmSheet.mock.calls[0][0]).toMatchObject({ title: 'Discard this plan?', message: 'Nothing is saved, and you can ask again anytime.', confirmText: 'Discard', danger: true })
    // The sheet is closed without a yes (its Cancel, the scrim, Escape): onConfirm never runs.
    expect(S).toEqual(before)
    expect(resolvePending).not.toHaveBeenCalled()
    expect(mocks.refresh).not.toHaveBeenCalled()
    expect(byText(/Import this plan/)).toBeTruthy()          // the plan is still waiting
  })

  it('leaving the chat with the preview open writes nothing', async () => {
    const { S, before } = await open()
    await click(byText(/^Discard$/))
    await act(async () => { root.unmount() }); root = null
    expect(S).toEqual(before)
    expect(resolvePending).not.toHaveBeenCalled()
  })

  it('"yes, discard" writes the decline record and nothing else', async () => {
    const { S, before } = await open()
    await click(byText(/^Discard$/))
    await act(async () => { confirmSheet.mock.calls[0][0].onConfirm() })

    // By design: one log entry that says it was turned down, and the chat line that points at it.
    expect(S.coach.log).toHaveLength(1)
    expect(S.coach.log[0]).toMatchObject({ kind: 'create', proposalId: 'p1', dismissed: true, decisions: [] })
    expect(S.coach.chat).toHaveLength(before.coach.chat.length + 1)
    expect(S.coach.chat.at(-1)).toMatchObject({ role: 'coach', kind: 'dismissed', ref: S.coach.log[0].id })
    expect(resolvePending).toHaveBeenCalledTimes(1)
    expect(resolvePending).toHaveBeenCalledWith({ dismissed: true })
    expect(mocks.refresh).toHaveBeenCalled()

    // Nothing else moved: not the routines, the week, the rotation, the queue, the history.
    expect(S.routines).toEqual(before.routines)
    expect(S.week).toEqual(before.week)
    expect(S.dayPlan).toEqual(before.dayPlan)
    expect(S.rotation).toEqual(before.rotation)
    expect(S.queue).toEqual(before.queue)
    expect(S.workouts).toEqual(before.workouts)
    expect(S.customEx).toEqual(before.customEx)
    expect(sans(S, 'log', 'chat')).toEqual(sans(before, 'log', 'chat'))
    expect(S.coach.snapshots).toEqual([])                  // nothing to undo: nothing was applied
  })
})

describe('proposed suggestions', () => {
  const open = async () => {
    const S = base()
    const before = structuredClone(S)
    await mount(REVIEW(), S)
    expect(byText(/Apply 2 changes/)).toBeTruthy()
    return { S, before }
  }
  const boxes = () => [...container.querySelectorAll('[role="checkbox"]')]

  it('ticking and unticking them changes nothing', async () => {
    const { S, before } = await open()
    await click(boxes()[0]); await click(boxes()[1]); await click(boxes()[0])
    expect(S).toEqual(before)
    expect(resolvePending).not.toHaveBeenCalled()
    expect(confirmSheet).not.toHaveBeenCalled()
  })

  it('Dismiss all asks first, and an unanswered question changes nothing', async () => {
    const { S, before } = await open()
    await click(byText(/Dismiss all/))
    expect(confirmSheet).toHaveBeenCalledTimes(1)
    expect(confirmSheet.mock.calls[0][0]).toMatchObject({ title: 'Dismiss these suggestions?', confirmText: 'Dismiss', danger: true })
    expect(S).toEqual(before)
    expect(resolvePending).not.toHaveBeenCalled()
    expect(byText(/Apply 2 changes/)).toBeTruthy()
  })

  it('Apply with nothing ticked asks the same question, and an unanswered one changes nothing', async () => {
    const { S, before } = await open()
    await click(boxes()[0]); await click(boxes()[1])
    await click(byText(/Apply nothing/))
    expect(confirmSheet).toHaveBeenCalledTimes(1)
    expect(confirmSheet.mock.calls[0][0].title).toBe('Dismiss these suggestions?')
    expect(S).toEqual(before)
    expect(resolvePending).not.toHaveBeenCalled()
  })

  it('"yes, dismiss" writes the decline record and nothing else', async () => {
    const { S, before } = await open()
    await click(byText(/Dismiss all/))
    await act(async () => { confirmSheet.mock.calls[0][0].onConfirm() })

    expect(S.coach.log).toHaveLength(1)
    expect(S.coach.log[0]).toMatchObject({ kind: 'review', proposalId: 'r1', dismissed: true })
    expect(S.coach.log[0].decisions.map(d => d.status)).toEqual(['rejected', 'rejected'])
    expect(S.coach.chat.at(-1)).toMatchObject({ role: 'coach', kind: 'dismissed', ref: S.coach.log[0].id })
    expect(S.coach.lastReview).toEqual({ at: expect.any(Number) })     // the Coach waits before it suggests again
    expect(resolvePending).toHaveBeenCalledTimes(1)
    expect(resolvePending).toHaveBeenCalledWith({ dismissed: true })

    expect(S.routines).toEqual(before.routines)
    expect(S.week).toEqual(before.week)
    expect(S.dayPlan).toEqual(before.dayPlan)
    expect(S.workouts).toEqual(before.workouts)
    expect(sans(S, 'log', 'chat', 'lastReview')).toEqual(sans(before, 'log', 'chat', 'lastReview'))
    expect(S.coach.snapshots).toEqual([])
  })

  it('applying, unlike dismissing, does change the plan (so the checks above can fail)', async () => {
    const { S, before } = await open()
    await click(byText(/Apply 2 changes/))
    expect(S.routines.map(r => r.name)).toContain('Legs')
    expect(S.routines).not.toEqual(before.routines)
    expect(S.coach.snapshots).toHaveLength(1)
  })
})

describe('a proposed plan that is applied (the control for the checks above)', () => {
  it('importing it, unlike discarding it, does change the routines and the week', async () => {
    const S = base()
    const before = structuredClone(S)
    await mount(PLAN(), S)
    await click(byText(/Import this plan/))
    expect(S.routines.length).toBeGreaterThan(before.routines.length)
    expect(S.week).not.toEqual(before.week)
    expect(resolvePending).toHaveBeenCalledWith({ accepted: ['plan'] })
  })
})
