// Tests for the account-linking passkey endpoints (list / link-options / link-verify /
// remove). Run with: node --test tests/passkey-methods.test.mjs  (from sync-server/, after
// npm install)
//
// The endpoint cores take { uid, db, auth } with the uid already proven by the handler
// (bearerUid in _lib.js, shared with the older endpoints), so these tests drive the
// cores against an in-memory Firestore/Auth fake and pin the rules that matter:
//   - a list only ever shows the caller's own credentials, without public keys;
//   - link-verify binds the credential AND the username to the caller's existing uid,
//     creates no Auth user, and refuses a challenge issued to a different uid;
//   - remove only touches the caller's own credentials and never the account's last
//     remaining sign-in method (the lockout guard).
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { listSignInMethods, linkOptions, linkVerify, removePasskey, unlinkGoogle, registerPasskey } from '../api/passkey/_methods.js'
import { validUsername, saveChallenge, takeChallenge } from '../api/passkey/_lib.js'

// ---- in-memory Firestore fake: just the surface _lib.js and the endpoints use
function fakeDb(seed = {}) {
  const store = new Map() // "coll/id" -> data
  for (const [coll, docs] of Object.entries(seed)) {
    for (const [id, data] of Object.entries(docs)) store.set(`${coll}/${id}`, { ...data })
  }
  const ref = (coll, id) => ({
    _coll: coll, id,
    async get() { const d = store.get(`${coll}/${id}`); return { exists: d !== undefined, id, data: () => d } },
    async set(data) { store.set(`${coll}/${id}`, { ...data }) },
    async update(data) { store.set(`${coll}/${id}`, { ...store.get(`${coll}/${id}`), ...data }) },
    async delete() { store.delete(`${coll}/${id}`) },
  })
  const query = (coll, filters, limitN) => ({
    where(field, op, value) { return query(coll, [...filters, [field, value]], limitN) },
    limit(n) { return query(coll, filters, n) },
    async get() {
      let docs = []
      for (const [key, data] of store) {
        const [c, id] = key.split('/')
        if (c !== coll) continue
        if (filters.every(([f, v]) => data[f] === v)) docs.push({ id, data: () => data })
      }
      if (limitN) docs = docs.slice(0, limitN)
      return { docs, empty: docs.length === 0 }
    },
  })
  return {
    _store: store,
    collection(coll) {
      return {
        doc: id => ref(coll, String(id)),
        where: (field, op, value) => query(coll, [[field, value]], null),
      }
    },
    async runTransaction(fn) {
      const tx = {
        get: r => r.get(),
        set: (r, data) => { store.set(`${r._coll}/${r.id}`, { ...data }) },
        delete: r => { store.delete(`${r._coll}/${r.id}`) },
      }
      return fn(tx) // the real runTransaction resolves with the callback result
    },
  }
}

const fakeAuth = (providersByUid = {}) => {
  const calls = { created: [], deleted: [], unlinked: [] }
  return {
    calls,
    async getUser(uid) {
      if (!(uid in providersByUid)) throw new Error('no such user')
      return { providerData: providersByUid[uid].map(providerId => ({ providerId })) }
    },
    async createUser({ displayName }) {
      const uid = `uid-new-${calls.created.length + 1}`
      calls.created.push({ uid, displayName })
      return { uid }
    },
    async deleteUser(uid) { calls.deleted.push(uid) },
    async updateUser(uid, patch) { calls.unlinked.push([uid, patch]) },
    async createCustomToken(uid) { return `token-for-${uid}` },
  }
}

const UID = 'uid-alex'
const OTHER = 'uid-someone-else'
const genStub = async () => ({ challenge: 'challenge-abc' })
const verifyStub = async () => ({
  verified: true,
  registrationInfo: {
    credential: { id: 'cred-new', publicKey: new Uint8Array([9, 8, 7]), counter: 0 },
    credentialBackedUp: true, credentialDeviceType: 'multiDevice',
  },
})

describe('listSignInMethods', () => {
  it('returns only the caller\'s credentials, shaped for the UI, plus username and providers', async () => {
    const db = fakeDb({
      passkeyUsers: { Alex: { uid: UID, userHandle: 'h1' } },
      passkeys: {
        'cred-1': { uid: UID, username: 'Alex', publicKey: 'SECRET', counter: 3, createdAt: 100, deviceType: 'singleDevice', backedUp: false },
        'cred-2': { uid: OTHER, username: 'Other', publicKey: 'SECRET2', createdAt: 200 },
      },
    })
    const { status, payload } = await listSignInMethods({ uid: UID, db, auth: fakeAuth({ [UID]: ['google.com'] }) })
    assert.equal(status, 200)
    assert.equal(payload.username, 'Alex')
    assert.deepEqual(payload.providers, ['google.com'])
    assert.equal(payload.passkeys.length, 1)
    assert.equal(payload.passkeys[0].id, 'cred-1')
    assert.equal('publicKey' in payload.passkeys[0], false)
    assert.equal('counter' in payload.passkeys[0], false)
  })

  it('a Google-first account lists no username and no passkeys', async () => {
    const db = fakeDb({})
    const { payload } = await listSignInMethods({ uid: OTHER, db, auth: fakeAuth({ [OTHER]: ['google.com'] }) })
    assert.equal(payload.username, null)
    assert.deepEqual(payload.passkeys, [])
  })
})

describe('linkOptions', () => {
  it('a Google-first user can start with a fresh username; the challenge is bound to their uid', async () => {
    const db = fakeDb({})
    const { status, payload } = await linkOptions({ uid: OTHER, reqBody: { username: 'NewName' }, db, generate: genStub })
    assert.equal(status, 200)
    assert.equal(payload.username, 'NewName')
    const challenges = [...db._store.entries()].filter(([k]) => k.startsWith('passkeyChallenges/'))
    assert.equal(challenges.length, 1)
    assert.equal(challenges[0][1].uid, OTHER)
    assert.equal(challenges[0][1].newName, true)
    // No passkeyUsers record yet: an abandoned ceremony must not squat the name.
    assert.equal(db._store.has('passkeyUsers/NewName'), false)
  })

  it('refuses a username somebody else owns', async () => {
    const db = fakeDb({ passkeyUsers: { Alex: { uid: UID, userHandle: 'h1' } } })
    const { status } = await linkOptions({ uid: OTHER, reqBody: { username: 'Alex' }, db, generate: genStub })
    assert.equal(status, 409)
  })

  it('an account with a username adds under it, and a different asked name is refused', async () => {
    const db = fakeDb({
      passkeyUsers: { Alex: { uid: UID, userHandle: 'h1' } },
      passkeys: { 'cred-1': { uid: UID, username: 'Alex', transports: ['internal'] } },
    })
    const ok = await linkOptions({ uid: UID, reqBody: {}, db, generate: genStub })
    assert.equal(ok.status, 200)
    assert.equal(ok.payload.username, 'Alex')
    const bad = await linkOptions({ uid: UID, reqBody: { username: 'Other' }, db, generate: genStub })
    assert.equal(bad.status, 409)
  })
})

describe('linkVerify', () => {
  async function started(db, uid, username) {
    const { payload } = await linkOptions({ uid, reqBody: { username }, db, generate: genStub })
    return payload.challengeId
  }

  it('binds the credential and the username to the caller\'s existing uid', async () => {
    const db = fakeDb({})
    const challengeId = await started(db, OTHER, 'NewName')
    const { status, payload } = await linkVerify({ uid: OTHER, reqBody: { challengeId, response: { id: 'cred-new', response: {} } }, db, verify: verifyStub })
    assert.equal(status, 200)
    assert.equal(payload.username, 'NewName')
    assert.equal(db._store.get('passkeyUsers/NewName').uid, OTHER)
    assert.equal(db._store.get('passkeys/cred-new').uid, OTHER)
    assert.equal(db._store.get('passkeys/cred-new').username, 'NewName')
  })

  it('refuses a challenge issued to a different uid and writes nothing', async () => {
    const db = fakeDb({})
    const challengeId = await started(db, OTHER, 'NewName')
    const { status } = await linkVerify({ uid: UID, reqBody: { challengeId, response: { id: 'cred-new', response: {} } }, db, verify: verifyStub })
    assert.equal(status, 403)
    assert.equal(db._store.has('passkeys/cred-new'), false)
    assert.equal(db._store.has('passkeyUsers/NewName'), false)
  })

  it('aborts when the username was claimed by another uid between options and verify', async () => {
    const db = fakeDb({})
    const challengeId = await started(db, OTHER, 'NewName')
    db._store.set('passkeyUsers/NewName', { uid: UID, userHandle: 'hx' }) // claimed meanwhile
    const { status } = await linkVerify({ uid: OTHER, reqBody: { challengeId, response: { id: 'cred-new', response: {} } }, db, verify: verifyStub })
    assert.equal(status, 409)
    assert.equal(db._store.get('passkeyUsers/NewName').uid, UID)
    assert.equal(db._store.has('passkeys/cred-new'), false)
  })

  it('an unknown or spent challenge is a plain 400', async () => {
    const db = fakeDb({})
    const { status } = await linkVerify({ uid: OTHER, reqBody: { challengeId: 'nope', response: { id: 'x', response: {} } }, db, verify: verifyStub })
    assert.equal(status, 400)
  })
})

describe('removePasskey (lockout guard + ownership)', () => {
  const seed = () => ({
    passkeys: {
      'cred-1': { uid: UID, username: 'Alex' },
      'cred-2': { uid: UID, username: 'Alex' },
      'cred-9': { uid: OTHER, username: 'Other' },
    },
  })

  it('removes one of two passkeys', async () => {
    const db = fakeDb(seed())
    const { status, payload } = await removePasskey({ uid: UID, reqBody: { credentialId: 'cred-1' }, db, auth: fakeAuth({ [UID]: [] }) })
    assert.equal(status, 200)
    assert.equal(payload.passkeys, 1)
    assert.equal(db._store.has('passkeys/cred-1'), false)
  })

  it('refuses to remove the last passkey when nothing else is linked', async () => {
    const db = fakeDb({ passkeys: { 'cred-1': { uid: UID, username: 'Alex' } } })
    const { status } = await removePasskey({ uid: UID, reqBody: { credentialId: 'cred-1' }, db, auth: fakeAuth({ [UID]: [] }) })
    assert.equal(status, 409)
    assert.equal(db._store.has('passkeys/cred-1'), true)
  })

  it('allows removing the last passkey when Google is linked', async () => {
    const db = fakeDb({ passkeys: { 'cred-1': { uid: UID, username: 'Alex' } } })
    const { status, payload } = await removePasskey({ uid: UID, reqBody: { credentialId: 'cred-1' }, db, auth: fakeAuth({ [UID]: ['google.com'] }) })
    assert.equal(status, 200)
    assert.equal(payload.passkeys, 0)
  })

  it('another account\'s credential is a 404 and stays put', async () => {
    const db = fakeDb(seed())
    const { status } = await removePasskey({ uid: UID, reqBody: { credentialId: 'cred-9' }, db, auth: fakeAuth({ [UID]: [] }) })
    assert.equal(status, 404)
    assert.equal(db._store.has('passkeys/cred-9'), true)
  })
})


describe('linkVerify credential ownership', () => {
  it('refuses a credential id that already belongs to another account, overwriting nothing', async () => {
    // Credential ids are public (login-options hands them out): a response carrying a
    // victim's id with the attacker's key must not replace the victim's document.
    const db = fakeDb({ passkeys: { 'cred-new': { uid: UID, username: 'Alex', publicKey: 'VICTIM-KEY' } } })
    const { payload } = await linkOptions({ uid: OTHER, reqBody: { username: 'NewName' }, db, generate: genStub })
    const { status } = await linkVerify({ uid: OTHER, reqBody: { challengeId: payload.challengeId, response: { id: 'cred-new', response: {} } }, db, verify: verifyStub })
    assert.equal(status, 409)
    assert.equal(db._store.get('passkeys/cred-new').uid, UID)
    assert.equal(db._store.get('passkeys/cred-new').publicKey, 'VICTIM-KEY')
    assert.equal(db._store.has('passkeyUsers/NewName'), false)
  })
})

describe('unlinkGoogle (last-method guard, server side)', () => {
  it('refuses while no passkey remains, and never calls the unlink', async () => {
    const db = fakeDb({})
    const auth = fakeAuth({ [OTHER]: ['google.com'] })
    const { status } = await unlinkGoogle({ uid: OTHER, db, auth })
    assert.equal(status, 409)
    assert.deepEqual(auth.calls.unlinked, [])
  })

  it('unlinks through the Admin SDK while a passkey remains', async () => {
    const db = fakeDb({ passkeys: { 'cred-1': { uid: UID, username: 'Alex' } } })
    const auth = fakeAuth({ [UID]: ['google.com'] })
    const { status } = await unlinkGoogle({ uid: UID, db, auth })
    assert.equal(status, 200)
    assert.deepEqual(auth.calls.unlinked, [[UID, { providersToUnlink: ['google.com'] }]])
    // The guard claim is released afterwards.
    assert.equal(db._store.has(`passkeyGuards/${UID}`), false)
  })

  it('a fresh guard claim (the other operation in flight) refuses both directions', async () => {
    const db = fakeDb({
      passkeys: { 'cred-1': { uid: UID, username: 'Alex' } },
      passkeyGuards: { [UID]: { token: 'other-tab', at: Date.now() } },
    })
    const auth = fakeAuth({ [UID]: ['google.com'] })
    assert.equal((await unlinkGoogle({ uid: UID, db, auth })).status, 409)
    assert.equal((await removePasskey({ uid: UID, reqBody: { credentialId: 'cred-1' }, db, auth })).status, 409)
    assert.equal(db._store.has('passkeys/cred-1'), true)
    assert.deepEqual(auth.calls.unlinked, [])
  })

  it('an expired guard claim does not block', async () => {
    const db = fakeDb({
      passkeys: { 'cred-1': { uid: UID, username: 'Alex' } },
      passkeyGuards: { [UID]: { token: 'crashed', at: Date.now() - 60000 } },
    })
    const auth = fakeAuth({ [UID]: ['google.com'] })
    assert.equal((await unlinkGoogle({ uid: UID, db, auth })).status, 200)
  })
})

describe('registerPasskey', () => {
  async function started(db, name) {
    const id = await saveChallenge(db, 'reg', { username: name, challenge: 'challenge-abc', userHandle: 'handle-1' })
    return id
  }

  it('first registration creates the account, the map and the credential', async () => {
    const db = fakeDb({})
    const auth = fakeAuth({})
    const challengeId = await started(db, 'Fresh')
    const { status, payload } = await registerPasskey({
      name: 'Fresh', challengeId, response: { id: 'cred-new', response: {} }, bearer: null, db, auth, verify: verifyStub,
    })
    assert.equal(status, 200)
    assert.equal(payload.username, 'Fresh')
    assert.equal(db._store.get('passkeyUsers/Fresh').uid, payload.uid)
    assert.equal(db._store.get('passkeys/cred-new').uid, payload.uid)
    assert.deepEqual(auth.calls.deleted, [])
  })

  it('a victim credential id under a fresh username is refused and overwrites nothing', async () => {
    const db = fakeDb({ passkeys: { 'cred-new': { uid: UID, username: 'Alex', publicKey: 'VICTIM-KEY' } } })
    const auth = fakeAuth({})
    const challengeId = await started(db, 'Attacker')
    const { status } = await registerPasskey({
      name: 'Attacker', challengeId, response: { id: 'cred-new', response: {} }, bearer: null, db, auth, verify: verifyStub,
    })
    assert.equal(status, 409)
    assert.equal(db._store.get('passkeys/cred-new').uid, UID)
    assert.equal(db._store.get('passkeys/cred-new').publicKey, 'VICTIM-KEY')
    assert.equal(db._store.has('passkeyUsers/Attacker'), false)
    assert.deepEqual(auth.calls.created, []) // refused before any account was created
  })

  it('a name claimed meanwhile conflicts and the orphan Auth user is deleted', async () => {
    const db = fakeDb({})
    const auth = fakeAuth({})
    const challengeId = await started(db, 'Racey')
    // The claim lands after the core's first map read: simulate by claiming inside
    // createUser, which runs between that read and the transaction.
    const realCreate = auth.createUser
    auth.createUser = async args => {
      const user = await realCreate(args)
      db._store.set('passkeyUsers/Racey', { uid: UID, userHandle: 'winner' })
      return user
    }
    const { status } = await registerPasskey({
      name: 'Racey', challengeId, response: { id: 'cred-new', response: {} }, bearer: null, db, auth, verify: verifyStub,
    })
    assert.equal(status, 409)
    assert.equal(db._store.get('passkeyUsers/Racey').uid, UID)
    assert.equal(db._store.has('passkeys/cred-new'), false)
    assert.equal(auth.calls.deleted.length, 1)
    assert.equal(auth.calls.deleted[0], auth.calls.created[0].uid)
  })

  it('a transaction that throws after committing does not delete the account it just made', async () => {
    const db = fakeDb({})
    const auth = fakeAuth({})
    const challengeId = await started(db, 'Ambiguous')
    const realTx = db.runTransaction.bind(db)
    let txCalls = 0 // the first transaction is takeChallenge's; sabotage register's
    db.runTransaction = async fn => {
      txCalls++
      const out = await realTx(fn)
      if (txCalls > 1) throw new Error('ack lost')
      return out
    }
    await assert.rejects(registerPasskey({
      name: 'Ambiguous', challengeId, response: { id: 'cred-new', response: {} }, bearer: null, db, auth, verify: verifyStub,
    }))
    assert.equal(db._store.get('passkeyUsers/Ambiguous').uid, auth.calls.created[0].uid)
    assert.equal(db._store.get('passkeys/cred-new').uid, auth.calls.created[0].uid)
    assert.deepEqual(auth.calls.deleted, [])
  })

  it('a transaction that throws before committing still deletes the orphan', async () => {
    const db = fakeDb({})
    const auth = fakeAuth({})
    const challengeId = await started(db, 'Doomed')
    const realTx = db.runTransaction.bind(db)
    let txCalls = 0
    // A definite abort (gRPC ABORTED): the commit provably never landed.
    db.runTransaction = async fn => {
      txCalls++
      if (txCalls > 1) throw Object.assign(new Error('aborted'), { code: 10 })
      return realTx(fn)
    }
    await assert.rejects(registerPasskey({
      name: 'Doomed', challengeId, response: { id: 'cred-new', response: {} }, bearer: null, db, auth, verify: verifyStub,
    }))
    assert.equal(db._store.has('passkeyUsers/Doomed'), false)
    assert.deepEqual(auth.calls.deleted, [auth.calls.created[0].uid])
  })

  it('an ambiguous transaction error keeps the user: the commit may land after the re-read', async () => {
    const db = fakeDb({})
    const auth = fakeAuth({})
    const challengeId = await started(db, 'InFlight')
    const realTx = db.runTransaction.bind(db)
    let txCalls = 0
    let landCommit = null
    db.runTransaction = async fn => {
      txCalls++
      if (txCalls === 1) return realTx(fn) // takeChallenge's transaction
      // The commit is still in flight when runTransaction throws an
      // ambiguous error: writes are buffered, not yet visible to the
      // catch block's re-read, and land only afterwards.
      const buffered = []
      const tx = {
        get: r => r.get(),
        set: (r, data) => buffered.push([`${r._coll}/${r.id}`, { ...data }]),
        delete: () => {},
      }
      await fn(tx)
      landCommit = () => { for (const [k, v] of buffered) db._store.set(k, v) }
      throw Object.assign(new Error('unavailable'), { code: 14 })
    }
    await assert.rejects(registerPasskey({
      name: 'InFlight', challengeId, response: { id: 'cred-new', response: {} }, bearer: null, db, auth, verify: verifyStub,
    }))
    assert.equal(db._store.has('passkeyUsers/InFlight'), false) // re-read saw no map
    assert.deepEqual(auth.calls.deleted, []) // but the user was NOT deleted
    landCommit() // the in-flight commit lands now
    assert.equal(db._store.get('passkeyUsers/InFlight').uid, auth.calls.created[0].uid)
    assert.equal(db._store.get('passkeys/cred-new').uid, auth.calls.created[0].uid)
  })
  it('an existing name without its bearer token is refused before verification', async () => {
    const db = fakeDb({ passkeyUsers: { Alex: { uid: UID, userHandle: 'h1' } } })
    const auth = fakeAuth({})
    const challengeId = await started(db, 'Alex')
    const { status } = await registerPasskey({
      name: 'Alex', challengeId, response: { id: 'cred-new', response: {} }, bearer: null, db, auth, verify: verifyStub,
    })
    assert.equal(status, 409)
    assert.deepEqual(auth.calls.created, [])
  })
})

describe('validUsername and challenges', () => {
  it('rejects names Firestore refuses as document ids', () => {
    for (const bad of ['.', '..', '__x__', '__reserved__', '', 'has space', 'a/b', 'x'.repeat(41)]) {
      assert.equal(validUsername(bad), false, bad)
    }
    for (const good of ['Alex', 'a.b', 'a_b-c', '__x', 'x__']) {
      assert.equal(validUsername(good), true, good)
    }
  })

  it('a challenge is single-use and carries a TTL Timestamp', async () => {
    const db = fakeDb({})
    const id = await saveChallenge(db, 'reg', { username: 'Alex', challenge: 'c', userHandle: 'h' })
    const stored = db._store.get(`passkeyChallenges/${id}`)
    assert.equal(typeof stored.expiresAt.toMillis, 'function')
    const taken = await takeChallenge(db, id, 'reg')
    assert.equal(taken.username, 'Alex')
    assert.equal(await takeChallenge(db, id, 'reg'), null)
  })

  it('an expired challenge (either expiry shape) is refused', async () => {
    const db = fakeDb({
      passkeyChallenges: {
        old1: { kind: 'reg', username: 'A', challenge: 'c', expiresAt: Date.now() - 1000 },
        old2: { kind: 'reg', username: 'A', challenge: 'c', expiresAt: { toMillis: () => Date.now() - 1000 } },
      },
    })
    assert.equal(await takeChallenge(db, 'old1', 'reg'), null)
    assert.equal(await takeChallenge(db, 'old2', 'reg'), null)
  })
})
