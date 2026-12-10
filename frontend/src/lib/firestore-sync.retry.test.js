// @vitest-environment happy-dom
// Sync robustness of the Firestore transport: (1) a failed push is owed and
// retried when the window comes back online (plus one backoff retry), a failed
// initial load leaves the wake triggers armed so attach re-runs, and a snapshot
// error is logged and marked for a wake re-check; (2) fbSignOut flushes a push
// still inside its debounce window BEFORE the sign-out itself, while the
// client is still authenticated (the fake Firestore refuses unauthenticated
// writes, as the real rules do); (3) the cached
// passkey username is scoped to the uid, never served to another account;
// (4) a push larger than one Firestore batch lands in chunks. Everything runs
// against an in-memory fake Firestore: no Firebase SDK, no network.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  docs: new Map(), authCb: null, commits: 0, batchSizes: [],
  failCommits: 0, // next N batch commits throw
  failReads: false, // getDoc/getDocs throw (initial load cannot complete)
  getDocCalls: 0,
  snapErrs: [], // the error callbacks handed to onSnapshot, per registration
  snapCbs: [], // the snapshot callbacks handed to onSnapshot, per registration
  authedUid: null, // the uid the fake Firestore currently treats as signed in
  authObj: { currentUser: null },
  hangCommits: false, // batch commits never resolve (offline, awaiting backend ack)
  commitGate: null, // when set, commits wait for this promise
  commitGateOnce: null, // when set, only the next commit waits for this promise
  readGate: null, // when set, reads wait for this promise
}))

vi.mock('firebase/app', () => ({ initializeApp: () => ({}) }))
vi.mock('firebase/auth', () => ({
  getAuth: () => h.authObj,
  setPersistence: async () => {},
  browserLocalPersistence: {},
  onAuthStateChanged: (auth, cb) => { h.authCb = cb; return () => {} },
  getRedirectResult: async () => null,
  // Firebase clears the auth before it fires the listener: from this line on
  // the fake Firestore refuses writes, exactly as the real rules do.
  signOut: async () => { h.authedUid = null; if (h.authCb) h.authCb(null) },
}))
vi.mock('firebase/firestore', () => {
  const clone = v => (v === undefined ? v : JSON.parse(JSON.stringify(v)))
  const ref = path => ({ path })
  return {
    initializeFirestore: () => ({}),
    getFirestore: () => ({}),
    persistentLocalCache: () => ({}),
    persistentMultipleTabManager: () => ({}),
    doc: (a, ...seg) => ref([a?.path, ...seg].filter(x => x != null && x !== '').join('/')),
    collection: (db, ...seg) => ref(seg.join('/')),
    serverTimestamp: () => 424242,
    getDoc: async r => {
      h.getDocCalls++
      if (h.readGate) await h.readGate
      if (h.failReads) throw new Error('read failed')
      return { exists: () => h.docs.has(r.path), data: () => clone(h.docs.get(r.path)) }
    },
    getDocs: async c => {
      if (h.readGate) await h.readGate
      if (h.failReads) throw new Error('read failed')
      return {
        forEach(cb) {
          for (const [p, v] of h.docs) {
            if (!p.startsWith(c.path + '/')) continue
            const id = p.slice(c.path.length + 1)
            if (id.includes('/')) continue
            cb({ id, data: () => clone(v) })
          }
        },
      }
    },
    writeBatch: () => {
      const ops = []
      return {
        set: (r, v) => ops.push(['set', r.path, clone(v)]),
        delete: r => ops.push(['del', r.path]),
        commit: async () => {
          if (h.hangCommits) return new Promise(() => {})
          if (h.commitGateOnce) { const g = h.commitGateOnce; h.commitGateOnce = null; await g }
          if (h.commitGate) await h.commitGate
          if (!h.authedUid) throw new Error('permission-denied')
          // The real rules are own-tree only: a batch touching another
          // account's docs is refused whole, whoever is signed in now.
          for (const [, p] of ops) {
            if (p !== `users/${h.authedUid}` && !p.startsWith(`users/${h.authedUid}/`)) {
              throw new Error('permission-denied')
            }
          }
          if (h.failCommits > 0) { h.failCommits--; throw new Error('commit failed') }
          if (ops.length > 500) throw new Error('batch over 500 operations')
          h.commits++
          h.batchSizes.push(ops.length)
          for (const [op, p, v] of ops) { if (op === 'set') h.docs.set(p, v); else h.docs.delete(p) }
        },
      }
    },
    onSnapshot: (r, cb, err) => { h.snapCbs.push(cb); h.snapErrs.push(err); return () => {} },
  }
})
vi.mock('./firebase-config.js', () => ({ firebaseConfig: { apiKey: 'x' }, firebaseEnabled: true }))

const tick = (ms = 20) => new Promise(r => setTimeout(r, ms))
const flush = async (n = 12) => { for (let i = 0; i < n; i++) await tick(5) }
// Poll for a condition instead of sleeping a fixed span: fixed sleeps starve
// under a loaded full-suite run, a condition is met as soon as it is true.
const waitFor = async (fn, ms = 15000) => {
  const t0 = Date.now()
  while (!fn()) { if (Date.now() - t0 > ms) throw new Error('waitFor timed out'); await tick(25) }
}

const baseS = (over = {}) => ({
  unit: 'kg', week: {}, dayPlan: {}, exWeights: {}, workouts: [], routines: [],
  customEx: [], bodyweight: [], measurements: [], active: null, ...over,
})

function fakeStore(S) {
  const listeners = new Set()
  const notify = () => { for (const fn of [...listeners]) fn() }
  const state = {
    S,
    tourSandbox: false,
    replaceState(next) { state.S = next; notify() },
  }
  return {
    getState: () => state,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    setS(next) { state.S = next; notify() },
    setTour(on, nextS) { state.tourSandbox = on; if (nextS) state.S = nextS; notify() },
    state,
  }
}

let store, mod
async function signIn(S, uid = 'u1') {
  vi.resetModules()
  h.docs = new Map(h.docs)
  mod = await import('./firestore-sync.js')
  store = fakeStore(S)
  mod.startFirestoreSync(store, { freshProfile: () => baseS({ freshProfile: true }) })
  await flush()
  await attachAs(uid)
  return store
}

// A later sign-in on the same module/store (account switch, or back again).
async function attachAs(uid) {
  h.authObj.currentUser = { uid, getIdToken: async () => 'tok', reload: async () => {} }
  h.authCb({ uid, email: '', displayName: '', providerData: [] })
  h.authedUid = uid
  await flush(30)
}

beforeEach(() => {
  localStorage.clear()
  h.docs = new Map(); h.commits = 0; h.batchSizes = []; h.authCb = null
  h.failCommits = 0; h.failReads = false; h.getDocCalls = 0; h.snapErrs = []; h.snapCbs = []
  h.authedUid = null; h.authObj.currentUser = null
  h.hangCommits = false; h.commitGate = null; h.commitGateOnce = null; h.readGate = null
})
afterEach(() => { localStorage.clear(); vi.restoreAllMocks() })

describe('firestore-sync retry triggers', { timeout: 60000 }, () => {
  it('a failed debounced push is owed and lands when the window comes back online', async () => {
    await signIn(baseS())
    h.failCommits = 1 // the debounced push's commit throws
    store.setS(baseS({ routines: [{ id: 'r-fail', name: 'Retry Day' }] }))
    // Wait until the ~800 ms debounce has fired and the failing commit was attempted:
    // the push failed, the edit is owed, sync would once have died here.
    await waitFor(() => h.failCommits === 0, 20000)
    expect(h.docs.has('users/u1/routines/r-fail')).toBe(false)
    window.dispatchEvent(new Event('online'))
    await waitFor(() => h.docs.has('users/u1/routines/r-fail'), 20000)
    expect(h.docs.get('users/u1/routines/r-fail')).toMatchObject({ name: 'Retry Day' })
  }, 60000) // first test in the file carries the cold module import on a loaded machine

  it('an initial-load failure is re-run on online: attach completes and a later edit pushes', async () => {
    h.failReads = true
    await signIn(baseS({ routines: [{ id: 'r-revive', name: 'Back Again' }] }))
    // The load threw before listeners/subscription were installed: nothing uploaded.
    expect(h.docs.has('users/u1')).toBe(false)
    h.failReads = false
    window.dispatchEvent(new Event('online'))
    await flush(40)
    expect(h.docs.get('users/u1/routines/r-revive')).toMatchObject({ name: 'Back Again' })
    // The re-run attach installed the store subscription: a later edit pushes normally.
    store.setS(baseS({ routines: [{ id: 'r-revive', name: 'Back Again' }, { id: 'r-after', name: 'After' }] }))
    await tick(1000)
    expect(h.docs.get('users/u1/routines/r-after')).toMatchObject({ name: 'After' })
  }, 20000)

  it('a snapshot error is logged (not silent) and the next online event re-checks by re-attaching', async () => {
    await signIn(baseS())
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errCb = h.snapErrs.at(-1)
    expect(typeof errCb).toBe('function')
    errCb(new Error('listener died'))
    expect(warn.mock.calls.some(c => String(c[0]).includes('snapshot'))).toBe(true)
    warn.mockRestore()
    h.getDocCalls = 0
    window.dispatchEvent(new Event('online'))
    await flush(40)
    expect(h.getDocCalls).toBeGreaterThan(0) // a fresh attach re-read the account
  }, 20000)
})

describe('firestore-sync sign-out flush', { timeout: 30000 }, () => {
  it('fbSignOut flushes a push still inside its debounce window, before signing out', async () => {
    await signIn(baseS())
    store.setS(baseS({ routines: [{ id: 'r-bye', name: 'Last Seconds' }] }))
    // Sign out NOW, well inside the ~800 ms debounce. The flush has to land
    // while the client is still authenticated: the fake refuses writes once
    // signOut clears the auth (as the real rules do), so a flush riding the
    // auth-state callback in detach would be rejected with permission-denied.
    await mod.fbSignOut()
    await flush(20)
    expect(h.docs.get('users/u1/routines/r-bye')).toMatchObject({ name: 'Last Seconds' })
    // The cleared debounce does not fire a second, resurrecting push afterwards.
    const commitsAfterFlush = h.commits
    await tick(1000)
    expect(h.commits).toBe(commitsAfterFlush)
  }, 20000)
})

describe('firestore-sync username cache scoping', { timeout: 30000 }, () => {
  it('a name cached for uid A is not applied to uid B; uid A still gets its name', async () => {
    // The scoped key the module writes (gym_fb_username:<uid>), plus the legacy
    // device-global key a pre-fix build may have left behind: neither may leak to B.
    localStorage.setItem('gym_fb_username:uA', 'AliceA')
    localStorage.setItem('gym_fb_username', 'AliceA')
    await signIn(baseS(), 'uB')
    expect(mod.currentFbUser()?.uid).toBe('uB')
    expect(mod.currentFbUser()?.username).toBe('')
    h.authCb({ uid: 'uA', email: '', displayName: '', providerData: [] })
    h.authedUid = 'uA'
    await flush(30)
    expect(mod.currentFbUser()?.uid).toBe('uA')
    expect(mod.currentFbUser()?.username).toBe('AliceA')
  }, 20000)
})

describe('firestore-sync chunked pushes', { timeout: 30000 }, () => {
  it('a first sync of 600 workouts lands in batches under the 500-operation limit', async () => {
    const workouts = Array.from({ length: 600 }, (_, i) => ({ id: `w${i}`, d: '2026-10-20', start: 1000 + i, entries: [] }))
    await signIn(baseS({ workouts }))
    await waitFor(() => [...h.docs.keys()].filter(p => p.startsWith('users/u1/workouts/')).length === 600, 20000)
    const landed = [...h.docs.keys()].filter(p => p.startsWith('users/u1/workouts/')).length
    expect(landed).toBe(600)
    expect(h.batchSizes.length).toBeGreaterThan(1)
    expect(Math.max(...h.batchSizes)).toBeLessThanOrEqual(500)
  }, 20000)
})


describe('firestore-sync sign-out flush bound', { timeout: 30000 }, () => {
  it('fbSignOut finishes even when the flush commit never acknowledges (offline)', async () => {
    await signIn(baseS())
    store.setS(baseS({ routines: [{ id: 'r-off', name: 'Offline Edit' }] }))
    h.hangCommits = true // commit waits for a backend ack that never comes
    await mod.fbSignOut(50) // bounded: resolves instead of hanging on the flush
    expect(h.authedUid).toBe(null)
    // The pending edit is preserved in the local profile, still its owner's.
    expect(store.state.S.routines.map(r => r.id)).toContain('r-off')
    expect(localStorage.getItem('gym_fb_owner')).toBe('u1')
  }, 20000)
})

describe('firestore-sync account isolation', { timeout: 60000 }, () => {
  it('a previous account profile is never uploaded into or merged into the next account', async () => {
    await signIn(baseS({ routines: [{ id: 'r-a', name: 'A Day' }] }), 'uA')
    expect(h.docs.has('users/uA/routines/r-a')).toBe(true)
    await mod.fbSignOut()
    await flush(20)
    await attachAs('uB') // B has an empty cloud account
    // Nothing of A's reached B's tree, and B starts from a fresh profile.
    expect([...h.docs.keys()].filter(k => k.startsWith('users/uB/routines/'))).toEqual([])
    expect(store.state.S.routines).toEqual([])
    expect(store.state.S.freshProfile).toBe(true)
    // A returns: their profile is back, cloud and local agree.
    await mod.fbSignOut()
    await flush(20)
    await attachAs('uA')
    expect(store.state.S.routines.map(r => r.id)).toContain('r-a')
    expect(h.docs.has('users/uA/routines/r-a')).toBe(true)
  }, 30000)

  it('an unsynced edit is stashed for its owner across a direct account switch', async () => {
    await signIn(baseS(), 'uA')
    store.setS(baseS({ routines: [{ id: 'r-unsynced', name: 'Not Yet Up' }] }))
    await attachAs('uB') // switch inside the debounce window, no sign-out
    await waitFor(() => localStorage.getItem('gym_fb_owner') === 'uB', 20000)
    await flush(20)
    expect([...h.docs.keys()].filter(k => k === 'users/uB' || k.startsWith('users/uB/'))).toEqual(['users/uB'])
    expect(store.state.S.routines).toEqual([])
    await attachAs('uA')
    await waitFor(() => localStorage.getItem('gym_fb_owner') === 'uA', 20000)
    await flush(20)
    expect(store.state.S.routines.map(r => r.id)).toContain('r-unsynced')
    await waitFor(() => h.docs.has('users/uA/routines/r-unsynced'), 20000)
  }, 40000)

  it('a guest copy with no owner is adopted by the first account, then owned', async () => {
    await signIn(baseS({ routines: [{ id: 'r-guest', name: 'Guest Day' }] }), 'uFirst')
    expect(h.docs.has('users/uFirst/routines/r-guest')).toBe(true)
    expect(localStorage.getItem('gym_fb_owner')).toBe('uFirst')
  }, 20000)
})

describe('firestore-sync tour sandbox', { timeout: 60000 }, () => {
  it('sample data never uploads, hydration pauses, and leaving the tour resumes both', async () => {
    await signIn(baseS({ routines: [{ id: 'r-real', name: 'Real Day' }] }))
    const real = store.state.S
    store.setTour(true, baseS({ routines: [{ id: 'r-sample', name: 'Sample Day' }] }))
    await tick(1200) // well past the push debounce
    expect(h.docs.has('users/u1/routines/r-sample')).toBe(false)
    // A remote change lands during the tour: no hydration into the sandbox copy.
    h.docs.set('users/u1/routines/r-remote', { id: 'r-remote', name: 'From Phone' })
    for (const cb of [...h.snapCbs]) await cb()
    await flush(20)
    expect(store.state.S.routines.map(r => r.id)).toEqual(['r-sample'])
    // Leaving the tour: the real profile returns and the remote change hydrates.
    store.setTour(false, real)
    await waitFor(() => store.state.S.routines.some(r => r.id === 'r-remote'), 20000)
    expect(store.state.S.routines.map(r => r.id)).toContain('r-real')
    expect(h.docs.has('users/u1/routines/r-sample')).toBe(false)
  }, 40000)
})

describe('firestore-sync push serialization', { timeout: 60000 }, () => {
  it('an edit during a multi-chunk push is not reverted by the older push', async () => {
    const workouts = Array.from({ length: 600 }, (_, i) => ({ id: `w${i}`, d: '2026-10-20', start: 1000 + i, entries: [] }))
    let release
    h.commitGate = new Promise(r => { release = r })
    const signingIn = signIn(baseS({ workouts }))
    await flush(30) // initial push is parked inside its first chunk commit
    const edited = baseS({ workouts: workouts.map(w => (w.id === 'w0' ? { ...w, note: 'newer' } : w)) })
    store.setS(edited)
    await tick(1200) // the debounced second push queues behind the first
    release()
    h.commitGate = null
    await signingIn
    await waitFor(() => h.docs.get('users/u1/workouts/w0')?.note === 'newer', 20000)
    expect([...h.docs.keys()].filter(p => p.startsWith('users/u1/workouts/')).length).toBe(600)
  }, 40000)
})

describe('firestore-sync stale initial load', { timeout: 60000 }, () => {
  it('signing out while readAll is pending does not hydrate the stale profile', async () => {
    h.docs.set('users/uA', { unit: 'kg' })
    h.docs.set('users/uA/routines/r-cloud', { id: 'r-cloud', name: 'Cloud Day' })
    let release
    h.readGate = new Promise(r => { release = r })
    vi.resetModules()
    mod = await import('./firestore-sync.js')
    store = fakeStore(baseS())
    mod.startFirestoreSync(store, { freshProfile: () => baseS({ freshProfile: true }) })
    await flush()
    h.authObj.currentUser = { uid: 'uA', getIdToken: async () => 'tok', reload: async () => {} }
    h.authCb({ uid: 'uA', email: '', displayName: '', providerData: [] })
    h.authedUid = 'uA'
    await flush(10) // attach is parked inside readAll
    h.authCb(null) // sign out before the read lands
    h.authedUid = null
    release()
    h.readGate = null
    await flush(30)
    expect(store.state.S.routines).toEqual([]) // A's cloud profile never entered the store
    // And the next account starts clean, with none of A's data.
    await attachAs('uB')
    expect([...h.docs.keys()].filter(k => k.startsWith('users/uB/routines/'))).toEqual([])
    expect(store.state.S.routines).toEqual([])
  }, 30000)
})

describe('fbUnlinkGoogle goes through the server', { timeout: 30000 }, () => {
  it('posts to the unlink-google endpoint with the ID token, never unlinks client-side', async () => {
    await signIn(baseS())
    const calls = []
    const realFetch = globalThis.fetch
    globalThis.fetch = async (path, opts) => {
      calls.push([path, opts])
      return { ok: true, json: async () => ({ ok: true }) }
    }
    try {
      await mod.fbUnlinkGoogle()
    } finally { globalThis.fetch = realFetch }
    expect(calls).toHaveLength(1)
    expect(calls[0][0]).toBe('/api/passkey/unlink-google')
    expect(calls[0][1].headers.Authorization).toBe('Bearer tok')
  }, 20000)
})

describe('firestore-sync detach flush', { timeout: 60000 }, () => {
  it('a pending edit is preserved for its owner on a direct switch, and uploads when they return', async () => {
    await signIn(baseS(), 'uA')
    store.setS(baseS({ routines: [{ id: 'r-pending', name: 'Pending Edit' }] }))
    // Switch inside the debounce window with no fbSignOut: detach() fires
    // the flush, but own-tree rules refuse it once B is the signed-in
    // account, so it cannot land in A's tree from here. What preserves
    // the edit is the stash isolation took at B's attach; it uploads
    // when A returns. (This test used to assert the flush itself landed,
    // which the fake allowed and production rules do not.)
    await attachAs('uB')
    await flush(30)
    expect(h.docs.has('users/uA/routines/r-pending')).toBe(false)
    expect(JSON.parse(localStorage.getItem('gym_fb_stash:uA')).routines.map(r => r.id)).toEqual(['r-pending'])
    expect([...h.docs.keys()].filter(k => k.startsWith('users/uB/routines/'))).toEqual([])
    await attachAs('uA')
    await waitFor(() => h.docs.has('users/uA/routines/r-pending'), 20000)
    expect(h.docs.get('users/uA/routines/r-pending')).toMatchObject({ name: 'Pending Edit' })
  }, 30000)

  it('a flush queued behind an in-flight push captures its snapshot for the stash, not the next profile', async () => {
    await signIn(baseS(), 'uA')
    let release
    h.commitGate = new Promise(r => { release = r })
    store.setS(baseS({ routines: [{ id: 'r-first', name: 'First' }] }))
    await tick(1000) // debounce fired; that push is parked inside its commit
    store.setS(baseS({ routines: [{ id: 'r-first', name: 'First' }, { id: 'r-second', name: 'Second' }] }))
    const switching = attachAs('uB') // detach flush captures the r-second state, queues behind the parked push
    await flush(10)
    release()
    h.commitGate = null
    await switching
    await flush(30)
    // Neither the parked push nor the flush can land under B's session
    // (own-tree rules); the captured snapshot survives in A's stash,
    // B's tree and store stay clean, and A uploads it on return.
    expect(h.docs.has('users/uA/routines/r-second')).toBe(false)
    expect(JSON.parse(localStorage.getItem('gym_fb_stash:uA')).routines.map(r => r.id)).toEqual(['r-first', 'r-second'])
    expect([...h.docs.keys()].filter(k => k.startsWith('users/uB/routines/'))).toEqual([])
    expect(store.state.S.routines).toEqual([]) // B's fresh profile, untouched by A's flush
    await attachAs('uA')
    await waitFor(() => h.docs.has('users/uA/routines/r-second'), 20000)
  }, 30000)
})

describe('firestore-sync tour races', { timeout: 60000 }, () => {
  it('a remote change whose read finishes after the tour starts hydrates on exit, never into the sandbox', async () => {
    await signIn(baseS({ routines: [{ id: 'r-real', name: 'Real Day' }] }))
    const real = store.state.S
    h.docs.set('users/u1/routines/r-remote', { id: 'r-remote', name: 'From Phone' })
    let release
    h.readGate = new Promise(r => { release = r })
    const pending = [...h.snapCbs].map(cb => cb()) // onSnap reads park inside readAll
    await flush(5)
    store.setTour(true, baseS({ routines: [{ id: 'r-sample', name: 'Sample Day' }] }))
    release()
    h.readGate = null
    await Promise.all(pending)
    await flush(20)
    // The read landed mid-tour: nothing merged into the sandbox copy.
    expect(store.state.S.routines.map(r => r.id)).toEqual(['r-sample'])
    store.setTour(false, real)
    await waitFor(() => store.state.S.routines.some(r => r.id === 'r-remote'), 20000)
    expect(store.state.S.routines.map(r => r.id)).toContain('r-real')
    await tick(1200) // the exit push fires; it must not revert or delete the remote doc
    await flush(20)
    expect(h.docs.has('users/u1/routines/r-remote')).toBe(true)
    expect(h.docs.has('users/u1/routines/r-sample')).toBe(false)
  }, 40000)

  it('superseding an attach parked in the tour wait settles it and wake recovery still works', async () => {
    h.failReads = true
    await signIn(baseS({ routines: [{ id: 'r-real', name: 'Real Day' }] })) // attach fails, wake armed
    h.failReads = false
    store.setTour(true, baseS({ routines: [{ id: 'r-sample', name: 'Sample Day' }] }))
    window.dispatchEvent(new Event('online')) // wake re-attach parks in the tour wait
    await flush(20)
    h.authCb(null) // sign out while parked, with no store change following
    h.authedUid = null
    await flush(20)
    store.setTour(false, baseS({ routines: [{ id: 'r-real', name: 'Real Day' }] }))
    // Fail an attach again: if the parked wake attach never settled, its
    // in-flight flag is stuck and this online event would do nothing.
    h.failReads = true
    await attachAs('u1')
    h.failReads = false
    window.dispatchEvent(new Event('online'))
    await waitFor(() => h.docs.has('users/u1/routines/r-real'), 20000)
  }, 40000)
})

describe('firestore-sync isolation window', { timeout: 60000 }, () => {
  it('the previous profile is swapped out synchronously at attach: window edits belong to the new account', async () => {
    await signIn(baseS({ routines: [{ id: 'r-a', name: 'A Day' }] }), 'uA')
    await mod.fbSignOut()
    await flush(20)
    h.docs.set('users/uB', { unit: 'lb' })
    h.docs.set('users/uB/routines/r-b-cloud', { id: 'r-b-cloud', name: 'B Cloud' })
    let release
    h.readGate = new Promise(r => { release = r })
    h.authObj.currentUser = { uid: 'uB', getIdToken: async () => 'tok', reload: async () => {} }
    h.authCb({ uid: 'uB', email: '', displayName: '', providerData: [] })
    h.authedUid = 'uB'
    await flush(5) // attach is parked inside readAll
    // A's profile is already gone from the store, before the read lands.
    expect(store.state.S.routines).toEqual([])
    store.setS({ ...store.state.S, routines: [{ id: 'r-b-window', name: 'Window Edit' }] })
    release()
    h.readGate = null
    await waitFor(() => h.docs.has('users/uB/routines/r-b-window'), 20000)
    const ids = store.state.S.routines.map(r => r.id)
    expect(ids).toContain('r-b-cloud')
    expect(ids).toContain('r-b-window')
    expect(ids).not.toContain('r-a')
    expect(store.state.S.unit).toBe('lb') // cloud meta wins over the fresh placeholder's defaults
    expect(JSON.parse(localStorage.getItem('gym_fb_stash:uA')).routines.map(r => r.id)).toEqual(['r-a'])
    expect(h.docs.has('users/uA/routines/r-b-window')).toBe(false)
  }, 40000)

  it('a failed initial load never leaves the new account editing the previous profile', async () => {
    await signIn(baseS({ routines: [{ id: 'r-a', name: 'A Day' }] }), 'uA')
    await mod.fbSignOut()
    await flush(20)
    h.failReads = true
    await attachAs('uB') // B's initial load throws
    await flush(20)
    expect(store.state.S.routines).toEqual([]) // B's fresh copy, not A's profile
    store.setS({ ...store.state.S, routines: [{ id: 'r-b-offline', name: 'Offline B' }] })
    h.failReads = false
    window.dispatchEvent(new Event('online')) // wake re-attach completes the load
    await waitFor(() => h.docs.has('users/uB/routines/r-b-offline'), 20000)
    expect(JSON.parse(localStorage.getItem('gym_fb_stash:uA')).routines.map(r => r.id)).toEqual(['r-a'])
    expect(h.docs.has('users/uA/routines/r-b-offline')).toBe(false)
  }, 40000)

  it('an owner-mark write failure cannot cross-contaminate the stashes', async () => {
    await signIn(baseS({ routines: [{ id: 'r-a', name: 'A Day' }] }), 'uA')
    await mod.fbSignOut()
    await flush(20)
    const realSet = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
      if (k === 'gym_fb_owner') throw new Error('quota')
      return realSet(k, v)
    })
    await attachAs('uB')
    await flush(20)
    // The stale mark naming uA is dropped, never left disagreeing with the store.
    expect(localStorage.getItem('gym_fb_owner')).toBe(null)
    store.setS({ ...store.state.S, routines: [{ id: 'r-b', name: 'B Day' }] })
    await waitFor(() => h.docs.has('users/uB/routines/r-b'), 20000)
    await attachAs('uA')
    await flush(30)
    const ids = store.state.S.routines.map(r => r.id)
    expect(ids).toContain('r-a')
    expect(ids).not.toContain('r-b')
    // B's copy was stashed under B, not over A's stash.
    expect(JSON.parse(localStorage.getItem('gym_fb_stash:uB')).routines.map(r => r.id)).toEqual(['r-b'])
    expect(h.docs.has('users/uA/routines/r-b')).toBe(false)
  }, 40000)
})

describe('firestore-sync owner mark across a reload', { timeout: 60000 }, () => {
  // B's profile is swapped in while the owner-mark write fails; the profile
  // blob persists (with the owner inside it) but the separate mark does
  // not. A reload must still know the copy is B's.
  async function switchToBWithBrokenMark({ removeAlsoFails }) {
    // An earlier quota test's setItem spy leaks across tests in this
    // environment (the Storage proxy keeps serving the mock, and
    // restoreAllMocks does not take it back): pin the prototype's real
    // methods as own properties so this test starts from working storage.
    vi.restoreAllMocks()
    const proto = Object.getPrototypeOf(localStorage)
    for (const m of ['setItem', 'removeItem']) {
      Object.defineProperty(localStorage, m, { value: proto[m].bind(localStorage), configurable: true, writable: true })
    }
    await signIn(baseS({ routines: [{ id: 'r-a', name: 'A Day' }] }), 'uA')
    await mod.fbSignOut()
    await flush(20)
    const realSet = localStorage.setItem.bind(localStorage)
    const realRemove = localStorage.removeItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
      if (k === 'gym_fb_owner') throw new Error('quota')
      return realSet(k, v)
    })
    if (removeAlsoFails) {
      vi.spyOn(localStorage, 'removeItem').mockImplementation(k => {
        if (k === 'gym_fb_owner') throw new Error('quota')
        return realRemove(k)
      })
    }
    await attachAs('uB')
    await flush(20)
    store.setS({ ...store.state.S, routines: [{ id: 'r-b', name: 'B Day' }] })
    await waitFor(() => h.docs.has('users/uB/routines/r-b'), 20000)
    // The persisted profile blob, as a reload would read it back.
    const persisted = JSON.parse(JSON.stringify(store.state.S))
    expect(persisted._fbOwner).toBe('uB')
    vi.restoreAllMocks()
    return persisted
  }

  it('mark write failed and mark removed: after reload the next account does not adopt B copy', async () => {
    const persisted = await switchToBWithBrokenMark({ removeAlsoFails: false })
    expect(localStorage.getItem('gym_fb_owner')).toBe(null) // no mark survived
    await signIn(persisted, 'uC') // reload: fresh module, persisted profile
    await flush(20)
    // B's copy was stashed for B, not adopted or uploaded by C.
    expect([...h.docs.keys()].filter(k => k.startsWith('users/uC/routines/'))).toEqual([])
    expect(store.state.S.routines).toEqual([])
    expect(JSON.parse(localStorage.getItem('gym_fb_stash:uB')).routines.map(r => r.id)).toEqual(['r-b'])
  }, 40000)

  it('mark removal also failed: the stale A mark cannot resurrect over B profile', async () => {
    const persisted = await switchToBWithBrokenMark({ removeAlsoFails: true })
    expect(localStorage.getItem('gym_fb_owner')).toBe('uA') // stale mark survived
    await signIn(persisted, 'uA') // reload, A signs back in
    await flush(20)
    // The in-profile owner (uB) wins over the stale mark: B copy stashed
    // under B, A restored from its own stash, nothing cross-contaminated.
    expect(JSON.parse(localStorage.getItem('gym_fb_stash:uB')).routines.map(r => r.id)).toEqual(['r-b'])
    const ids = store.state.S.routines.map(r => r.id)
    expect(ids).toContain('r-a')
    expect(ids).not.toContain('r-b')
    expect(h.docs.has('users/uA/routines/r-b')).toBe(false)
  }, 40000)
})

describe('firestore-sync fresh placeholder across a failed first load', { timeout: 60000 }, () => {
  it('wake re-attach still prefers the cloud meta over the placeholder defaults', async () => {
    await signIn(baseS({ routines: [{ id: 'r-a', name: 'A Day' }] }), 'uA')
    await mod.fbSignOut()
    await flush(20)
    // B already has a cloud profile with real meta choices.
    h.docs.set('users/uB', { unit: 'lb', theme: 'light', gifSize: 'mini', targetW: 70 })
    h.docs.set('users/uB/routines/r-b-cloud', { id: 'r-b-cloud', name: 'B Cloud' })
    h.failReads = true
    await attachAs('uB') // isolate swaps in a fresh placeholder; the load throws
    await flush(20)
    expect(store.state.S.routines).toEqual([]) // placeholder, not A's profile
    expect(store.state.S._fbFreshBase).toBe(true)
    // An edit during the failed-load window makes the placeholder the newer
    // copy: without the fresh-base preference its meta defaults would win
    // the merge on re-attach and push back over the cloud copy.
    store.setS({ ...store.state.S, _ts: 9999999999999, routines: [{ id: 'r-b-window', name: 'Window Edit' }] })
    h.failReads = false
    window.dispatchEvent(new Event('online')) // wake re-attach, a new closure
    await waitFor(() => h.docs.has('users/uB/routines/r-b-window'), 20000)
    await flush(20)
    expect(store.state.S.unit).toBe('lb') // cloud meta wins
    expect(store.state.S.theme).toBe('light')
    expect(h.docs.get('users/uB').unit).toBe('lb') // and was not pushed over
    expect(h.docs.get('users/uB').theme).toBe('light')
    const ids = store.state.S.routines.map(r => r.id)
    expect(ids).toContain('r-b-cloud')
    expect(ids).toContain('r-b-window') // window creation unions in
    expect(store.state.S._fbFreshBase).toBeUndefined() // flag spent
    expect(JSON.parse(localStorage.getItem('gym_fb_stash:uA')).routines.map(r => r.id)).toEqual(['r-a'])
  }, 40000)
})

describe('firestore-sync detached flush vs a newer same-account session', { timeout: 60000 }, () => {
  it('the stale flush cannot overwrite the newer session push', async () => {
    await signIn(baseS({ _ts: 100, routines: [{ id: 'r1', name: 'v1' }, { id: 'r-other', name: 'o1' }] }), 'uA')
    let release
    h.commitGateOnce = new Promise(r => { release = r })
    // The in-flight push carries a different doc: a commit already issued
    // cannot be recalled, so the window under test is the queued flush
    // snapshot behind it, which can and must be dropped.
    store.setS({ ...store.state.S, _ts: 200, routines: [{ id: 'r1', name: 'v1' }, { id: 'r-other', name: 'o2' }] })
    await tick(1000) // debounce fired; that push is parked inside its commit
    store.setS({ ...store.state.S, _ts: 300, routines: [{ id: 'r1', name: 'v3' }, { id: 'r-other', name: 'o2' }] })
    h.authCb(null) // sign out: detach flush captures v3, queues behind the parked push
    h.authedUid = null
    await flush(10)
    await attachAs('uA') // same account back in: attach merges v3 and pushes it
    await waitFor(() => h.docs.get('users/uA/routines/r1')?.name === 'v3', 20000)
    await flush(20)
    store.setS({ ...store.state.S, _ts: 400, routines: [{ id: 'r1', name: 'v4' }, { id: 'r-other', name: 'o2' }] })
    await waitFor(() => h.docs.get('users/uA/routines/r1')?.name === 'v4', 20000)
    release() // the parked push and the stale flush now get their turn
    await flush(30)
    await tick(1000)
    await flush(20)
    expect(h.docs.get('users/uA/routines/r1').name).toBe('v4')
  }, 40000)
})

describe('firestore-sync empty-cloud stamp after a slow initial push', { timeout: 60000 }, () => {
  it('switching accounts while the initial push is in flight does not stamp the old account onto the new profile', async () => {
    await signIn(baseS({ routines: [{ id: 'r-a', name: 'A Day' }] }), 'uA')
    let release
    h.commitGate = new Promise(r => { release = r })
    await attachAs('uB') // B empty cloud: fresh placeholder swapped in, initial push parked in its commit
    expect(store.state.S._fbOwner).toBe('uB')
    expect(store.state.S._fbFreshBase).toBe(true)
    await attachAs('uC') // C attaches meanwhile: B placeholder stashed, C fresh copy swapped in
    expect(store.state.S._fbOwner).toBe('uC')
    expect(store.state.S.routines).toEqual([])
    // B batch was issued under B auth and accepted; the gate models the
    // delayed acknowledgement, so B is the authed uid again for the release
    // (the fake checks auth at ack time, production at issue time). C own
    // gated initial push is refused by that, which its re-attach below heals.
    h.authedUid = 'uB'
    release()
    h.commitGate = null
    await flush(30)
    h.authedUid = 'uC'
    // B attach resumed after its push: it must not stamp B onto C profile
    // (pre-fix it did, via C still-standing fresh-placeholder flag).
    expect(store.state.S._fbOwner).toBe('uC')
    expect(h.docs.has('users/uB')).toBe(true)
    await attachAs('uC') // heal C refused initial push
    await flush(20)
    expect(h.docs.has('users/uC')).toBe(true)
    expect(store.state.S._fbOwner).toBe('uC')
    // The next switch stashes C copy under C, never under B.
    await attachAs('uD')
    await flush(20)
    expect(JSON.parse(localStorage.getItem('gym_fb_stash:uC'))._fbOwner).toBe('uC')
    expect(JSON.parse(localStorage.getItem('gym_fb_stash:uB'))._fbOwner).toBe('uB')
  }, 30000)

  it('the tour starting while the initial push is in flight does not stamp the sandbox copy', async () => {
    let release
    h.commitGate = new Promise(r => { release = r })
    await signIn(baseS({ routines: [{ id: 'r-real', name: 'Real Day' }] }), 'uB')
    const real = store.state.S
    store.setTour(true, baseS({ routines: [{ id: 'r-sample', name: 'Sample Day' }] }))
    release()
    h.commitGate = null
    await flush(30)
    // The push landed, but the post-push stamp must not touch the sandbox.
    expect(h.docs.has('users/uB/routines/r-real')).toBe(true)
    expect(store.state.S.routines.map(r => r.id)).toEqual(['r-sample'])
    expect(store.state.S._fbOwner).toBeUndefined()
    // Leaving the tour hands the real profile back; the exit merge stamps it.
    store.setTour(false, real)
    await waitFor(() => store.state.S._fbOwner === 'uB', 20000)
    expect(store.state.S.routines.map(r => r.id)).toContain('r-real')
    expect(h.docs.has('users/uB/routines/r-sample')).toBe(false)
  }, 30000)
})
