// @vitest-environment happy-dom

/* Two tabs and a gym switch (#1723). A tab that has not yet been told of the other tab's edit of a
   gym's list switches to that gym: saving joins the other tab's copy in (persist, joinSaved), and
   the joined copy holds the edited list at the top level too, as a merge with the server's does. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { syncGymInventory, switchGym } from '../lib/gym-inventory.ts'
import { withDumbbells } from '../lib/dumbbells.js'
import { stampChange, highestStamp } from '../lib/sync-merge.js'

vi.mock('../lib/api.js', () => ({ api: async () => { throw new TypeError('Failed to fetch') }, setRemoteAuth: () => {} }))
vi.mock('./useUI.js', () => ({ useUI: { getState: () => ({ toast: () => {}, stopRest: () => {}, abandonWork: () => {} }) } }))

await Promise.all([
  import('../lib/exercises.js'), import('../lib/mobile.js'), import('../lib/sync-merge.js'), import('../lib/media-store.js'),
  import('../lib/remote.js'), import('../lib/health-sync.js'), import('../lib/i18n.js'),
])

const clone = v => JSON.parse(JSON.stringify(v))
const gym = (S, id) => S.equipProfiles.find(p => p.id === id)
const saved = () => JSON.parse(localStorage.getItem('gym_state_v1'))
const change = (prev, fn, wall) => { const S = clone(prev), now = Math.max(wall, highestStamp(prev) + 1); fn(S); syncGymInventory(S, prev, now); S._ts = stampChange(prev, S, now); return S }

let tabs = []
let DEF
async function openTab() {
  vi.resetModules()
  const m = await import('./useStore.js')
  tabs.push(m.useStore)
  m.useStore.setState({ user: null, ready: true })
  return m.useStore
}

beforeEach(async () => {
  localStorage.clear()
  tabs = []
  DEF = (await import('./useStore.js')).DEF
})
afterEach(() => { for (const t of tabs) t.setState({ user: null, ready: false }); localStorage.clear(); vi.useRealTimers() })

it('a tab that switches gym before it hears of the other tab’s edit keeps that edit', async () => {
  // Guests, so nothing but the saved copy is shared: Home gym active, Big gym with 10, 20, 30.
  let shared = syncGymInventory({
    ...clone(DEF), unit: 'kg', _ts: 100,
    dumbbells: { kg: { weights: [5, 10, 15, 20], _ts: 51 } },
    equipProfiles: [
      { id: 'home', name: 'Home gym', equipment: ['dumbbell'], accV: 2, _ts: 10 },
      { id: 'big', name: 'Big gym', equipment: ['dumbbell'], accV: 2, _ts: 11 },
    ],
    activeEquipId: 'home',
  }, null, 1000)
  shared._ts = stampChange(null, shared, 1000)
  shared = change(shared, s => { switchGym(s, 'big', 2000) }, 2000)
  shared = change(shared, s => { s.dumbbells = withDumbbells(s, [10, 20, 30], 2001) }, 2001)
  shared = change(shared, s => { switchGym(s, 'home', 2100) }, 2100)
  localStorage.setItem('gym_state_v1', JSON.stringify(shared))
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(1_800_000_000_000)
  const A = await openTab()
  const B = await openTab()

  A.getState().update(s => { switchGym(s, 'big') })
  vi.setSystemTime(1_800_000_001_000)
  A.getState().update(s => { s.dumbbells = withDumbbells(s, [10, 20, 30, 40]) })
  // B has not been told (no storage event yet). It switches to Big gym, nothing else.
  vi.setSystemTime(1_800_000_060_000)
  B.getState().update(s => { switchGym(s, 'big') })

  for (const S of [B.getState().S, saved()]) {
    expect(S.activeEquipId).toBe('big')
    expect(S.dumbbells.kg.weights).toEqual([10, 20, 30, 40])
    expect(gym(S, 'big').dumbbells.kg.weights).toEqual([10, 20, 30, 40])
  }
})
