// @vitest-environment happy-dom
// Resolving a plan decision names the plan it was decided against (api/coach/jobs.js
// resolvePending refuses a resolve whose plan moved with 409 `stale`). Reads and dismissals
// write no plan, so they carry no token and always clear.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ S: null }))
vi.mock('./demo.js', () => ({ DEMO: false, DEMO_SEEDED: 'gym_demo_seeded_v1', REPO: '' }))
vi.mock('./api.js', () => ({ api: vi.fn(async () => ({ ok: true })) }))
vi.mock('../store/useStore.js', () => ({ useStore: { getState: () => ({ S: mocks.S }) } }))
vi.mock('../store/useUI.js', () => ({ useUI: { getState: () => ({ toast: vi.fn() }) } }))
vi.mock('./coach-demo.js', () => ({}))

const { api } = await import('./api.js')
const { resolvePending } = await import('./coach-api.js')
const { planHash } = await import('./coach.js')

const plan = {
  routines: [{ id: 'r1', name: 'Full body A', ex: [{ id: '0001', sets: 3, reps: 10, mode: 'reps' }] }],
  week: { 1: 'r1' }
}
const snapOf = p => ({ at: Date.now(), proposalId: 'p1', label: '', routines: p.routines, week: p.week })
const sentBody = () => {
  expect(api).toHaveBeenCalledTimes(1)
  expect(api.mock.calls[0][0]).toBe('/api/coach/pending/resolve')
  return JSON.parse(api.mock.calls[0][1].body)
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.S = { unit: 'kg', ...plan, coach: { log: [], snapshots: [] } }
})

describe('resolvePending planHash', () => {
  it('a plan apply sends the decided plan from the snapshot the apply pushed', async () => {
    mocks.S.routines = [...plan.routines, { id: 'r9', name: 'Added', ex: [] }]
    mocks.S.coach.snapshots = [snapOf(plan)]
    const body = sentBody(await resolvePending({ accepted: ['plan'] }))
    expect(body).toMatchObject({ accepted: ['plan'] })
    expect(body.planHash).toBe(planHash(plan))
  })

  it('a review apply sends the decided plan, a workout apply sends none', async () => {
    mocks.S.routines[0].ex[0].sets = 5
    mocks.S.coach.snapshots = [snapOf(plan)]
    mocks.S.coach.log = [{ id: 'l1', kind: 'review', at: Date.now(), proposalId: 'p1' }]
    expect(sentBody(await resolvePending({ accepted: ['c1'], rejected: ['c2'] })).planHash).toBe(planHash(plan))
    vi.clearAllMocks()
    mocks.S.coach.log = [{ id: 'l2', kind: 'adapt', at: Date.now(), proposalId: 'p2' }]
    expect('planHash' in sentBody(await resolvePending({ accepted: ['a0'], rejected: [] }))).toBe(false)
  })

  it('reads and dismissals carry no token and always clear', async () => {
    expect('planHash' in sentBody(await resolvePending({ accepted: ['ask'] }))).toBe(false)
    vi.clearAllMocks()
    expect('planHash' in sentBody(await resolvePending({ accepted: ['debrief'] }))).toBe(false)
    vi.clearAllMocks()
    expect('planHash' in sentBody(await resolvePending({ dismissed: true }))).toBe(false)
  })

  it('a hash the caller captured is sent untouched', async () => {
    const body = sentBody(await resolvePending({ accepted: ['c1'], planHash: 'explicit-hash' }))
    expect(body.planHash).toBe('explicit-hash')
  })
})
