import { generateRegistrationOptions, verifyRegistrationResponse } from '@simplewebauthn/server'
import { randomBytes } from 'node:crypto'
import {
  credsOfUid, usernameOfUid, providerIdsOf, credsOf, validUsername,
  saveChallenge, takeChallenge, b64u, RP_ID, RP_NAME, ORIGIN,
} from './_lib.js'

// The Sign-in methods cores (list / link-options / link-verify / remove / unlink-google,
// plus the register core the register-verify route delegates to),
// served by the single [action].js function in this folder. They live in one
// underscore module (not a route, so it costs no function) because the Hobby
// plan caps a deployment at 12 Serverless Functions and four separate endpoint
// files pushed this deployment to 15. Each core takes { uid, db, auth } with the
// uid already proven by the dispatcher (bearerUid in _lib.js), exactly as the
// separate endpoint handlers did before the fold; URLs and payloads are
// unchanged.

// ---- list: POST (Bearer ID token) → { username, providers, passkeys: [{ id, createdAt, deviceType, backedUp }] }
//
// Settings → Sign-in methods reads the account's sign-in state from here, because the
// passkey collections are Admin-SDK-only (firestore.rules denies clients all access to
// them): the client cannot list its own credentials any other way. Only the caller's
// own record is ever read: the uid comes from the verified token, never from the body.
// The credential public key and counter stay server-side; the UI needs neither.
export async function listSignInMethods({ uid, db, auth }) {
  const [creds, nameRec, providers] = await Promise.all([
    credsOfUid(db, uid),
    usernameOfUid(db, uid),
    providerIdsOf(auth, uid),
  ])
  const passkeys = creds
    .map(c => ({ id: c.id, createdAt: c.createdAt || null, deviceType: c.deviceType || null, backedUp: !!c.backedUp }))
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
  return { status: 200, payload: { username: nameRec ? nameRec.username : null, providers, passkeys } }
}

// ---- link-options: POST (Bearer ID token) { username? } → { options, challengeId, username }
//
// The account-linking half of Settings → Sign-in methods: start a passkey registration
// for the account the caller is ALREADY signed into (a Google-first user adding their
// first passkey, or anyone adding a spare). Unlike register-options this never starts
// from a bare username claim: the uid comes from the verified ID token, and the
// username is either the one that uid already owns or a fresh one nobody owns.
// linkVerify below finishes the ceremony; the passkeyUsers record for a fresh username
// is only written there, inside the same transaction as the credential, so an
// abandoned ceremony cannot squat a name.
export async function linkOptions({ uid, reqBody, db, generate = generateRegistrationOptions }) {
  const existing = await usernameOfUid(db, uid)
  let name, userHandle, excludeCredentials = []
  if (existing) {
    const asked = typeof reqBody?.username === 'string' ? reqBody.username.trim() : ''
    if (asked && asked !== existing.username) {
      return { status: 409, payload: { error: `This account already has the username ${existing.username}` } }
    }
    name = existing.username
    userHandle = existing.userHandle
    excludeCredentials = (await credsOf(db, name)).map(c => ({ id: c.id, transports: c.transports || [] }))
  } else {
    name = typeof reqBody?.username === 'string' ? reqBody.username.trim() : ''
    if (!validUsername(name)) return { status: 400, payload: { error: 'Pick a username (letters, numbers, _ . -)' } }
    const taken = await db.collection('passkeyUsers').doc(name).get()
    if (taken.exists) return { status: 409, payload: { error: 'That username is taken. Pick another one' } }
    userHandle = b64u(randomBytes(32))
  }

  const options = await generate({
    rpName: RP_NAME,
    rpID: RP_ID,
    userID: Buffer.from(userHandle, 'base64url'),
    userName: name,
    attestationType: 'none',
    excludeCredentials,
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
  })
  const challengeId = await saveChallenge(db, 'linkreg', { uid, username: name, challenge: options.challenge, userHandle, newName: !existing })
  return { status: 200, payload: { options, challengeId, username: name } }
}

// ---- link-verify: POST (Bearer ID token) { challengeId, response } → { ok, username }
//
// Finishes what linkOptions started. The binding rules that make this a LINK and
// not a second account:
//   - the challenge was issued to one uid (linkOptions stored it) and only that same
//     uid, proven by a fresh ID token, may spend it;
//   - the passkeyUsers record and the credential are written in ONE transaction, and
//     the write aborts if the username has been claimed by a different uid meanwhile;
//   - no Firebase Auth user is ever created here and no custom token is minted: the
//     caller keeps the session (and the uid, and the data under users/{uid}) they
//     already have.
export async function linkVerify({ uid, reqBody, db, verify = verifyRegistrationResponse }) {
  const { challengeId, response } = reqBody || {}
  if (!response) return { status: 400, payload: { error: 'Missing passkey response' } }
  const ch = await takeChallenge(db, challengeId, 'linkreg')
  if (!ch) return { status: 400, payload: { error: 'That registration expired. Try again' } }
  if (ch.uid !== uid) return { status: 403, payload: { error: 'That registration was started by a different account' } }

  const verification = await verify({
    response, expectedChallenge: ch.challenge, expectedOrigin: ORIGIN, expectedRPID: RP_ID,
    // The options ask for user verification 'preferred'; the verifier defaults to
    // requiring it, which would reject a PIN-less security key the options allowed.
    requireUserVerification: false,
  })
  if (!verification.verified || !verification.registrationInfo) {
    return { status: 400, payload: { error: 'Passkey could not be verified' } }
  }
  const { credential, credentialBackedUp, credentialDeviceType } = verification.registrationInfo

  const mapRef = db.collection('passkeyUsers').doc(ch.username)
  const credRef = db.collection('passkeys').doc(credential.id)
  let conflict = null
  await db.runTransaction(async tx => {
    const mapSnap = await tx.get(mapRef)
    const credSnap = await tx.get(credRef)
    // Credential ids are not secret (login-options hands them out), so a response
    // carrying somebody else's credential id must never overwrite their document:
    // an existing credential is a conflict, whoever it belongs to.
    if (credSnap.exists) { conflict = 'That passkey is already registered'; return }
    if (mapSnap.exists && mapSnap.data().uid !== uid) { conflict = 'That username is taken. Pick another one'; return }
    if (!mapSnap.exists) tx.set(mapRef, { uid, userHandle: ch.userHandle, createdAt: Date.now() })
    tx.set(credRef, {
      uid, username: ch.username,
      publicKey: b64u(credential.publicKey),
      counter: credential.counter || 0,
      transports: response.response?.transports || [],
      backedUp: !!credentialBackedUp,
      deviceType: credentialDeviceType || null,
      createdAt: Date.now(),
    })
  })
  if (conflict) return { status: 409, payload: { error: conflict } }
  return { status: 200, payload: { ok: true, username: ch.username } }
}

// ---- remove: POST (Bearer ID token) { credentialId } → { ok, passkeys }
//
// Removes ONE of the caller's own passkey credentials (Settings → Sign-in methods).
// Ownership is checked against the credential's stored uid, never the username in the
// body (there is none); a credential id that is missing or belongs to someone else is
// the same 404, so the endpoint cannot be used to probe other accounts.
//
// LOCKOUT GUARD: the delete is refused when this passkey is the account's last way in:
// no other passkey credential and no Google provider on the Auth user (checked via
// the Admin SDK, not the client's say-so). The passkeyUsers username record is kept on
// purpose: the name stays the account's, and a passkey can be re-added later through
// linkOptions under it.
export async function removePasskey({ uid, reqBody, db, auth }) {
  const credentialId = typeof reqBody?.credentialId === 'string' ? reqBody.credentialId : ''
  if (!credentialId) return { status: 400, payload: { error: 'Missing credentialId' } }
  const ref = db.collection('passkeys').doc(credentialId)
  const snap = await ref.get()
  if (!snap.exists || snap.data().uid !== uid) {
    return { status: 404, payload: { error: 'Passkey not found' } }
  }
  // The guard serializes this against unlinkGoogle (and another removal): the two
  // operations read different ground truths (the credential list here, the provider
  // list there), so interleaved across tabs each could see the other method still
  // present, both proceed, and leave the account with no way in at all.
  const release = await acquireMethodGuard(db, uid)
  if (!release) return { status: 409, payload: { error: 'Another sign-in change is in progress. Try again in a moment' } }
  try {
    const providers = await providerIdsOf(auth, uid)
    // The lockout check and the delete run in ONE transaction over the caller's
    // credential list: checked-then-deleted outside one, two parallel removals of
    // the account's last two passkeys would each see one remaining, both pass,
    // and lock the account out between them.
    let result = null
    await db.runTransaction(async tx => {
      const credsSnap = await tx.get(db.collection('passkeys').where('uid', '==', uid))
      const remaining = credsSnap.docs.filter(d => d.id !== credentialId).length
      if (remaining === 0 && !providers.includes('google.com')) {
        result = { status: 409, payload: { error: 'That passkey is your only way in. Link Google or add another passkey first' } }
        return
      }
      tx.delete(ref)
      result = { status: 200, payload: { ok: true, passkeys: remaining } }
    })
    return result
  } finally { await release() }
}

// ---- the last-method guard shared by removePasskey and unlinkGoogle
//
// One Firestore doc per account, claimed in a transaction: while a claim is fresh
// (30 s, far longer than either operation takes) the other operation is refused with
// a plain "try again", so the two can never interleave on stale reads. A crashed
// holder blocks sign-in changes for at most that window, never forever.
const METHOD_GUARD_TTL_MS = 30000
async function acquireMethodGuard(db, uid) {
  const ref = db.collection('passkeyGuards').doc(uid)
  const token = b64u(randomBytes(16))
  let held = false
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref)
    if (snap.exists && Date.now() - (snap.data().at || 0) < METHOD_GUARD_TTL_MS) { held = true; return }
    tx.set(ref, { token, at: Date.now() })
  })
  if (held) return null
  return async () => {
    await db.runTransaction(async tx => {
      const snap = await tx.get(ref)
      if (snap.exists && snap.data().token === token) tx.delete(ref)
    }).catch(() => { /* the claim expires on its own */ })
  }
}

// ---- unlink-google: POST (Bearer ID token) {} → { ok }
//
// Unlinking Google used to call Firebase Auth straight from the browser, checking
// nothing: with Google linked and one passkey left, a tab holding a stale list could
// unlink Google after another tab removed the passkey, leaving no way in. The unlink
// therefore runs here, under the same guard as passkey removal, and is refused while
// no passkey credential remains. The Admin SDK performs the unlink itself.
export async function unlinkGoogle({ uid, db, auth }) {
  const release = await acquireMethodGuard(db, uid)
  if (!release) return { status: 409, payload: { error: 'Another sign-in change is in progress. Try again in a moment' } }
  try {
    const creds = await credsOfUid(db, uid)
    if (!creds.length) {
      return { status: 409, payload: { error: 'That Google sign-in is your only way in. Add a passkey first' } }
    }
    const providers = await providerIdsOf(auth, uid)
    if (!providers.includes('google.com')) return { status: 200, payload: { ok: true } }
    await auth.updateUser(uid, { providersToUnlink: ['google.com'] })
    return { status: 200, payload: { ok: true } }
  } finally { await release() }
}

// ---- register: the register-verify route's core
// POST { username, challengeId, response } → { token, uid, username }
//
// First registration for a username creates the Firebase Auth user; the custom token
// in the reply is what the browser signs in with (signInWithCustomToken). The map
// record and the credential land in ONE transaction that refuses an existing
// credential id (ids are public: login-options hands them out, so a response carrying
// a victim's id must never overwrite their document) and a username claimed by
// another uid meanwhile. An Auth user created for an attempt that then conflicts or
// fails is deleted again, so the name is never left pointing at an account with no
// credential, locked until somebody edits Firestore by hand.
// Transaction errors that prove the commit did NOT land and cannot land
// later (gRPC codes, numeric from the Admin SDK or string form): the
// request was rejected, or the transaction aborted. Everything else —
// deadline, unavailable, internal, unknown, cancelled, no code at all —
// is ambiguous: the commit may still be in flight and land after a
// re-read that saw no map yet.
const DEFINITE_ABORT_CODES = new Set([
  3, 5, 6, 7, 8, 9, 10, 11, 12, 16,
  'invalid-argument', 'not-found', 'already-exists', 'permission-denied',
  'resource-exhausted', 'failed-precondition', 'aborted', 'out-of-range',
  'unimplemented', 'unauthenticated',
])
const isDefiniteAbort = e => {
  const code = e?.code
  return DEFINITE_ABORT_CODES.has(typeof code === 'string' ? code.toLowerCase().replace(/^firestore\//, '') : code)
}

export async function registerPasskey({ name, challengeId, response, bearer, db, auth, verify = verifyRegistrationResponse }) {
  const ch = await takeChallenge(db, challengeId, 'reg')
  if (!ch || ch.username !== name) return { status: 400, payload: { error: 'That registration expired. Try again' } }

  const mapRef = db.collection('passkeyUsers').doc(name)
  const mapSnap = await mapRef.get()
  if (mapSnap.exists && bearer !== mapSnap.data().uid) {
    return { status: 409, payload: { error: 'That username already has a passkey' } }
  }

  const verification = await verify({
    response, expectedChallenge: ch.challenge, expectedOrigin: ORIGIN, expectedRPID: RP_ID,
    requireUserVerification: false, // options ask 'preferred'; see linkVerify
  })
  if (!verification.verified || !verification.registrationInfo) {
    return { status: 400, payload: { error: 'Passkey could not be verified' } }
  }
  const { credential, credentialBackedUp, credentialDeviceType } = verification.registrationInfo
  const credRef = db.collection('passkeys').doc(credential.id)
  // Checked before any Auth user is created, and again inside the transaction below
  // for the race: an existing credential id is never overwritten.
  if ((await credRef.get()).exists) {
    return { status: 409, payload: { error: 'That passkey is already registered' } }
  }

  let uid, userHandle, createdUser = false
  if (mapSnap.exists) {
    uid = mapSnap.data().uid; userHandle = mapSnap.data().userHandle
  } else {
    const user = await auth.createUser({ displayName: name })
    uid = user.uid; userHandle = ch.userHandle; createdUser = true
  }

  try {
    let conflict = null
    await db.runTransaction(async tx => {
      const mapNow = await tx.get(mapRef)
      const credNow = await tx.get(credRef)
      if (credNow.exists) { conflict = 'That passkey is already registered'; return }
      if (mapNow.exists && mapNow.data().uid !== uid) { conflict = 'That username already has a passkey'; return }
      if (!mapNow.exists) tx.set(mapRef, { uid, userHandle, createdAt: Date.now() })
      tx.set(credRef, {
        uid, username: name,
        publicKey: b64u(credential.publicKey),
        counter: credential.counter || 0,
        transports: response.response?.transports || [],
        backedUp: !!credentialBackedUp,
        deviceType: credentialDeviceType || null,
        createdAt: Date.now(),
      })
    })
    if (conflict) {
      if (createdUser) await auth.deleteUser(uid).catch(() => {})
      return { status: 409, payload: { error: conflict } }
    }
  } catch (e) {
    if (createdUser) {
      // runTransaction can throw after actually committing (the ack is lost):
      // the map and credential may already point at this uid, and deleting
      // the Auth user then would lock the name forever. Delete the orphan
      // only when the map does not name this uid AND the error proves the
      // commit cannot still land (isDefiniteAbort): on an ambiguous error
      // the commit may be in flight past this re-read, and deleting now
      // would leave the late-landing map pointing at a deleted uid. If the
      // re-read itself fails, keep the user too — a leaked orphan is
      // recoverable (the name stays free if nothing landed), a locked
      // name is not.
      let committed = false
      try {
        const now = await mapRef.get()
        committed = now.exists && now.data().uid === uid
      } catch { committed = true }
      if (!committed && isDefiniteAbort(e)) await auth.deleteUser(uid).catch(() => {})
    }
    throw e
  }
  const token = await auth.createCustomToken(uid)
  return { status: 200, payload: { token, uid, username: name } }
}
