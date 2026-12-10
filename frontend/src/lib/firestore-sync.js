// Firestore sync + passkey sign-in (Phase 2). Loaded ONLY dynamically, and only when
// lib/firebase-config.js says Firebase mode is on with a full config, the Firebase SDK
// never enters a demo/local build's runtime path.
//
// How sync works
// --------------
// The store stays the single source of truth on the device (localStorage is the offline
// cache, exactly as in local mode). This module is a transport under it:
//
//   sign-in → read users/{uid} (meta doc + the five subcollections, see firestore-model.js)
//           → if the account is empty, upload this device's current state as the initial
//             cloud state (that's how the seeded profile becomes the cloud profile)
//           → otherwise mergeStates(cloud, local), upstream's own merge, tombstones and
//             per-field stamps included, hydrate the store with the result, and push the
//             merged copy back so the cloud converges on it
//   live    → onSnapshot on the meta doc + each subcollection: a change from another
//             device is merged in the same way and hydrated, unless it is just the echo of
//             this device's own push (tracked by per-doc hashes)
//   local   → store subscription: a change is debounced (~800 ms) and only the docs whose
//             hash moved are written; docs the cloud has that the local state no longer
//             has are deleted. `active` (a workout in progress) is never synced.
//
// Passkeys
// --------
// Firebase Auth has no passkey sign-in, so the ceremony runs on this project's own
// /api/passkey/* Vercel functions (@simplewebauthn/server + firebase-admin): they verify
// the WebAuthn response and mint a Firebase custom token; this module then signs in with
// it via signInWithCustomToken. Session persistence is Firebase Auth's own (local).
// Google sign-in (fbGoogleLogin) needs none of this machinery: it is a native Firebase
// Auth provider, and its sessions enter through the same onAuthStateChanged door.
import { firebaseConfig } from './firebase-config.js'
import { splitState, joinDocs, splitHashes, docIdFor, keyForDocId, entryHash } from './firestore-model.js'
import { mergeStates } from './sync-merge.js'

const USERNAME_KEY = 'gym_fb_username'
const PUSH_DEBOUNCE_MS = 800
const PUSH_RETRY_MS = 30000 // the one backoff retry for an owed push (see runPush in attach)
const PUSH_CHUNK = 400 // Firestore batches cap at 500 operations; pushes commit in slices under it

const usernameKeyFor = uid => `${USERNAME_KEY}:${uid}`
/** The passkey username cached for ONE account on this device. The cache used to be
 *  a single device-global key, so on a shared device one account's cached name was
 *  served as every account's. The legacy key is deliberately never read again. */
function cachedUsername(uid) {
  if (!uid) return ''
  try { return localStorage.getItem(usernameKeyFor(uid)) || '' } catch { return '' }
}
function cacheUsername(uid, name) {
  if (!uid || !name) return
  try { localStorage.setItem(usernameKeyFor(uid), name) } catch { /* storage unavailable: the name is a nicety */ }
}

// ---- whose profile is on this device
// The store holds ONE profile copy. Once an account has synced here, that copy is
// theirs: signing out detaches sync but leaves the copy in place, and without an
// owner mark the next account to sign in would merge it into (or upload it as) its
// own. The mark names the Firebase uid the local copy belongs to; a copy with no
// mark is a guest's, and the first account to sign in adopts it as before. When a
// different account attaches, the previous copy is stashed under its owner's uid
// (unsynced edits and the running workout included) and restored if they return.
const OWNER_KEY = 'gym_fb_owner'
const stashKeyFor = uid => `gym_fb_stash:${uid}`
// The owner also rides INSIDE the profile state (`_fbOwner`, stripped by
// firestore-model.js before anything reaches the cloud), because the
// separate mark and the profile blob are two writes that can disagree:
// the profile persisted while the mark write failed (quota), and after a
// reload the copy looked like a guest's and the next account adopted and
// uploaded it; or the stale mark could not be removed either, and
// resurrected after reload naming the previous account, so the next switch
// stashed this profile over that account's copy. Written in the state, the
// owner persists atomically with the contents it names. The separate key
// stays as a mirror/fallback for copies saved before the field existed.
// When neither can be written, the truth is kept in memory for the page
// session (ownerOverride): the effective mark must never name a different
// account than the store holds.
let ownerOverride = null
function readOwner() {
  if (ownerOverride) return ownerOverride
  const inState = syncStore?.getState()?.S?._fbOwner
  if (typeof inState === 'string' && inState) return inState
  try { return localStorage.getItem(OWNER_KEY) || null } catch { return null }
}
const stampOwner = (state, uid) => (state?._fbOwner === uid ? state : { ...state, _fbOwner: uid })
function writeOwner(uid) {
  try {
    if (localStorage.getItem(OWNER_KEY) === uid) { ownerOverride = null; return true }
    localStorage.setItem(OWNER_KEY, uid)
    ownerOverride = null
    return true
  } catch {
    // Drop the stale mark rather than leave it naming the previous account,
    // and carry the owner in memory until a write succeeds again.
    try { localStorage.removeItem(OWNER_KEY) } catch { /* the override still holds */ }
    ownerOverride = uid
    return false
  }
}
function readStash(uid) {
  try { const raw = localStorage.getItem(stashKeyFor(uid)); return raw ? JSON.parse(raw) : null } catch { return null }
}
function writeStash(uid, S) { try { localStorage.setItem(stashKeyFor(uid), JSON.stringify(S)) } catch { /* quota: isolation still wins */ } }
function clearStash(uid) { try { localStorage.removeItem(stashKeyFor(uid)) } catch { /* overwritten next switch */ } }

// ---- tiny auth-state pub/sub for the UI (components/FirebaseAccount.jsx, views/Login.jsx)
let fbUser = null // { uid, username, email, displayName, provider, providers } | null:
// username is the passkey account name saved on this device; email/displayName/provider
// come from the Firebase user itself, which is what a Google session carries. providers
// is every provider id on the account (Settings → Sign-in methods reads it).
let fbReady = false
const authListeners = new Set()
export function onFbAuthChange(fn) {
  authListeners.add(fn)
  fn({ user: fbUser, ready: fbReady })
  return () => authListeners.delete(fn)
}
function setFbUser(u) {
  fbUser = u
  fbReady = true
  for (const fn of [...authListeners]) fn({ user: fbUser, ready: fbReady })
}
export const currentFbUser = () => fbUser

function describeUser(user) {
  if (!user) return null
  return {
    uid: user.uid,
    username: cachedUsername(user.uid),
    email: user.email || '',
    displayName: user.displayName || '',
    provider: (user.providerData && user.providerData[0] && user.providerData[0].providerId) || '',
    providers: (user.providerData || []).map(p => p.providerId),
  }
}

/** Re-publish the current Firebase user (after a link/unlink changed its providers:
 *  the auth-state listener is not guaranteed to refire for those). */
function refreshFbUser() {
  if (auth) setFbUser(describeUser(auth.currentUser))
}

// ---- Firebase handles (filled by ensureFirebase)
let app, auth, db
let fs // the firestore module namespace (kept so every call site stays terse)
let started = false

async function ensureFirebase() {
  if (app) return
  const [{ initializeApp }, authMod, fsMod] = await Promise.all([
    import('firebase/app'), import('firebase/auth'), import('firebase/firestore'),
  ])
  fs = fsMod
  authModCache = authMod
  app = initializeApp(firebaseConfig)
  auth = authMod.getAuth(app)
  try { await authMod.setPersistence(auth, authMod.browserLocalPersistence) } catch { /* default is already local */ }
  try {
    db = fsMod.initializeFirestore(app, {
      localCache: fsMod.persistentLocalCache({ tabManager: fsMod.persistentMultipleTabManager() }),
    })
  } catch { db = fsMod.getFirestore(app) }
}

// ---- passkey ceremony (talks to /api/passkey/* on this project's own domain)
async function postJSON(path, body, idToken) {
  const r = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}) },
    body: JSON.stringify(body || {}),
  })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`)
  return data
}

async function signInWithToken(token) {
  await ensureFirebase()
  const { signInWithCustomToken } = await import('firebase/auth')
  const cred = await signInWithCustomToken(auth, token)
  return cred.user
}

/** Create the account and its first passkey. Bootstrap rule: allowed only while the
 *  username has no credentials yet (see SETUP-SYNC.md, single-user trust model). */
export async function fbRegister(username) {
  await ensureFirebase()
  const name = (username || '').trim()
  if (!name) throw new Error('Enter a username')
  const { startRegistration } = await import('@simplewebauthn/browser')
  const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : null
  const { options, challengeId } = await postJSON('/api/passkey/register-options', { username: name }, idToken)
  const response = await startRegistration({ optionsJSON: options })
  const out = await postJSON('/api/passkey/register-verify', { username: name, challengeId, response }, idToken)
  await signInWithToken(out.token)
  cacheUsername(auth.currentUser?.uid, out.username || name)
  return out
}

/** Sign in with an existing passkey. Username optional: without it the passkey itself
 *  (discoverable credential) says which account it belongs to. */
export async function fbLogin(username) {
  await ensureFirebase()
  const name = (username || '').trim()
  const { startAuthentication } = await import('@simplewebauthn/browser')
  const { options, challengeId } = await postJSON('/api/passkey/login-options', { username: name || undefined })
  const response = await startAuthentication({ optionsJSON: options })
  const out = await postJSON('/api/passkey/login-verify', { challengeId, response })
  await signInWithToken(out.token)
  if (out.username) cacheUsername(auth.currentUser?.uid, out.username)
  return out
}

/** Redirect or popup for a Google flow: an installed PWA (and mobile Safari generally)
 *  cannot be trusted with a popup — it opens in a separate browser context and the
 *  result is lost — so standalone displays and mobile user agents go through the
 *  redirect, whose result startFirestoreSync collects via getRedirectResult, and
 *  desktop browsers get the popup. */
function redirectPreferred() {
  const standalone = (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      && window.matchMedia('(display-mode: standalone)').matches)
    || (typeof navigator !== 'undefined' && navigator.standalone === true)
  const mobile = typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '')
  return standalone || mobile
}

/** Sign in with Google — native Firebase Auth, no project server function involved.
 *  The session it creates is an ordinary Firebase session, so the sync engine's
 *  onAuthStateChanged path treats it exactly like a passkey custom-token session and
 *  the account's data lives under users/{uid} like everyone else's. A redirect return
 *  value means the page is about to navigate away. */
export async function fbGoogleLogin() {
  await ensureFirebase()
  const authMod = authModCache || (await import('firebase/auth'))
  const provider = new authMod.GoogleAuthProvider()
  if (redirectPreferred()) {
    await authMod.signInWithRedirect(auth, provider)
    return { redirect: true }
  }
  await authMod.signInWithPopup(auth, provider)
  return { redirect: false }
}

// ---- account linking (Settings → Sign-in methods)
const LINK_REDIRECT_KEY = 'gym_fb_link_redirect'
let redirectOutcomePromise = null // set by startFirestoreSync from getRedirectResult

/** Link Google to the signed-in account. The uid does not change, so the account's
 *  data under users/{uid} is untouched; this only adds a way in. On the redirect
 *  path a flag is left behind so the returning page can tell the collected redirect
 *  outcome (fbLinkOutcome) belongs to a link, not a sign-in. */
export async function fbLinkGoogle() {
  await ensureFirebase()
  if (!auth.currentUser) throw new Error('Sign in first')
  const authMod = authModCache || (await import('firebase/auth'))
  const provider = new authMod.GoogleAuthProvider()
  if (redirectPreferred()) {
    try { sessionStorage.setItem(LINK_REDIRECT_KEY, '1') } catch { /* the outcome is a nicety, the link itself still lands */ }
    await authMod.linkWithRedirect(auth.currentUser, provider)
    return { redirect: true }
  }
  await authMod.linkWithPopup(auth.currentUser, provider)
  refreshFbUser()
  return { redirect: false }
}

/** The outcome of a Google LINK redirect once this page has come back from it:
 *  { ok: true } | { error: true, code, message } | null when no link redirect is
 *  pending. Consumed by the Sign-in methods card, once per return. */
export async function fbLinkOutcome() {
  let flagged = false
  try {
    flagged = sessionStorage.getItem(LINK_REDIRECT_KEY) === '1'
    if (flagged) sessionStorage.removeItem(LINK_REDIRECT_KEY)
  } catch { /* storage unavailable: nothing to collect */ }
  if (!flagged || !redirectOutcomePromise) return null
  return redirectOutcomePromise
}

/** The outcome of a Google SIGN-IN redirect once this page has come back from
 *  it: { error: true, code, message } when it failed, null otherwise (a success
 *  signs in through the auth listener; link returns are fbLinkOutcome's, and
 *  this only peeks at their flag, never consumes it). Without a reader, a
 *  failed redirect sign-in (the standalone and mobile path) silently looped
 *  back to the login screen with no explanation. */
export async function fbSignInOutcome() {
  let flagged = false
  try { flagged = sessionStorage.getItem(LINK_REDIRECT_KEY) === '1' } catch { /* storage unavailable */ }
  if (flagged || !redirectOutcomePromise) return null
  const outcome = await redirectOutcomePromise
  return outcome && outcome.error ? outcome : null
}

/** Unlink Google from the signed-in account, through the project's own server:
 *  it runs the last-method check against the current passkey list under the same
 *  guard as passkey removal, so a stale tab can never unlink Google after another
 *  tab removed the last passkey and leave the account with no way in. The client
 *  never unlinks on its own. */
export async function fbUnlinkGoogle() {
  await ensureFirebase()
  const token = auth.currentUser ? await auth.currentUser.getIdToken() : null
  if (!token) throw new Error('Sign in first')
  const out = await postJSON('/api/passkey/unlink-google', {}, token)
  try { await auth.currentUser.reload() } catch { /* the provider list catches up on the next auth event */ }
  refreshFbUser()
  return out
}

/** The account's sign-in methods, from the project's own server (the passkey
 *  collections are Admin-SDK-only, so the client cannot read them directly). */
export async function fbSignInMethods() {
  await ensureFirebase()
  const token = auth.currentUser ? await auth.currentUser.getIdToken() : null
  if (!token) throw new Error('Sign in first')
  return postJSON('/api/passkey/list', {}, token)
}

/** Add a passkey to the signed-in account through the LINK ceremony
 *  (/api/passkey/link-*): the server binds the credential, and, for a Google-first
 *  user picking their first username, the username record, to the uid from the ID
 *  token. No new Auth user, no custom token, the session never changes hands.
 *  `username` is only needed when the account has no passkey username yet. */
export async function fbAddPasskeyLinked(username) {
  await ensureFirebase()
  if (!auth.currentUser) throw new Error('Sign in first')
  const token = await auth.currentUser.getIdToken()
  const name = (username || '').trim()
  const { startRegistration } = await import('@simplewebauthn/browser')
  const { options, challengeId } = await postJSON('/api/passkey/link-options', { username: name || undefined }, token)
  const response = await startRegistration({ optionsJSON: options })
  const out = await postJSON('/api/passkey/link-verify', { challengeId, response }, token)
  if (out.username) cacheUsername(auth.currentUser?.uid, out.username)
  return out
}

/** Remove one of the account's own passkey credentials. The server checks ownership
 *  and refuses to remove the account's last remaining sign-in method. */
export async function fbRemovePasskey(credentialId) {
  await ensureFirebase()
  const token = auth.currentUser ? await auth.currentUser.getIdToken() : null
  if (!token) throw new Error('Sign in first')
  return postJSON('/api/passkey/remove', { credentialId }, token)
}

/** Add another passkey to the signed-in account (new phone/browser). */
export async function fbAddPasskey() {
  await ensureFirebase()
  if (!auth.currentUser) throw new Error('Sign in first')
  const name = cachedUsername(auth.currentUser?.uid)
  if (!name) throw new Error('No username saved on this device')
  return fbRegister(name) // register-options accepts it: the bearer token proves the account
}

const SIGN_OUT_FLUSH_MS = 3000
export async function fbSignOut(flushMs = SIGN_OUT_FLUSH_MS) {
  await ensureFirebase()
  // Flush any push still inside its debounce window BEFORE signing out, while
  // the client is still authenticated. The flush used to ride detach() on the
  // auth-state callback, which only runs after sign-out completes, when the
  // Firestore rules refuse every write: the last edit never reached the cloud.
  // The attempt is BOUNDED: offline, batch.commit() waits for a backend
  // acknowledgement that may never come, and an unbounded await would hold the
  // sign-out (and the Settings button) hostage to connectivity. On timeout the
  // pending edit stays in the local profile (and Firestore's offline queue), the
  // owner mark keeps it that account's, and the next sign-in merges it up.
  if (session) {
    let tm
    const deadline = new Promise(r => { tm = setTimeout(r, flushMs) })
    try { await Promise.race([session.flushPush(), deadline]) } catch { /* sign-out proceeds regardless */ }
    finally { clearTimeout(tm) }
  }
  const { signOut } = await import('firebase/auth')
  await signOut(auth)
}

// ---- sync engine
export function startFirestoreSync(useStore, opts = {}) {
  if (started) return
  started = true
  syncStore = useStore
  if (typeof opts.freshProfile === 'function') freshProfileFn = opts.freshProfile
  ensureFirebase().then(() => {
    const { onAuthStateChanged } = authModCache
    // A Google redirect (sign-in or account link) lands back on this page; its result
    // (or its failure) arrives here. The session itself is picked up by
    // onAuthStateChanged below either way, so this only keeps the outcome — an error
    // in particular, like a link whose Google account belongs to another account —
    // for whoever asked for it (fbLinkOutcome, read by Settings → Sign-in methods).
    if (typeof authModCache.getRedirectResult === 'function') {
      redirectOutcomePromise = authModCache.getRedirectResult(auth)
        .then(r => (r ? { ok: true } : null))
        .catch(e => {
          console.warn('[fb-sync] redirect failed', e)
          return { error: true, code: e?.code || '', message: e?.message || '' }
        })
    }
    onAuthStateChanged(auth, user => {
      if (user) {
        setFbUser(describeUser(user))
        attach(useStore, user.uid).catch(e => console.warn('[fb-sync] attach failed', e))
      } else {
        detach()
        setFbUser(null)
      }
    })
  }).catch(e => console.warn('[fb-sync] init failed', e))
}

// ensureFirebase stashes the auth module here so startFirestoreSync can subscribe.
let authModCache = null

let session = null // per-sign-in sync session, see attach()
let syncStore = null // the store startFirestoreSync was given, for wake-triggered re-attach
let freshProfileFn = null // makes a new empty profile (the store's restartedState, via main.jsx)
let wakeAttachInFlight = false // a wake-triggered re-attach is already running (see attach)
function detach() {
  if (!session) return
  const sess = session
  // A push that was scheduled (debounce still pending) or is owed (an earlier attempt
  // failed) must not be discarded with the timer: fire one immediate flush attempt
  // with the session's own push machinery BEFORE teardown. Fire-and-forget: sign-out
  // never waits on the network. A session that never became ready (initial load
  // failed) has nothing safely flushable and is skipped.
  if (sess.ready && (sess.pushTm || sess.pushOwed) && typeof sess.flushPush === 'function') {
    try { void sess.flushPush() } catch { /* a failed flush is a lost retry, not a blocked sign-out */ }
  }
  // An attach parked in the tour wait (below) resolves only on a store change;
  // if this session is superseded or signed out while the tour is up and no
  // store change follows, that promise would hang forever — and a wake-triggered
  // attach hanging there never clears wakeAttachInFlight, silently disabling
  // wake recovery until reload. Detach is the currency-loss door, so it wakes
  // the waiter; the attach then sees it is stale and settles.
  if (sess.tourWake) { try { sess.tourWake() } catch { /* already settled */ } }
  for (const off of sess.unsubs) { try { off() } catch { /* already gone */ } }
  if (sess.pushTm) clearTimeout(sess.pushTm)
  if (sess.backoffTm) clearTimeout(sess.backoffTm)
  if (sess.wakeOff) { try { sess.wakeOff() } catch { /* already gone */ } }
  if (sess.storeOff) sess.storeOff()
  if (session === sess) session = null
}

/** attach() entry: a failure during the initial load must not leave the session
 *  silently dead. The half-built session stays current, marked attachFailed, with
 *  its wake triggers (installed in attachSession before the load runs) armed, so
 *  the next 'online' / return-to-visible event re-runs attach for this uid. The
 *  error still propagates to the caller's console.warn. */
async function attach(useStore, uid) {
  try {
    await attachSession(useStore, uid)
  } catch (e) {
    if (session && session.uid === uid) session.attachFailed = true
    throw e
  }
}

async function attachSession(useStore, uid) {
  detach()
  const S = () => useStore.getState().S
  const userRef = fs.doc(db, 'users', uid)
  const collRef = coll => fs.collection(db, 'users', uid, coll)

  const sess = session = {
    uid, unsubs: [], pushTm: null, storeOff: null,
    ready: false, // initial load done, pushes/listeners only count from here
    known: null, // splitHashes of what the cloud is believed to hold right now
    remote: null, // latest assembled cloud state (joinDocs form), for echo checks
    pushOwed: false, // a local change has not been proven pushed (debounce pending or a push failed)
    attachFailed: false, // the initial load threw, wake triggers re-run attach (set by attach())
    snapshotFailed: false, // a snapshot listener errored, wake triggers re-check (re-attach)
    backoffTm: null, // the ONE scheduled backoff retry for an owed push
    backoffUsed: false, // that backoff has already fired for the current owed push
    wakeOff: null, // removes this session's online/visibility listeners (detach)
    flushPush: null, // one immediate push attempt, for detach() to flush a pending push
    tourWake: null, // resolves an attach parked in the tour wait, called by detach()
    pushChain: Promise.resolve(), // pushes serialize on this (see enqueuePush)
  }
  const inSandbox = () => !!useStore.getState().tourSandbox

  // Account isolation, synchronously at attach entry, before the first await:
  // a local copy owned by a different account is stashed for its owner and
  // swapped out for this account's own copy (its stash, or a fresh profile)
  // right now, not after the cloud read. Isolation used to happen after
  // readAll, so between B signing in and the read landing the store still
  // held A's profile, editable, under B's live session: B's edits in that
  // window were stashed under A, and if B's initial load failed B stayed
  // signed in on A's profile indefinitely. Swapped at entry, the window's
  // edits are B's, a failed load leaves B on B's own copy, and the merge
  // below simply merges the cloud into whatever the store now holds.
  // The one deferral is the tour: mid-tour the store holds the sandbox copy
  // and the real profile is the tour's to hand back, so isolation waits for
  // the tour wait below (sandbox edits are discarded on exit either way, so
  // no real profile is editable in the meantime).
  let isolated = false
  let freshBase = false // foreign with no stash: the store holds a fresh placeholder
  const isolate = () => {
    if (isolated) return
    isolated = true
    const owner = readOwner()
    if (owner && owner !== uid) {
      writeStash(owner, S())
      const stashed = readStash(uid)
      // A stashed copy that is still a fresh placeholder (its first load
      // never completed) counts as fresh too, via the flag below.
      freshBase = !stashed || !!stashed._fbFreshBase
      const base = stashed || (freshProfileFn ? freshProfileFn() : {})
      const swapped = { ...base, active: stashed ? (base.active ?? null) : null }
      // The fresh-placeholder fact rides inside the profile, like the
      // owner: freshBase used to be a per-attach closure flag, so when the
      // initial load failed and a wake event re-attached, the new closure
      // saw this account's own copy, isolated nothing, and merged without
      // preferring the cloud — the placeholder's meta defaults overwrote
      // the cloud copy and pushed back. Persisted in the profile, the
      // flag survives the re-attach (and a reload) until a load completes.
      if (freshBase) swapped._fbFreshBase = true
      else delete swapped._fbFreshBase
      useStore.getState().replaceState(stampOwner(swapped, uid), false)
    } else if (S()?._fbFreshBase) {
      freshBase = true // re-attach after a failed first load: still a placeholder
    }
    if (!writeOwner(uid) && S()?._fbOwner !== uid) {
      // The mirror mark could not be written: persist the owner inside the
      // profile now, atomically with its contents, so a reload cannot find
      // this copy ownerless (or under the stale mark) and hand it to the
      // next account. Only on this failure path: a replaceState here bumps
      // the profile stamp, and doing it on every adoption would skew the
      // initial merge toward the local copy. When the mirror is durable,
      // the merge below (or the empty-cloud upload) persists the stamped
      // copy anyway. A second pass covers a tab-join inside replaceState
      // merging the field away; after it the store's own write is the
      // saved copy, so no further join can drop it.
      for (let i = 0; i < 2 && S()?._fbOwner !== uid; i++) {
        useStore.getState().replaceState(stampOwner(S(), uid), false)
      }
    }
  }
  if (!inSandbox()) isolate()

  const readAll = async () => {
    const [metaSnap, ...snaps] = await Promise.all([
      fs.getDoc(userRef),
      ...['workouts', 'routines', 'exercises', 'bodyweight', 'measurements'].map(c => fs.getDocs(collRef(c))),
    ])
    const lists = {}
    const colls = ['workouts', 'routines', 'exercises', 'bodyweight', 'measurements']
    snaps.forEach((snap, i) => {
      const m = new Map()
      snap.forEach(d => m.set(keyForDocId(d.id), d.data()))
      lists[colls[i]] = m
    })
    return { exists: metaSnap.exists(), split: { meta: metaSnap.exists() ? metaSnap.data() : {}, lists }, joined: joinDocs({ meta: metaSnap.exists() ? metaSnap.data() : {}, lists }) }
  }

  // Write the diff between the cloud's believed state (sess.known) and `state`,
  // committed in slices of PUSH_CHUNK: a first sync of a long history is thousands
  // of docs, and one unchunked batch dies on Firestore's 500-operation limit,
  // taking the whole push with it.
  const push = async (state, { detachedFlush = false } = {}) => {
    if (!sess.ready) return
    // A superseded session never writes again — except detach()'s own flush,
    // which captured its state before teardown and is the last word for the
    // account that just left (see flushPush below). One exception to the
    // exception: if the SAME account has since signed back in, the newer
    // session's attach already merged the local copy (this snapshot's edit
    // included) and may have pushed newer edits since; the stale flush
    // diffs against the old session's known and would write its older
    // version back over them, so it is dropped. A different account (or
    // signed out) still lets it land: nobody else merged that copy.
    if (session !== sess && !detachedFlush) return
    if (detachedFlush && session && session !== sess && session.uid === sess.uid) return
    // The tour's sandbox copy is never uploaded: its sample routines and workouts
    // are a stand-in, and the real profile returns when the tour exits. A
    // detached flush checked the sandbox when it captured its state, so it is
    // exempt here: the tour starting after the capture must not strand the
    // real profile's last edit.
    if (!detachedFlush && inSandbox()) return
    const split = splitState(state)
    const hashes = splitHashes(split)
    const ops = []
    if (hashes.meta !== sess.known.meta) {
      ops.push({ ref: userRef, v: { ...split.meta, _fbUpdatedAt: fs.serverTimestamp() } })
    }
    for (const [coll, m] of Object.entries(split.lists)) {
      const knownMap = sess.known.lists[coll] || new Map()
      for (const [k, v] of m) {
        if (knownMap.get(k) !== entryHash(v)) ops.push({ ref: fs.doc(collRef(coll), docIdFor(k)), v })
      }
      for (const k of knownMap.keys()) {
        if (!m.has(k)) ops.push({ ref: fs.doc(collRef(coll), docIdFor(k)), del: true })
      }
    }
    if (!ops.length) { sess.known = hashes; return }
    for (let i = 0; i < ops.length; i += PUSH_CHUNK) {
      // Superseded while queued or between chunks: stop before issuing the
      // next commit (a commit already issued cannot be recalled, but no
      // further chunk may follow it). A detached flush for a different
      // account keeps its first chunk, as before; session === null is
      // detach()'s own flush finishing, and that one may land.
      if (session && session !== sess && (!detachedFlush || session.uid === sess.uid)) return
      if (i > 0 && session && session !== sess) return
      const batch = fs.writeBatch(db)
      for (const op of ops.slice(i, i + PUSH_CHUNK)) {
        if (op.del) batch.delete(op.ref); else batch.set(op.ref, op.v)
      }
      await batch.commit()
    }
    sess.known = hashes
  }

  // ---- owed-push retry: a failed push is remembered, never silently dropped
  // A push failure used to be console.warn only: sync stayed dead until the user
  // happened to edit again. Now a failure marks the push owed, and it is re-attempted
  // (a) once on a backoff timer (~30 s), and (b) whenever the window reports 'online'
  // or the document returns to visible. No interval, no retry when nothing is owed:
  // the backoff is one per owed episode (backoffUsed), and the wake triggers below
  // check pushOwed first. A success clears the debt and any pending backoff.
  const schedulePushBackoff = () => {
    if (sess.backoffTm || sess.backoffUsed) return
    sess.backoffTm = setTimeout(() => {
      sess.backoffTm = null
      sess.backoffUsed = true
      if (session !== sess || !sess.pushOwed) return
      void runPush()
    }, PUSH_RETRY_MS)
  }
  // Pushes serialize on sess.pushChain: unserialized, an edit during a multi-chunk
  // push started a second push diffing from the same stale known, and the write
  // order (old chunk, newer batch, old chunk) reverted the newer value in the
  // cloud. Queued, each push diffs from the known the previous one stored.
  const enqueuePush = fn => {
    const run = () => fn()
    sess.pushChain = sess.pushChain.then(run, run)
    return sess.pushChain
  }
  const runPush = () => enqueuePush(async () => {
    if (!sess.ready || session !== sess) return
    try {
      await push(S())
      // A newer edit may have landed while this push was in flight: it has its own
      // debounce timer pending, and its debt is that timer's to clear.
      if (!sess.pushTm) {
        sess.pushOwed = false
        sess.backoffUsed = false
        if (sess.backoffTm) { clearTimeout(sess.backoffTm); sess.backoffTm = null }
      }
    } catch (e) {
      console.warn('[fb-sync] push failed', e)
      if (session !== sess) return // detached mid-flight: the debt died with the session
      sess.pushOwed = true
      schedulePushBackoff()
    }
  })
  // detach()'s sign-out flush: the raw push, once, with no retry bookkeeping: the
  // session is going away, so an owed-mark or a backoff would have nothing to serve.
  // It queues behind any push already in flight, so it writes the latest state last.
  // The state is captured NOW, synchronously: queued, this flush runs after
  // detach() has nulled the session (the old currency guard then dropped it
  // entirely, and the pending edit never reached the cloud) or after the next
  // account swapped the store (reading S() then would upload their profile
  // under this account). The snapshot is this account's last word, and push's
  // detachedFlush path lets it land. A sandbox copy is never captured: the
  // real profile is the tour's to hand back, still owner-marked on the device.
  sess.flushPush = () => {
    const state = S()
    const sandbox = inSandbox()
    return enqueuePush(() => (sandbox
      ? undefined
      : push(state, { detachedFlush: true }).catch(e => console.warn('[fb-sync] push failed', e))))
  }

  // ---- wake triggers: 'online' and return-to-visible re-check a hurt session
  // Installed BEFORE the initial load, so a load that throws still leaves them armed
  // on the half-built session (attach() marks it attachFailed). Removed by detach(),
  // so a signed-out or replaced session is never resurrected by an event.
  const onWake = () => {
    if (session !== sess) return
    if (sess.attachFailed || sess.snapshotFailed) {
      // The initial load never finished, or a snapshot listener died: the only sound
      // re-check is a fresh attach for the same uid (it detaches this session first).
      if (wakeAttachInFlight || !syncStore) return
      wakeAttachInFlight = true
      attach(syncStore, sess.uid)
        .catch(e => console.warn('[fb-sync] attach failed', e))
        .finally(() => { wakeAttachInFlight = false })
      return
    }
    if (sess.pushOwed) void runPush()
  }
  const onVisible = () => {
    if (typeof document !== 'undefined' && document.visibilityState && document.visibilityState !== 'visible') return
    onWake()
  }
  if (typeof globalThis.addEventListener === 'function') globalThis.addEventListener('online', onWake)
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', onVisible)
  sess.wakeOff = () => {
    if (typeof globalThis.removeEventListener === 'function') globalThis.removeEventListener('online', onWake)
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') document.removeEventListener('visibilitychange', onVisible)
  }

  // ---- initial load: upload-on-first-sign-in, else merge cloud into local
  const { exists, split, joined } = await readAll()
  // Signed out (or another account attached) while the read was in flight: this
  // result is stale and must not hydrate the store the new state owns.
  if (session !== sess) return
  // The tour's sandbox copy must never be merged or uploaded: wait for the real
  // profile to come back before touching local state.
  while (inSandbox() && session === sess) {
    await new Promise(resolve => {
      const off = useStore.subscribe(() => { if (!inSandbox() || session !== sess) { off(); resolve() } })
      // detach() resolves this too (see there): superseded or signed out with
      // no store change following must still settle the attach.
      sess.tourWake = () => { off(); resolve() }
    })
    sess.tourWake = null
  }
  if (session !== sess) return
  sess.remote = joined
  isolate() // no-op unless the tour deferred it; the store holds this account's copy
  if (!exists && Object.values(split.lists).every(m => m.size === 0)) {
    sess.known = { meta: null, lists: { workouts: new Map(), routines: new Map(), exercises: new Map(), bodyweight: new Map(), measurements: new Map() } }
    sess.ready = true
    clearStash(uid)
    await enqueuePush(() => push(S()))
    // The adopted copy is this account's now; make sure the owner field is
    // in the persisted profile, not only in the mirror mark, and the
    // fresh-placeholder flag is spent. Re-check currency first: the push
    // above may have been slow, and meanwhile another account may have
    // attached (the store now holds their copy, stamped theirs) or the
    // tour may have swapped in its sandbox copy. Stamping either would
    // name this account as the owner of a profile that is not theirs, and
    // the next switch would stash that profile under this account. The
    // mirror mark already names the right owner in both cases, and the
    // live session (or the tour-exit merge) stamps its own copy.
    if (session === sess && !inSandbox() && (S()?._fbOwner !== uid || S()?._fbFreshBase)) {
      const done = stampOwner(S(), uid)
      delete done._fbFreshBase
      useStore.getState().replaceState(done, false)
    }
  } else {
    sess.known = splitHashes(split)
    const local = S()
    // A fresh placeholder base (foreign account, no stash) must not win meta
    // fields over the cloud copy with its defaults: prefer the cloud side,
    // lists still union, so anything created during the load window survives.
    const merged = mergeStates(joined, local, freshBase ? { prefer: 'a' } : undefined)
    merged.active = local.active // a workout in progress is this device's alone
    merged._fbOwner = uid // the merge drops the device-local field; restore it
    delete merged._fbFreshBase // the load completed: no longer a placeholder
    if (entryHash(merged) !== entryHash(local)) useStore.getState().replaceState(merged, false)
    sess.ready = true
    clearStash(uid)
    await enqueuePush(() => push(useStore.getState().S))
  }

  // ---- live: snapshots from other devices merge in; our own pushes echo back identical
  const onSnap = async () => {
    if (!sess.ready || session !== sess) return
    // No hydration into the tour's sandbox copy; leaving the tour re-runs this.
    if (inSandbox()) return
    const fresh = await readAll().catch(() => null)
    // Re-check the sandbox AFTER the read, not just at entry: the tour may
    // have started while readAll was in flight, and hydrating then would merge
    // the remote change into the sandbox copy while advancing remote/known to
    // the fresh cloud state — on tour exit the re-read would look like an echo,
    // the change would never reach the real profile, and the exit push would
    // diff stale local state against known=fresh and write it back over the
    // remote change. Returning untouched leaves remote/known stale, so the
    // exit re-read hydrates it into the real profile instead.
    if (!fresh || session !== sess || inSandbox()) return
    if (entryHash(fresh.joined) === entryHash(sess.remote)) return // echo / no-op
    sess.remote = fresh.joined
    sess.known = splitHashes(fresh.split)
    const local = S()
    const merged = mergeStates(fresh.joined, local)
    merged.active = local.active
    merged._fbOwner = uid
    delete merged._fbFreshBase
    if (entryHash(merged) !== entryHash(local)) useStore.getState().replaceState(merged, false)
    await runPush() // converge: local-only extras go up, tombstoned docs go away
  }
  const onSnapError = e => {
    // A dead listener used to be swallowed by an empty callback: sync looked live
    // while nothing arrived. Mark it; the wake triggers re-check by re-attaching.
    console.warn('[fb-sync] snapshot error', e)
    sess.snapshotFailed = true
  }
  // A newer session may have superseded this one while the load above was in
  // flight (auth churn, or a wake re-attach racing it): installing listeners
  // now would strand them; their callbacks no-op on the session check but the
  // reads still cost. Only the live session installs.
  if (session !== sess) return
  sess.unsubs.push(fs.onSnapshot(userRef, onSnap, onSnapError))
  for (const c of ['workouts', 'routines', 'exercises', 'bodyweight', 'measurements']) {
    sess.unsubs.push(fs.onSnapshot(collRef(c), onSnap, onSnapError))
  }

  // ---- local changes go up, debounced, doc-diffed (in push)
  let wasSandbox = inSandbox()
  sess.storeOff = useStore.subscribe(() => {
    if (!sess.ready || session !== sess) return
    // Inside the tour nothing is owed: the visible copy is a stand-in. Leaving
    // the tour hands the real profile back in the same change: owe a push of it
    // and re-read the cloud, so whatever arrived during the tour hydrates now.
    if (inSandbox()) { wasSandbox = true; return }
    const exitedTour = wasSandbox
    wasSandbox = false
    sess.pushOwed = true // owed from this moment until a push is proven to have landed
    clearTimeout(sess.pushTm)
    sess.pushTm = setTimeout(() => { sess.pushTm = null; void runPush() }, PUSH_DEBOUNCE_MS)
    if (exitedTour) void onSnap()
  })
  // An edit that landed while the initial load was still in flight had no
  // subscription to owe it: if the current state differs from what the cloud is
  // believed to hold, push once now instead of waiting for the next edit.
  const cur = splitHashes(splitState(S()))
  const differs = cur.meta !== sess.known.meta
    || Object.entries(cur.lists).some(([coll, m]) => {
      const knownMap = sess.known.lists[coll] || new Map()
      return m.size !== knownMap.size || [...m].some(([k, v]) => knownMap.get(k) !== v)
    })
  if (differs && !inSandbox()) { sess.pushOwed = true; void runPush() }
}
