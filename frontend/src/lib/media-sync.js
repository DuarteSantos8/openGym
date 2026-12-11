/* Photos and videos of custom exercises and of logged workouts between this device and its server.
 *
 * ONE mechanism for every move between modes, keyed by content hash and safe to repeat: ask the
 * server which of the state's files it lacks (POST /api/media/missing), then send the ones this
 * device holds (PUT /api/media/{hash}). That covers, without a special case each:
 *  - a guest signing up or in (adoptProfile keeps the guest's exercises, their refs point at
 *    files in this browser's store, and they go up),
 *  - a phone in local mode being paired (the same, from the phone's folder),
 *  - a stash handed back after a forced sign-out (applyStash, then its files go up),
 *  - a backup imported from a zip (its files come in as pending),
 *  - the server having dropped a file after its grace period (any device that still has it
 *    sends it again),
 *  - a server without media: nothing is sent, the files stay here and pending, and Settings
 *    says they are waiting.
 * Downloads go the other way (fetchToStore): each is checked against its hash and its type before
 * it is kept, so a login page or a proxy's answer is never stored under a file's name.
 *
 * It also keeps the local store tidy (localMediaGc) and makes the plan's custom media local ahead
 * of time (startCustomMediaPrefetch), so a workout opened without a network still shows them.
 */
import { keptHashes, referencedFiles, uploadableFiles, MEDIA_MIMES } from './media-refs.js'
import { sniffKind } from './media-sniff.js'
import { sha256Hex } from './sha256.js'
import { mediaStore as sharedStore } from './media-store.js'
import { api, apiBlob, apiUpload, remoteAuth } from './api.js'
import { prefetchAllowed } from './media-prefetch.js'
import { MB, BG_UPLOAD_METERED_MAX_MB, LOCAL_CACHE_MAX_MB, LOCAL_GC_GRACE_MS, limitsFrom, fmtMB } from './media-limits.js'
import { MOBILE, nativeLoad } from './mobile.js'
import { registerMediaRunner, publishMediaStatus, pendingRefCount, loadPending, mediaDownloadsPaused } from './media-owed.js'
import { t } from './i18n-core.js'

const MIN = 60000
const DEDUPE_MS = 10 * MIN
const SETTLE_BUDGET_MS = 60000
const MISSING_CHUNK = 1000
const UPLOAD_BACKOFF = [1, 2, 5, 15, 60].map(m => m * MIN)
const MISSING_BACKOFF = [30000, 2 * MIN, 10 * MIN, 30 * MIN]
// How many of the latest workouts with photos or videos get their posters made local ahead of
// time: the history's first screens, a few KB each.
const RECENT_WORKOUT_POSTERS = 20
// Refusals that will not change by trying again: the file stays here, pending, and is not
// offered again until someone asks (the Settings row).
const REJECTED = new Set(['media-too-large', 'media-type', 'media-invalid', 'media-too-long', 'proxy-too-large', 'hash-mismatch'])
const PERSISTED_KEY = 'gym_state_v1'

const hasSetMedia = w => Array.isArray(w?.entries) && w.entries.some(e => Array.isArray(e?.sets) && e.sets.some(s => Array.isArray(s?.media) && s.media.length))
const isNetwork = e => !e || e.status == null || e.code === 'timeout' || e.code === 'network'

/**
 * One sync. `deps` are what it talks to — the app store (getState/subscribe), the local media
 * store, the transports — all injectable, which is how media-sync.test.js runs it.
 */
export function createMediaSync(deps = {}) {
  const d = {
    media: sharedStore,
    // Reached through arrows, so a test that mocks lib/api.js without these never trips over
    // them before a sync actually runs.
    api: (...a) => api(...a),
    apiBlob: (...a) => apiBlob(...a),
    apiUpload: (...a) => apiUpload(...a),
    remotePairing: () => MOBILE ? remoteAuth() : null,
    sha256: sha256Hex,
    allowed: () => prefetchAllowed(),
    now: () => Date.now(),
    toast: msg => import('../store/useUI.js').then(({ useUI }) => useUI.getState().toast(msg)).catch(() => {}),
    locks: globalThis.navigator?.locks,
    storage: (() => { try { return globalThis.localStorage } catch { return null } })(),
    // The phone's file mirror of the state (lib/mobile.js), read by the local clean-up: on a
    // phone it is the durable copy and can be newer than localStorage (evicted WebView storage,
    // a write refused for room), so what it refers to is kept even if memory does not know it yet.
    nativeLoad: MOBILE ? () => nativeLoad() : null,
    ...deps
  }
  let store = d.store || null
  let running = null
  let again = null
  let settling = null
  let uploading = null
  let lastRun = { refs: '', at: 0, complete: false }
  let retryNotBefore = 0
  let gcWaiting = false   // a clean-up asked for before boot finished, run once it has
  let quotaTold = false
  const rejectTold = new Set()
  const upBackoff = new Map()     // hash → { step, until }
  const missBackoff = new Map()   // hash → { step, until }
  const fetching = new Map()      // this session's downloads, by hash
  const writing = new Set()       // local store writes in flight

  /* GHSA-699c-6p5r-q574. Every run, download and clean-up belongs to the account it started under
     (`ticket`). Another tab of this browser can sign out and in as someone else while one is still
     going: the session cookie is then the new account's, and an upload sent in the old one's name
     landed in the new one's folder. So each step after an await checks the ticket is still current
     before it touches the server or the local store, every request names the account it is meant
     for (the server refuses another with 409), and a sign-out's settle() ends the epoch, which
     calls off whatever it did not wait for. */
  let epoch = 0
  let ticket = null
  const accountOf = () => store?.getState().user?.id ?? null
  const ticketFor = () => {
    const uid = accountOf()
    const { base = null, pairingId = null } = d.remotePairing() || {}
    if (ticket?.epoch === epoch && ticket.uid === uid && ticket.base === base && ticket.pairingId === pairingId) return ticket
    ticket = { uid, epoch, base, pairingId }
    // A server's dedupe and refusals do not apply to the next session, even for the same hash.
    lastRun = { refs: '', at: 0, complete: false }
    retryNotBefore = 0
    quotaTold = false
    rejectTold.clear()
    upBackoff.clear()
    missBackoff.clear()
    fetching.clear()
    uploading?.abort()
    return ticket
  }
  const sameEpoch = tk => tk === ticketFor() && !store?.getState().mobileDisconnectPending && !store?.getState().mobileRecoveryPending
    // A pairing can set the transport before the store has finished adopting that server.
    && (tk.base === null || store?.getState().sync?.server === tk.base)
  const current = tk => tk.uid != null && sameEpoch(tk)
  const forAccount = uid => ({ 'X-OpenGym-Account': String(uid) })
  const Gone = () => Object.assign(new Error('account changed'), { code: 'account-changed' })
  const mismatch = e => e?.code === 'account-mismatch' || e?.data?.code === 'account-mismatch'

  const bump = (map, hash, steps) => {
    const cur = map.get(hash)
    const step = cur ? Math.min(cur.step + 1, steps.length - 1) : 0
    map.set(hash, { step, until: d.now() + steps[step] })
  }
  const active = (map, hash) => (map.get(hash)?.until || 0) > d.now()
  const withLock = (name, fn) => (d.locks && typeof d.locks.request === 'function' ? d.locks.request(name, fn) : fn())
  const write = async operation => {
    const task = Promise.resolve(operation)
    writing.add(task)
    try { await task } finally { writing.delete(task) }
  }
  const waitForWrites = () => Promise.allSettled([...writing])
  const drainWrites = async () => {
    if (!writing.size) return
    let timer
    const expired = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Media writes did not finish')), SETTLE_BUDGET_MS)
    })
    try { await Promise.race([waitForWrites(), expired]) }
    finally { clearTimeout(timer) }
  }

  const publishPending = async extra => {
    const S = store?.getState().S
    publishMediaStatus({ pending: S ? pendingRefCount(S) : 0, ...extra })
  }

  async function run(tk, opts) {
    try { await runFor(tk, opts) }
    catch (e) {
      if (e?.code !== 'account-changed') throw e
      // Called off for another account: none of what it learnt is the next account's.
      lastRun = { refs: '', at: 0, complete: false }
    }
  }

  async function runFor(tk, { force = false, retryRejected = false } = {}) {
    if (!store || !sameEpoch(tk)) return
    const st = store.getState()
    if (!st.user) { await publishPending({ usage: null }); return }
    const still = () => { if (!current(tk)) throw Gone() }
    const headers = forAccount(tk.uid)
    // A boot without a network leaves the config unknown; ask again rather than decide on nothing.
    let cfg = st.config
    if (!cfg && typeof st.loadConfig === 'function') cfg = await st.loadConfig()
    still()
    if (!cfg?.media) { await publishPending({ usage: null }); return }
    // A set's form video kept on its phone, or any set video on a server that does not keep
    // them (media.sets), is neither asked about nor sent (media-refs.js uploadableFiles).
    const files = uploadableFiles(st.S, { sets: !!cfg.media.sets, sounds: !!cfg.media.sounds, avatar: !!cfg.media.avatar })
    const refs = files.map(f => f.hash)
    // Nothing referenced (a reset, everything deleted) forgets the last run: the same files coming
    // back from a backup within ten minutes are new to the server again, not a repeat of that run.
    if (!refs.length) { lastRun = { refs: '', at: 0, complete: false }; await publishPending({ deferred: 0, rejected: 0, unavailable: 0 }); return }
    const key = refs.join(',')
    if (!force && lastRun.complete && lastRun.refs === key && d.now() - lastRun.at < DEDUPE_MS) return
    if (!force && d.now() < retryNotBefore) return
    if (retryRejected) { missBackoff.clear(); rejectTold.clear() }

    let missing = []
    let usage = null
    try {
      for (let i = 0; i < refs.length; i += MISSING_CHUNK) {
        still()
        const r = await d.api('/api/media/missing', { method: 'POST', headers, body: JSON.stringify({ hashes: refs.slice(i, i + MISSING_CHUNK) }) })
        still()
        if (Array.isArray(r?.missing)) missing.push(...r.missing)
        if (r?.usage) usage = r.usage
      }
    } catch (e) {
      if (e?.code === 'account-changed' || mismatch(e) || !current(tk)) throw Gone()
      lastRun = { refs: key, at: d.now(), complete: false }
      if (e?.status === 429) retryNotBefore = d.now() + (Number(e.data?.retryAfter) || 60) * 1000
      return
    }
    const missingSet = new Set(missing)
    for (const h of refs) {
      if (missingSet.has(h)) continue
      missBackoff.delete(h)   // the server has it: a device showing it as missing may ask again
      upBackoff.delete(h)
      still()
      await write(d.media.markSynced(h))
    }
    let deferred = 0, unavailable = 0, rejected = 0, skipped = 0, stopped = false
    let added = 0
    const lim = limitsFrom(cfg)
    const capOf = mime => {
      const kind = MEDIA_MIMES[mime]?.kind
      return Math.round((kind === 'video' ? lim.videoMB : kind === 'gif' ? lim.gifMB : lim.imageMB) * MB)
    }
    const refuse = async h => {
      await write(d.media.markRejected(h))
      still()
      rejected++
      if (!rejectTold.has(h)) { rejectTold.add(h); d.toast(t('The server refused the file as too large.')) }
    }
    for (const h of missing) {
      still()
      const rec = await d.media.get(h)
      still()
      if (!rec) { unavailable++; continue }   // nobody here has it: shown as missing until someone sends it
      if (rec.rejected && !retryRejected) { rejected++; continue }
      // Over this server's cap for its kind (a phone picked it under the defaults, or the caps
      // came down since): refused here, as the server would. Sent, a body more than twice the cap
      // can end in a reset rather than the 413, which reads as no network — backed off and
      // tried again for ever, and a forced run would stop at it every time.
      if (rec.size > capOf(rec.mime)) { await refuse(h); continue }
      if (!force && rec.size > BG_UPLOAD_METERED_MAX_MB * MB && !d.allowed()) { deferred++; continue }   // big files wait for Wi-Fi
      if (!force && active(upBackoff, h)) { skipped++; continue }
      uploading = new AbortController()
      try {
        still()
        const res = await d.apiUpload('/api/media/' + h, rec.blob, rec.mime, { headers, signal: uploading.signal })
        still()
        await write(d.media.markSynced(h))
        still()
        upBackoff.delete(h)
        quotaTold = false
        if (res && res.existed === false) added += rec.size
      } catch (e) {
        const code = e?.code
        // The server says the session is someone else's now, or this device moved on: stop.
        if (code === 'account-changed' || mismatch(e) || !current(tk)) throw Gone()
        if (code === 'media-quota') {
          if (!quotaTold) {
            quotaTold = true
            d.toast(t('Your photo and video space on the server is full ({0} of {1} MB).', fmtMB(Number(e.data?.usedMB) || 0), fmtMB(Number(e.data?.quotaMB) || 0)))
          }
          stopped = true
          break
        }
        if (e?.status === 429) {
          retryNotBefore = d.now() + (Number(e.retryAfter) || 60) * 1000
          stopped = true
          break
        }
        if (REJECTED.has(code) || e?.status === 413 || e?.status === 415) {
          await write(d.media.markRejected(h))
          still()
          rejected++
          if (!rejectTold.has(h)) {
            rejectTold.add(h)
            d.toast(code === 'media-type' || code === 'media-invalid'
              ? t('That file type isn’t supported. Use a photo, a GIF, or an MP4, MOV or WebM video.')
              : code === 'media-too-long' ? t('That video is too long. Max {0} seconds.', Number(e.data?.maxSec) || 60)
                : t('The server refused the file as too large.'))
          }
          continue
        }
        // No network, a stall, a server error, a full disk, a refused session: this one waits,
        // and so does the rest of the run — the next trigger (the network coming back, the next
        // sync) tries again.
        bump(upBackoff, h, UPLOAD_BACKOFF)
        stopped = true
        break
      } finally { uploading = null }
    }
    still()
    lastRun = { refs: key, at: d.now(), complete: !stopped && !deferred && !skipped }
    if (usage && added) usage = { ...usage, bytes: (usage.bytes || 0) + added }
    await publishPending({ usage, deferred, rejected, unavailable })
  }

  /** Makes the state's files and the server agree, once at a time (a second call while one runs
   *  is folded into one more run after it). `force` skips the 10-minute dedupe, the upload
   *  backoff and the wait for Wi-Fi; `retryRejected` also offers again what the server refused. */
  function syncMedia(opts = {}) {
    if (settling) return settling
    if (running) {
      again = { force: !!(again?.force || opts.force), retryRejected: !!(again?.retryRejected || opts.retryRejected) }
      return running
    }
    return startRun(opts)
  }

  function startRun(opts) {
    const tk = ticketFor()
    running = (async () => {
      try { await withLock('opengym-media-sync', () => run(tk, opts)) }
      catch { /* best effort: the next trigger tries again */ }
      finally {
        running = null
        if (again) { const a = again; again = null; syncMedia(a) }
      }
    })()
    return running
  }

  /** Before sign-out, give the current run and one forced run a shared 60 s. Retire the epoch
   *  and abort any remaining upload, then drain local writes so nothing lands after sign-out. */
  function settle() {
    if (settling) return settling
    const tk = ticketFor()
    let timer
    const budget = new Promise(resolve => { timer = setTimeout(resolve, SETTLE_BUDGET_MS) })
    const flush = async () => {
      await running
      if (sameEpoch(tk)) await startRun({ force: true })
    }
    settling = Promise.race([flush(), budget]).finally(async () => {
      again = null
      epoch++
      uploading?.abort()
      try { await Promise.race([waitForWrites(), budget]) }
      finally { clearTimeout(timer); settling = null }
    })
    return settling
  }

  /**
   * Downloads one file into the local store, checked: its sha256 must be its name and its
   * first bytes must be the type the state says (`expect.mime`), and an answer longer than the
   * state says (`expect.size`) is not even read. Resolves true once it is stored. Rejects with
   * code 'missing' (the server does not have it — the per-hash backoff then keeps devices from
   * asking every render), 'offline', 'integrity' or 'unavailable' (no server to ask). `force`
   * asks past that backoff — a tap on a tile that failed.
   */
  function fetchToStore(hash, expect = {}, { force = false } = {}) {
    const gone = () => Object.assign(new Error('unavailable'), { code: 'unavailable' })
    if (mediaDownloadsPaused()) return Promise.reject(gone())
    const tk = ticketFor()
    if (!current(tk)) return Promise.reject(gone())
    if (fetching.has(hash)) return fetching.get(hash)
    const job = (async () => {
      if (!force && active(missBackoff, hash)) throw Object.assign(new Error('missing'), { code: 'missing' })
      let blob
      try { blob = await d.apiBlob('/api/media/' + hash, { expectSize: typeof expect.size === 'number' ? expect.size : undefined }) }
      catch (e) {
        if (!current(tk)) throw gone()
        if (e?.status === 404) { bump(missBackoff, hash, MISSING_BACKOFF); throw Object.assign(new Error('missing'), { code: 'missing' }) }
        if (e?.code === 'not-paired' || e?.status === 401) throw Object.assign(new Error('unavailable'), { code: 'unavailable' })
        if (isNetwork(e)) throw Object.assign(new Error('offline'), { code: 'offline' })
        throw Object.assign(new Error('integrity'), { code: 'integrity' })
      }
      if (!current(tk)) throw gone()
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const sniffed = sniffKind(bytes.subarray(0, 64))
      const mime = sniffed?.mime
      if (!mime || !MEDIA_MIMES[mime] || (expect.mime && mime !== expect.mime) || (await d.sha256(bytes)) !== hash) {
        throw Object.assign(new Error('integrity'), { code: 'integrity' })
      }
      // Do not write after a sign-out started draining the old account's media.
      if (mediaDownloadsPaused() || !current(tk)) throw gone()
      await write(d.media.put(hash, new Blob([bytes], { type: mime }), { mime, pending: false }))
      if (current(tk)) missBackoff.delete(hash)
      return true
    })()
    fetching.set(hash, job)
    job.catch(() => {}).finally(() => { if (fetching.get(hash) === job) fetching.delete(hash) })
    return job
  }
  /** Whether a download of `hash` would be tried now. */
  const mayFetch = hash => current(ticketFor()) && !mediaDownloadsPaused() && !active(missBackoff, hash)

  /**
   * Deletes the local files nothing needs any more. Live = what the state in memory references,
   * what the saved copy references (another tab may be on an older or newer one), what any stash
   * references, what an open editor holds as its draft (mediaStore.hold), and anything put in the
   * last hour (a draft abandoned without closing, or another tab's). Signed in, the store is then kept under LOCAL_CACHE_MAX_MB by evicting main files
   * that are safely on the server, least recently shown first; posters the state references and
   * pending files are never evicted, and a guest's or a local phone's referenced files are never
   * evicted at all — for them this is the only copy.
   *
   * Not before boot has finished (`ready`): until then the state in memory can be the one
   * localStorage held while the copy boot is about to restore — the phone's file mirror, the
   * server's pull — refers to files memory does not know yet, and on a phone in local mode those
   * files are the only copy. A call that comes too early is remembered and runs once `ready`
   * flips (start). Resolves false when it did not run.
   */
  async function localMediaGc() {
    if (!store) return false
    if (!store.getState().ready) { gcWaiting = true; return false }
    gcWaiting = false
    const tk = ticketFor()
    await withLock('opengym-media', async () => {
      // Started under another account than the one signed in now: its idea of what is live is
      // not this one's, so nothing is deleted on it.
      const mine = () => sameEpoch(tk)
      if (!mine()) return
      const st = store.getState()
      const live = keptHashes(st.S)
      try {
        const raw = d.storage?.getItem(PERSISTED_KEY)
        if (raw) for (const h of keptHashes(JSON.parse(raw))) live.add(h)
      } catch { /* an unreadable copy keeps nothing extra */ }
      try {
        if (typeof st.stashedMediaHashes === 'function') for (const h of await st.stashedMediaHashes()) live.add(h)
      } catch { return }   // the stash could not be read: delete nothing rather than guess
      // A second guard on a phone: the mirror is read even after boot, since a copy that failed
      // to reach localStorage lives only there and in memory, and memory may already have moved on.
      try {
        if (d.nativeLoad) { const saved = await d.nativeLoad(); if (saved) for (const h of keptHashes(saved)) live.add(h) }
      } catch { return }   // the mirror could not be read: delete nothing rather than guess
      // A file an open editor holds as its draft is live too, however long the editor has been open.
      const held = r => typeof d.media.isHeld === 'function' && d.media.isHeld(r.hash)
      const cutoff = d.now() - LOCAL_GC_GRACE_MS
      const all = await d.media.list()
      for (const r of all) {
        if (!mine()) return
        if (!live.has(r.hash) && !held(r) && (r.putAt || 0) < cutoff) await d.media.remove(r.hash)
      }
      if (!st.user || !mine()) return
      const left = (await d.media.list()).filter(r => live.has(r.hash) || held(r) || (r.putAt || 0) >= cutoff)
      let bytes = left.reduce((n, r) => n + (r.size || 0), 0)
      if (bytes <= LOCAL_CACHE_MAX_MB * MB) return
      const refs = referencedFiles(st.S)
      const posters = new Set(refs.filter(f => f.poster).map(f => f.hash))
      const inState = new Set(refs.map(f => f.hash))
      const candidates = left
        .filter(r => !r.pending && !posters.has(r.hash) && !held(r) && (r.putAt || 0) < cutoff)
        .sort((a, b) => (inState.has(a.hash) - inState.has(b.hash)) || ((a.shownAt || 0) - (b.shownAt || 0)))
      for (const r of candidates) {
        if (bytes <= LOCAL_CACHE_MAX_MB * MB || !mine()) break
        await d.media.remove(r.hash)
        bytes -= r.size || 0
      }
    })
    return true
  }

  /**
   * Makes the posters and files of every custom exercise in the plan and in the session in
   * progress local, so they show without a network — and the posters of the photos and videos
   * of the most recent workouts that have some (RECENT_WORKOUT_POSTERS), so the history's
   * thumbnails do too; their main files come down when one is opened. Signed in only (nothing to
   * fetch from otherwise), and only on a connection that is not metered (prefetchAllowed).
   */
  function startCustomMediaPrefetch({ delay = 8000 } = {}) {
    if (!store) return () => {}
    let timer = null
    let prefetching = null
    const want = () => {
      const S = store.getState().S
      const ids = new Set()
      ;(S?.routines || []).forEach(r => (r?.ex || []).forEach(e => { if (e?.id) ids.add(e.id) }))
      ;(S?.active?.entries || []).forEach(en => { if (en?.id) ids.add(en.id) })
      const used = {
        customEx: (S?.customEx || []).filter(c => c && ids.has(c.id)),
        // Your own picture on a planned built-in exercise is what its card shows: fetched early too.
        exMedia: Object.fromEntries(Object.entries(S?.exMedia && typeof S.exMedia === 'object' ? S.exMedia : {}).filter(([id]) => ids.has(id))),
      }
      const withMedia = (Array.isArray(S?.workouts) ? S.workouts : []).filter(w => (Array.isArray(w?.media) && w.media.length) || hasSetMedia(w))
      // Set videos count as workouts with media too; one kept on the phone that filmed it is never
      // asked for (uploadableFiles).
      const posters = uploadableFiles({ workouts: withMedia.slice(-RECENT_WORKOUT_POSTERS) }, { sets: !!store.getState().config?.media?.sets }).filter(f => f.poster)
      return [...referencedFiles(used), ...posters]
    }
    const runPrefetch = async () => {
      timer = null
      const tk = ticketFor()
      const st = store.getState()
      if (prefetching === tk || !current(tk) || !st.config?.media || !d.allowed()) return
      prefetching = tk
      try {
        for (const f of want()) {
          if (!d.allowed()) break
          const present = await d.media.has(f.hash)
          if (!current(tk)) break
          if (present || !mayFetch(f.hash)) continue
          try { await fetchToStore(f.hash, f) } catch (e) { if (e?.code === 'offline' || e?.code === 'unavailable') break }
        }
      } finally { if (prefetching === tk) prefetching = null }
    }
    const schedule = () => { clearTimeout(timer); timer = setTimeout(runPrefetch, delay) }
    let seen = store.getState().S
    const unsub = store.subscribe(s => {
      if (s.S?.routines === seen?.routines && s.S?.active === seen?.active && s.S?.customEx === seen?.customEx && s.S?.exMedia === seen?.exMedia && s.S?.workouts === seen?.workouts) return
      seen = s.S
      schedule()
    })
    globalThis.addEventListener?.('online', schedule)
    schedule()
    return () => { unsub(); clearTimeout(timer); globalThis.removeEventListener?.('online', schedule) }
  }

  /**
   * Wires it all to the app store: a run 2 s after the referenced files change, a sync lands
   * (sync.lastSynced moves) or the account changes; a forced one when the network comes back;
   * the local clean-up once the app is idle and 10 s after the references change — both only
   * once boot has finished, and one asked for before that runs when it does. The references
   * are compared as a joined string, because every update clones the state and S.customEx is a
   * new array each time.
   */
  function start(appStore) {
    store = appStore
    loadPending()
    registerMediaRunner({ settle, drainWrites })
    let timer = null
    let pendingForce = false
    const schedule = (ms, force = false) => {
      pendingForce = pendingForce || force
      clearTimeout(timer)
      timer = setTimeout(() => { const f = pendingForce; pendingForce = false; timer = null; syncMedia({ force: f }) }, ms)
    }
    let gcTimer = null
    const scheduleGc = ms => { clearTimeout(gcTimer); gcTimer = setTimeout(() => { gcTimer = null; localMediaGc().catch(() => {}) }, ms) }
    const refsKey = S => [...keptHashes(S)].sort().join(',')
    let prev = store.getState()
    let prevRefs = refsKey(prev.S)
    const unsub = store.subscribe(s => {
      ticketFor()
      const refs = s.S === prev.S ? prevRefs : refsKey(s.S)
      const moved = refs !== prevRefs
      if (moved || s.sync?.lastSynced !== prev.sync?.lastSynced || s.user?.id !== prev.user?.id) schedule(2000)
      if (moved) scheduleGc(10000)
      // Boot has restored the state: a clean-up that was asked for before now sees the real copy.
      if (s.ready && !prev.ready && gcWaiting) scheduleGc(2000)
      prev = s
      prevRefs = refs
    })
    const online = () => schedule(500, true)
    globalThis.addEventListener?.('online', online)
    const idle = cb => (typeof globalThis.requestIdleCallback === 'function' ? globalThis.requestIdleCallback(cb, { timeout: 30000 }) : setTimeout(cb, 5000))
    idle(() => localMediaGc().catch(() => {}))
    schedule(3000)
    const stopPrefetch = startCustomMediaPrefetch()
    return () => { unsub(); stopPrefetch(); clearTimeout(timer); clearTimeout(gcTimer); globalThis.removeEventListener?.('online', online) }
  }

  return { syncMedia, settle, fetchToStore, mayFetch, localMediaGc, startCustomMediaPrefetch, start, _setStore: s => { store = s } }
}

// The app's own instance, made on first use so importing this module costs nothing.
let shared = null
const inst = () => (shared || (shared = createMediaSync()))
export const startMediaSync = appStore => inst().start(appStore)
export const syncMedia = opts => inst().syncMedia(opts)
export const fetchToStore = (hash, expect, opts) => inst().fetchToStore(hash, expect, opts)
export const mayFetch = hash => inst().mayFetch(hash)
export const localMediaGc = () => inst().localMediaGc()
