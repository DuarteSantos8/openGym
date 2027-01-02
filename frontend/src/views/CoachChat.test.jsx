import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { parseHTML } from 'linkedom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CoachChat from './CoachChat.jsx'
import { resolvePending } from '../lib/coach-api.js'
import { confirmSheet } from '../sheets.jsx'
import { applyCreatedPlan, CONSENT_VERSION } from '../lib/coach.js'   // the consent a fixture grants is the current one, whatever its number
import { effectiveRoutine } from '../lib/history.ts'
import { todayISO } from '../lib/format.ts'

// The chat is where a plan is imported. These pin that the Import button applies the pending
// plan through the store, writes the decision into the thread, and leaves today startable.
const mocks = vi.hoisted(() => {
  const state = { S: null, pending: null, job: null, last: null, lastError: null, community: false, maxMessageLen: 2200, nav: vi.fn(), toast: vi.fn(), openSheet: vi.fn(), refresh: vi.fn() }
  state.storeSnapshot = () => ({
    S: state.S,
    user: { id: 'u1' },
    ready: true,
    config: { coach: { enabled: true, ...(state.community ? { community: true } : {}) } },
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
  useCoachStatus: () => ({ pending: mocks.pending, job: mocks.job, cap: null, loading: false, lastError: mocks.lastError, last: mocks.last, refresh: mocks.refresh, maxMessageLen: mocks.maxMessageLen }),
  resolvePending: vi.fn(() => Promise.resolve({})),
  refinePlan: vi.fn(() => Promise.resolve({})),
  requestReview: vi.fn(() => Promise.resolve({})),
  requestDebrief: vi.fn(() => Promise.resolve({})),
  cohortStats: vi.fn(() => Promise.resolve({ ok: false, enabled: true, sharing: false })),
  setCohortShare: vi.fn(() => Promise.resolve({ ok: true, sharing: true })),
  JOB_ERRORS: { internal: 'x', provider: 'Provider setup error' },
  jobErrorText: (cls, detail, message) => message || detail || cls,
  ensureAiConsent: vi.fn(() => Promise.resolve(true)),
  agreeCadence: vi.fn(() => Promise.resolve('openai|api.openai.com')),
  recheckCadence: vi.fn(() => Promise.resolve()),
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
const TODAY_WD = new Date(todayISO() + 'T12:00:00').getDay()

const bundle = week => ({
  opengym_plan: 1, name: 'Coach plan', summary: 'a plan',
  week,
  routines: [
    { id: 'x1', name: 'Full body A', emoji: '💪', why: 'first', ex: [{ id: '0001', sets: 3, reps: 10, mode: 'reps', why: 'because' }] },
    { id: 'x2', name: 'Full body B', emoji: '🏋️', ex: [{ id: '0002', sets: 3, reps: 8, mode: 'reps' }] }
  ],
  customEx: [],
})
const everyDay = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(d => [d, 'x1']))

const state = () => ({
  unit: 'kg', lang: 'en', customEx: [], workouts: [], bodyweight: [], exWeights: {},
  dayPlan: {}, routines: [], week: {},
  coach: {
    consent: { agreedAt: '2026-07-01T00:00:00Z', version: CONSENT_VERSION },
    profile: { goal: 'muscle', experience: 'new', daysPerWeek: 3, sessionMin: 60, preferredDays: [1, 3, 5], equipment: [] },
    log: [], snapshots: [], chat: [{ id: 'c1', role: 'user', kind: 'intake', at: 1 }], timings: []
  },
})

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

async function mount(pending, job = null, { community = false, S = state() } = {}) {
  mocks.S = S
  mocks.pending = pending
  mocks.job = job
  mocks.community = community
  installDom()
  await act(async () => { root.render(React.createElement(CoachChat)) })
}

const byText = re => [...container.querySelectorAll('button')].find(b => re.test(b.textContent || ''))
async function click(el) {
  expect(el).toBeTruthy()
  await act(async () => { el.dispatchEvent(new dom.Event('click', { bubbles: true })) })
}

beforeEach(() => { vi.clearAllMocks(); mocks.last = null; mocks.lastError = null })
afterEach(async () => {
  if (root) { await act(async () => { root.unmount() }); root = null }
  container = null; dom = null
})

describe('Undo the last Coach changes (#2262)', () => {
  const open = async mut => {
    const S = state()
    S.routines = [{ id: 'old', name: 'Old', ex: [] }]
    applyCreatedPlan(S, { id: 'p1', kind: 'create', bundle: bundle({ 1: 'x1' }) }, { schedule: true })
    S.coach.snapshots[0].at = new Date(todayISO() + 'T12:00:00').getTime()
    mut(S)
    await mount(null, null, { S })
    await click(container.querySelector('[aria-label="More options"]'))
    const sheet = mocks.openSheet.mock.calls.at(-1)[0](() => {})
    const host = document.createElement('div')
    document.body.appendChild(host)
    const r2 = createRoot(host)
    await act(async () => { r2.render(sheet) })
    await click([...host.querySelectorAll('button')].find(b => /Undo the last Coach changes/.test(b.textContent)))
    await act(async () => { r2.unmount() })
    return confirmSheet.mock.calls.at(-1)[0]
  }
  it('says from when the change is and what stays, and does just that', async () => {
    const ask = await open(S => { S.routines.push({ id: 'mine', name: 'Mine', ex: [] }); S.routines[1].name = 'My A' })
    expect(ask.message).toMatch(/^Takes back what the Coach changed on .*\d.*\. What you changed yourself since then stays\. Changed again since, so this stays: My A\.$/)
    await act(async () => { ask.onConfirm() })
    expect(mocks.S.routines.map(r => r.name)).toEqual(['Old', 'My A', 'Mine'])
    expect(mocks.S.coach.chat.at(-1).kind).toBe('reverted')
  })
  it('says which dates given by hand are free again, and nothing about them when there are none', async () => {
    const ask = await open(S => { S.dayPlan = { '2099-02-03': S.routines[1].id } })
    expect(ask.message).toMatch(/ The Coach’s routines also come off the dates you gave them: .*3.*\.$/)
    await act(async () => { ask.onConfirm() })
    expect(mocks.S.dayPlan).toEqual({})
    expect((await open(() => {})).message).not.toContain('come off')
  })
  it('explains why it cannot, with nothing to confirm', async () => {
    const ask = await open(S => { S.unit = 'lb' })
    expect(ask.message).toMatch(/^Your plan has changed since the Coach changes from .*, so they can’t be undone safely\.$/)
    expect(ask.onConfirm).toBeUndefined()
    expect(ask.noCancel).toBe(true)
  })
})

describe('the Coach chat', () => {
  it('opens with the questionnaire summary and pitches the plan as a card with routine tabs', async () => {
    await mount({ id: 'p1', kind: 'create', bundle: bundle(everyDay) })
    expect(container.textContent).toContain('Build muscle')
    expect(container.textContent).toContain('3 days a week')
    expect(container.querySelectorAll('.pcard-tab').length).toBe(2)
    expect(container.textContent).toContain('because')
    await click([...container.querySelectorAll('.pcard-tab')][1])
    expect(container.querySelector('.pcard-rt-h b').textContent).toContain('Full body B')
  })

  it('imports the plan through the store, records it in the thread, and leaves today startable', async () => {
    await mount({ id: 'p1', kind: 'create', bundle: bundle(everyDay) })
    await click(byText(/Import this plan/))
    const s = mocks.S
    expect(s.routines.length).toBe(2)
    expect(s.week[TODAY_WD]).toBeTruthy()
    const todays = effectiveRoutine(s, todayISO())
    expect(todays && todays.ex.length).toBeGreaterThan(0)
    expect(s.coach.chat.at(-1).kind).toBe('applied')
    expect(s.coach.snapshots).toHaveLength(1)
    expect(mocks.refresh).toHaveBeenCalled()
  })

  it('leaves the week alone when the schedule switch is off', async () => {
    await mount({ id: 'p1', kind: 'create', bundle: bundle(everyDay) })
    const sw = container.querySelector('[role="switch"]')
    expect(sw.getAttribute('aria-checked')).toBe('true')
    await click(sw)
    await click(byText(/Import this plan/))
    expect(Object.keys(mocks.S.week)).toHaveLength(0)
    expect(mocks.S.routines.length).toBe(2)
  })

  // Full QA 146: "make me 3 routines" in the chat comes back as a plan with no week. The switch
  // was on by default, and importing replaced the whole week with rest days.
  it('keeps the week when the routines asked for in the chat come without one', async () => {
    const S = state()
    S.routines = [{ id: 'old', name: 'Old', ex: [{ id: '0001', sets: 3, reps: 5 }] }]
    S.week = { 1: ['old'], 4: ['old'] }
    await mount({ id: 'p1', kind: 'create', bundle: bundle({}) }, null, { S })
    expect(container.querySelector('[role="switch"]')).toBeNull()
    expect(container.textContent).not.toContain('Use this weekly schedule')
    await click(byText(/Import this plan/))
    expect(mocks.S.week).toEqual({ 1: ['old'], 4: ['old'] })
    expect(mocks.S.routines.length).toBe(3)
    expect(mocks.S.coach.chat.at(-1).text).toContain('Your week is unchanged')
  })

  it('shows the typing bubble with an estimate while a job runs, and disables the composer', async () => {
    await mount(null, { id: 'j1', kind: 'create', state: 'running', startedAt: Date.now() })
    expect(container.querySelector('.typing')).toBeTruthy()
    expect(container.textContent).toContain('usually takes')
    expect(container.querySelector('.composer textarea').disabled).toBe(true)
  })

  it('caps the composer at the admin\'s configured message length, not the old 1000-char default (issue #267)', async () => {
    await mount(null)
    expect(container.querySelector('.composer textarea').getAttribute('maxLength')).toBe('2200')
  })

  it('falls back to 1000 while the status poll has not answered yet', async () => {
    mocks.maxMessageLen = undefined
    try {
      await mount(null)
      expect(container.querySelector('.composer textarea').getAttribute('maxLength')).toBe('1000')
    } finally {
      mocks.maxMessageLen = 2200
    }
  })

  it('says "nothing to change" beside a card that is still waiting (#2288)', async () => {
    mocks.S = state()
    const card = { id: 'r1', kind: 'review', summary: 's', changes: [{ id: 'a', type: 'week', target: { weekday: 1 }, before: null, after: null, why: 'rest' }] }
    await mount(card, { id: 'j2', kind: 'adapt', state: 'running', startedAt: Date.now() })
    const before = mocks.last
    try {
      mocks.job = null
      mocks.last = { id: 'j2', kind: 'adapt', outcome: 'nochange', reading: 'Carry on as planned.' }
      await act(async () => { root.render(React.createElement(CoachChat)) })
      expect(mocks.S.coach.chat.at(-1)).toMatchObject({ role: 'coach', kind: 'nochange', text: 'Carry on as planned.' })
      expect(container.querySelector('.pcard')).toBeTruthy()
    } finally { mocks.last = before }
  })

  it('applies the accepted subset of a review and logs it', async () => {
    mocks.S = state()
    await mount({ id: 'r1', kind: 'review', summary: 's', changes: [
      { id: 'a', type: 'week', target: { weekday: 1 }, before: null, after: null, why: 'rest' },
      { id: 'b', type: 'add-routine', target: {}, before: null, after: { name: 'Legs', ex: [{ id: '0001', sets: 3, reps: 10 }] }, why: 'legs' }
    ] })
    expect(container.querySelectorAll('[role="checkbox"]').length).toBe(2)
    await click([...container.querySelectorAll('[role="checkbox"]')][0])   // drop the week change
    await click(byText(/Apply 1 change/))
    expect(mocks.S.routines.map(r => r.name)).toEqual(['Legs'])
    expect(mocks.S.coach.chat.at(-1).kind).toBe('applied')
    expect(mocks.S.coach.log.at(-1).decisions.map(d => d.status)).toEqual(['accepted', 'rejected'])
  })

  it('keeps an applied review in the thread as a card that opens the whole proposal', async () => {
    await mount({ id: 'r1', kind: 'review', summary: 'a reading', changes: [
      { id: 'a', type: 'week', target: { weekday: 1 }, before: null, after: null, why: 'rest' },
      { id: 'b', type: 'add-routine', target: {}, before: null, after: { name: 'Legs', ex: [{ id: '0001', sets: 3, reps: 10 }] }, why: 'legs' }
    ] })
    await click([...container.querySelectorAll('[role="checkbox"]')][0])
    await click(byText(/Apply 1 change/))
    // The decision is in the store; re-render with the proposal gone, as the poll would.
    mocks.pending = null
    await act(async () => { root.render(React.createElement(CoachChat)) })
    const recap = container.querySelector('.recap')
    expect(recap).toBeTruthy()
    expect(recap.textContent).toContain('1 accepted · 1 declined')
    expect(recap.querySelectorAll('.recap-chip.yes').length).toBe(1)
    expect(recap.querySelectorAll('.recap-chip.no').length).toBe(1)
    expect(mocks.S.coach.chat.at(-1).ref).toBe(mocks.S.coach.log.at(-1).id)
    await click(recap)
    expect(mocks.openSheet).toHaveBeenCalled()
  })

  it('shows a debrief with its score ring and files it on "Got it"', async () => {
    await mount({ id: 'd1', kind: 'debrief', workout: { id: 'w1', name: 'Push', d: '2026-08-29' }, summary: 'ok', score: 8, highlights: ['a'], watch: [], nextTime: ['b'] })
    expect(container.querySelector('.deb-ring')).toBeTruthy()
    expect(container.textContent).toContain('Good session')
    expect(container.textContent).toContain('What went well')
    expect(container.textContent).not.toContain('Worth watching')
    await click(byText(/Got it/))
    expect(mocks.S.coach.log.at(-1).kind).toBe('debrief')
    expect(mocks.S.coach.log.at(-1).score).toBe(8)
    expect(mocks.S.coach.chat.at(-1).kind).toBe('debrief')
    expect(mocks.S.coach.chat.at(-1).ref).toBe(mocks.S.coach.log.at(-1).id)
  })

  it('does not bring a decided card back while the server still lists it as pending', async () => {
    await mount({ id: 'd1', kind: 'debrief', workout: { id: 'w1', name: 'Push', d: '2026-08-29' }, summary: 'ok', score: 8, highlights: [], watch: [], nextTime: [] })
    await click(byText(/Got it/))
    expect(mocks.refresh).toHaveBeenCalled()   // only after the resolve call settled
    await act(async () => { root.render(React.createElement(CoachChat)) })   // the poll still says d1 is pending
    expect(byText(/Got it/)).toBeFalsy()
    expect(mocks.S.coach.chat.filter(m => m.kind === 'debrief')).toHaveLength(1)
  })

  it('sends the answer again for a card decided here that the server still lists, and frees the quick actions', async () => {
    const S = state()
    S.coach.log.push({ id: 'l1', kind: 'review', proposalId: 'r9', at: 1, dismissed: true, decisions: [] })
    await mount({ id: 'r9', kind: 'review', changes: [] }, null, { S })
    expect(resolvePending).toHaveBeenCalledWith({ id: 'r9', dismissed: true })
    expect(byText(/Dismiss all/)).toBeFalsy()
    expect(byText(/Review my training/)).toBeTruthy()
  })

  it('lays the plan’s week out from the day the week is set to start on', async () => {
    const days = () => [...container.querySelectorAll('.pcard-wd')].map(d => d.textContent)
    await mount({ id: 'p1', kind: 'create', bundle: bundle({ 0: 'x1', 1: 'x2' }) })
    expect(days()).toEqual(['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'])
    const sunday = state(); sunday.weekStart = 0
    await mount({ id: 'p1', kind: 'create', bundle: bundle({ 0: 'x1', 1: 'x2' }) }, null, { S: sunday })
    expect(days()).toEqual(['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'])
    expect([...container.querySelectorAll('.pcard-wd.on')].map(d => d.textContent)).toEqual(['Su', 'Mo'])
  })

  it('offers the quick actions only when nothing is running', async () => {
    await mount(null)
    expect(byText(/Review my training/)).toBeTruthy()
    expect(byText(/Last workout/)).toBeFalsy()          // no workout logged yet
    await mount(null, { id: 'j1', kind: 'review', state: 'running', startedAt: Date.now() })
    expect(byText(/Review my training/)).toBeFalsy()
  })

  it('offers the comparison only when the instance allows it', async () => {
    await mount(null)
    expect(byText(/^Compare$/)).toBeFalsy()
    await mount(null, null, { community: true })
    expect(byText(/^Compare$/)).toBeTruthy()
  })

  it('posts a job error into chat even when a previous suggestion card is still pending', async () => {
    const pending = {
      id: 'r1', kind: 'review', summary: 's',
      changes: [{ id: 'a', type: 'week', target: { weekday: 1 }, before: null, after: null, why: 'rest' }]
    }
    mocks.last = { id: 'r1', kind: 'review', outcome: 'ready' }
    await mount(pending, { id: 'j2', kind: 'ask', state: 'running', startedAt: Date.now() })
    mocks.job = null
    mocks.last = { id: 'j2', kind: 'ask', outcome: 'failed', errorClass: 'provider', message: 'Provider setup error' }
    await act(async () => { root.render(React.createElement(CoachChat)) })
    expect(mocks.S.coach.chat.at(-1)).toMatchObject({ role: 'coach', kind: 'error', text: 'Provider setup error' })
    expect(container.querySelector('.pcard')).toBeTruthy()
  })
})
