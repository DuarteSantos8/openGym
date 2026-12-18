import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { parseHTML } from 'linkedom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CoachChat from './CoachChat.jsx'
import { CONSENT_VERSION, revertLast } from '../lib/coach.js'   // fixtures grant the current consent version
import { askCoach, refinePlan } from '../lib/coach-api.js'
import fr from '../locales/fr.js'
import { effectiveRoutine } from '../lib/history.js'
import { todayISO } from '../lib/format.js'
import { build } from '../../../api/coach/core/payload.js'
import { runPipeline } from '../../../api/coach/core/pipeline.js'

// The chat is where a plan is imported. These pin that the Import button applies the pending
// plan through the store, writes the decision into the thread, and leaves today startable.
const mocks = vi.hoisted(() => {
  const state = { S: null, pending: null, job: null, community: false, maxMessageLen: 2200, nav: vi.fn(), toast: vi.fn(), openSheet: vi.fn(), refresh: vi.fn() }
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
  useCoachStatus: () => ({ pending: mocks.pending, job: mocks.job, cap: null, loading: false, lastError: null, last: null, refresh: mocks.refresh, maxMessageLen: mocks.maxMessageLen }),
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

const pushPull = 'Add a push day on Tuesday and a pull day on Wednesday'
async function pushPullProposal(S, id, note = pushPull, [pushDay, pullDay] = [2, 3]) {
  const payload = build(S, { handle: 'test', kind: 'ask', note })
  const adapter = { spawns: false, async invoke({ prompt }) {
    expect(prompt).toContain(note)
    return { code: 0, text: JSON.stringify({
      coach_contract: 1, answer: 'Here are the two days.', actions: [
        { type: 'routine', name: 'Push', items: [{ id: '0662', sets: 2, reps: 8 }] },
        { type: 'routine', name: 'Pull', items: [{ id: '1772', sets: 2, reps: 8 }] },
        { type: 'schedule', name: 'Push', day: pushDay },
        { type: 'schedule', name: 'Pull', day: pullDay },
      ],
    }) }
  } }
  const result = await runPipeline({ adapter, cfg: {}, kind: 'ask', payload })
  expect(result.ok).toBe(true)
  expect(result.kind).toBe('create')
  return { id, kind: result.kind, from: 'ask', ...result.result }
}

function withMonday() {
  const S = state()
  S.routines = [{ id: 'old', name: 'Monday', ex: [{ id: '0662', sets: 2, reps: 8 }] }]
  S.week = { 1: ['old'] }
  return S
}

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

async function mount(pending, job = null, { community = false, S = state(), starter } = {}) {
  mocks.S = S
  mocks.pending = pending
  mocks.job = job
  mocks.community = community
  installDom()
  await act(async () => { root.render(React.createElement(CoachChat, { starter })) })
}

const byText = re => [...container.querySelectorAll('button')].find(b => re.test(b.textContent || ''))
async function click(el) {
  expect(el).toBeTruthy()
  await act(async () => { el.dispatchEvent(new dom.Event('click', { bubbles: true })) })
}

beforeEach(() => { vi.clearAllMocks() })
afterEach(async () => {
  if (root) { await act(async () => { root.unmount() }); root = null }
  container = null; dom = null
})

describe('the Coach chat', () => {
  it('opens saved proposals directly from the header without sending a message', async () => {
    const S = state()
    S.coach.log.push({ id: 'r', kind: 'revert', at: 1 })
    await mount(null, null, { S })
    const before = structuredClone(S)
    await click(container.querySelector('.chat-hdr [aria-label="Everything the Coach proposed"]'))
    const history = mocks.openSheet.mock.calls.at(-1)[0]
    await act(async () => { root.render(history()) })
    expect(container.querySelector('.chat-menu h3').textContent).toBe('Everything the Coach proposed')
    expect(S).toEqual(before)
  })
  it('opens the editable composer with the Home starter and sends nothing', async () => {
    const starter = 'Make today shorter'
    await mount(null, null, { starter })
    expect(container.querySelector('.composer textarea').defaultValue).toBe(starter)
    expect(mocks.S.coach.chat.some(m => m.text === starter)).toBe(false)
  })

  it('takes a first-time starter through intake before opening the composer', async () => {
    const S = state()
    S.coach.profile = null
    await mount(null, null, { S, starter: 'Make today shorter' })
    expect(mocks.nav).toHaveBeenCalledWith('/coach/intake', { replace: true, state: { coachStarter: 'Make today shorter' } })
    expect(container.querySelector('.composer')).toBeNull()
  })

  it.each([pushPull, fr[pushPull]])('schedules only the two requested days on a new three-day profile: %s', async starter => {
    const S = state()
    askCoach.mockImplementationOnce(async note => { mocks.pending = await pushPullProposal(S, 'first', note) })
    await mount(null, null, { S, starter })
    await click(container.querySelector('.send'))
    expect(askCoach).toHaveBeenCalledWith(starter)
    expect(refinePlan).not.toHaveBeenCalled()
    await act(async () => { root.render(<CoachChat />) })
    expect(S.week).toEqual({})
    expect(S.routines).toEqual([])
    await click(byText(/Import this plan/))
    expect(S.routines.map(r => r.name)).toEqual(['Push', 'Pull'])
    expect(S.week).toEqual({ 2: [S.routines[0].id], 3: [S.routines[1].id] })
    expect(S.coach.profile.daysPerWeek).toBe(3)
  })

  it('previews Tuesday push and Wednesday pull, then schedules both on confirmation', async () => {
    const S = withMonday()
    const before = structuredClone({ routines: S.routines, week: S.week })
    const p = await pushPullProposal(S, 'first')
    await mount(p, null, { S })
    expect({ routines: S.routines, week: S.week }).toEqual(before)
    expect([...container.querySelectorAll('.pcard-wd.on')].map(d => d.textContent)).toEqual(['Tuesday', 'Wednesday'])
    await click(byText(/Import this plan/))
    for (const [day, name] of [[2, 'Push'], [3, 'Pull']]) {
      expect(S.week[day].map(id => S.routines.find(r => r.id === id)?.name)).toEqual([name])
    }
  })

  it('preserves Monday when the person asks to add Tuesday and Wednesday', async () => {
    const S = withMonday()
    S.week[2] = 'old'   // A pre-upgrade weekday containing a single routine ID.
    S.dayPlan['2099-01-01'] = 'rest'
    S.scheduleMode = 'rotation'
    S.rotation = { id: 'loop', sequence: ['old', 'rest'], at: 1 }
    await mount(await pushPullProposal(S, 'first'), null, { S })
    expect(container.textContent).not.toContain('Replaces your current week')
    await click(byText(/Import this plan/))
    expect(S.week[1]).toEqual(['old'])
    expect(S.coach.chat.at(-1).text).toBe('scheduled on 2 days')
    expect(S.week[2]).toEqual(['old', S.routines.find(r => r.name === 'Push').id])
    expect(S.dayPlan['2099-01-01']).toBe('rest')
    expect(S.rotation).toEqual({ id: 'loop', sequence: ['old', 'rest'], at: 1 })
  })

  it('saves both routines when the Coach puts push and pull on the same day', async () => {
    const S = withMonday()
    const note = 'Add push and pull together on Tuesday'
    await mount(await pushPullProposal(S, 'first', note, [2, 2]), null, { S })
    expect([...container.querySelectorAll('.pcard-wd.on')].map(d => d.textContent)).toEqual(['Tuesday'])
    const tuesday = container.querySelector('.coach-schedule-day[data-weekday="2"]')
    expect(tuesday.textContent).toContain('2 routines')
    expect([...tuesday.querySelectorAll('ol li')].map(li => li.textContent)).toEqual(['Push', 'Pull'])
    expect(container.querySelector('.coach-schedule-day[data-weekday="1"]').textContent).toContain('Unchanged')
    expect(container.querySelector('.coach-schedule').textContent).not.toContain('Rest day')
    expect(container.querySelector('[role="switch"]').getAttribute('aria-label')).toBe('Schedule')
    await click(byText(/Import this plan/))
    expect(S.week[2].map(id => S.routines.find(r => r.id === id)?.name)).toEqual(['Push', 'Pull'])
    expect(S.week[1]).toEqual(['old'])
  })

  it('keeps one copy when the same push/pull request is sent and confirmed on a second visit', async () => {
    const S = withMonday()
    await mount(await pushPullProposal(S, 'first'), null, { S })
    await click(byText(/Import this plan/))
    S.routines.forEach(r => { r._ts = 100; r._f = { name: 100 } })
    const afterFirst = structuredClone({ routines: S.routines, week: S.week })
    await act(async () => { root.unmount() })
    await mount(await pushPullProposal(S, 'second'), null, { S })
    expect({ routines: S.routines, week: S.week }).toEqual(afterFirst)
    await click(byText(/Import this plan/))
    expect(S.routines.map(r => r.name)).toEqual(afterFirst.routines.map(r => r.name))
    expect(S.week).toEqual(afterFirst.week)
    expect(S.coach.snapshots).toHaveLength(1)
    expect(revertLast(S)).toBe(true)
    expect(S.week).toEqual({ 1: ['old'] })
    expect(S.routines.map(r => r.id)).toEqual(['old'])
  })

  it('keeps a same-name routine with a different prescription', async () => {
    const S = withMonday()
    S.routines[0].name = 'Push'
    S.routines[0].ex[0].sets = 5
    await mount(await pushPullProposal(S, 'first'), null, { S })
    await click(byText(/Import this plan/))
    expect(S.routines.filter(r => r.name === 'Push').map(r => r.ex[0].sets)).toEqual([5, 2])
    expect(S.week[2]).not.toContain('old')
  })

  it('opens with the questionnaire summary and pitches the plan as a card with routine tabs', async () => {
    await mount({ id: 'p1', kind: 'create', bundle: bundle(everyDay) })
    expect(container.textContent).toContain('Build muscle')
    expect(container.textContent).toContain('3 days a week')
    expect(container.querySelectorAll('.pcard-tab').length).toBe(2)
    expect(container.textContent).toContain('because')
    expect(container.querySelector('.coach-schedule').getAttribute('aria-label')).toBe('Week schedule')
    expect(container.querySelector('.pcard-rt').getAttribute('aria-label')).toBe('Full body A')
    expect([...container.querySelectorAll('.pcard-tab')].map(b => b.getAttribute('aria-pressed'))).toEqual(['true', 'false'])
    await click([...container.querySelectorAll('.pcard-tab')][1])
    expect(container.querySelector('.pcard-rt-h b').textContent).toContain('Full body B')
    expect(container.querySelector('.pcard-rt').getAttribute('aria-label')).toBe('Full body B')
    expect([...container.querySelectorAll('.pcard-tab')].map(b => b.getAttribute('aria-pressed'))).toEqual(['false', 'true'])
    const selected = container.querySelector('.pcard-tab[aria-pressed="true"]')
    expect(document.getElementById(selected.getAttribute('aria-controls'))).toBe(container.querySelector('.pcard-rt'))
  })

  it('shows each day’s routine count and order before approval, including legacy single IDs', async () => {
    const S = withMonday()
    const before = structuredClone(S)
    const p = { id: 'p1', kind: 'create', bundle: bundle({ 2: ['x2', 'x1'], 4: 'x1' }) }
    const proposalBefore = structuredClone(p)
    await mount(p, null, { S })
    const tuesday = container.querySelector('.coach-schedule-day[data-weekday="2"]')
    expect(tuesday.textContent).toContain('2 routines')
    expect([...tuesday.querySelectorAll('ol li')].map(li => li.textContent)).toEqual(['Full body B', 'Full body A'])
    const thursday = container.querySelector('.coach-schedule-day[data-weekday="4"]')
    expect(thursday.textContent).toContain('1 routine')
    expect([...thursday.querySelectorAll('ol li')].map(li => li.textContent)).toEqual(['Full body A'])
    expect(container.querySelector('.coach-schedule-day[data-weekday="1"]').textContent).toContain('Rest day')
    expect(container.querySelector('[role="switch"]').getAttribute('aria-label')).toBe('Use this weekly schedule')
    await click(container.querySelectorAll('.pcard-tab')[1])
    expect(S).toEqual(before)
    expect(p).toEqual(proposalBefore)
  })

  it('previews an owned rotation in import order rather than assigning its routines to weekdays', async () => {
    const S = withMonday()
    S.rotation = { id: 'loop', sequence: ['old'], at: 0 }
    S.queue = { ids: ['old'], since: 1, startsOn: '2026-01-01', rotationId: 'loop' }
    await mount({ id: 'p1', kind: 'create', bundle: bundle({ 2: ['x2', 'x1'] }) }, null, { S })
    expect(container.querySelectorAll('.coach-schedule-day')).toHaveLength(0)
    expect(container.querySelector('.coach-schedule').getAttribute('aria-label')).toBe('Rotation')
    expect([...container.querySelectorAll('.coach-rotation-list li')].map(li => li.textContent)).toEqual(['Full body A', 'Full body B'])
    expect(container.querySelector('[role="switch"]').getAttribute('aria-label')).toBe('Use this plan in your rotation')
    await click(byText(/Import this plan/))
    expect(S.rotation.sequence.map(id => S.routines.find(r => r.id === id)?.name)).toEqual(['Full body A', 'Full body B'])
    expect(S.coach.log.at(-1).rotation).toBe(true)
  })

  it('offers the weekly schedule while leaving an external planner’s queue untouched', async () => {
    const S = withMonday()
    S.rotation = { id: 'loop', sequence: ['old'], at: 0 }
    S.queue = { ids: ['old'], since: 1, startsOn: '2026-01-01', label: 'Planner' }
    const before = structuredClone({ rotation: S.rotation, queue: S.queue })
    await mount({ id: 'p1', kind: 'create', bundle: bundle({ 2: ['x2', 'x1'] }) }, null, { S })
    expect(container.querySelector('.coach-rotation-list')).toBeNull()
    expect(container.querySelector('[role="switch"]').getAttribute('aria-label')).toBe('Use this weekly schedule')
    expect(container.textContent).toContain('Your planner’s queue stays unchanged.')
    await click(byText(/Import this plan/))
    expect(S.week[2].map(id => S.routines.find(r => r.id === id)?.name)).toEqual(['Full body B', 'Full body A'])
    expect({ rotation: S.rotation, queue: S.queue }).toEqual(before)
    expect(S.coach.log.at(-1).rotation).toBeUndefined()
  })

  it('does not offer a no-op rotation switch for a planner queue and a plan without weekdays', async () => {
    const S = withMonday()
    S.queue = { ids: ['old'], since: 1, startsOn: '2026-01-01', label: 'Planner' }
    const before = structuredClone({ week: S.week, queue: S.queue })
    await mount({ id: 'p1', kind: 'create', bundle: bundle({}) }, null, { S })
    expect(container.querySelector('[role="switch"]')).toBeNull()
    expect(container.querySelector('.coach-schedule')).toBeNull()
    await click(byText(/Import this plan/))
    expect({ week: S.week, queue: S.queue }).toEqual(before)
  })

  it('uses the same ordered, accessible preview for an imported proposal from history', async () => {
    const S = withMonday()
    const p = { id: 'p1', kind: 'create', from: 'ask', bundle: bundle({ 2: ['x2', 'x1'], 4: 'x1' }) }
    await mount(p, null, { S })
    await click(byText(/Import this plan/))
    mocks.pending = null
    await act(async () => { root.render(<CoachChat />) })
    await click(container.querySelector('.recap'))
    const showDetail = mocks.openSheet.mock.calls.at(-1)[0]
    const before = structuredClone(S)
    await act(async () => { root.render(showDetail()) })
    const tuesday = container.querySelector('.coach-schedule-day[data-weekday="2"]')
    expect(tuesday.textContent).toContain('2 routines')
    expect([...tuesday.querySelectorAll('ol li')].map(li => li.textContent)).toEqual(['Full body B', 'Full body A'])
    expect(container.querySelector('.coach-schedule-day[data-weekday="1"]').textContent).toContain('Unchanged')
    await click(container.querySelectorAll('.pcard-tab')[1])
    expect([...container.querySelectorAll('.pcard-tab')].map(b => b.getAttribute('aria-pressed'))).toEqual(['false', 'true'])
    expect(container.querySelector('.pcard-rt-h b').textContent).toContain('Full body B')
    expect(S).toEqual(before)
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

  it('lays the plan’s week out from the day the week is set to start on', async () => {
    const days = () => [...container.querySelectorAll('.pcard-wd')].map(d => d.textContent)
    await mount({ id: 'p1', kind: 'create', bundle: bundle({ 0: 'x1', 1: 'x2' }) })
    expect(days()).toEqual(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'])
    const sunday = state(); sunday.weekStart = 0
    await mount({ id: 'p1', kind: 'create', bundle: bundle({ 0: 'x1', 1: 'x2' }) }, null, { S: sunday })
    expect(days()).toEqual(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'])
    expect([...container.querySelectorAll('.pcard-wd.on')].map(d => d.textContent)).toEqual(['Sunday', 'Monday'])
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
})
