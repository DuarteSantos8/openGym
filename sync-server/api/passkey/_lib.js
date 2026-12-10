// Shared plumbing for the /api/passkey/* Vercel functions.
//
// Why these exist: Firebase Auth has no passkey sign-in, and Firestore alone cannot run a
// WebAuthn ceremony: something server-side must issue challenges, verify responses and,
// on success, mint the Firebase custom token the browser signs in with. That something is
// these four small functions (@simplewebauthn/server + firebase-admin), NOT Cloud
// Functions, so the Firebase project stays on the free Spark plan (no Blaze billing).
//
// Credentials come only from the FIREBASE_SERVICE_ACCOUNT env var (the service-account
// JSON, as one string) set in the Vercel project, never from a file, never committed.
//
// Data (Firestore, Admin SDK only: firestore.rules denies clients all access):
//   passkeyUsers/{username}     { uid, userHandle, createdAt }
//   passkeys/{credentialId}     { uid, username, publicKey, counter, transports, ... }
//   passkeyChallenges/{id}      { kind, challenge, username, userHandle, expiresAt }
import { initializeApp, cert, getApps } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore, Timestamp } from 'firebase-admin/firestore'
import { randomUUID } from 'node:crypto'

export const RP_ID = process.env.WEBAUTHN_RP_ID || 'your-app.vercel.app'
export const ORIGIN = process.env.WEBAUTHN_ORIGIN || 'https://your-app.vercel.app'
export const RP_NAME = process.env.WEBAUTHN_RP_NAME || 'openGym'
const CHALLENGE_TTL_MS = 5 * 60 * 1000

let dbCache = null
export function admin() {
  if (!getApps().length) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT
    if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT env var is not set on the Vercel project')
    initializeApp({ credential: cert(JSON.parse(raw)) })
  }
  if (!dbCache) dbCache = getFirestore()
  return { auth: getAuth(), db: dbCache }
}

export const send = (res, status, obj) => res.status(status).json(obj)

export async function body(req) {
  if (req.body && typeof req.body === 'object') return req.body
  if (typeof req.body === 'string' && req.body) { try { return JSON.parse(req.body) } catch { return {} } }
  const chunks = []
  for await (const c of req) chunks.push(c)
  if (!chunks.length) return {}
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { return {} }
}

// The username becomes a Firestore document id (passkeyUsers/{username}), so names
// Firestore itself refuses as ids are refused here with the plain 400, not a 500 from
// the doc() call: '.' and '..' alone, and anything wrapped in double underscores
// (Firestore's reserved pattern).
export const validUsername = name => typeof name === 'string'
  && /^[A-Za-z0-9_.-]{1,40}$/.test(name.trim())
  && !/^\.{1,2}$/.test(name.trim())
  && !/^__.*__$/.test(name.trim())
export const b64u = buf => Buffer.from(buf).toString('base64url')
export const fromB64u = s => Buffer.from(s, 'base64url')

export async function saveChallenge(db, kind, data) {
  const id = randomUUID()
  // expiresAt is a Firestore Timestamp (not epoch millis) so a TTL policy on the field
  // can sweep abandoned challenges: login-options is unauthenticated and writes one doc
  // per call, and nothing else ever deletes the ones nobody spends (docs/FIREBASE_SYNC.md
  // carries the one-time console step).
  await db.collection('passkeyChallenges').doc(id).set({ ...data, kind, expiresAt: Timestamp.fromMillis(Date.now() + CHALLENGE_TTL_MS) })
  return id
}

/** Read + delete a challenge (single use). Null when missing, expired or the wrong kind. */
export async function takeChallenge(db, id, kind) {
  if (!id) return null
  const ref = db.collection('passkeyChallenges').doc(String(id))
  // Read and delete in ONE transaction: get-then-delete outside one let two concurrent
  // requests carrying the same challengeId both read the document and both receive the
  // challenge, so a replayed response could pass verification inside the race window.
  const d = await db.runTransaction(async tx => {
    const snap = await tx.get(ref)
    if (!snap.exists) return null
    tx.delete(ref)
    return snap.data()
  })
  if (!d) return null
  // expiresAt is a Timestamp now; epoch millis from an older deploy still reads.
  const expiresAt = typeof d.expiresAt?.toMillis === 'function' ? d.expiresAt.toMillis() : d.expiresAt
  if (d.kind !== kind || Date.now() > expiresAt) return null
  return d
}

export async function credsOf(db, username) {
  const snap = await db.collection('passkeys').where('username', '==', username).get()
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
}

/** Every passkey credential owned by a Firebase uid (the account-linking view: a
 *  Google-first account has credentials but the client cannot be trusted to name them). */
export async function credsOfUid(db, uid) {
  const snap = await db.collection('passkeys').where('uid', '==', uid).get()
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
}

/** The passkeyUsers record owned by a Firebase uid, or null: { username, uid, userHandle }.
 *  The collection is keyed by username, so this is a lookup by the uid field. */
export async function usernameOfUid(db, uid) {
  const snap = await db.collection('passkeyUsers').where('uid', '==', uid).limit(1).get()
  if (snap.empty) return null
  const d = snap.docs[0]
  return { username: d.id, ...d.data() }
}

/** The provider ids on a Firebase Auth user (e.g. ['google.com']), via the Admin SDK.
 *  This is the server's ground truth for "is Google linked", which the remove-passkey
 *  lockout guard counts: a client claim about it is never trusted. */
export async function providerIdsOf(auth, uid) {
  try {
    const user = await auth.getUser(uid)
    return (user.providerData || []).map(p => p.providerId)
  } catch { return [] }
}

/** The Firebase uid behind a request's bearer ID token, or null. */
export async function bearerUid(req, auth) {
  const h = req.headers?.authorization || ''
  if (!h.startsWith('Bearer ')) return null
  try { const t = await auth.verifyIdToken(h.slice(7)); return t.uid } catch { return null }
}

export function handler(fn) {
  return async (req, res) => {
    if (req.method !== 'POST') return send(res, 405, { error: 'POST only' })
    try { await fn(req, res) }
    catch (e) { console.error(e); if (!res.headersSent) send(res, 500, { error: 'Server error' }) }
  }
}
