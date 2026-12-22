// Firestore access for the friends leaderboard. Two hard constraints shape this
// file:
// 1. Lazy loading. Nothing here imports the firebase SDK at module load. Every
//    entry point dynamic-imports it on first use, so installs that never open
//    Friends pay zero bundle bytes (the imports land in their own chunks).
// 2. Offline. The database is opened with persistentLocalCache (IndexedDB), so
//    cached standings display offline and queued writes sync on reconnect. No
//    custom queue is built: that is the SDK's job.
//
// When the env config is missing, friendsEnabled() is false and no UI path ever
// calls into this file.

import type { FirebaseApp } from 'firebase/app'
import type { Auth } from 'firebase/auth'
import type { DocumentSnapshot, Firestore } from 'firebase/firestore'

import { firebaseConfig } from './leaderboard-config.ts'

/** What the client computes from local data and uploads (Phase 2 fills the numbers). */
export type MemberStats = {
  name: string
  weekKey: string // ISO week of the member's latest workout, '' when never worked out
  streak: number
  workoutsWeek: number
  volumeLbsWeek: number // tonnage in lbs, the canonical unit
  lastWorkoutDate: string | null // ISO date
}

/** A member doc read back from Firestore, converted to plain JSON-friendly values. */
export type LeagueMember = MemberStats & {
  uid: string
  updatedAt: string // ISO, from the doc's server timestamp
}

export type LeagueInfo = { name: string }

// Crockford base32: 32 chars, 5 bits each, no lookalikes (0/O, 1/I/L, U). 256 % 32 == 0,
// so crypto.getRandomValues bytes map onto it with no modulo bias.
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** A non-guessable invite code. The code is the league document id and the secret. */
export function makeInviteCode(length = 10): string {
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  let out = ''
  for (const b of bytes) out += CODE_ALPHABET.charAt(b % CODE_ALPHABET.length)
  return out
}

let app: FirebaseApp | null = null
let db: Firestore | null = null
let auth: Auth | null = null
let fs: typeof import('firebase/firestore') | null = null
let authMod: typeof import('firebase/auth') | null = null
let initPromise: Promise<void> | null = null

/** One-time setup: load the SDK lazily, open Firestore with IndexedDB cache, sign in anonymously. */
async function init(): Promise<void> {
  if (initPromise) return initPromise
  initPromise = (async () => {
    const cfg = firebaseConfig()
    if (!cfg) throw new Error('friends leaderboard: firebase config is missing')
    const appMod = await import('firebase/app')
    authMod = await import('firebase/auth')
    fs = await import('firebase/firestore')
    app = appMod.initializeApp(cfg)
    auth = authMod.getAuth(app)
    db = fs.initializeFirestore(app, {
      // Offline first: cached standings render with the PC's server unreachable,
      // and writes made offline queue in IndexedDB and sync on reconnect.
      localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }),
    })
    // Anonymous auth gives every install a uid with no sign-in screen. A session
    // from a previous visit is restored from IndexedDB; only sign in when none is.
    const a = auth
    const am = authMod
    if (a && !a.currentUser) {
      await new Promise<void>((resolve, reject) => {
        const stop = am!.onAuthStateChanged(a, (user) => {
          stop()
          if (user) resolve()
          else am!.signInAnonymously(a).then(() => resolve(), reject)
        })
      })
    }
  })().catch((err) => {
    initPromise = null // a failed setup should be retryable
    throw err
  })
  return initPromise
}

async function needDb(): Promise<{ db: Firestore; fs: typeof import('firebase/firestore'); uid: string }> {
  await init()
  const uid = auth?.currentUser?.uid
  if (!db || !fs || !uid) throw new Error('friends leaderboard: not initialised')
  return { db, fs, uid }
}

/** This install's anonymous uid, or null before the first init. */
export async function myUid(): Promise<string | null> {
  await init().catch(() => {})
  return auth?.currentUser?.uid ?? null
}

function toMember(d: DocumentSnapshot): LeagueMember {
  const data = (d.data() ?? {}) as Record<string, unknown>
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  const str = (v: unknown): string => (typeof v === 'string' ? v : '')
  const updated = data.updatedAt as { toDate?: () => Date } | null
  return {
    uid: d.id,
    name: str(data.name),
    weekKey: str(data.weekKey),
    streak: num(data.streak),
    workoutsWeek: num(data.workoutsWeek),
    volumeLbsWeek: num(data.volumeLbsWeek),
    lastWorkoutDate: typeof data.lastWorkoutDate === 'string' ? data.lastWorkoutDate : null,
    updatedAt: updated?.toDate?.()?.toISOString() ?? '',
  }
}

/**
 * Create a league: the invite code becomes the league document id. Writes the
 * league doc and this install's member doc. Returns the code and the league name.
 */
export async function createLeague(leagueName: string, displayName: string): Promise<{ inviteCode: string; name: string }> {
  const { db: database, fs: f, uid } = await needDb()
  const code = makeInviteCode()
  await f.setDoc(f.doc(database, `leagues/${code}`), { name: leagueName, createdAt: f.serverTimestamp() })
  await f.setDoc(f.doc(database, `leagues/${code}/members/${uid}`), {
    ...statsForNewMember(displayName),
    updatedAt: f.serverTimestamp(),
  })
  return { inviteCode: code, name: leagueName }
}

/**
 * Join with an invite code. Returns null when no league has that code (the code
 * is the secret, so a miss simply means "not found"). Writing happens only to
 * this install's own member doc.
 */
export async function joinLeague(inviteCode: string, displayName: string): Promise<LeagueInfo | null> {
  const { db: database, fs: f, uid } = await needDb()
  const code = inviteCode.trim().toUpperCase()
  const league = await f.getDoc(f.doc(database, `leagues/${code}`))
  if (!league.exists()) return null
  await f.setDoc(f.doc(database, `leagues/${code}/members/${uid}`), {
    ...statsForNewMember(displayName),
    updatedAt: f.serverTimestamp(),
  })
  const name = (league.data() as { name?: unknown } | undefined)?.name
  return { name: typeof name === 'string' ? name : '' }
}

/** Leave: remove this install's member doc. The league itself stays for others. */
export async function leaveLeague(inviteCode: string): Promise<void> {
  const { db: database, fs: f, uid } = await needDb()
  await f.deleteDoc(f.doc(database, `leagues/${inviteCode.trim().toUpperCase()}/members/${uid}`))
}

/** Rename myself: update the name field of this install's member doc. */
export async function renameSelf(inviteCode: string, name: string): Promise<void> {
  const { db: database, fs: f, uid } = await needDb()
  await f.updateDoc(f.doc(database, `leagues/${inviteCode.trim().toUpperCase()}/members/${uid}`), { name })
}

/**
 * Write this install's own member doc with freshly computed stats (Phase 2).
 * weekKey and dates come from the workout data, not the upload clock.
 */
export async function writeMemberStats(inviteCode: string, stats: MemberStats): Promise<void> {
  const { db: database, fs: f, uid } = await needDb()
  await f.setDoc(f.doc(database, `leagues/${inviteCode.trim().toUpperCase()}/members/${uid}`), {
    ...stats,
    updatedAt: f.serverTimestamp(),
  })
}

/**
 * Live standings for a league. Returns an unsubscribe function. Docs arrive in
 * arbitrary order; the UI sorts them per board.
 */
export function subscribeMembers(inviteCode: string, onData: (members: LeagueMember[]) => void, onError?: (err: Error) => void): () => void {
  let unsub: (() => void) | null = null
  let cancelled = false
  void init().then(() => {
    if (cancelled || !db || !fs) return
    const snap = fs.collection(db, `leagues/${inviteCode.trim().toUpperCase()}/members`)
    unsub = fs.onSnapshot(snap, (s) => onData(s.docs.map(toMember)), (e) => onError?.(e))
  }).catch((err) => onError?.(err instanceof Error ? err : new Error(String(err))))
  return () => {
    cancelled = true
    unsub?.()
  }
}

/** Zeroed stats for a brand-new member doc; Phase 2 replaces them on first upload. */
function statsForNewMember(name: string): MemberStats {
  return { name, weekKey: '', streak: 0, workoutsWeek: 0, volumeLbsWeek: 0, lastWorkoutDate: null }
}