// @vitest-environment happy-dom

/* Data safety on the phone (owner, 2026-10-14: "make sure data is never ever lost"). A phone in
   local mode has no server: the file mirror in the app's data directory is the copy that survives
   a WebView whose storage iOS evicted, or localStorage the WebView had not written to disk yet when
   the app was killed. Real modules: store/useStore.js, lib/mobile.js. Mocked: the Capacitor
   plugins, with an in-memory Directory.Data. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  vi.stubEnv('VITE_MOBILE', '1')
  return { files: new Map() }
})
vi.mock('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA', Documents: 'DOCUMENTS', Cache: 'CACHE' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: {
    readFile: async ({ path, directory }) => {
      const k = directory + '/' + path
      if (!h.files.has(k)) throw new Error('File does not exist')
      return { data: h.files.get(k) }
    },
    writeFile: async ({ path, directory, data }) => { h.files.set(directory + '/' + path, data); return { uri: 'file://' + path } },
    rename: async ({ from, to, directory }) => { h.files.set(directory + '/' + to, h.files.get(directory + '/' + from)); h.files.delete(directory + '/' + from) },
  },
}))
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: { cancel: async () => {}, checkPermissions: async () => ({ display: 'granted' }), requestPermissions: async () => ({ display: 'granted' }), schedule: async () => {} },
}))
vi.mock('@capacitor/app', () => ({ App: { addListener: () => ({ remove() {} }) } }))
vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => 'ios', isNativePlatform: () => true }, registerPlugin: () => ({ setEnabled: async () => {} }) }))
vi.mock('./useUI.js', () => ({ useUI: { getState: () => ({ toast: () => {} }) } }))

const readFile = name => { const v = h.files.get('DATA/' + name); return v == null ? null : JSON.parse(v) }
const tick = () => new Promise(r => setTimeout(r, 20))
const workout = id => ({ id, d: '2026-10-10', start: 1, end: 2, entries: [] })

let stores = []
async function freshStore() {
  vi.resetModules()
  const { useStore } = await import('./useStore.js')
  stores.push(useStore)
  return useStore
}
// A phone in local mode with a history and a workout running, in localStorage and in the file.
async function localPhone() {
  const { DEF } = await import('./useStore.js')
  const S = { ...JSON.parse(JSON.stringify(DEF)), _ts: 5000, workouts: [workout('w1'), workout('w2')],
    active: { id: 'run', d: '2026-10-14', start: 4000, cur: 0, entries: [{ id: '0025', target: { mode: 'reps' }, sets: [{ w: 60, r: 8, done: false }, { w: 60, r: 8, done: false }] }] } }
  h.files.clear()
  localStorage.clear()
  h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'local' }))
  h.files.set('DATA/opengym-state.json', JSON.stringify(S))
  localStorage.setItem('gym_state_v1', JSON.stringify(S))
  localStorage.setItem('gym_guest', '1')
  return S
}

afterEach(async () => {
  window.dispatchEvent(new Event('pagehide'))
  await tick()
  for (const s of stores) s.setState({ user: null, ready: false })
  stores = []
  localStorage.clear()
})

// Each test loads the store afresh: slow on a busy machine, so a longer limit than the default.
describe('a phone with no server', { timeout: 30000 }, () => {
  beforeEach(() => { h.files.clear() })

  it('a ticked set is in the file at once, not after the usual wait', async () => {
    await localPhone()
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.active.entries[0].sets[0].done = true })
    await tick()                                    // far less than the 800 ms of other changes
    expect(readFile('opengym-state.json').active.entries[0].sets.map(x => x.done)).toEqual([true, false])
    expect(h.files.has('DATA/opengym-state.next.json')).toBe(false)
  })

  // #1089: a value typed into a set is not a move. Typing "102.5" used to write the whole
  // profile to the file five times; it waits the usual 800 ms like any other change.
  it('a typed weight waits the usual 800 ms, and goes once', async () => {
    await localPhone()
    const useStore = await freshStore()
    await useStore.getState().boot()
    const fs = (await import('@capacitor/filesystem')).Filesystem
    const writes = vi.spyOn(fs, 'writeFile')
    for (const w of [1, 10, 102, 102.5]) useStore.getState().update(s => { s.active.entries[0].sets[0].w = w })
    await tick()
    expect(readFile('opengym-state.json').active.entries[0].sets[0].w).toBe(60)
    await new Promise(r => setTimeout(r, 850))
    expect(readFile('opengym-state.json').active.entries[0].sets[0].w).toBe(102.5)
    expect(writes.mock.calls.filter(([o]) => o.path === 'opengym-state.next.json')).toHaveLength(1)   // the whole copy, once
  })

  it('an added set and a ticked side are in the file at once', async () => {
    await localPhone()
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.active.entries[0].sets.push({ w: 60, r: 8, done: false }) })
    await tick()
    expect(readFile('opengym-state.json').active.entries[0].sets).toHaveLength(3)
    useStore.getState().update(s => { s.active.entries[0].sets[2] = { w: 60, r: 8, done: false, sides: { L: { w: 60, r: 4, done: true }, R: { w: 60, r: 4, done: false } } } })
    await tick()
    expect(readFile('opengym-state.json').active.entries[0].sets[2].sides.L.done).toBe(true)
  })

  it('a finished workout is in the file at once too', async () => {
    await localPhone()
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.workouts.push({ ...s.active, end: 9000 }); s.active = null })
    await tick()
    const file = readFile('opengym-state.json')
    expect(file.active).toBeNull()
    expect(file.workouts.map(w => w.id)).toEqual(['w1', 'w2', 'run'])
  })

  it('storage evicted: the file brings everything back, and the store says ready only then', async () => {
    await localPhone()
    localStorage.clear()
    const useStore = await freshStore()
    expect(useStore.getState().ready).toBe(false)
    expect(useStore.getState().S.workouts).toEqual([])
    await useStore.getState().boot()
    expect(useStore.getState().ready).toBe(true)
    expect(useStore.getState().S.workouts.map(w => w.id)).toEqual(['w1', 'w2'])
    expect(useStore.getState().S.active.id).toBe('run')
  })

  it('saveNow writes the copy to the file without waiting', async () => {
    await localPhone()
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.restSec = 75 })
    expect(readFile('opengym-state.json').restSec).not.toBe(75)
    expect(await useStore.getState().saveNow()).toBe(true)
    expect(readFile('opengym-state.json').restSec).toBe(75)
  })

  // What waits for saveNow before it records a change as kept (lib/health-sync.js vSent) hears
  // when the file write failed, and the next save that lands says so again.
  it('saveNow resolves false when the file write failed', async () => {
    await localPhone()
    const useStore = await freshStore()
    await useStore.getState().boot()
    const { Filesystem } = await import('@capacitor/filesystem')
    const { writeFile, rename } = Filesystem
    Filesystem.writeFile = async () => { throw new Error('No space left on device') }
    try {
      useStore.getState().update(s => { s.restSec = 70 })
      expect(await useStore.getState().saveNow()).toBe(false)
    } finally {
      Filesystem.writeFile = writeFile
      Filesystem.rename = rename
    }
    expect(await useStore.getState().saveNow()).toBe(true)
    expect(readFile('opengym-state.json').restSec).toBe(70)
  })

  // What a vitals removal owed to one profile waits for (lib/health-sync.js clearVitalsAgain): the
  // save says whose copy it wrote, the profile signed in when its turn came, not when it was asked.
  it('saveNow with `of` names the profile whose copy the write was of', async () => {
    await localPhone()
    const useStore = await freshStore()
    await useStore.getState().boot()
    expect(await useStore.getState().saveNow({ of: true })).toEqual({ ok: true, of: null })
    const { Filesystem } = await import('@capacitor/filesystem')
    const { writeFile } = Filesystem
    let release
    const gate = new Promise(r => { release = r })
    Filesystem.writeFile = async (...a) => { await gate; return writeFile(...a) }
    try {
      const first = useStore.getState().saveNow()
      const second = useStore.getState().saveNow({ of: true })
      useStore.setState({ user: { id: 'B' } })
      release()
      await first
      const r = await second
      expect(r.ok).toBe(true)
      expect(r.of).toMatch(/\|B$/)
    } finally {
      Filesystem.writeFile = writeFile
    }
  })

  it('going to the background (Capacitor\'s pause) writes a change still waiting', async () => {
    await localPhone()
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.restSec = 80 })
    document.dispatchEvent(new Event('pause'))
    await tick()
    expect(readFile('opengym-state.json').restSec).toBe(80)
  })

  it('deleting the last workout writes the empty list to the file at once', async () => {
    const { DEF } = await import('./useStore.js')
    const S = { ...JSON.parse(JSON.stringify(DEF)), _ts: 1000, workouts: [workout('w1')] }
    h.files.clear()
    localStorage.clear()
    h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'local' }))
    h.files.set('DATA/opengym-state.json', JSON.stringify(S))
    localStorage.setItem('gym_state_v1', JSON.stringify(S))
    localStorage.setItem('gym_guest', '1')
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.workouts = [] })
    await tick()
    expect(readFile('opengym-state.json').workouts).toEqual([])
  })

  it('boot keeps newer localStorage after deleting the last workout if the file mirror is stale', async () => {
    const { DEF } = await import('./useStore.js')
    const stale = { ...JSON.parse(JSON.stringify(DEF)), _ts: 1000, workouts: [workout('w1')] }
    const newer = { ...JSON.parse(JSON.stringify(DEF)), _ts: 2000, workouts: [], deleted: { workouts: { w1: 2000 } } }
    h.files.clear()
    localStorage.clear()
    h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'local' }))
    h.files.set('DATA/opengym-state.json', JSON.stringify(stale))
    localStorage.setItem('gym_state_v1', JSON.stringify(newer))
    localStorage.setItem('gym_guest', '1')
    const useStore = await freshStore()
    await useStore.getState().boot()
    await tick()
    expect(useStore.getState().S.workouts).toEqual([])
    expect(readFile('opengym-state.json').workouts).toEqual([])
    expect(readFile('opengym-state.json')._ts).toBe(2000)
  })

  it('boot keeps newer settings and day notes when lists are empty and the file mirror is stale', async () => {
    const { DEF } = await import('./useStore.js')
    const stale = { ...JSON.parse(JSON.stringify(DEF)), _ts: 1000, restSec: 90, dayNotes: {} }
    const newer = { ...JSON.parse(JSON.stringify(DEF)), _ts: 2000, restSec: 120, dayNotes: { '2026-10-14': { tag: 'rest', text: 'recovery', _ts: 2000 } } }
    h.files.clear()
    localStorage.clear()
    h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'local' }))
    h.files.set('DATA/opengym-state.json', JSON.stringify(stale))
    localStorage.setItem('gym_state_v1', JSON.stringify(newer))
    localStorage.setItem('gym_guest', '1')
    const useStore = await freshStore()
    await useStore.getState().boot()
    await tick()
    expect(useStore.getState().S.restSec).toBe(120)
    expect(useStore.getState().S.dayNotes['2026-10-14'].text).toBe('recovery')
    expect(readFile('opengym-state.json').restSec).toBe(120)
    expect(readFile('opengym-state.json')._ts).toBe(2000)
  })
})
