// Rules tests for frontend/firestore.rules, run against the Firestore emulator:
//   npm run test:rules
// (firebase emulators:exec starts the emulator, sets FIRESTORE_EMULATOR_HOST,
// runs vitest, then shuts it down.) Without the emulator the suite skips, so
// plain `npm test` stays green on a machine with no Java setup.
//
// .js on purpose: it needs node:fs and process.env, and the repo's tsconfig
// has "types": [] with no @types/node (same split as streak.ts / streak.test.js).

import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing'

const RULES = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8')
const live = !!process.env.FIRESTORE_EMULATOR_HOST
const suite = live ? describe : describe.skip

// One code per test so seeded state never leaks between them.
let seq = 0
const code = () => 'T' + String(++seq).padStart(8, '0')

// A valid member doc, the shape the client uploads (no calories: that board
// was decided off; openGym does not store calories).
const memberDoc = (over = {}) => ({
  name: 'Evan',
  weekKey: '2026-W51',
  streak: 3,
  workoutsWeek: 2,
  volumeLbsWeek: 4500.5,
  lastWorkoutDate: '2026-12-19',
  updatedAt: new Date(),
  ...over,
})

suite('friends leaderboard rules', () => {
  let env

  beforeAll(async () => {
    if (!live) return
    env = await initializeTestEnvironment({
      projectId: 'leaderboard-rules',
      firestore: { rules: RULES },
    })
  })

  afterAll(async () => {
    if (env) await env.cleanup()
  })

  // Seed with rules disabled: the league doc plus any member docs.
  const seedLeague = async (league, members) => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore()
      await db.doc(`leagues/${league}`).set({ name: 'Test league', createdAt: new Date() })
      for (const [uid, data] of Object.entries(members)) {
        await db.doc(`leagues/${league}/members/${uid}`).set(data)
      }
    })
  }

  it('anonymous users are locked out completely', async () => {
    const league = code()
    await seedLeague(league, { alice: memberDoc() })
    const anon = env.unauthenticatedContext().firestore()
    await assertFails(anon.doc(`leagues/${league}`).get())
    await assertFails(anon.collection(`leagues/${league}/members`).get())
    await assertFails(anon.doc(`leagues/${league}/members/alice`).set(memberDoc()))
    await assertFails(anon.doc('secrets/key').get())
  })

  it('a signed-in user can create a league doc, then not touch it again', async () => {
    const league = code()
    const alice = env.authenticatedContext('alice').firestore()
    await assertSucceeds(alice.doc(`leagues/${league}`).set({ name: 'Legion', createdAt: new Date() }))
    await assertSucceeds(alice.doc(`leagues/${league}`).get())
    // Same code, different user: create on an existing doc is an update, and updates are off.
    const bob = env.authenticatedContext('bob').firestore()
    await assertFails(bob.doc(`leagues/${league}`).set({ name: 'Squatted', createdAt: new Date() }))
    await assertFails(alice.doc(`leagues/${league}`).update({ name: 'Renamed' }))
    await assertFails(alice.collection('leagues').get()) // leagues are never listable
  })

  it('league docs must be valid when created', async () => {
    const alice = env.authenticatedContext('alice').firestore()
    await assertFails(alice.doc(`leagues/${code()}`).set({ createdAt: new Date() })) // no name
    await assertFails(alice.doc(`leagues/${code()}`).set({ name: '', createdAt: new Date() }))
    await assertFails(alice.doc(`leagues/${code()}`).set({ name: 'x'.repeat(61), createdAt: new Date() }))
    await assertFails(alice.doc(`leagues/${code()}`).set({ name: 'Legion' })) // no createdAt
    await assertSucceeds(alice.doc(`leagues/${code()}`).set({ name: 'Legion', createdAt: new Date() }))
  })

  it('a signed-in user can read a league by code without being a member (the join flow)', async () => {
    const league = code()
    await seedLeague(league, { alice: memberDoc() })
    const bob = env.authenticatedContext('bob').firestore()
    await assertSucceeds(bob.doc(`leagues/${league}`).get())
    await assertFails(bob.collection(`leagues/${league}/members`).get()) // board stays hidden until they join
  })

  it('member docs need an existing league (no orphans)', async () => {
    const alice = env.authenticatedContext('alice').firestore()
    await assertFails(alice.doc(`leagues/${code()}/members/alice`).set(memberDoc())) // league does not exist
    const league = code()
    await seedLeague(league, {})
    await assertSucceeds(alice.doc(`leagues/${league}/members/alice`).set(memberDoc()))
  })

  it('only the owner writes their own member doc', async () => {
    const league = code()
    await seedLeague(league, {})
    const alice = env.authenticatedContext('alice').firestore()
    const bob = env.authenticatedContext('bob').firestore()
    await assertSucceeds(alice.doc(`leagues/${league}/members/alice`).set(memberDoc()))
    await assertFails(alice.doc(`leagues/${league}/members/bob`).set(memberDoc()))
    await assertFails(bob.doc(`leagues/${league}/members/alice`).set(memberDoc({ name: 'Hacked' })))
  })

  it('member docs are validated field by field', async () => {
    const league = code()
    await seedLeague(league, {})
    const alice = env.authenticatedContext('alice').firestore()
    const put = (data) => alice.doc(`leagues/${league}/members/alice`).set(data)
    await assertFails(put({ ...memberDoc(), name: '' }))
    await assertFails(put({ ...memberDoc(), name: 'n'.repeat(41) }))
    await assertFails(put({ ...memberDoc(), weekKey: 2026 }))
    await assertFails(put({ ...memberDoc(), streak: -1 }))
    await assertFails(put({ ...memberDoc(), workoutsWeek: 'two' }))
    await assertFails(put({ ...memberDoc(), volumeLbsWeek: 'lots' }))
    await assertFails(put({ weekKey: '2026-W51', streak: 1, workoutsWeek: 1, volumeLbsWeek: 0 })) // no updatedAt
    await assertSucceeds(put(memberDoc()))
    await assertSucceeds(put(memberDoc({ name: 'n'.repeat(40) }))) // 40 chars is the limit
    await assertSucceeds(put(memberDoc({ lastWorkoutDate: null }))) // never trained yet
  })

  it('league members can read the board; strangers cannot', async () => {
    const league = code()
    await seedLeague(league, { alice: memberDoc(), bob: memberDoc({ name: 'Bob' }) })
    const alice = env.authenticatedContext('alice').firestore()
    const bob = env.authenticatedContext('bob').firestore()
    const carol = env.authenticatedContext('carol').firestore()
    await assertSucceeds(alice.collection(`leagues/${league}/members`).get())
    await assertSucceeds(bob.doc(`leagues/${league}/members/alice`).get())
    await assertFails(carol.collection(`leagues/${league}/members`).get())
    await assertFails(carol.doc(`leagues/${league}/members/alice`).get())
  })

  it('members can delete their own doc, never anyone else\'s', async () => {
    const league = code()
    await seedLeague(league, { alice: memberDoc(), bob: memberDoc() })
    const alice = env.authenticatedContext('alice').firestore()
    const bob = env.authenticatedContext('bob').firestore()
    await assertFails(alice.doc(`leagues/${league}/members/bob`).delete())
    await assertSucceeds(alice.doc(`leagues/${league}/members/alice`).delete())
    await assertSucceeds(bob.doc(`leagues/${league}/members/bob`).delete())
  })

  it('nothing outside the leaderboard paths is reachable', async () => {
    const alice = env.authenticatedContext('alice').firestore()
    await assertFails(alice.doc('secrets/key').get())
    await assertFails(alice.doc('users/alice').set({ admin: true }))
    await assertFails(alice.collection('leagues').get())
  })
})