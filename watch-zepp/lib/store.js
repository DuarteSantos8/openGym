// What the watch keeps between launches, in the app's own storage: the session (lib/session.js),
// the events not yet taken by the server (the outbox), and what it knows of the link. Every change
// is saved at once: the app can be closed by a swipe at any moment, and the outbox is the event's
// last copy until the server has it.
import * as C from './session.js'

const KEY_STATE = 'og_state'
const KEY_OUTBOX = 'og_outbox'
const KEY_OUTBOX_PROFILES = 'og_outbox_profiles'
const KEY_LINK = 'og_link'
const KEY_ROUTINES = 'og_routines'

const read = (storage, key, fallback) => {
  try { const v = storage.getItem(key); return v ? JSON.parse(v) : fallback } catch (e) { return fallback }
}

/**
 * `storage` is the app's LocalStorage (getItem/setItem), a test's Map-like stand-in.
 * link: { paired: true|false|null (not known yet), at: last answer from the server, away: the phone did not answer }
 */
export function createStore (storage) {
  let state = C.stateOf(read(storage, KEY_STATE, null))
  let routines = C.parseRoutinesFile(read(storage, KEY_ROUTINES, null))
  const savedOutbox = read(storage, KEY_OUTBOX, [])
  let outbox = Array.isArray(savedOutbox) ? savedOutbox : []
  const savedProfiles = read(storage, KEY_OUTBOX_PROFILES, null)
  const outboxProfiles = Object.assign(Object.create(null),
    savedProfiles && typeof savedProfiles === 'object' && !Array.isArray(savedProfiles) ? savedProfiles : null)
  let link = { paired: null, at: 0, away: false, ...read(storage, KEY_LINK, {}) }
  const save = () => { try { storage.setItem(KEY_STATE, JSON.stringify(state)) } catch (e) { /* full: kept in memory */ } }
  const saveRoutines = () => { try { storage.setItem(KEY_ROUTINES, JSON.stringify(routines)) } catch (e) { /* as above */ } }
  const pruneOutboxProfiles = () => {
    const ids = new Set(outbox.map(e => e.id))
    for (const id of Object.keys(outboxProfiles)) {
      if (!ids.has(id)) delete outboxProfiles[id]
    }
  }
  const saveOutboxProfiles = () => storage.setItem(KEY_OUTBOX_PROFILES, JSON.stringify(outboxProfiles))
  const saveOutbox = () => {
    try {
      // Save new owners before their events, and remove old owners after their events.
      saveOutboxProfiles()
      storage.setItem(KEY_OUTBOX, JSON.stringify(outbox))
      pruneOutboxProfiles()
      saveOutboxProfiles()
    } catch (e) { /* full: kept in memory */ }
  }
  const saveLink = () => { try { storage.setItem(KEY_LINK, JSON.stringify(link)) } catch (e) { /* as above */ } }
  return {
    get state () { return state },
    get routines () { return routines },
    get routinesHash () { return routines ? routines.h : '' },
    get ready () { return C.mergedReady(state.ready, state.routinesHash, routines) },
    setRoutines (next) {
      routines = next
      saveRoutines()
    },
    reset () {
      state = C.emptyState()
      routines = null
      save()
      saveRoutines()
    },
    get outbox () { return outbox },
    get unownedOutbox () { return outbox.filter(e => !this.profileOf(e.id)) },
    get link () { return link },
    profileOf (eventId) {
      const owner = outboxProfiles[eventId]
      return typeof owner === 'string' && owner ? owner : null
    },
    adoptOutbox (profileId) { this.adoptUnowned(profileId) },
    adoptUnowned (profileId = link.profileId) {
      if (typeof profileId !== 'string' || !profileId) return
      for (const ev of this.unownedOutbox) outboxProfiles[ev.id] = profileId
      saveOutbox()
    },
    adoptWorkoutEvents (profileId, wid) {
      if (!profileId || !wid) return
      const events = this.unownedOutbox.filter(ev => ev.wid === wid)
      if (!events.length) return
      for (const ev of events) outboxProfiles[ev.id] = profileId
      saveOutbox()
    },
    discardUnowned () {
      outbox = outbox.filter(ev => this.profileOf(ev.id))
      saveOutbox()
    },
    /** A new state, and the event it made (if any) queued for the phone. */
    commit (next, ev = null) {
      state = next
      save()
      if (ev) {
        outbox = C.enqueue(outbox, ev)
        if (link.profileId) outboxProfiles[ev.id] = link.profileId
        saveOutbox()
      }
    },
    settle (accepted) {
      if (!accepted || !accepted.length) return
      outbox = C.settle(outbox, accepted)
      saveOutbox()
    },
    setLink (patch) { link = { ...link, ...patch }; saveLink() },
  }
}

/**
 * One exchange with the server through the phone (app-side/index.js 'sync'): the outbox goes, the
 * snapshot comes back. `request` is the page's this.request. → 'ok', 'unpaired' or 'away'.
 */
export async function syncOnce (store, request, { now = Date.now(), name = '' } = {}) {
  const savedProfile = store.link.profileId || null
  const savedLink = store.link.id || null
  const eligible = store.outbox.filter(e => store.profileOf(e.id) === savedProfile).slice(0, 50)
  let r
  try {
    r = await request({ method: 'sync', params: {
      events: eligible,
      name,
      routinesHash: store.routinesHash,
      ...(savedProfile ? { profileId: savedProfile } : {}),
      ...(savedLink ? { linkId: savedLink } : {}),
    } })
  } catch (e) {
    store.setLink({ away: true })
    return 'away'
  }
  if (!r || r.unpaired) { store.setLink({ paired: false, away: false }); return 'unpaired' }
  if (r.error) { store.setLink({ away: true }); return 'away' }
  const linkId = typeof r.linkId === 'string' && r.linkId ? r.linkId : null
  const profileId = typeof r.profileId === 'string' && r.profileId ? r.profileId : linkId
  // A saved link can gain a profile ID on its first sync after an update.
  const sameLegacyLink = !savedProfile && linkId && linkId === savedLink
  const profileChanged = !!(profileId && profileId !== savedProfile && !sameLegacyLink)
  if (profileChanged) store.reset()
  else if (sameLegacyLink && profileId) store.adoptOutbox(profileId)
  if (Array.isArray(r.accepted)) {
    const accepted = new Set(r.accepted)
    const owner = profileChanged || sameLegacyLink ? profileId : savedProfile
    store.settle(eligible.filter(e => accepted.has(e.id) && store.profileOf(e.id) === owner).map(e => e.id))
  }
  const snap = r.json ? C.parseSnapshot(r.json) : null
  if (profileId && snap?.active?.id) store.adoptWorkoutEvents(profileId, snap.active.id)
  if (snap) store.commit(C.applySnapshot(store.state, snap, now))
  const routines = r.routines ? C.parseRoutinesFile(r.routines) : null
  if (routines) store.setRoutines(routines)
  store.setLink({ paired: true, away: false, at: now, ...(profileId ? { profileId } : {}), ...(linkId ? { id: linkId } : {}) })
  return 'ok'
}
