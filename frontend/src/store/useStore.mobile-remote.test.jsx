// @vitest-environment happy-dom

/* A paired phone whose server stops accepting it (Discord report, v1.3.8): a token expired or
   revoked by "sign out everywhere", a secret that did not survive a migration, a proxy in front
   refusing the Bearer header. It used to unpair itself silently on the next cold start while it
   went on showing the account; every change after that "synced" into Capacitor's own asset
   server (which answers any path, PUT included, with index.html and a 200), and Disconnect then
   wiped the week that only the phone had. Here the phone keeps its pairing, its account and its
   data, says the server refuses it, and pairing it again merges what it kept.

   Real modules: store/useStore.js, lib/api.js, lib/remote.js, lib/mobile.js. Mocked: the
   Capacitor plugins (an in-memory Directory.Data), and fetch, which plays the self-hosted server
   at BASE and Capacitor's local server for any other URL. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { syncFingerprint } from '../lib/sync-changes.js'

const h = vi.hoisted(() => {
  vi.stubEnv('VITE_MOBILE', '1')   // lib/mobile.js: MOBILE = import.meta.env.VITE_MOBILE === '1'
  // `refuse`: file names whose writes fail, like a full disk.
  return { files: new Map(), server: null, calls: [], refuse: new Set(), refuseRead: new Set(), certificate: null, afterRead: null,
    atomicPairing: false, tornJournal: false, tornStash: false, beforeStashWrite: null, refuseMediaList: false,
    secrets: new Map(), refuseSecretRemoval: false, ui: null, appState: null }
})

vi.mock('@aparajita/capacitor-secure-storage', () => ({
  SecureStorage: {
    get: async key => h.secrets.get(key),
    set: async (key, value) => { h.secrets.set(key, value) },
    remove: async key => {
      if (key === 'cfAccess' && h.refuseSecretRemoval) throw new Error('Secure storage unavailable')
      return h.secrets.delete(key)
    },
  },
}))

vi.mock('@capacitor/filesystem', () => ({
  Directory: { Data: 'DATA', Documents: 'DOCUMENTS', Cache: 'CACHE', Library: 'LIBRARY' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: {
    mkdir: async () => {},
    readdir: async ({ path, directory }) => {
      if (h.refuseMediaList) throw new Error('Cannot read media directory')
      const prefix = directory + '/' + path + '/'
      return { files: [...h.files.keys()].filter(k => k.startsWith(prefix)).map(k => ({ name: k.slice(prefix.length) })) }
    },
    deleteFile: async ({ path, directory }) => {
      if (!h.files.delete(directory + '/' + path)) throw Object.assign(new Error('File does not exist'), { code: 'OS-PLUG-FILE-0008' })
    },
    readFile: async ({ path, directory }) => {
      const k = directory + '/' + path
      if (h.refuseRead.has(path)) throw new Error('Read failed')
      if (!h.files.has(k)) throw Object.assign(new Error('File does not exist'), { code: 'OS-PLUG-FILE-0008' })
      const data = h.files.get(k)
      if (h.afterRead) await h.afterRead(path)
      return { data }
    },
    writeFile: async ({ path, directory, data }) => {
      if (path === 'opengym-stash.json' && h.tornStash) {
        h.files.set(directory + '/' + path, data.slice(0, 3))
        throw new Error('Interrupted stash write')
      }
      if (path === 'opengym-remote-deleted.json' && h.tornJournal) {
        h.files.set(directory + '/' + path, data.slice(0, 3))
        throw new Error('Interrupted journal write')
      }
      if (h.refuse.has(path)) throw new Error('No space left on device')
      h.files.set(directory + '/' + path, data)
      return { uri: 'file://' + path }
    },
  },
}))
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: { cancel: async () => {}, checkPermissions: async () => ({ display: 'granted' }), requestPermissions: async () => ({ display: 'granted' }), schedule: async () => {} },
}))
vi.mock('@capacitor/app', () => ({ App: { addListener: (event, listener) => {
  if (event === 'appStateChange') h.appState?.push(listener)
  return { remove() {} }
} } }))
vi.mock('../lib/mobile.js', async importOriginal => ({
  ...await importOriginal(),
  // The Android/iOS bridge semantics are covered by mobile.remote-file.test.js.
  writeWatchDeletionCutoff: async cutoff => {
    const path = 'watch-deletion-cutoff.json'
    if (h.refuse.has(path)) return false
    h.files.set('DATA/' + path, JSON.stringify(cutoff))
    return true
  },
}))
vi.mock('@capacitor/core', () => ({
  Capacitor: {
    getPlatform: () => 'android', isNativePlatform: () => true,
    isPluginAvailable: name => (name === 'ClientCertificate' && !!h.certificate) || (name === 'PairingFile' && h.atomicPairing),
  },
  registerPlugin: name => name === 'ClientCertificate' ? h.certificate : {
    replace: async ({ data, deletionJournal }) => {
      const path = deletionJournal ? 'opengym-remote-deleted.json' : 'opengym-remote.json'
      if (h.refuse.has(path)) throw new Error('Interrupted atomic write')
      h.files.set('DATA/' + path, data)
    },
    replaceStash: async ({ data }) => {
      await h.beforeStashWrite?.()
      if (h.tornStash) {
        h.files.set('NO_BACKUP/opengym-stash.json.next', data.slice(0, 3))
        throw new Error('Interrupted staged stash write')
      }
      if (h.refuse.has('opengym-stash.json')) throw new Error('Interrupted atomic write')
      h.files.set('DATA/opengym-stash.json', data)
    },
  },
}))
vi.mock('./useUI.js', () => ({ useUI: { getState: () => h.ui?.getState() ?? { toast: () => {} } } }))

const BASE = 'https://gym.example.com'
const USER = { id: 'u1', name: 'andi', admin: true }
const clone = v => JSON.parse(JSON.stringify(v))
const workout = (id, d) => ({ id, d, start: 1, entries: [] })
const routine = (id, reps) => ({ id, name: id, ex: [{ id: 'bench', sets: 2, reps }] })
const INDEX_HTML = '<!doctype html><html><head><title>openGym</title></head><body><div id="root"></div></body></html>'
const res = (status, body, type = 'application/json') => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: k => (k.toLowerCase() === 'content-type' ? type : null) },
  json: async () => JSON.parse(body),
  text: async () => body,
})
const json = (status, body) => res(status, JSON.stringify(body))

function installFetch() {
  h.calls = []
  globalThis.fetch = window.fetch = vi.fn(async (url, init = {}) => {
    const method = (init.method || 'GET').toUpperCase()
    h.calls.push({ url: String(url), method, auth: init.headers?.Authorization || null, body: init.body ? JSON.parse(init.body) : null })
    if (String(url).startsWith(BASE)) return h.server(String(url).slice(BASE.length), method, init)
    // Capacitor's WebViewLocalServer: index.html and 200 for every extension-less path, any method.
    const last = String(url).split('?')[0].split('/').pop()
    return last.includes('.') ? res(404, '') : res(200, INDEX_HTML, 'text/html')
  })
}
const refusing = () => json(401, { error: 'not signed in' })
// The paired server, as api/server.js answers: a revision per document, 409 on a stale baseRev.
function serverWith(doc) {
  const srv = { doc: clone(doc), puts: [] }
  srv.handle = (path, method, init) => {
    if (path === '/api/me') return json(200, { user: USER })
    if (path === '/api/config') return json(200, { invite_only: false, allow_guest: true })
    if (path === '/api/pair/redeem') return json(200, { token: 'TOKEN-NEW', user: USER })
    if (path === '/api/data/rev') return json(200, { rev: srv.doc._rev })
    if (path === '/api/data' && method === 'GET') return json(200, { state: clone(srv.doc), rev: srv.doc._rev })
    if (path === '/api/data' && method === 'PUT') {
      const body = JSON.parse(init.body)
      srv.puts.push(body)
      if (body.baseRev != null && body.baseRev !== srv.doc._rev) return json(409, { error: 'conflict', rev: srv.doc._rev, state: clone(srv.doc) })
      srv.doc = { ...body.state, _rev: srv.doc._rev + 1 }
      delete srv.doc.active
      return json(200, { ok: true, rev: srv.doc._rev })
    }
    if (path === '/api/logout' || path === '/api/account/delete') return json(200, { ok: true })
    return json(404, { error: 'not found' })
  }
  h.server = srv.handle
  return srv
}

const readFile = name => { const v = h.files.get('DATA/' + name); return v == null ? null : JSON.parse(v) }
const serverCalls = () => h.calls.filter(c => c.url.startsWith(BASE))
const localCalls = () => h.calls.filter(c => !c.url.startsWith(BASE))
// The store's timers (the 800 ms file mirror, the push debounce, a request's timeout) run on a
// fake clock, so "wait for the debounce" is a clock moved past it rather than real sleep a busy
// machine can make late. Promises still settle for real between the steps.
const sleep = ms => vi.advanceTimersByTimeAsync(ms)
const ids = xs => (xs || []).map(x => x.id)

// Server rev 5 holds w1 and the push-day routine at 10 reps; the phone is paired and in step.
const SERVER_STATE = { _ts: 1000, _rev: 5, unit: 'kg', restSec: 90, workouts: [workout('w1', '2026-09-10')], routines: [routine('push', 10)], bodyweight: [] }
// At collection, not in a hook: the cold transform of the store's imports (the 1 MB exercise
// table among them) takes seconds, and under a parallel run it went past the hook's timeout.
const { DEF } = await import('./useStore.js')
// `synced`: it last agreed with the server under this version, so it knows what that copy was.
function pairedPhone({ localStorage: withLocal = true, mirror, synced = true } = {}) {
  h.files.clear()
  localStorage.clear()
  const S = { ...clone(DEF), ...clone(SERVER_STATE) }
  delete S._rev
  h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'remote', base: BASE, token: 'TOKEN-OLD', user: USER }))
  h.files.set('DATA/opengym-state.json', JSON.stringify(mirror || S))
  h.files.set('DATA/opengym-state-owner.json', JSON.stringify({ owner: USER.id, ts: (mirror || S)._ts }))
  if (withLocal) {
    localStorage.setItem('gym_state_v1', JSON.stringify(S))
    localStorage.setItem('gym_user', JSON.stringify(USER))
    localStorage.setItem('gym_owner', USER.id)
    localStorage.setItem('gym_sync', JSON.stringify({ rev: 5, ts: 1000 }))
    if (synced) localStorage.setItem('gym_synced_fp', JSON.stringify(syncFingerprint(S)))
  }
}
// What an earlier version left on a phone after the boot 401: the account, but a pairing file
// that says local, and no marker or dirty flag (the fake pushes into index.html cleared them).
function zombiePhone(local) {
  h.files.clear()
  localStorage.clear()
  localStorage.setItem('gym_user', JSON.stringify(USER))
  localStorage.setItem('gym_owner', USER.id)
  localStorage.setItem('gym_guest', '1')
  localStorage.setItem('gym_state_v1', JSON.stringify(local))
  h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'local' }))
  h.files.set('DATA/opengym-state.json', JSON.stringify(local))
}

// Every test boots its own store; the ones before it must not write into its files. Their
// debounced mirror write and push are flushed the way a page being hidden flushes them, then
// they are signed out so no poll of theirs runs later.
let stores = []
async function freshStore() {
  vi.resetModules()
  const { useStore } = await import('./useStore.js')
  stores.push(useStore)
  return useStore
}

beforeEach(() => {
  h.ui = null
  h.appState = null
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  installFetch()
  h.refuse.clear()
  h.refuseRead.clear()
  h.afterRead = null
  h.certificate = null
  h.atomicPairing = false
  h.tornJournal = false
  h.tornStash = false
  h.beforeStashWrite = null
  h.refuseMediaList = false
  h.secrets.clear()
  h.refuseSecretRemoval = false
})
afterEach(async () => {
  window.dispatchEvent(new Event('pagehide'))
  await sleep(20)
  for (const s of stores) s.setState({ user: null, ready: false })
  stores = []
  localStorage.clear()
  vi.useRealTimers()
})

describe('boot when the server refuses the pairing token', () => {
  it.each([
    ['WebView cache', true, false],
    ['native mirror', false, false],
    ['retry after a journal read error', true, true],
  ])('opens the verified workout copy before the paired server answers (%s)', async (_, withLocal, retry) => {
    pairedPhone({ localStorage: withLocal })
    const srv = serverWith(SERVER_STATE)
    let reply
    const me = new Promise(resolve => { reply = resolve })
    h.server = (path, method, init) => path === '/api/me' ? me : srv.handle(path, method, init)
    const app = await freshStore()
    if (retry) {
      h.refuseRead.add('opengym-remote-deleted.json')
      await app.getState().boot()
      expect(app.getState().mobileRecoveryPending).toBe(true)
      h.refuseRead.clear()
    }
    const boot = app.getState().boot()
    try {
      await vi.waitFor(() => expect(serverCalls()).toContainEqual(expect.objectContaining({ url: BASE + '/api/me' })))
      const st = app.getState()
      expect(st.mobileProfileReady).toBe(true)
      expect(st.mobileRecoveryPending).toBe(false)
      expect(st.ready).toBe(false)
      expect(st.user).toEqual(USER)
      expect(ids(st.S.workouts)).toEqual(['w1'])
      st.update(s => { s.active = { id: 'offline-workout', start: 1001, entries: [] } })
      await st.syncNow()
      expect(serverCalls().filter(x => x.url.endsWith('/api/data'))).toEqual([])
      await sleep(1600)
      expect(srv.puts).toEqual([])
    } finally {
      reply(json(200, { user: USER }))
      await boot
    }
    expect(app.getState().ready).toBe(true)
    expect(app.getState().S.active?.id).toBe('offline-workout')
  })

  it('keeps a different cached profile gated while the new pairing signs in', async () => {
    pairedPhone()
    const other = { id: 'other', name: 'Other profile' }
    h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'remote', base: BASE, token: 'OTHER-TOKEN', user: other }))
    let reply
    const me = new Promise(resolve => { reply = resolve })
    const srv = serverWith({ ...SERVER_STATE, workouts: [] })
    h.server = (path, method, init) => path === '/api/me' ? me : srv.handle(path, method, init)
    const app = await freshStore()
    const boot = app.getState().boot()
    try {
      await vi.waitFor(() => expect(serverCalls()).toContainEqual(expect.objectContaining({ url: BASE + '/api/me' })))
      expect(app.getState().mobileProfileReady).toBe(false)
      expect(app.getState().ready).toBe(false)
    } finally {
      reply(json(200, { user: other }))
      await boot
    }
    expect(app.getState().user).toEqual(other)
    expect(app.getState().S.workouts).toEqual([])
  })

  it('keeps the pairing, the account and the data, and says the server refuses this phone', async () => {
    pairedPhone()
    h.server = refusing
    const useStore = await freshStore()
    await useStore.getState().boot()
    const st = useStore.getState()

    expect(readFile('opengym-remote.json')).toEqual({ mode: 'remote', base: BASE, token: 'TOKEN-OLD', user: USER })
    expect(st.user).toEqual(USER)
    expect(st.isGuest()).toBe(false)
    expect(st.sync).toMatchObject({ status: 'auth', auth: true, lastError: { status: 401, code: 'auth' }, server: BASE })
  })

  it('a change made meanwhile goes to the paired server with the token, and stays owed', async () => {
    pairedPhone()
    h.server = refusing
    const useStore = await freshStore()
    await useStore.getState().boot()
    h.calls = []

    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-15')) })
    await useStore.getState().pushState()

    expect(localCalls()).toHaveLength(0)
    expect(serverCalls()).toEqual([expect.objectContaining({ url: BASE + '/api/data', method: 'PUT', auth: 'Bearer TOKEN-OLD' })])
    expect(localStorage.getItem('gym_dirty')).toBe('1')
    expect(useStore.getState().sync).toMatchObject({ status: 'auth', pending: true, lastSynced: 0 })
    expect(useStore.getState().unsyncedChanges()).toEqual({ owed: true, count: 1 })
  })

  it('a phone that last synced under an older version knows a change is owed, not how many', async () => {
    pairedPhone({ synced: false })
    h.server = refusing
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-15')) })
    await useStore.getState().pushState()
    expect(useStore.getState().unsyncedChanges()).toEqual({ owed: true, count: null })
  })

  it('the next cold start asks the server again, and heals by itself once it accepts the token', async () => {
    pairedPhone()
    h.server = refusing
    let useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-15')) })
    await useStore.getState().pushState()

    const srv = serverWith(SERVER_STATE)   // the proxy in front was fixed
    useStore = await freshStore()
    await useStore.getState().boot()
    expect(srv.puts.at(-1)).toMatchObject({ baseRev: 5 })
    expect(ids(srv.doc.workouts)).toEqual(['w1', 'w2'])
    expect(localStorage.getItem('gym_dirty')).toBeNull()
    expect(useStore.getState().sync).toMatchObject({ status: 'ok', auth: false, pending: false })
    expect(useStore.getState().sync.lastSynced).toBeGreaterThan(0)
  })

  it('a 200 page that is not the server\'s answer is an error, not a sign-out', async () => {
    pairedPhone()
    h.server = () => res(200, INDEX_HTML, 'text/html')
    const useStore = await freshStore()
    await useStore.getState().boot()
    const st = useStore.getState()
    expect(st.user).toEqual(USER)
    expect(localStorage.getItem('gym_user')).not.toBeNull()
    expect(st.sync).toMatchObject({ status: 'error', lastError: { status: 200, code: 'bad-response' } })
    expect(readFile('opengym-remote.json')).toMatchObject({ mode: 'remote' })
  })

  it('mid-session, a refused push and a refused pull say so instead of passing in silence', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const useStore = await freshStore()
    await useStore.getState().boot()
    expect(useStore.getState().sync.status).toBe('ok')

    h.server = refusing
    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-15')) })
    await useStore.getState().pushState()
    expect(localStorage.getItem('gym_dirty')).toBe('1')
    expect(useStore.getState().sync).toMatchObject({ status: 'auth', pending: true })
    expect(await useStore.getState().syncNow()).toMatchObject({ status: 'auth', lastError: { status: 401 } })
  })
})

describe('a phone an earlier version already unpaired', () => {
  const week = () => ({ ...clone(SERVER_STATE), _ts: 3000, _rev: undefined, restSec: 60, routines: [routine('push', 15), routine('new-plan', 8)], workouts: [workout('w1', '2026-09-10'), workout('w-week', '2026-09-18')] })

  it('is recognised at boot: its data is owed, nothing goes to the app\'s own asset server, and it asks to be paired again', async () => {
    zombiePhone(week())
    const useStore = await freshStore()
    await useStore.getState().boot()
    expect(useStore.getState().user).toEqual(USER)
    expect(useStore.getState().sync).toMatchObject({ status: 'auth', lastError: { status: 0, code: 'not-paired' }, server: null, pending: true })
    expect(localStorage.getItem('gym_dirty')).toBe('1')

    useStore.getState().update(s => { s.restSec = 45 })
    await useStore.getState().pushState()
    await useStore.getState().syncNow()
    expect(h.calls).toHaveLength(0)                       // not a single request, anywhere
    expect(localStorage.getItem('gym_dirty')).toBe('1')
    expect(useStore.getState().sync.status).toBe('auth')
  })

  it('pairing it again with the same account merges the week, the routine edits and the settings — no question asked', async () => {
    zombiePhone(week())
    const useStore = await freshStore()
    await useStore.getState().boot()
    const srv = serverWith(SERVER_STATE)
    const ask = vi.fn(async () => false)

    await useStore.getState().connectToServer('gym.example.com', 'ABCD2345', ask)

    expect(ask).not.toHaveBeenCalled()
    const S = useStore.getState().S
    expect(ids(S.workouts)).toEqual(['w1', 'w-week'])
    expect(S.routines.find(r => r.id === 'push').ex[0].reps).toBe(15)
    expect(ids(S.routines).sort()).toEqual(['new-plan', 'push'])
    expect(S.restSec).toBe(60)
    expect(srv.puts.at(-1).baseRev).toBe(5)
    expect(ids(srv.doc.workouts)).toEqual(['w1', 'w-week'])
    expect(useStore.getState().sync).toMatchObject({ status: 'ok', server: BASE, auth: false })
    expect(readFile('opengym-remote.json')).toMatchObject({ mode: 'remote', base: BASE, token: 'TOKEN-NEW' })
  })

  it('Disconnect does not wipe the week the server never saw', async () => {
    zombiePhone(week())
    const useStore = await freshStore()
    await useStore.getState().boot()
    await sleep(900)                                      // the file mirror's debounce

    const r = await useStore.getState().disconnectServer()

    expect(r).toMatchObject({ owed: true })
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'w-week'])
    expect(localStorage.getItem('gym_state_v1')).toContain('w-week')
    await sleep(900)
    expect(ids(readFile('opengym-state.json').workouts)).toEqual(['w1', 'w-week'])
    expect(useStore.getState().user).toEqual(USER)
    expect(h.calls).toHaveLength(0)
  })
})

describe('Disconnect anyway keeps the owed changes for the next pairing', () => {
  it('keeps the paired account and its local copy when the Android disconnect marker cannot be saved', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    h.certificate = {
      status: vi.fn().mockResolvedValue({ configured: true, authorized: true }),
      activate: vi.fn().mockResolvedValue({}),
    }
    const useStore = await freshStore()
    await useStore.getState().boot()
    h.refuse.add('opengym-remote.json')
    h.certificate.activate.mockClear()

    await expect(useStore.getState().disconnectServer()).rejects.toMatchObject({ code: 'client-certificate' })
    expect(h.certificate.activate).not.toHaveBeenCalled()
    expect(useStore.getState().user).toEqual(USER)
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1'])
    expect(ids(readFile('opengym-state.json').workouts)).toEqual(['w1'])
    expect(readFile('opengym-remote.json')).toMatchObject({ mode: 'remote', base: BASE })
    expect(useStore.getState().mobileDisconnectPending).toBe(false)

    h.refuse.clear()
    await expect(useStore.getState().disconnectServer()).resolves.toEqual({ owed: false })
    expect(useStore.getState().user).toBeNull()
    expect(readFile('opengym-remote.json')).toEqual({ mode: 'local', signedOut: true })
  })

  it('pauses workout edits after the final stash decision while certificate revocation is pending', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    let finishRevocation
    h.certificate = {
      status: vi.fn().mockResolvedValue({ configured: true, authorized: true }),
      activate: vi.fn(({ forget }) => forget
        ? new Promise(resolve => { finishRevocation = resolve }) : Promise.resolve({})),
    }
    const app = await freshStore()
    await app.getState().boot()
    const disconnecting = app.getState().disconnectServer()
    await vi.waitFor(() => expect(finishRevocation).toBeTypeOf('function'))
    try {
      const lateEdit = vi.fn(s => { s.workouts.push(workout('late', '2026-09-11')) })
      app.getState().update(lateEdit)
      expect(lateEdit).not.toHaveBeenCalled()
      expect(await app.getState().saveNow()).toBe(false)
    } finally {
      finishRevocation({})
      await disconnecting
    }
    expect(app.getState().mobileDisconnectPending).toBe(false)
    app.getState().update(s => { s.workouts.push(workout('local-after-disconnect', '2026-09-11')) })
    expect(ids(app.getState().S.workouts)).toEqual(['local-after-disconnect'])
  })

  it('finishes account deletion and retries failed local detachment on boot without restoring the deleted account', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    h.certificate = {
      status: vi.fn().mockResolvedValue({ configured: true, authorized: true }),
      activate: vi.fn().mockResolvedValue({}),
    }
    const useStore = await freshStore()
    await useStore.getState().boot()
    h.refuse.add('opengym-remote.json')

    await expect(useStore.getState().deleteAccount(USER.name)).resolves.toEqual({ localCleanupPending: true })
    expect(useStore.getState().user).toBeNull()
    expect(useStore.getState().isGuest()).toBe(true)
    expect(useStore.getState().ready).toBe(true)
    expect(useStore.getState().sync.server).toBeNull()
    expect(readFile('opengym-remote.json')).toMatchObject({ mode: 'remote', base: BASE })
    expect(readFile('opengym-remote-deleted.json')).toMatchObject({ kind: 'delete', server: BASE, uid: USER.id })

    const calls = h.calls.length
    await expect(useStore.getState().connectToServer(BASE, 'ABCD2345')).rejects.toThrow('Could not save')
    const reopened = await freshStore()
    await reopened.getState().boot()
    expect(reopened.getState().user).toBeNull()
    expect(reopened.getState().isGuest()).toBe(true)
    expect(h.calls.slice(calls)).toEqual([])

    h.refuse.clear()
    const retried = await freshStore()
    await retried.getState().boot()
    expect(readFile('opengym-remote.json')).toEqual({ mode: 'local', signedOut: true })
    expect(readFile('opengym-remote-deleted.json')).toBe(false)
    expect(h.certificate.activate).toHaveBeenCalledWith({ server: '', forget: true })
    expect(serverCalls().filter(x => x.url.endsWith('/api/account/delete'))).toHaveLength(1)
  })

  it.each([false, true])('resumes a stopped disconnect with certificate revocation pending = %s', async pending => {
    pairedPhone()
    serverWith(SERVER_STATE)
    h.certificate = { activate: vi.fn().mockResolvedValue({}) }
    const cleanup = { kind: 'disconnect', at: Date.now() }
    h.files.set('DATA/opengym-remote.json', JSON.stringify({
      mode: 'local', sessionCleanup: cleanup, ...(pending ? { certificateRevocationPending: true } : {}),
    }))
    const app = await freshStore()
    await app.getState().boot()
    expect(app.getState().user).toBeNull()
    expect(app.getState().isGuest()).toBe(true)
    expect(app.getState().S.workouts).toEqual([])
    expect(readFile('opengym-state.json').workouts).toEqual([])
    expect(readFile('opengym-remote.json')).toEqual({ mode: 'local', signedOut: true })
    expect(h.calls).toEqual([])
  })

  it('uses the completed native sign-out when WebView storage still contains the account', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'local', signedOut: true }))
    const guest = { ...clone(DEF), _ts: 1500, workouts: [workout('guest', '2026-09-11')] }
    h.files.set('DATA/opengym-state.json', JSON.stringify(guest))
    h.files.set('DATA/opengym-state-owner.json', JSON.stringify({ owner: null, ts: guest._ts }))

    const app = await freshStore()
    await app.getState().boot()
    expect(app.getState().user).toBeNull()
    expect(app.getState().isGuest()).toBe(true)
    expect(ids(app.getState().S.workouts)).toEqual(['guest'])
    expect(h.calls).toEqual([])
  })

  it.each(['opengym-state-owner.json', 'opengym-state.json'])('defers signed-out startup while %s is unreadable', async path => {
    pairedPhone()
    const remote = { mode: 'local', signedOut: true }
    const guest = { ...clone(DEF), _ts: 1500, workouts: [workout('guest', '2026-09-11')] }
    h.files.set('DATA/opengym-remote.json', JSON.stringify(remote))
    h.files.set('DATA/opengym-state.json', JSON.stringify(guest))
    h.files.set('DATA/opengym-state-owner.json', JSON.stringify({ owner: null, ts: guest._ts }))
    h.refuseRead.add(path)

    const app = await freshStore()
    await app.getState().boot()
    expect(app.getState().mobileRecoveryPending).toBe(true)
    app.getState().update(s => { s.workouts.push(workout('background-import', '2026-09-11')) })
    await expect(app.getState().saveNow()).resolves.toBe(false)
    expect(readFile('opengym-state.json')).toEqual(guest)
    expect(readFile('opengym-remote.json')).toEqual(remote)
    expect(h.calls).toEqual([])

    h.refuseRead.clear()
    await app.getState().boot()
    expect(app.getState().mobileRecoveryPending).toBe(false)
    expect(app.getState().user).toBeNull()
    expect(ids(app.getState().S.workouts)).toEqual(['guest'])
  })

  it('wipes a deleted profile and its own stash on boot before completing the deletion marker', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const own = BASE + '|' + USER.id
    const other = BASE + '|other'
    const kept = { [own]: { state: { workouts: [workout('discard', '2026-09-11')] } }, [other]: { state: { workouts: [] } } }
    h.files.set('DATA/opengym-stash.json', JSON.stringify(kept))
    h.files.set('DATA/opengym-remote-deleted.json', JSON.stringify({ kind: 'delete', at: Date.now(), server: BASE, uid: USER.id }))

    const app = await freshStore()
    await app.getState().boot()
    expect(app.getState().user).toBeNull()
    expect(app.getState().S.workouts).toEqual([])
    expect(readFile('opengym-stash.json')).toEqual({ [own]: null, ['|' + USER.id]: null, [other]: kept[other] })
    expect(readFile('opengym-remote-deleted.json')).toBe(false)
    expect(h.calls).toEqual([])
  })

  it('waits for the whole disconnect before redeeming another code', async () => {
    pairedPhone()
    const srv = serverWith(SERVER_STATE)
    const app = await freshStore()
    await app.getState().boot()
    let reply
    h.server = (path, method, init) => path === '/api/logout'
      ? new Promise(resolve => { reply = resolve })
      : srv.handle(path, method, init)
    const disconnecting = app.getState().disconnectServer()
    await vi.waitFor(() => expect(reply).toBeTypeOf('function'))
    const connecting = app.getState().connectToServer(BASE, 'ABCD2345', async () => false)
    await sleep(0)
    expect(serverCalls().some(x => x.url.endsWith('/api/pair/redeem'))).toBe(false)
    reply(json(200, { ok: true }))
    await disconnecting
    await connecting
    expect(readFile('opengym-remote.json')).toMatchObject({ mode: 'remote', token: 'TOKEN-NEW' })
    expect(app.getState().user).toEqual(USER)
  })

  it('retries local cleanup when the user pairs again after storage recovers', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const app = await freshStore()
    await app.getState().boot()
    h.refuse.add('opengym-state.json')
    await expect(app.getState().disconnectServer()).resolves.toMatchObject({ localCleanupPending: true })
    expect(readFile('opengym-remote.json')).toMatchObject({ sessionCleanup: { kind: 'disconnect' } })
    h.refuse.clear()

    await app.getState().connectToServer(BASE, 'ABCD2345', async () => false)
    expect(readFile('opengym-remote.json')).toMatchObject({ mode: 'remote', token: 'TOKEN-NEW' })
  })

  it('resumes secure Access removal before completing an interrupted disconnect', async () => {
    pairedPhone()
    h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'local', sessionCleanup: { kind: 'disconnect', at: Date.now() } }))
    h.secrets.set('cfAccess', JSON.stringify({ clientId: 'old', clientSecret: 'fixture', origin: BASE }))
    h.refuseSecretRemoval = true
    const app = await freshStore()
    await app.getState().boot()
    expect(app.getState()).toMatchObject({ ready: false, mobileRecoveryPending: true })
    expect(readFile('opengym-remote.json').sessionCleanup.kind).toBe('disconnect')
    expect(h.secrets.has('cfAccess')).toBe(true)
    expect(h.calls).toEqual([])

    h.refuseSecretRemoval = false
    await app.getState().boot()
    expect(app.getState()).toMatchObject({ ready: true, mobileRecoveryPending: false })
    expect(readFile('opengym-remote.json')).toEqual({ mode: 'local', signedOut: true })
    expect(h.secrets.has('cfAccess')).toBe(false)
  })

  it.each(['native mirror write', 'WebView cleanup'])('keeps startup retryable when %s fails', async failure => {
    pairedPhone()
    const cleanup = { mode: 'local', sessionCleanup: { kind: 'disconnect', at: Date.now() } }
    h.files.set('DATA/opengym-remote.json', JSON.stringify(cleanup))
    const app = await freshStore()
    const removeItem = localStorage.removeItem.bind(localStorage)
    let storage
    if (failure === 'native mirror write') h.refuse.add('opengym-state.json')
    else storage = vi.spyOn(localStorage, 'removeItem').mockImplementation(key => {
      if (key === 'gym_user') throw new Error('WebView storage unavailable')
      removeItem(key)
    })
    try { await app.getState().boot() } finally { storage?.mockRestore() }
    expect(app.getState()).toMatchObject({ ready: false, mobileRecoveryPending: true })
    expect(readFile('opengym-remote.json')).toEqual(cleanup)
    h.refuse.clear()
    await app.getState().boot()
    expect(app.getState()).toMatchObject({ ready: true, mobileRecoveryPending: false })
    expect(ids(app.getState().S.workouts)).toEqual([])
  })

  it('does not overwrite pending disconnect when the pairing file cannot be read and there is no deletion journal', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const remote = { mode: 'local', sessionCleanup: { kind: 'disconnect', at: Date.now() } }
    h.files.set('DATA/opengym-remote.json', JSON.stringify(remote))
    h.refuseRead.add('opengym-remote.json')
    const app = await freshStore()

    await expect(app.getState().connectToServer(BASE, 'ABCD2345', async () => false)).rejects.toThrow('Could not save')
    expect(readFile('opengym-remote.json')).toEqual(remote)
    expect(h.calls).toEqual([])
  })

  it('keeps new guest workouts and pending cleanup when recovery cannot read the snapshot', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const app = await freshStore()
    await app.getState().boot()
    h.refuse.add('opengym-state.json')
    await app.getState().disconnectServer()
    h.refuse.clear()
    app.getState().update(s => { s.workouts.push(workout('new-guest', '2026-09-11')) })
    await sleep(900)
    expect(ids(readFile('opengym-state.json').workouts)).toEqual(['new-guest'])
    h.refuseRead.add('opengym-state.json')

    await expect(app.getState().connectToServer(BASE, 'ABCD2345', async () => true)).rejects.toThrow('Could not save')
    expect(ids(app.getState().S.workouts)).toEqual(['new-guest'])
    expect(readFile('opengym-remote.json')).toMatchObject({ sessionCleanup: { kind: 'disconnect' } })
    expect(serverCalls().some(x => x.url.endsWith('/api/pair/redeem'))).toBe(false)

    h.refuseRead.clear()
    await app.getState().connectToServer(BASE, 'ABCD2345', async () => true)
    expect(ids(app.getState().S.workouts)).toContain('new-guest')
  })

  it('preserves a guest workout when the mirror timer would fire between recovery reads', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const app = await freshStore()
    await app.getState().boot()
    h.refuse.add('opengym-state.json')
    await app.getState().disconnectServer()
    h.refuse.clear()
    app.getState().update(s => { s.workouts.push(workout('first-guest', '2026-09-11')) })
    await app.getState().saveNow()
    await sleep(25)
    app.getState().update(s => { s.workouts.push(workout('latest-guest', '2026-09-12')) })
    h.afterRead = async path => {
      if (path === 'opengym-state-owner.json' || path === 'opengym-state.json') {
        h.afterRead = null
        await sleep(850)
      }
    }

    await app.getState().connectToServer(BASE, 'ABCD2345', async () => true)
    expect(ids(app.getState().S.workouts)).toEqual(expect.arrayContaining(['first-guest', 'latest-guest']))
  })

  it('leaves a mismatched recovery snapshot intact instead of wiping unclassified guest data', async () => {
    pairedPhone()
    const cleanup = { mode: 'local', sessionCleanup: { kind: 'disconnect', at: 1000 } }
    const guest = { ...clone(DEF), _ts: 2000, workouts: [workout('guest', '2026-09-11')] }
    h.files.set('DATA/opengym-remote.json', JSON.stringify(cleanup))
    h.files.set('DATA/opengym-state.json', JSON.stringify(guest))
    h.files.set('DATA/opengym-state-owner.json', JSON.stringify({ owner: null, ts: 1500 }))

    const app = await freshStore()
    await app.getState().boot()
    expect(app.getState().mobileRecoveryPending).toBe(true)
    expect(readFile('opengym-state.json')).toEqual(guest)
    expect(readFile('opengym-remote.json')).toEqual(cleanup)
    expect(h.calls).toEqual([])
  })

  it('recovers a legacy split snapshot when the WebView still has the same guest copy', async () => {
    const cleanup = { mode: 'local', sessionCleanup: { kind: 'disconnect', at: 1000 } }
    const guest = { ...clone(DEF), _ts: 2000, workouts: [workout('guest', '2026-09-11')] }
    localStorage.setItem('gym_guest', '1')
    localStorage.setItem('gym_state_v1', JSON.stringify(guest))
    h.files.set('DATA/opengym-remote.json', JSON.stringify(cleanup))
    h.files.set('DATA/opengym-state.json', JSON.stringify(guest))
    h.files.set('DATA/opengym-state-owner.json', JSON.stringify({ owner: USER.id, ts: 1500 }))

    const app = await freshStore()
    await app.getState().boot()
    expect(app.getState().mobileRecoveryPending).toBe(false)
    expect(ids(app.getState().S.workouts)).toEqual(['guest'])
    expect(readFile('opengym-state.json')).toMatchObject({ _mobileMirrorOwner: null })
    expect(readFile('opengym-remote.json')).toEqual({ mode: 'local', signedOut: true })
  })

  it('recovers a guest snapshot saved before force-stop despite an older separate owner file', async () => {
    pairedPhone()
    const cleanup = { mode: 'local', sessionCleanup: { kind: 'disconnect', at: 1000 } }
    h.files.set('DATA/opengym-remote.json', JSON.stringify(cleanup))
    h.files.set('DATA/opengym-state-owner.json', JSON.stringify({ owner: USER.id, ts: 1500 }))
    h.files.set('DATA/opengym-state.json', JSON.stringify({ ...clone(DEF), _ts: 2000,
      workouts: [workout('guest', '2026-09-11')], _mobileMirrorOwner: null }))

    const app = await freshStore()
    await app.getState().boot()
    expect(app.getState().mobileRecoveryPending).toBe(false)
    expect(app.getState().user).toBeNull()
    expect(ids(app.getState().S.workouts)).toEqual(['guest'])
    expect(app.getState().S).not.toHaveProperty('_mobileMirrorOwner')
    expect(readFile('opengym-remote.json')).toEqual({ mode: 'local', signedOut: true })
  })

  it.each([false, true])('keeps tap IDs with the guest workout recovered during disconnect (newer WebView: %s)', async newerWebView => {
    pairedPhone({ localStorage: false })
    h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'local', sessionCleanup: { kind: 'disconnect', at: 1000 } }))
    const makeCopy = (ts, count, id) => ({
      ...clone(DEF), _ts: ts, _liveWorkoutEventIds: [id],
      active: { id: 'guest-run', start: 1001, cur: 0, entries: [{ id: '0025',
        sets: Array.from({ length: count }, () => ({ w: 60, r: 8, done: false })) }] },
    })
    h.files.set('DATA/opengym-state.json', JSON.stringify({ ...makeCopy(2000, 3, 'mirror-add'), _mobileMirrorOwner: null }))
    if (newerWebView) {
      localStorage.setItem('gym_guest', '1')
      localStorage.setItem('gym_state_v1', JSON.stringify(makeCopy(3000, 4, 'webview-add')))
    }
    const app = await freshStore()
    await app.getState().boot()
    const event = { id: newerWebView ? 'webview-add' : 'mirror-add', wid: 'guest-run', type: 'addSet', exId: '0025', entryIdx: 0 }
    const live = await import('../lib/live-activity.js')
    const ack = vi.fn()
    live._setLivePluginForTest({ drain: async () => ({ events: [event] }), ack }, app.getState)
    const unbind = live.bindLiveActions({ addSet: idx => app.getState().update(s => {
      s.active.entries[idx].sets.push({ w: 60, r: 8, done: false })
    }) })
    try { await live.drainLiveEvents() } finally { unbind(); live._resetLiveActivity() }
    expect(ack).toHaveBeenCalledWith({ ids: [event.id] })
    expect(app.getState().S.active.entries[0].sets).toHaveLength(newerWebView ? 4 : 3)
    expect(readFile('opengym-state.json')._liveWorkoutEventIds).toEqual([event.id])
    expect(JSON.parse(localStorage.getItem('gym_state_v1'))._liveWorkoutEventIds).toEqual([event.id])
  })

  it('records unreadable ownership explicitly so the mirror cannot inherit a legacy owner', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const app = await freshStore()
    await app.getState().boot()
    const getItem = localStorage.getItem.bind(localStorage)
    const storage = vi.spyOn(localStorage, 'getItem').mockImplementation(key => {
      if (key === 'gym_owner') throw new Error('Storage unavailable')
      return getItem(key)
    })
    try { expect(await app.getState().saveNow()).toBe(true) }
    finally { storage.mockRestore() }
    expect(readFile('opengym-state.json')).toMatchObject({ _mobileMirrorOwner: false })
  })

  it('keeps guest updates accepted while recovery is draining media writes', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const app = await freshStore()
    await app.getState().boot()
    h.refuse.add('opengym-state.json')
    await app.getState().disconnectServer()
    h.refuse.clear()
    app.getState().update(s => { s.workouts.push(workout('first-guest', '2026-09-11')) })
    await app.getState().saveNow()
    const { registerMediaRunner } = await import('../lib/media-owed.js')
    registerMediaRunner({ drainWrites: async () => {
      await sleep(20)
      app.getState().update(s => { s.workouts.push(workout('late-guest', '2026-09-12')) })
    } })
    try { await app.getState().connectToServer(BASE, 'ABCD2345', async () => true) }
    finally { registerMediaRunner(null) }
    expect(ids(app.getState().S.workouts)).toEqual(expect.arrayContaining(['first-guest', 'late-guest']))
  })

  it.each(['opengym-remote-deleted.json', 'opengym-remote.json'])('blocks boot and pairing while %s is unreadable and preserves the newer account on retry', async path => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const remote = { ...readFile('opengym-remote.json'), pairingId: 'new-pairing' }
    h.files.set('DATA/opengym-remote.json', JSON.stringify(remote))
    h.files.set('DATA/opengym-remote-deleted.json', JSON.stringify({
      kind: 'delete', at: 1, pairingId: 'old-pairing', server: BASE, uid: USER.id,
    }))
    h.refuseRead.add(path)
    const app = await freshStore()
    await app.getState().boot()
    expect(app.getState().mobileRecoveryPending).toBe(true)
    expect(app.getState().ready).toBe(false)
    expect(h.calls).toEqual([])
    await expect(app.getState().connectToServer(BASE, 'ABCD2345')).rejects.toThrow('Could not save')
    expect(h.calls).toEqual([])

    h.refuseRead.clear()
    const reopened = await freshStore()
    await reopened.getState().boot()
    expect(readFile('opengym-remote.json')).toEqual(remote)
    expect(reopened.getState().user).toEqual(USER)
    expect(ids(reopened.getState().S.workouts)).toEqual(['w1'])
  })

  it('keeps a legacy background credential usable when its token renewal cannot be saved', async () => {
    pairedPhone()
    const srv = serverWith(SERVER_STATE)
    h.server = (path, method, init) => path === '/api/me'
      ? json(200, { user: USER, token: 'RENEWED' }) : srv.handle(path, method, init)
    h.refuse.add('opengym-remote.json')
    const app = await freshStore()
    await app.getState().boot()
    const { remoteAuth } = await import('../lib/api.js')
    expect(remoteAuth().headers.Authorization).toBe('Bearer ' + readFile('opengym-remote.json').token)
    h.refuse.clear()
    await app.getState().boot()
    expect(readFile('opengym-remote.json').token).toBe('RENEWED')
    expect(remoteAuth().headers.Authorization).toBe('Bearer RENEWED')
  })

  it('does not leave a partial deletion journal when Android cannot publish it', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    h.atomicPairing = true
    h.tornJournal = true
    h.refuse.add('opengym-remote-deleted.json')
    h.refuse.add('opengym-state.json')
    const app = await freshStore()
    await app.getState().boot()
    await expect(app.getState().deleteAccount(USER.name)).resolves.toEqual({ localCleanupPending: true })
    expect(h.files.has('DATA/opengym-remote-deleted.json')).toBe(false)
    expect(readFile('opengym-remote.json')).toMatchObject({ mode: 'local', sessionCleanup: { kind: 'delete' } })
    h.refuse.clear()
    const restarted = await freshStore()
    await restarted.getState().boot()
    expect(restarted.getState().ready).toBe(true)
    expect(readFile('opengym-remote.json')).toEqual({ mode: 'local', signedOut: true })
  })

  it('repairs a legacy partial journal when the pairing file already records the deletion', async () => {
    pairedPhone()
    h.atomicPairing = true
    h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'local', sessionCleanup: {
      kind: 'delete', at: 1500, server: BASE, uid: USER.id, pairingId: 'old',
    } }))
    h.files.set('DATA/opengym-remote-deleted.json', '{"kind":')
    const app = await freshStore()
    await app.getState().boot()
    expect(app.getState().ready).toBe(true)
    expect(app.getState().S.workouts).toEqual([])
    expect(readFile('opengym-remote.json')).toEqual({ mode: 'local', signedOut: true })
    expect(readFile('opengym-remote-deleted.json')).toBe(false)
    expect(h.calls).toEqual([])
  })

  it('retires a stale deletion before the newer pairing disconnects and keeps its unsynced stash', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const key = BASE + '|' + USER.id
    h.files.set('DATA/opengym-remote.json', JSON.stringify({ ...readFile('opengym-remote.json'), pairingId: 'newer' }))
    h.files.set('DATA/opengym-remote-deleted.json', JSON.stringify({ kind: 'delete', at: 1, pairingId: 'older', server: BASE, uid: USER.id }))
    const app = await freshStore()
    await app.getState().boot()
    h.server = refusing
    app.getState().update(s => { s.workouts.push(workout('newer-workout', '2026-09-11')) })
    h.refuse.add('opengym-remote-deleted.json')
    await expect(app.getState().disconnectServer({ force: true })).rejects.toThrow('Could not save')
    expect(readFile('opengym-remote.json').pairingId).toBe('newer')
    h.refuse.clear()
    await expect(app.getState().disconnectServer({ force: true })).resolves.toMatchObject({ stashed: true })
    const restarted = await freshStore()
    await restarted.getState().boot()
    expect(ids(readFile('opengym-stash.json')[key].state.workouts)).toContain('newer-workout')
  })

  it('preserves workouts and stashes when an older backup restores a deletion journal without its pairing', async () => {
    pairedPhone()
    const key = BASE + '|' + USER.id
    const keep = { [key]: { state: { workouts: [workout('newer-stash-workout', '2026-09-11')] } } }
    h.files.delete('DATA/opengym-remote.json')
    h.files.set('DATA/opengym-remote-deleted.json', JSON.stringify({
      kind: 'delete', at: 1500, pairingId: 'earlier-pairing', server: BASE, uid: USER.id,
    }))
    h.files.set('DATA/opengym-stash.json', JSON.stringify(keep))
    const app = await freshStore()
    await app.getState().boot()
    expect(ids(app.getState().S.workouts)).toEqual(['w1'])
    expect(readFile('opengym-stash.json')).toEqual(keep)
    expect(readFile('opengym-remote-deleted.json')).toBe(false)
    expect(h.calls).toEqual([])
  })

  it.each(['unchanged mirror', 'changed mirror', 'unchanged WebView copy'])('checks the %s from a backup before finishing deletion', async copy => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const app = await freshStore()
    await app.getState().boot()
    await app.getState().saveNow()
    const savedWebView = localStorage.getItem('gym_state_v1')
    h.refuse.add('opengym-state.json')
    const result = await app.getState().deleteAccount(USER.name)
    expect(result).toEqual({ localCleanupPending: true })
    expect(ids(readFile('opengym-state.json').workouts)).toEqual(['w1'])
    expect(readFile('opengym-remote-deleted.json').backupCopies).toHaveProperty('mirror')

    // Restore the backup on another device. The rules omit the pairing token.
    h.files.delete('DATA/opengym-remote.json')
    localStorage.clear()
    if (copy === 'changed mirror') {
      const saved = readFile('opengym-state.json')
      saved.workouts.push(workout('newer-workout', '2026-09-11'))
      h.files.set('DATA/opengym-state.json', JSON.stringify(saved))
    }
    if (copy === 'unchanged WebView copy') {
      h.files.delete('DATA/opengym-state.json')
      localStorage.setItem('gym_state_v1', savedWebView)
      localStorage.setItem('gym_owner', USER.id)
      localStorage.setItem('gym_user', JSON.stringify(USER))
    }
    h.refuse.clear()
    const restarted = await freshStore()
    await restarted.getState().boot()
    expect(ids(restarted.getState().S.workouts)).toEqual(copy === 'changed mirror' ? ['w1', 'newer-workout'] : [])
    expect(readFile('opengym-remote-deleted.json')).toBe(false)
  })

  it.each(['mirror', 'WebView'])('discards the deleted %s without replacing the other profile after mixed backup restoration', async deleted => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const app = await freshStore()
    await app.getState().boot()
    await app.getState().saveNow()
    const deletedWebView = localStorage.getItem('gym_state_v1')
    h.refuse.add('opengym-state.json')
    expect(await app.getState().deleteAccount(USER.name)).toEqual({ localCleanupPending: true })

    h.files.delete('DATA/opengym-remote.json')
    localStorage.clear()
    const other = { id: 'restored-other', name: 'Other profile' }
    const active = { id: 'other-active', start: 1, entries: [{ id: '0001', sets: [{ sec: 60 }] }] }
    const otherCopy = { ...clone(DEF), _ts: 1, active, workouts: [workout('other-only', '2026-09-11')] }
    if (deleted === 'mirror') {
      localStorage.setItem('gym_state_v1', JSON.stringify(otherCopy))
      localStorage.setItem('gym_owner', other.id)
      localStorage.setItem('gym_user', JSON.stringify(other))
      const blocked = await freshStore()
      await blocked.getState().boot()
      expect(blocked.getState()).toMatchObject({ ready: false, mobileRecoveryPending: true })
      expect(readFile('opengym-remote-deleted.json').kind).toBe('delete')
    } else {
      h.files.set('DATA/opengym-state.json', JSON.stringify({ ...otherCopy, _mobileMirrorOwner: other.id }))
      localStorage.setItem('gym_state_v1', deletedWebView)
      localStorage.setItem('gym_owner', USER.id)
      localStorage.setItem('gym_user', JSON.stringify(USER))
    }

    h.refuse.clear()
    localStorage.setItem('gym_work', JSON.stringify({ endsAt: Date.now() + 20000, total: 60, left: 20, paused: true, owner: { idx: 0, i: 0, id: '0001' } }))
    const restored = await freshStore()
    const { useUI } = await vi.importActual('./useUI.js')
    h.ui = useUI
    try {
      await restored.getState().boot()
      expect(useUI.getState().work?.left ?? null).toBe(deleted === 'WebView' ? null : 20)
    } finally { useUI.getState().stopWork() }
    expect(restored.getState().ready).toBe(true)
    expect(ids(restored.getState().S.workouts)).toEqual(['other-only'])
    expect(restored.getState().user).toEqual(deleted === 'mirror' ? other : null)
    expect(localStorage.getItem('gym_owner')).toBe(other.id)
    expect(ids(readFile('opengym-state.json').workouts)).toEqual(['other-only'])

    if (deleted === 'WebView') {
      // Force-stop can leave the prior WebView storage on disk after the native repair.
      localStorage.setItem('gym_state_v1', deletedWebView)
      localStorage.setItem('gym_owner', USER.id)
      localStorage.setItem('gym_user', JSON.stringify(USER))
    }
    const restarted = await freshStore()
    await restarted.getState().boot()
    expect(ids(restarted.getState().S.workouts)).toEqual(['other-only'])
    expect(localStorage.getItem('gym_owner')).toBe(other.id)

    // Once the corrected WebView copy survives a restart, the journal is no longer needed.
    const settled = await freshStore()
    await settled.getState().boot()
    expect(readFile('opengym-remote-deleted.json')).toBe(false)
    expect(ids(settled.getState().S.workouts)).toEqual(['other-only'])
  })

  it('keeps the previous stash intact if a staged Android tombstone write is interrupted', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const own = BASE + '|' + USER.id
    const other = BASE + '|other'
    const stashes = {
      [own]: { state: { workouts: [workout('discard', '2026-09-11')] } },
      [other]: { state: { workouts: [workout('keep', '2026-09-12')] } },
    }
    h.atomicPairing = true
    const app = await freshStore()
    await app.getState().boot()
    h.files.set('DATA/opengym-stash.json', JSON.stringify(stashes))
    h.tornStash = true
    await expect(app.getState().deleteAccount(USER.name)).resolves.toEqual({ localCleanupPending: true })
    expect(readFile('opengym-stash.json')).toEqual(stashes)
    expect(h.files.get('NO_BACKUP/opengym-stash.json.next')).toHaveLength(3)
    h.tornStash = false
    const restarted = await freshStore()
    await restarted.getState().boot()
    expect(readFile('opengym-stash.json')).toEqual({ [own]: null, ['|' + USER.id]: null, [other]: stashes[other] })
    expect(readFile('opengym-remote-deleted.json')).toBe(false)
  })

  it('preserves media referenced by an unreadable native stash until cleanup can read it', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const app = await freshStore()
    await app.getState().boot()
    const { createMediaStore, memoryBackend, _setMediaStore } = await import('../lib/media-store.js')
    const kept = 'a'.repeat(64)
    const removed = 'b'.repeat(64)
    const key = BASE + '|other'
    const media = createMediaStore(memoryBackend())
    _setMediaStore(media)
    try {
      for (const hash of [kept, removed]) await media.put(hash, new Blob(['photo']), { mime: 'image/webp', pending: false })
      h.files.set('DATA/opengym-stash.json', JSON.stringify({ [key]: { state: { customEx: [
        { id: 'custom', media: { kind: 'image', hash: kept, mime: 'image/webp', size: 5 } },
      ] } } }))
      h.refuseRead.add('opengym-stash.json')
      await expect(app.getState().deleteAccount(USER.name)).resolves.toEqual({ localCleanupPending: true })
      await sleep(0)
      expect(await media.has(kept)).toBe(true)
      expect(await media.has(removed)).toBe(true)
      h.refuseRead.clear()
      await app.getState().boot()
      expect(await media.has(kept)).toBe(true)
      expect(await media.has(removed)).toBe(false)
    } finally { _setMediaStore(null) }
  })

  it('leaves deletion pending and retries an older local media file when removal fails', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const app = await freshStore()
    await app.getState().boot()
    const { createMediaStore, memoryBackend, _setMediaStore } = await import('../lib/media-store.js')
    const hash = 'd'.repeat(64)
    const backend = memoryBackend()
    const remove = vi.spyOn(backend, 'remove').mockRejectedValueOnce(new Error('Cannot unlink'))
    const media = createMediaStore(backend, { now: () => 10 })
    _setMediaStore(media)
    try {
      await media.put(hash, new Blob(['photo']), { mime: 'image/webp', pending: false })
      await expect(app.getState().deleteAccount(USER.name)).resolves.toEqual({ localCleanupPending: true })
      expect(await media.has(hash)).toBe(true)
      expect(readFile('opengym-remote-deleted.json')).toMatchObject({ kind: 'delete' })
      await app.getState().boot()
      expect(remove).toHaveBeenCalledTimes(2)
      expect(await media.has(hash)).toBe(false)
      expect(readFile('opengym-remote-deleted.json')).toBe(false)
    } finally { _setMediaStore(null) }
  })

  it.each([true, false])('retries an unreadable media directory before completing deletion (file present: %s)', async present => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const app = await freshStore()
    await app.getState().boot()
    const hash = 'a'.repeat(64)
    const index = 'LIBRARY/opengym-media/index.json'
    const file = 'LIBRARY/opengym-media/' + hash + '.jpg'
    const savedIndex = JSON.stringify({ [hash]: { mime: 'image/jpeg', size: 3, putAt: 1 } })
    if (present) {
      h.files.set(index, savedIndex)
      h.files.set(file, 'pic')
    }
    h.refuseMediaList = true

    await expect(app.getState().deleteAccount(USER.name)).resolves.toEqual({ localCleanupPending: true })
    expect(readFile('opengym-remote-deleted.json')).toMatchObject({ kind: 'delete' })
    if (present) expect(h.files.get(index)).toBe(savedIndex)
    expect(h.files.has(file)).toBe(present)

    h.refuseMediaList = false
    await app.getState().boot()
    expect(h.files.has(file)).toBe(false)
    expect(readFile('opengym-remote-deleted.json')).toBe(false)
  })

  it('keeps deletion cleanup pending when reading the saved journal fails during detachment', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const app = await freshStore()
    await app.getState().boot()
    h.refuseRead.add('opengym-remote-deleted.json')

    await expect(app.getState().deleteAccount(USER.name)).resolves.toEqual({ localCleanupPending: true })
    expect(readFile('opengym-remote-deleted.json')).toMatchObject({ kind: 'delete', uid: USER.id })
    await expect(app.getState().connectToServer(BASE, 'ABCD2345')).rejects.toThrow('Could not save')
    expect(serverCalls().some(x => x.url.endsWith('/api/pair/redeem'))).toBe(false)

    h.refuseRead.clear()
    await app.getState().connectToServer(BASE, 'ABCD2345', async () => false)
    expect(readFile('opengym-remote-deleted.json')).toBe(false)
    expect(readFile('opengym-remote.json')).toMatchObject({ mode: 'remote', token: 'TOKEN-NEW' })
  })

  it('does not delete an account without first reading its pairing identity', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const remote = { ...readFile('opengym-remote.json'), pairingId: 'current-pairing' }
    h.files.set('DATA/opengym-remote.json', JSON.stringify(remote))
    const app = await freshStore()
    await app.getState().boot()
    h.refuseRead.add('opengym-remote.json')

    await expect(app.getState().deleteAccount(USER.name)).rejects.toThrow('Could not save')
    expect(serverCalls().filter(x => x.url.endsWith('/api/account/delete'))).toHaveLength(0)
    expect(app.getState().user).toEqual(USER)

    h.refuseRead.clear()
    h.refuse.add('opengym-state.json')
    await expect(app.getState().deleteAccount(USER.name)).resolves.toEqual({ localCleanupPending: true })
    expect(readFile('opengym-remote-deleted.json')).toMatchObject({ pairingId: remote.pairingId, server: BASE, uid: USER.id })
    expect(serverCalls().filter(x => x.url.endsWith('/api/account/delete'))).toHaveLength(1)
  })

  it('keeps a native stash tombstone even when an old WebView copy is restored', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const key = BASE + '|' + USER.id
    const old = { [key]: { server: BASE, uid: USER.id, state: { workouts: [workout('discard', '2026-09-11')] } } }
    localStorage.setItem('gym_stash', JSON.stringify(old))
    const app = await freshStore()
    await app.getState().boot()
    await app.getState().deleteAccount(USER.name)
    localStorage.setItem('gym_stash', JSON.stringify(old))
    expect(readFile('opengym-stash.json')).toEqual({ [key]: null, ['|' + USER.id]: null })
    await expect(app.getState().keptState(BASE, USER.id)).resolves.toBeNull()
    await expect(app.getState().keptChanges()).resolves.toEqual([])

    localStorage.setItem('gym_stash', JSON.stringify({
      ...old, [BASE + '|other']: { server: BASE, uid: 'other', state: { workouts: [] } },
    }))
    await app.getState().dropKept(BASE, 'other')
    expect(readFile('opengym-stash.json')).toEqual({ [key]: null, ['|' + USER.id]: null, [BASE + '|other']: null })
  })

  it('reports a failed removal when the native copy still has the kept changes', async () => {
    pairedPhone()
    const key = BASE + '|other'
    const kept = { [key]: { state: { workouts: [workout('kept', '2026-09-11')] } } }
    h.files.set('DATA/opengym-stash.json', JSON.stringify(kept))
    h.refuse.add('opengym-stash.json')
    const app = await freshStore()
    expect(await app.getState().dropKept(BASE, 'other')).toBe(false)
    expect(readFile('opengym-stash.json')).toEqual(kept)
    h.refuse.clear()
    expect(await app.getState().dropKept(BASE, 'other')).toBe(true)
    expect(readFile('opengym-stash.json')).toEqual({ [key]: null })
  })

  it('deletes a legacy address-less stash without touching the same ID on another server', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const app = await freshStore()
    await app.getState().boot()
    const legacy = '|' + USER.id
    const other = 'https://other.example.com|' + USER.id
    const entries = {
      [legacy]: { server: null, uid: USER.id, state: { workouts: [workout('legacy', '2026-09-11')] } },
      [other]: { server: 'https://other.example.com', uid: USER.id, state: { workouts: [workout('other', '2026-09-12')] } },
    }
    h.files.set('DATA/opengym-stash.json', JSON.stringify(entries))

    await expect(app.getState().deleteAccount(USER.name)).resolves.toBeUndefined()
    // An older WebView backup can contain the address-less stash even after it was removed.
    localStorage.setItem('gym_stash', JSON.stringify(entries))
    await expect(app.getState().keptState(null, USER.id)).resolves.toBeNull()
    await expect(app.getState().keptState('https://other.example.com', USER.id)).resolves.toEqual(entries[other].state)
  })

  it('removes a readable native stash even when the WebView stash is unavailable', async () => {
    pairedPhone()
    const key = BASE + '|old'
    const other = BASE + '|other'
    const entry = { server: BASE, uid: 'old', state: { workouts: [workout('discard', '2026-09-11')] } }
    const keep = { server: BASE, uid: 'other', state: { workouts: [] } }
    h.files.set('DATA/opengym-stash.json', JSON.stringify({ [key]: entry, [other]: keep }))
    localStorage.setItem('gym_stash', JSON.stringify({ [key]: entry }))
    const getItem = localStorage.getItem.bind(localStorage)
    const app = await freshStore()
    const storage = vi.spyOn(localStorage, 'getItem').mockImplementation(field => {
      if (field === 'gym_stash') throw new Error('WebView storage unavailable')
      return getItem(field)
    })
    try {
      h.refuseRead.add('opengym-stash.json')
      expect(await app.getState().dropKept(BASE, 'old')).toBe(false)
      h.refuseRead.clear()
      expect(await app.getState().dropKept(BASE, 'old')).toBe(true)
    } finally { storage.mockRestore() }
    expect(readFile('opengym-stash.json')).toEqual({ [key]: null, [other]: keep })
    expect(await app.getState().keptState(BASE, 'old')).toBeNull()
  })

  it('keeps a deletion tombstone when another account’s stash is dropped concurrently', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    h.atomicPairing = true
    const app = await freshStore()
    await app.getState().boot()
    const own = BASE + '|' + USER.id
    const other = BASE + '|other'
    h.files.set('DATA/opengym-stash.json', JSON.stringify({
      [own]: { state: { workouts: [workout('discard', '2026-09-11')] } },
      [other]: { state: { workouts: [workout('drop', '2026-09-12')] } },
    }))
    let writing, release
    const writingStarted = new Promise(resolve => { writing = resolve })
    const resumeWrite = new Promise(resolve => { release = resolve })
    h.beforeStashWrite = () => {
      h.beforeStashWrite = null
      writing()
      return resumeWrite
    }

    const dropping = app.getState().dropKept(BASE, 'other')
    await writingStarted
    const deleting = app.getState().deleteAccount(USER.name)
    try {
      await sleep(0)
      expect(serverCalls()).toContainEqual(expect.objectContaining({ url: BASE + '/api/account/delete' }))
    } finally { release() }
    await expect(dropping).resolves.toBe(true)
    await deleting
    expect(readFile('opengym-stash.json')).toEqual({ [own]: null, ['|' + USER.id]: null, [other]: null })
    await expect(app.getState().keptState(BASE, USER.id)).resolves.toBeNull()
  })

  it('keeps a new workout from a restored account whose old stash was deleted', async () => {
    pairedPhone()
    const srv = serverWith(SERVER_STATE)
    const key = BASE + '|' + USER.id
    h.files.set('DATA/opengym-stash.json', JSON.stringify({ [key]: null }))
    localStorage.setItem('gym_stash', JSON.stringify({
      [key]: { server: BASE, uid: USER.id, state: { workouts: [workout('deleted-stash', '2026-09-11')] } },
    }))
    const app = await freshStore()
    await app.getState().boot()
    h.server = refusing
    app.getState().update(s => { s.workouts.push(workout('new-workout', '2026-09-12')) })
    h.refuse.add('opengym-stash.json')

    await expect(app.getState().disconnectServer({ force: true })).resolves.toMatchObject({ stashed: false })
    expect(app.getState().user).toEqual(USER)
    expect(ids(app.getState().S.workouts)).toContain('new-workout')
    expect(readFile('opengym-stash.json')).toEqual({ [key]: null })

    h.refuse.clear()
    await expect(app.getState().disconnectServer({ force: true })).resolves.toMatchObject({ stashed: true })
    expect(ids(readFile('opengym-stash.json')[key].state.workouts)).toEqual(['w1', 'new-workout'])
    h.server = srv.handle
    await app.getState().connectToServer(BASE, 'ABCD2345', async () => false)
    expect(ids(app.getState().S.workouts)).toEqual(['w1', 'new-workout'])
  })

  it('falls back to the pairing file when the deletion journal cannot be written and resumes after restart', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const app = await freshStore()
    await app.getState().boot()
    h.refuse.add('opengym-remote-deleted.json')
    h.refuse.add('opengym-state.json')

    await expect(app.getState().deleteAccount(USER.name)).resolves.toEqual({ localCleanupPending: true })
    expect(readFile('opengym-remote-deleted.json')).toBeNull()
    expect(readFile('opengym-remote.json')).toMatchObject({ mode: 'local', sessionCleanup: { kind: 'delete', uid: USER.id } })
    expect(ids(readFile('opengym-state.json').workouts)).toEqual(['w1'])
    expect(app.getState().isGuest()).toBe(true)
    h.refuse.clear()
    const restarted = await freshStore()
    await restarted.getState().boot()
    expect(restarted.getState().user).toBeNull()
    expect(restarted.getState().S.workouts).toEqual([])
    expect(readFile('opengym-remote.json')).toEqual({ mode: 'local', signedOut: true })
    expect(serverCalls().filter(x => x.url.endsWith('/api/account/delete'))).toHaveLength(1)
  })

  it('journals confirmed deletion before snapshot reads and freezes phone and watch edits', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const app = await freshStore()
    await app.getState().boot()
    const reading = Promise.withResolvers()
    const release = Promise.withResolvers()
    h.afterRead = async path => {
      if (path === 'opengym-state.json') { reading.resolve(); await release.promise }
    }
    const deletion = app.getState().deleteAccount(USER.name)
    await reading.promise
    try {
      const journal = readFile('opengym-remote-deleted.json')
      expect.soft(journal).toMatchObject({ kind: 'delete', server: BASE, uid: USER.id })
      expect.soft(journal?.backupCopies).toBeUndefined()
      const raw = localStorage.getItem('gym_state_v1')
      app.getState().update(s => { s.workouts.push(workout('during-delete', '2026-09-12')) })
      const watch = await import('../lib/watch-sync.js')
      const ack = vi.fn()
      const weighIn = vi.fn(() => app.getState().update(s => { s.bodyweight.push({ d: '2026-09-12', w: 75 }) }))
      watch._setWatchPluginForTest({ drain: async () => ({ events: [{ id: 'delete-weight', type: 'weighIn', w: 75 }] }), ack }, app.getState)
      const unbind = watch.bindWatchAppActions({ weighIn })
      try { await watch.drainWatchEvents() } finally { unbind(); watch._resetWatchSync() }
      expect.soft(weighIn).not.toHaveBeenCalled()
      expect.soft(ack).not.toHaveBeenCalled()
      expect.soft(localStorage.getItem('gym_state_v1')).toBe(raw)
    } finally { release.resolve(); await deletion }
    expect(app.getState().isGuest()).toBe(true)
  })

  it('restores a committed watch cutoff before starting a new local profile', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const app = await freshStore()
    await app.getState().boot()
    h.refuse.add('watch-deletion-cutoff.json')
    await expect(app.getState().deleteAccount(USER.name)).resolves.toEqual({ localCleanupPending: true })
    expect(readFile('opengym-remote.json').sessionCleanup.kind).toBe('delete')
    h.refuse.clear()

    const restarted = await freshStore()
    await restarted.getState().boot()
    const cutoff = readFile('watch-deletion-cutoff.json')
    expect(cutoff).toBeGreaterThan(0)
    expect(restarted.getState()).toMatchObject({ ready: true, watchDeletionCutoff: cutoff })
    const later = await freshStore()
    await later.getState().boot()
    expect(later.getState()).toMatchObject({ ready: true, watchDeletionCutoff: cutoff })
  })

  it('retries a transient watch deletion cutoff read on returning to the app', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    h.appState = []
    h.files.set('DATA/watch-deletion-cutoff.json', JSON.stringify(1000))
    h.refuseRead.add('watch-deletion-cutoff.json')
    const app = await freshStore()
    await app.getState().boot()
    expect(app.getState()).toMatchObject({ ready: true, watchDeletionCutoff: null })

    h.refuseRead.clear()
    for (const listener of h.appState) listener({ isActive: true })
    await sleep(0)
    expect(app.getState().watchDeletionCutoff).toBe(1000)
  })

  it('does not replace a different deletion journal when fingerprints finish', async () => {
    pairedPhone()
    const { markRemoteDeleted } = await import('../lib/remote.js')
    const cleanup = { kind: 'delete', at: 1000, server: BASE, uid: USER.id, pairingId: 'old-deletion' }
    const newer = { ...cleanup, at: 2000, pairingId: 'new-deletion' }
    const reading = Promise.withResolvers()
    const release = Promise.withResolvers()
    h.afterRead = async path => {
      if (path === 'opengym-state.json') { reading.resolve(); await release.promise }
    }
    const marking = markRemoteDeleted(cleanup)
    await reading.promise
    h.files.set('DATA/opengym-remote-deleted.json', JSON.stringify(newer))
    release.resolve()
    await marking
    expect(readFile('opengym-remote-deleted.json')).toEqual(newer)
  })

  it('finishes account deletion if reading the optional backup fingerprint stalls', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const app = await freshStore()
    await app.getState().boot()
    const reading = Promise.withResolvers()
    const release = Promise.withResolvers()
    h.afterRead = async path => {
      if (path === 'opengym-state.json') { reading.resolve(); await release.promise }
    }
    let finished = false
    const deleting = app.getState().deleteAccount(USER.name).then(() => { finished = true })
    await reading.promise
    expect(readFile('opengym-remote-deleted.json')).toMatchObject({ kind: 'delete' })
    try {
      await sleep(4000)
      expect(finished).toBe(true)
      expect(readFile('opengym-remote.json')).toEqual({ mode: 'local', signedOut: true })
    } finally {
      release.resolve()
      await deleting
    }
    expect(readFile('opengym-remote-deleted.json')).toBe(false)
  })

  it('reports unfinished local cleanup if both pairing and deletion writes fail', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    h.certificate = { status: vi.fn().mockResolvedValue({ configured: true, authorized: true }), activate: vi.fn().mockResolvedValue({}) }
    const app = await freshStore()
    await app.getState().boot()
    h.refuse.add('opengym-remote-deleted.json')
    h.refuse.add('opengym-remote.json')

    await expect(app.getState().deleteAccount(USER.name)).resolves.toEqual({ localCleanupPending: true })
    expect(app.getState().user).toBeNull()
    expect(app.getState().isGuest()).toBe(true)
    expect(h.certificate.activate).toHaveBeenLastCalledWith({ server: '', restored: true })
    expect(serverCalls().filter(x => x.url.endsWith('/api/account/delete'))).toHaveLength(1)
  })

  it('stashes them in storage and in a file, wipes the phone, and merges them back when paired to the same server and account', async () => {
    pairedPhone()
    h.server = refusing
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-15')) })
    await useStore.getState().pushState()

    expect(await useStore.getState().disconnectServer()).toEqual({ owed: true, count: 1 })
    const r = await useStore.getState().disconnectServer({ force: true })
    expect(r).toEqual({ owed: true, count: 1, stashed: true })
    expect(useStore.getState().user).toBeNull()
    expect(useStore.getState().S.workouts).toEqual([])
    expect(readFile('opengym-remote.json')).toEqual({ mode: 'local', signedOut: true })
    expect(useStore.getState().sync).toMatchObject({ status: 'local', server: null })
    const stash = readFile('opengym-stash.json')
    expect(Object.keys(stash)).toEqual([BASE + '|u1'])
    expect(ids(stash[BASE + '|u1'].state.workouts)).toEqual(['w1', 'w2'])
    expect(JSON.parse(localStorage.getItem('gym_stash'))[BASE + '|u1']).toBeTruthy()

    // localStorage lost as well: the file alone brings it back.
    localStorage.removeItem('gym_stash')
    const srv = serverWith({ ...SERVER_STATE, workouts: [...SERVER_STATE.workouts, workout('w-web', '2026-09-16')], _rev: 6 })
    await useStore.getState().connectToServer('gym.example.com', 'ABCD2345', vi.fn(async () => false))

    expect(ids(srv.doc.workouts).sort()).toEqual(['w-web', 'w1', 'w2'])
    expect(ids(useStore.getState().S.workouts).sort()).toEqual(['w-web', 'w1', 'w2'])
    expect(readFile('opengym-stash.json')).toEqual({})
    expect(localStorage.getItem('gym_stash')).toBeNull()
    expect(localStorage.getItem('gym_dirty')).toBeNull()
    // Paired from Settings, not from the first-launch screen: no permission steps.
    expect(useStore.getState().permSteps).toBe(false)
  })

  it('killed straight after, the next start is local and empty: the account\'s copy is in the stash, not back on the screen', async () => {
    pairedPhone()
    h.server = refusing
    let useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-15')) })
    await useStore.getState().pushState()
    await sleep(900)
    expect(await useStore.getState().disconnectServer({ force: true })).toMatchObject({ stashed: true })

    useStore = await freshStore()
    await useStore.getState().boot()
    expect(useStore.getState().user).toBeNull()
    expect(useStore.getState().S.workouts).toEqual([])
    expect(ids(readFile('opengym-stash.json')[BASE + '|u1'].state.workouts)).toEqual(['w1', 'w2'])
  })

  it('keeps the active workout stash until the restored workout is saved to the native mirror', async () => {
    pairedPhone()
    const srv = serverWith(SERVER_STATE)
    const app = await freshStore()
    await app.getState().boot()
    const active = { id: 'ongoing', start: 2000, entries: [{ id: '0001', sets: [{ reps: 6 }] }] }
    app.getState().update(s => { s.active = active })
    await app.getState().disconnectServer()
    expect(readFile('opengym-stash.json')[BASE + '|' + USER.id].state.active).toEqual(active)

    h.refuse.add('opengym-state.json')
    await app.getState().connectToServer(BASE, 'ABCD2345')
    expect(app.getState().S.active).toEqual(active)
    expect(srv.doc.active).toBeUndefined()
    expect(readFile('opengym-stash.json')[BASE + '|' + USER.id]?.state.active).toEqual(active)

    h.refuse.clear()
    localStorage.clear()
    const restarted = await freshStore()
    await restarted.getState().boot()
    expect(restarted.getState().S.active).toEqual(active)
    expect(readFile('opengym-state.json').active).toEqual(active)
    expect(readFile('opengym-stash.json')).toEqual({})
  })

  it('a stash for another account stays where it is', async () => {
    pairedPhone()
    h.server = refusing
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-15')) })
    await useStore.getState().disconnectServer({ force: true })

    const srv = serverWith(SERVER_STATE)
    h.server = (path, method, init) => (path === '/api/pair/redeem' ? json(200, { token: 'T2', user: { id: 'u2', name: 'bea' } }) : srv.handle(path, method, init))
    await useStore.getState().connectToServer('gym.example.com', 'ABCD2345', vi.fn(async () => false))
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1'])
    expect(Object.keys(readFile('opengym-stash.json'))).toEqual([BASE + '|u1'])
  })
})

describe('another account paired on a phone that still owes the first', () => {
  it('does not send a queued delete or disconnect to the replacement pairing', async () => {
    pairedPhone()
    const original = serverWith(SERVER_STATE)
    const app = await freshStore()
    await app.getState().boot()
    const next = BASE + '/next-instance'
    const target = serverWith({ ...SERVER_STATE, workouts: [workout('second-server', '2026-09-12')] })
    const redeem = Promise.withResolvers()
    const redeemStarted = Promise.withResolvers()
    h.server = (path, method, init) => {
      if (path === '/next-instance/api/pair/redeem') {
        redeemStarted.resolve()
        return redeem.promise
      }
      if (path.startsWith('/next-instance/')) return target.handle(path.slice('/next-instance'.length), method, init)
      return original.handle(path, method, init)
    }
    const pairing = app.getState().connectToServer(next, 'ABCD2345')
    await redeemStarted.promise
    const deleting = app.getState().deleteAccount(USER.name).catch(error => error)
    const disconnecting = app.getState().disconnectServer().catch(error => error)
    redeem.resolve(json(200, { token: 'TOKEN-NEW', user: USER }))

    await pairing
    const results = await Promise.all([deleting, disconnecting])
    expect(h.calls.filter(c => c.method === 'POST' && /\/api\/(account\/delete|logout)$/.test(c.url))).toEqual([])
    expect(results).toEqual([expect.any(Error), expect.any(Error)])
    expect(readFile('opengym-remote.json')).toMatchObject({ mode: 'remote', base: next })
  })

  it('loads the replacement server config while a config request for the previous pairing is pending', async () => {
    pairedPhone()
    const original = serverWith(SERVER_STATE)
    const app = await freshStore()
    await app.getState().boot()
    const next = BASE + '/next-instance'
    const nextConfig = { allow_guest: false, media: { sets: true } }
    const oldAnswer = Promise.withResolvers()
    const oldRequest = Promise.withResolvers()
    const newSession = Promise.withResolvers()
    const target = serverWith(SERVER_STATE)
    h.server = (path, method, init) => {
      if (path === '/api/config') { oldRequest.resolve(); return oldAnswer.promise }
      if (path === '/next-instance/api/config') return json(200, nextConfig)
      if (path.startsWith('/next-instance/')) return target.handle(path.slice('/next-instance'.length), method, init)
      return original.handle(path, method, init)
    }
    const unsubscribe = app.subscribe(s => { if (s.sync.server === next) newSession.resolve() })
    const refreshing = app.getState().refreshConfig()
    await oldRequest.promise
    const pairing = app.getState().connectToServer(next, 'ABCD2345')
    await newSession.promise
    await sleep(0)
    oldAnswer.resolve(json(200, { allow_guest: true }))
    await Promise.all([refreshing, pairing])
    unsubscribe()

    expect(app.getState().config).toEqual(nextConfig)
    expect(h.calls.filter(c => c.url === next + '/api/config')).toHaveLength(1)
  })

  it('keeps unsynced workouts at their source when another server has the same account ID', async () => {
    pairedPhone()
    const srv = serverWith(SERVER_STATE)
    const app = await freshStore()
    await app.getState().boot()
    app.getState().update(s => { s.workouts.push(workout('only-on-first', '2026-09-11')) })

    const next = BASE + '/next-instance'
    const nextState = { ...SERVER_STATE, workouts: [workout('second-server', '2026-09-12')] }
    const target = serverWith(nextState)
    h.server = (path, method, init) => path.startsWith('/next-instance/')
      ? target.handle(path.slice('/next-instance'.length), method, init)
      : srv.handle(path, method, init)

    await app.getState().connectToServer(next, 'ABCD2345', async () => false)
    expect(target.puts).toEqual([])
    expect(ids(app.getState().S.workouts)).toEqual(['second-server'])
    expect(ids((await app.getState().keptState(BASE, USER.id)).workouts)).toContain('only-on-first')
  })

  it('recovers a committed server handoff before loading either cached copy', async () => {
    pairedPhone()
    const next = BASE + '/next-instance'
    const target = serverWith({ ...SERVER_STATE, workouts: [workout('second-server', '2026-09-12')] })
    h.server = (path, method, init) => target.handle(path.slice('/next-instance'.length), method, init)
    h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'remote', base: next, token: 'TOKEN-NEW', user: USER, replacesProfile: true }))

    const app = await freshStore()
    await app.getState().boot()
    expect(target.puts).toEqual([])
    expect(ids(app.getState().S.workouts)).toEqual(['second-server'])
    expect(readFile('opengym-remote.json')).not.toHaveProperty('replacesProfile')
  })

  it('discards a rolled-back WebView copy after a same-ID server handoff was saved', async () => {
    pairedPhone()
    const next = BASE + '/next-instance'
    const state = { ...SERVER_STATE, _ts: 2000, workouts: [workout('second-server', '2026-09-12')] }
    localStorage.setItem('gym_state_v1', JSON.stringify({ ...SERVER_STATE, _ts: 3000, workouts: [workout('old-server', '2026-09-11')] }))
    h.files.set('DATA/opengym-state.json', JSON.stringify({ ...state, _mobileMirrorOwner: USER.id, _mobileProfileScope: 'next-pairing' }))
    h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'remote', base: next, token: 'TOKEN-NEW', user: USER, profileScope: 'next-pairing' }))
    h.server = refusing

    const app = await freshStore()
    await app.getState().boot()
    expect(ids(app.getState().S.workouts)).toEqual(['second-server'])
  })

  it('discards a rolled-back hold before restoring a different server’s active workout', async () => {
    pairedPhone()
    const active = { id: 'target-workout', start: 2000, entries: [{ id: '0001', sets: [{ sec: 60 }] }] }
    localStorage.setItem('gym_state_v1', JSON.stringify({ ...SERVER_STATE, _ts: 3000, active: { ...active, id: 'old-workout' } }))
    localStorage.setItem('gym_work', JSON.stringify({ endsAt: Date.now() + 20000, total: 60, left: 20, paused: true, owner: { idx: 0, i: 0, id: '0001' } }))
    const next = BASE + '/next-instance'
    h.files.set('DATA/opengym-state.json', JSON.stringify({ ...SERVER_STATE, _ts: 2000, active, _mobileMirrorOwner: USER.id, _mobileProfileScope: 'next-pairing' }))
    h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'remote', base: next, token: 'TOKEN-NEW', user: USER, profileScope: 'next-pairing' }))
    h.server = refusing

    const app = await freshStore()
    const { useUI } = await vi.importActual('./useUI.js')
    h.ui = useUI
    try {
      await app.getState().boot()
      expect(app.getState().S.active.id).toBe('target-workout')
      expect(useUI.getState().work).toBeNull()
      expect(localStorage.getItem('gym_work')).toBeNull()
    } finally { useUI.getState().stopWork() }
  })

  it('finishes a cross-server handoff without restashing a different account under the new server', async () => {
    pairedPhone()
    const original = serverWith(SERVER_STATE)
    const app = await freshStore()
    await app.getState().boot()
    app.getState().update(s => { s.workouts.push(workout('only-on-first', '2026-09-11')) }, false)
    const next = BASE + '/next-instance'
    const nextUser = { id: 'another', name: 'Another' }
    const target = serverWith({ ...SERVER_STATE, workouts: [workout('second-server', '2026-09-12')] })
    h.server = (path, method, init) => {
      if (!path.startsWith('/next-instance/')) return original.handle(path, method, init)
      const actual = path.slice('/next-instance'.length)
      if (actual === '/api/pair/redeem') return json(200, { token: 'TOKEN-NEW', user: nextUser })
      if (actual === '/api/me') return json(200, { user: nextUser })
      return target.handle(actual, method, init)
    }
    h.refuse.add('opengym-state.json')
    await expect(app.getState().connectToServer(next, 'ABCD2345')).rejects.toThrow('Could not save')
    expect(readFile('opengym-remote.json')).toMatchObject({ base: next, replacesProfile: true })
    h.refuse.clear()

    const restarted = await freshStore()
    await restarted.getState().boot()
    expect(restarted.getState().user).toEqual(nextUser)
    expect(ids(restarted.getState().S.workouts)).toEqual(['second-server'])
    expect(ids((await restarted.getState().keptState(BASE, USER.id)).workouts)).toContain('only-on-first')
    expect(await restarted.getState().keptState(next, USER.id)).toBeNull()
    expect(target.puts).toEqual([])
  })

  it('asks for a fresh pairing code when saving rejects after redemption', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const app = await freshStore()
    await app.getState().boot()
    const previous = readFile('opengym-remote.json')
    const getItem = localStorage.getItem.bind(localStorage)
    const storage = vi.spyOn(localStorage, 'getItem').mockImplementation(key => {
      if (key === 'gym_owner') throw new Error('WebView storage unavailable')
      return getItem(key)
    })
    try {
      await expect(app.getState().connectToServer(BASE, 'ABCD2345')).rejects.toThrow('Could not save. Make a new code.')
    } finally { storage.mockRestore() }
    expect(serverCalls().filter(x => x.url.endsWith('/api/pair/redeem'))).toHaveLength(1)
    expect(readFile('opengym-remote.json')).toEqual(previous)
  })

  it.each([true, false])('allows a WebView-only stash only without a native entry masking it (entry present: %s)', async present => {
    pairedPhone()
    h.server = refusing
    const app = await freshStore()
    await app.getState().boot()
    const remote = readFile('opengym-remote.json')
    const key = BASE + '|' + USER.id
    const older = { server: BASE, uid: USER.id, state: { workouts: [workout('older', '2026-09-10')] } }
    if (present) h.files.set('DATA/opengym-stash.json', JSON.stringify({ [key]: older }))
    app.getState().update(s => { s.workouts.push(workout('owed', '2026-09-11')) })
    const srv = serverWith(SERVER_STATE)
    const other = { id: 'other-pairing-account', name: 'Other' }
    h.server = (path, method, init) => path === '/api/pair/redeem' ? json(200, { token: 'OTHER-TOKEN', user: other }) : srv.handle(path, method, init)
    h.refuse.add('opengym-stash.json')

    if (present) {
      await expect(app.getState().connectToServer(BASE, 'ABCD2345', async () => false)).rejects.toThrow('Could not save')
      expect(readFile('opengym-remote.json')).toEqual(remote)
      expect(readFile('opengym-stash.json')).toEqual({ [key]: older })
      expect(app.getState().user).toEqual(USER)
      expect(ids(app.getState().S.workouts)).toContain('owed')
      h.refuse.clear()
    }

    await app.getState().connectToServer(BASE, 'EFGH6789', async () => false)
    expect(readFile('opengym-remote.json').user).toEqual(other)
    expect(ids((await app.getState().keptState(BASE, USER.id)).workouts)).toContain('owed')
  })

  it('replaces a deleted account’s tombstone before publishing a different pairing', async () => {
    pairedPhone()
    const remote = readFile('opengym-remote.json')
    const key = BASE + '|' + USER.id
    h.files.set('DATA/opengym-stash.json', JSON.stringify({ [key]: null }))
    h.server = refusing
    const app = await freshStore()
    await app.getState().boot()
    app.getState().update(s => { s.workouts.push(workout('owed-by-restored-account', '2026-09-11')) })

    const srv = serverWith(SERVER_STATE)
    const other = { id: 'other-pairing-account', name: 'Other' }
    h.server = (path, method, init) => path === '/api/pair/redeem' ? json(200, { token: 'OTHER-TOKEN', user: other }) : srv.handle(path, method, init)
    h.refuse.add('opengym-stash.json')
    await expect(app.getState().connectToServer(BASE, 'ABCD2345', async () => false)).rejects.toThrow('Could not save')
    expect(readFile('opengym-remote.json')).toEqual(remote)
    expect(readFile('opengym-stash.json')).toEqual({ [key]: null })
    expect(app.getState().user).toEqual(USER)
    expect(ids(app.getState().S.workouts)).toContain('owed-by-restored-account')
    expect(app.getState().mobileDisconnectPending).toBe(false)

    h.refuse.clear()
    await app.getState().connectToServer(BASE, 'EFGH6789', async () => false)
    expect(readFile('opengym-remote.json').user).toEqual(other)
    expect(ids((await app.getState().keptState(BASE, USER.id)).workouts)).toContain('owed-by-restored-account')
    expect(ids(app.getState().S.workouts)).toEqual(['w1'])
  })

  it('keeps the first account\'s changes aside under its own server, and gives them back when it pairs again', async () => {
    pairedPhone()
    h.server = refusing
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-15')) })
    await useStore.getState().pushState()

    const srv = serverWith(SERVER_STATE)
    const OTHER = 'https://other.example.com'
    const bea = { id: 'u2', name: 'bea' }
    h.server = (path, method, init) => (path === '/api/pair/redeem' ? json(200, { token: 'T2', user: bea }) : srv.handle(path, method, init))
    const prevFetch = globalThis.fetch
    globalThis.fetch = window.fetch = vi.fn(async (url, init = {}) => {
      h.calls.push({ url: String(url), method: (init.method || 'GET').toUpperCase(), auth: init.headers?.Authorization || null })
      return String(url).startsWith(OTHER) ? h.server(String(url).slice(OTHER.length), (init.method || 'GET').toUpperCase(), init) : prevFetch(url, init)
    })
    await useStore.getState().connectToServer('other.example.com', 'ABCD2345', vi.fn(async () => false))

    expect(ids(useStore.getState().S.workouts)).toEqual(['w1'])          // bea's copy is her server's
    expect(ids(srv.doc.workouts)).toEqual(['w1'])                        // and nothing of andi's went there
    const stash = readFile('opengym-stash.json')
    expect(Object.keys(stash)).toEqual([BASE + '|u1'])                   // keyed by andi's server, not bea's
    expect(ids(stash[BASE + '|u1'].state.workouts)).toEqual(['w1', 'w2'])
    expect(stash[BASE + '|u1'].name).toBe('andi')

    installFetch()
    const home = serverWith(SERVER_STATE)
    await useStore.getState().connectToServer('gym.example.com', 'ABCD2345', vi.fn(async () => false))
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'w2'])
    expect(ids(home.doc.workouts)).toEqual(['w1', 'w2'])
    expect(readFile('opengym-stash.json')).toEqual({})
  })
})

describe('remote-mode boot and the durable file mirror', () => {
  it('with localStorage gone, a change only the mirror holds is merged with the server copy and pushed', async () => {
    const mirror = { ...clone(SERVER_STATE), _ts: 5000, workouts: [workout('w1', '2026-09-10'), workout('w2', '2026-09-20')] }
    delete mirror._rev
    pairedPhone({ localStorage: false, mirror })
    const srv = serverWith({ ...SERVER_STATE, workouts: [...SERVER_STATE.workouts, workout('w-web', '2026-09-19')], _rev: 6 })
    const useStore = await freshStore()
    await useStore.getState().boot()
    await sleep(900)

    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'w-web', 'w2'])
    expect(ids(srv.doc.workouts)).toEqual(['w1', 'w-web', 'w2'])
    expect(srv.puts.at(-1).baseRev).toBe(6)
    expect(ids(readFile('opengym-state.json').workouts)).toEqual(['w1', 'w-web', 'w2'])
  })

  it('an ordinary start, mirror and storage in step, pulls as before and pushes nothing', async () => {
    pairedPhone()
    const srv = serverWith(SERVER_STATE)
    const useStore = await freshStore()
    await useStore.getState().boot()
    expect(srv.puts).toHaveLength(0)
    expect(useStore.getState().sync).toMatchObject({ status: 'ok', pending: false })
  })

  it('with storage behind the mirror (a save it refused), the mirror\'s change is merged with the server copy, not pushed over it', async () => {
    const mirror = { ...clone(SERVER_STATE), _ts: 5000, workouts: [workout('w1', '2026-09-10'), workout('w2', '2026-09-20')] }
    delete mirror._rev
    pairedPhone({ mirror })
    const srv = serverWith({ ...SERVER_STATE, workouts: [...SERVER_STATE.workouts, workout('w-web', '2026-09-19')], _rev: 6 })
    const useStore = await freshStore()
    await useStore.getState().boot()

    expect(ids(srv.doc.workouts)).toEqual(['w1', 'w-web', 'w2'])
    expect(srv.puts.at(-1).baseRev).toBe(6)
  })
})

/* The mirror is only ever the copy of the account the phone is paired with, as it last stood.
   Whatever replaces the copy wholesale — another account paired, the server's copy adopted —
   used to reach the file only 800 ms later, and an adopted copy keeps the server's older `_ts`:
   a start in between found the file "newer", took the copy it held, and pushed it over the
   server's with a baseRev that matched. Here the app is killed straight after each of those, or
   the file cannot be written at all, and the next cold start puts nothing back. */
describe('the file mirror never brings back a copy that is not this account\'s latest', () => {
  const BEA = { id: 'u2', name: 'bea' }
  // Bea's account on the same server: her own document, and the pairing code that is hers.
  const beaServer = () => {
    const srv = serverWith({ _ts: 500, _rev: 3, unit: 'kg', workouts: [workout('b1', '2026-09-01')], routines: [], bodyweight: [] })
    h.server = (path, method, init) => (path === '/api/me' || path === '/api/pair/redeem' ? json(200, { token: 'T2', user: BEA }) : srv.handle(path, method, init))
    return srv
  }
  // Andi logs a workout on the paired phone; it reaches his server and the file.
  const andiLogged = async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const useStore = await freshStore()
    await useStore.getState().boot()
    useStore.getState().update(s => { s.workouts.push(workout('a-secret', '2026-09-21')) })
    await useStore.getState().pushState()
    await sleep(900)
    expect(ids(readFile('opengym-state.json').workouts)).toEqual(['w1', 'a-secret'])
    return useStore
  }

  it('another account paired, then the app killed at once: the next start keeps her copy, and nothing of his reaches her account', async () => {
    let useStore = await andiLogged()
    const bea = beaServer()
    await useStore.getState().connectToServer('gym.example.com', 'ABCD2345', vi.fn(async () => false))
    expect(ids(useStore.getState().S.workouts)).toEqual(['b1'])

    useStore = await freshStore()
    await useStore.getState().boot()
    expect(ids(useStore.getState().S.workouts)).toEqual(['b1'])
    expect(ids(bea.doc.workouts)).toEqual(['b1'])
    expect(bea.puts).toHaveLength(0)
  })

  it('another account paired while the file cannot be written: his copy left in it is never taken for hers', async () => {
    let useStore = await andiLogged()
    const bea = beaServer()
    h.refuse.add('opengym-state.json')
    await useStore.getState().connectToServer('gym.example.com', 'ABCD2345', vi.fn(async () => false))
    await sleep(900)
    expect(ids(readFile('opengym-state.json').workouts)).toEqual(['w1', 'a-secret'])

    useStore = await freshStore()
    await useStore.getState().boot()
    expect(ids(useStore.getState().S.workouts)).toEqual(['b1'])
    expect(ids(bea.doc.workouts)).toEqual(['b1'])
    expect(bea.puts).toHaveLength(0)
  })

  it('a phone that kept its own workouts out of the account does not push them in on the next start', async () => {
    h.files.clear()
    localStorage.clear()
    const local = { ...clone(DEF), _ts: Date.now(), workouts: [workout('mine', '2026-09-20')] }
    localStorage.setItem('gym_state_v1', JSON.stringify(local))
    h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'local' }))
    h.files.set('DATA/opengym-state.json', JSON.stringify(local))
    let useStore = await freshStore()
    await useStore.getState().boot()
    const srv = serverWith(SERVER_STATE)
    const ask = vi.fn(async () => false)
    await useStore.getState().connectToServer('gym.example.com', 'ABCD2345', ask)
    expect(ask).toHaveBeenCalled()
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1'])

    useStore = await freshStore()
    await useStore.getState().boot()
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1'])
    expect(ids(srv.doc.workouts)).toEqual(['w1'])
    expect(srv.puts).toHaveLength(0)
  })

  it('holds adoption and keeps the device workouts when the native stash cannot be read', async () => {
    h.files.clear()
    localStorage.clear()
    const local = { ...clone(DEF), _ts: Date.now(), workouts: [workout('device-only', '2026-09-20')] }
    localStorage.setItem('gym_state_v1', JSON.stringify(local))
    h.files.set('DATA/opengym-remote.json', JSON.stringify({ mode: 'local' }))
    const app = await freshStore()
    await app.getState().boot()
    const srv = serverWith(SERVER_STATE)
    const ask = vi.fn(async () => false)
    h.refuseRead.add('opengym-stash.json')
    await expect(app.getState().connectToServer(BASE, 'ABCD2345', ask)).rejects.toThrow('Could not save')
    expect(app.getState().sync.held).toBe(true)
    expect(ids(app.getState().S.workouts)).toEqual(['device-only'])
    expect(srv.puts).toEqual([])

    h.refuseRead.clear()
    await expect(app.getState().resumeAdoption(ask)).resolves.toMatchObject({ adopted: true, added: false })
    expect(app.getState().sync.held).toBe(false)
    expect(ids(app.getState().S.workouts)).toEqual(['w1'])
    const kept = Object.values(readFile('opengym-stash.json'))
    expect(ids(kept[0].state.workouts)).toEqual(['device-only'])
  })

  // The phone's clock runs ahead: its copy says 3000, while the newer revision the server holds
  // was written by a device whose clock says 2000. The pull adopts that revision as it is.
  const clockAhead = () => {
    const mine = { ...clone(DEF), ...clone(SERVER_STATE), _ts: 3000 }
    delete mine._rev
    pairedPhone({ mirror: mine })
    localStorage.setItem('gym_state_v1', JSON.stringify(mine))
    localStorage.setItem('gym_sync', JSON.stringify({ rev: 5, ts: 3000 }))
    return serverWith({ ...SERVER_STATE, _ts: 2000, _rev: 6, workouts: [...SERVER_STATE.workouts, workout('w-other', '2026-09-19')] })
  }

  it('a copy adopted from the server with an older clock stays adopted after a kill straight after', async () => {
    const srv = clockAhead()
    let useStore = await freshStore()
    await useStore.getState().boot()
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'w-other'])

    useStore = await freshStore()
    await useStore.getState().boot()
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'w-other'])
    expect(ids(srv.doc.workouts)).toEqual(['w1', 'w-other'])
    expect(srv.puts).toHaveLength(0)
  })

  it('with the file not writable at all, the copy before the adopt is merged at most — never pushed over the other device\'s work', async () => {
    const srv = clockAhead()
    h.refuse.add('opengym-state.json')
    h.refuse.add('opengym-state-owner.json')
    let useStore = await freshStore()
    await useStore.getState().boot()

    useStore = await freshStore()
    await useStore.getState().boot()
    expect(ids(srv.doc.workouts)).toEqual(['w1', 'w-other'])
    expect(ids(useStore.getState().S.workouts)).toEqual(['w1', 'w-other'])
  })
})

describe('a token the server renews', () => {
  it('is saved to the pairing file at boot and carried by every request after it', async () => {
    pairedPhone()
    const srv = serverWith(SERVER_STATE)
    h.server = (path, method, init) => (path === '/api/me' ? json(200, { user: USER, token: 'TOKEN-RENEWED' }) : srv.handle(path, method, init))
    const useStore = await freshStore()
    await useStore.getState().boot()

    expect(readFile('opengym-remote.json')).toEqual({ mode: 'remote', base: BASE, token: 'TOKEN-RENEWED', user: USER })
    h.calls = []
    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-15')) })
    await useStore.getState().pushState()
    expect(serverCalls()).toEqual([expect.objectContaining({ method: 'PUT', auth: 'Bearer TOKEN-RENEWED' })])
  })

  it('an answer without one leaves the pairing as it was', async () => {
    pairedPhone()
    serverWith(SERVER_STATE)
    const useStore = await freshStore()
    await useStore.getState().boot()
    expect(readFile('opengym-remote.json')).toMatchObject({ token: 'TOKEN-OLD' })
    expect(serverCalls().every(c => c.auth === 'Bearer TOKEN-OLD')).toBe(true)
  })
})

describe('a request that never answers', () => {
  it('gives up after its timeout: the change stays owed, the phone says it is offline, and the next push goes out', async () => {
    pairedPhone()
    const srv = serverWith(SERVER_STATE)
    const useStore = await freshStore()
    await useStore.getState().boot()
    h.server = () => new Promise(() => {})   // a black-holed connection: no answer, no error
    useStore.getState().update(s => { s.workouts.push(workout('w2', '2026-09-15')) }, false)
    const push = useStore.getState().pushState()
    await sleep(61000)
    await push
    expect(useStore.getState().sync).toMatchObject({ status: 'offline', pending: true, lastError: { status: 0, code: 'timeout' } })
    expect(localStorage.getItem('gym_dirty')).toBe('1')

    h.server = srv.handle
    await useStore.getState().pushState()
    expect(ids(srv.doc.workouts)).toEqual(['w1', 'w2'])
    expect(useStore.getState().sync.status).toBe('ok')
  })
})

describe('the first-start permission steps (views/PermissionSteps.jsx)', () => {
  const firstLaunch = async () => {
    h.files.clear(); localStorage.clear()
    const useStore = await freshStore()
    await useStore.getState().boot()
    expect(useStore.getState().needsMobileOnboarding).toBe(true)
    expect(useStore.getState().permSteps).toBe(false)
    return useStore
  }

  it('are due once "Use on this device" is picked', async () => {
    const useStore = await firstLaunch()
    await useStore.getState().chooseLocalMode()
    expect(useStore.getState().needsMobileOnboarding).toBe(false)
    expect(useStore.getState().permSteps).toBe(true)
    useStore.getState().finishPermSteps()
    expect(useStore.getState().permSteps).toBe(false)
  })

  it('are due once pairing from the first-launch screen has finished', async () => {
    const useStore = await firstLaunch()
    serverWith(SERVER_STATE)
    await useStore.getState().connectToServer('gym.example.com', 'ABCD2345', vi.fn(async () => false))
    expect(useStore.getState().needsMobileOnboarding).toBe(false)
    expect(useStore.getState().permSteps).toBe(true)
  })
})
