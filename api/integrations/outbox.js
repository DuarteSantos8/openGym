/* The outbox: every delivery an integration owes (a webhook POST now, a Strava upload later) is a
 * job here first, written to DATA_DIR/integrations/outbox.json before anything is sent, so a
 * restart or a host reset in the middle neither loses it nor sends it twice.
 *
 *   idempotency  Each job has a key ("webhook:<connection>:workout.finished:<workout id>"). A key
 *                that is queued, or was delivered in the last DONE_KEEP_MS, is not queued again:
 *                the same workout pushed by two devices, a sync retried after a 409, a backup
 *                restored over the profile, all end in one delivery.
 *   retries      A failure the far side may get over (a timeout, a 5xx, a 429) is tried again after
 *                backoffDelay(attempt): 30 s doubling to at most 6 h, give or take a quarter
 *                (jitter, so a receiver that was down is not hit by every job at the same second),
 *                eight tries over about an hour.
 *                A Retry-After the receiver sent wins when it is longer. After MAX_ATTEMPTS, or at
 *                once for a refusal that will never change (a 4xx), the job moves to `failed`,
 *                where the app's Retry button can bring it back.
 *   rate limit   Token buckets per provider and per connection (rateOf), so one profile's burst
 *                cannot hammer a receiver or use up a provider's quota for everyone. A job that
 *                finds no token waits for one without spending an attempt.
 *
 * Bounded: MAX_JOBS in all, MAX_PER_USER per profile, FAILED_MAX failures kept. `now` and `random`
 * are injectable so the tests can walk the clock. */
import fs from 'node:fs';
import { atomicWrite } from '../durable.js';

export const MAX_ATTEMPTS = 8;
export const BASE_MS = 30_000;
export const CAP_MS = 6 * 3600_000;
export const RETRY_AFTER_CAP_MS = 6 * 3600_000;
export const DONE_KEEP_MS = 45 * 86400_000;
export const DONE_MAX = 20_000;
export const MAX_JOBS = 5_000;
export const MAX_PER_USER = 200;
export const FAILED_MAX = 200;
export const PAYLOAD_MAX = 64 * 1024;

/** How long to wait before attempt `attempt + 1`, after `attempt` failures (1-based). */
export function backoffDelay(attempt, random = Math.random) {
  const raw = Math.min(CAP_MS, BASE_MS * 2 ** Math.max(0, attempt - 1));
  return Math.round(raw * (0.75 + 0.5 * random()));
}

/** Token buckets: `take(key, { capacity, refillMs })` answers 0 (go) or the ms until a token. */
export function createBuckets({ now = Date.now, maxKeys = 5000 } = {}) {
  const m = new Map();
  return {
    take(key, { capacity, refillMs }) {
      const t = now();
      let b = m.get(key);
      if (!b) {
        if (m.size >= maxKeys) m.delete(m.keys().next().value);
        b = { tokens: capacity, at: t };
      }
      // refillMs is the time one token takes to come back.
      b.tokens = Math.min(capacity, b.tokens + (t - b.at) / refillMs);
      b.at = t;
      m.delete(key); m.set(key, b);
      if (b.tokens >= 1) { b.tokens -= 1; return 0; }
      return Math.ceil((1 - b.tokens) * refillMs);
    },
    reset: () => m.clear(),
  };
}

const okKey = k => typeof k === 'string' && k.length > 0 && k.length <= 200;

export function createOutbox({ file, deliver, rateOf = () => [], onSettled = () => {}, now = Date.now, random = Math.random, concurrency = 2, accountGone = null }) {
  let st = { jobs: [], done: {}, failed: [] };
  // Retained until a clean save replaces the file, so account deletion cannot treat an empty
  // fallback state as proof that an unreadable or malformed outbox holds no records.
  let loadError = null;
  // Accounts whose deletion was refused while the queue could not be loaded: their records stay
  // queued, and none of them may reach a receiver until a retry removes them. Kept in a file of
  // its own, so it survives a restart and an outbox restored from a backup; a save of the queue
  // does not lift it, because that save does not finish the refused deletion.
  const fenceFile = file + '.fence';
  const refusedDrops = new Set();
  // A fence that is there but cannot be read, or does not list account ids, proves nothing about
  // which deletions are still incomplete. Until an operator restores a valid list (a JSON array
  // of ids, [] when none is held) and the process starts again, nothing is delivered and nothing
  // is removed, and the file itself is never rewritten here: what went wrong stays to be read.
  let fenceError = null;
  try {
    const f = JSON.parse(fs.readFileSync(fenceFile, 'utf8'));
    if (!Array.isArray(f) || f.some(uid => !okKey(uid))) throw new Error('malformed deletion fence');
    for (const uid of f) refusedDrops.add(uid);
  } catch (e) {
    if (e.code !== 'ENOENT') {
      fenceError = e;
      console.error('integrations: outbox deletion fence unreadable, holding every delivery', e.message);
    }
  }
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('malformed outbox');
    // Read every part on its own: a wrong `done` or `failed` must not cost the readable jobs,
    // which the next save would otherwise write away for good.
    const wrong = [];
    if (d.jobs !== undefined && !Array.isArray(d.jobs)) wrong.push('jobs');
    if (d.done !== undefined && (!d.done || typeof d.done !== 'object' || Array.isArray(d.done))) wrong.push('done');
    if (d.failed !== undefined && !Array.isArray(d.failed)) wrong.push('failed');
    st.jobs = Array.isArray(d.jobs) ? d.jobs.filter(j => j && okKey(j.key)).slice(0, MAX_JOBS) : [];
    st.done = d.done && typeof d.done === 'object' && !Array.isArray(d.done) ? d.done : {};
    st.failed = Array.isArray(d.failed) ? d.failed.filter(j => j && okKey(j.key)).slice(-FAILED_MAX) : [];
    const dropped = (Array.isArray(d.jobs) && st.jobs.length !== d.jobs.length)
      || (Array.isArray(d.failed) && st.failed.length !== d.failed.length);
    if (wrong.length) {
      loadError = new Error('malformed outbox: ' + wrong.join(', '));
      console.error('integrations: outbox has a wrong shape in ' + wrong.join(', '));
    } else if (dropped) {
      loadError = new Error('outbox could not be loaded completely');
      console.error('integrations: outbox had unreadable entries');
    }
  } catch (e) {
    if (e.code !== 'ENOENT') {
      loadError = e;
      console.error('integrations: outbox unreadable, starting empty', e.message);
    }
  }
  // A job that was being sent when the process stopped is due again: at-least-once, and the
  // receiver gets the same delivery id to tell (docs/INTEGRATIONS.md).
  for (const j of st.jobs) delete j.running;

  const buckets = createBuckets({ now });
  let timer = null, kick = null, running = false;

  function prune() {
    const cut = now() - DONE_KEEP_MS;
    let keys = Object.keys(st.done).filter(k => st.done[k] >= cut);
    if (keys.length > DONE_MAX) keys = keys.sort((a, b) => st.done[a] - st.done[b]).slice(-DONE_MAX);
    if (keys.length !== Object.keys(st.done).length) st.done = Object.fromEntries(keys.map(k => [k, st.done[k]]));
  }
  // Removed jobs stop running immediately, but a failed write still needs another save.
  const pendingDrops = new Set();
  // Removals that are on disk while the fence file still lists the account: the hold is lifted
  // only when the file says so, and until then this process holds the account as well.
  const liftPending = new Set();
  let fenceDirty = false;
  function saveFence() {
    if (fenceError) return false; // The unreadable file is the evidence: never write over it.
    try {
      atomicWrite(fenceFile, JSON.stringify([...refusedDrops].filter(uid => !liftPending.has(uid))), 0o600);
      for (const uid of liftPending) refusedDrops.delete(uid);
      liftPending.clear();
      fenceDirty = false;
      return true;
    } catch (e) { fenceDirty = true; console.error('integrations: could not save the outbox deletion fence', e.message); return false; }
  }
  // The removal is on disk: lift the hold, but only once the file says so. A rewrite that fails
  // leaves the account held in memory and on disk, and the next save of the queue tries again.
  function liftHold(uid) {
    if (!refusedDrops.has(uid)) return true;
    liftPending.add(uid);
    return saveFence();
  }
  // A refused deletion is not finished, and the profile record went with it, so nothing can ask
  // again. Once the queue reads in full, finish it here for an account that is really gone
  // (accountGone, supplied by the server); the hold is lifted only when that removal is on disk.
  // An account that still exists is never touched, and neither is a queue that did not load.
  function finishRefusedDrops() {
    if (fenceDirty) saveFence(); // A hold that could not be written or lifted gets its next chance.
    if (!accountGone || fenceError || loadError || !refusedDrops.size) return;
    for (const uid of [...refusedDrops]) {
      if (liftPending.has(uid)) continue;
      let gone;
      try { gone = !!accountGone(uid); }
      catch (e) { console.error('integrations: could not tell whether', uid, 'is gone', e.message); continue; }
      if (!gone) continue;
      const jobs = st.jobs.filter(j => j.uid !== uid);
      const failed = st.failed.filter(j => j.uid !== uid);
      const done = Object.keys(st.done).filter(k => k.includes(':' + uid + ':'));
      // Nothing of that account is here and nothing is waiting to be saved: the hold stays, so a
      // queue restored from a backup still cannot deliver what was refused.
      if (jobs.length === st.jobs.length && failed.length === st.failed.length && !done.length && !pendingDrops.has(uid)) continue;
      st.jobs = jobs;
      st.failed = failed;
      for (const k of done) delete st.done[k];
      pendingDrops.add(uid);
      try { save(); }
      catch (e) { console.error('integrations: could not finish the refused deletion of', uid, e.message); continue; }
      if (!liftHold(uid)) console.error('integrations: the refused deletion of', uid, 'is saved, but its delivery hold could not be lifted yet');
    }
  }
  function save() {
    prune();
    atomicWrite(file, JSON.stringify(st), 0o600);
    pendingDrops.clear();
    loadError = null; // The only place a load failure is retired: the file it could not be read from is now replaced.
    if (fenceDirty) saveFence(); // A hold that could not be written yet gets its next chance here.
  }
  function persist() {
    try { save(); }
    catch (e) { console.error('integrations: could not save the outbox', e.message); }
  }
  const soon = () => {
    if (kick || !timer) return;
    kick = setTimeout(() => { kick = null; run(); }, 20);
    kick.unref?.();
  };

  /** 'queued', 'duplicate' or 'full'. */
  function enqueue(job) {
    if (!okKey(job?.key)) throw new Error('job key required');
    if (st.done[job.key] || st.jobs.some(j => j.key === job.key) || st.failed.some(j => j.key === job.key)) return 'duplicate';
    if (st.jobs.length >= MAX_JOBS || st.jobs.filter(j => j.uid === job.uid).length >= MAX_PER_USER) return 'full';
    const body = JSON.stringify(job.payload ?? null);
    if (body.length > PAYLOAD_MAX) return 'full';
    st.jobs.push({
      id: job.id, key: job.key, uid: job.uid, conn: job.conn, provider: job.provider, ev: job.ev,
      payload: job.payload ?? null, attempts: 0, createdAt: now(), nextAt: now(),
    });
    persist();
    soon();
    return 'queued';
  }

  async function runOne(j) {
    if (fenceError) return; // Which deletions are incomplete cannot be known: nothing is sent.
    if (!st.jobs.includes(j)) return; // Can be deleted while an earlier batch is in flight.
    if (refusedDrops.has(j.uid)) return; // A pass that began before the refusal must not send either.
    // Rate limits first: no token is a wait, not a failure.
    for (const r of rateOf(j)) {
      const wait = buckets.take(r.key, r);
      if (wait > 0) { j.nextAt = now() + wait; return; }
    }
    j.running = true;
    let res;
    try { res = await deliver(j); }
    catch (e) { res = { ok: false, retry: true, msg: e?.message || 'delivery failed' }; }
    delete j.running;
    if (!st.jobs.includes(j)) return;                  // dropped meanwhile (disconnected)
    // Not now, and not a failure either (a paused connection): later, without spending an attempt.
    if (res?.defer) { j.nextAt = now() + res.defer; return; }
    j.attempts += 1;
    if (res?.ok) {
      st.jobs = st.jobs.filter(x => x !== j);
      st.done[j.key] = now();
      onSettled(j, res, { final: true });
      return;
    }
    const final = !res?.retry || j.attempts >= MAX_ATTEMPTS;
    if (final) {
      st.jobs = st.jobs.filter(x => x !== j);
      st.failed = [...st.failed, { ...j, failedAt: now(), msg: String(res?.msg || '').slice(0, 160) }].slice(-FAILED_MAX);
    } else {
      const after = Math.min(RETRY_AFTER_CAP_MS, Math.max(0, res.retryAfterMs || 0));
      j.nextAt = now() + Math.max(backoffDelay(j.attempts, random), after);
    }
    onSettled(j, res, { final });
  }

  /** Send what is due. One pass at a time; resolves when the pass is over. */
  async function run() {
    if (running || fenceError) return;
    running = true;
    try {
      finishRefusedDrops();
      const due = st.jobs.filter(j => !j.running && j.nextAt <= now() && !refusedDrops.has(j.uid)).sort((a, b) => a.nextAt - b.nextAt);
      for (let i = 0; i < due.length; i += concurrency) {
        await Promise.all(due.slice(i, i + concurrency).map(runOne));
      }
      if (due.length) persist();
    } finally { running = false; }
  }

  // The queued deliveries of the given connections go in one save, all of them or none: a
  // replacement that is refused cannot leave an earlier connection without its queue. Every refusal
  // carries a status and a code, so the routes answer the caller (integrations/routes.js) instead
  // of failing with a server error.
  function dropConnections(pairs) {
    const refusal = (message, code) => Object.assign(new Error(message), { status: 503, code });
    if (fenceError) {
      throw refusal('outbox deletion fence unreadable: ' + fenceError.message
        + '; restore a JSON array of the held account ids (or []) at ' + fenceFile + ' and restart', 'fence-unreadable');
    }
    // Refuse before touching memory, as dropUser does: a removal made on a queue that did not
    // load in full would be carried to disk by the next unrelated save.
    if (loadError) {
      throw refusal('outbox unreadable: ' + loadError.message
        + '; the connection is kept until the queue can be read', 'queue-unreadable');
    }
    const key = pair => JSON.stringify(pair);
    const gone = new Set(pairs.map(key));
    const mine = j => gone.has(key([j.uid, j.conn]));
    const jobs = st.jobs.filter(j => !mine(j));
    const failed = st.failed.filter(j => !mine(j));
    if (jobs.length === st.jobs.length && failed.length === st.failed.length) return; // Nothing of them here: nothing to save.
    const before = { jobs: st.jobs, failed: st.failed };
    st.jobs = jobs;
    st.failed = failed;
    try { save(); }
    catch (e) {
      // The removal is not on disk. Put the records back, so the next unrelated save cannot
      // write them away, and let the caller refuse rather than report a clean disconnect.
      st.jobs = before.jobs;
      st.failed = before.failed;
      throw refusal('the queued deliveries of ' + (pairs.length > 1 ? 'those connections' : 'that connection')
        + ' could not be saved: ' + e.message, 'queue-not-saved');
    }
  }

  return {
    enqueue,
    run,
    start(everyMs = 5000) { if (!timer) { timer = setInterval(run, everyMs); timer.unref?.(); } soon(); },
    stop() { clearInterval(timer); clearTimeout(kick); timer = null; kick = null; },
    /** The connection's failed jobs, queued again from attempt 0. Answers how many. */
    retry(uid, conn) {
      const back = st.failed.filter(j => j.uid === uid && j.conn === conn);
      if (!back.length) return 0;
      st.failed = st.failed.filter(j => !back.includes(j));
      for (const j of back) { delete j.failedAt; delete j.msg; st.jobs.push({ ...j, attempts: 0, nextAt: now() }); }
      persist(); soon();
      return back.length;
    },
    dropConnection(uid, conn) { dropConnections([[uid, conn]]); },
    /** Several connections at once, in one save: all of them or none. */
    dropConnections,
    /** Account deleted: save only when this account had records or its last removal was not saved. */
    dropUser(uid) {
      // Mark first, before any throw, so a delivery pass that is already under way is refused too.
      const fresh = !refusedDrops.has(uid);
      refusedDrops.add(uid);
      // A removal attempted again needs the hold on disk again, not a pending lift of it.
      liftPending.delete(uid);
      if (fenceError) {
        throw new Error('outbox deletion fence unreadable: ' + fenceError.message
          + '; restore a JSON array of the held account ids (or []) at ' + fenceFile
          + ' and restart before deleting an account');
      }
      // Refuse before touching memory: while the queue could not be loaded, a removal made here
      // would be carried to disk by the next unrelated save and finish a deletion reported
      // incomplete. That account's deliveries are held instead, until a retry can remove them.
      if (loadError) {
        if (fresh) saveFence();
        throw new Error('outbox unreadable: ' + loadError.message
          + (fenceDirty ? '; the delivery hold could not be saved' : ''));
      }
      const jobs = st.jobs.filter(j => j.uid !== uid);
      const failed = st.failed.filter(j => j.uid !== uid);
      const done = Object.keys(st.done).filter(k => k.includes(':' + uid + ':'));
      if (jobs.length !== st.jobs.length || failed.length !== st.failed.length || done.length || pendingDrops.has(uid)) {
        // The hold goes to disk before the removal is attempted: a save that then fails leaves the
        // account held after a restart, not delivered. A hold that cannot be written stops the
        // removal here, so nothing is taken away that a restart could not account for.
        if ((fresh || fenceDirty) && !saveFence()) {
          throw new Error('the delivery hold could not be saved; nothing was removed');
        }
        const before = { jobs: st.jobs, failed: st.failed, done: { ...st.done } };
        st.jobs = jobs;
        st.failed = failed;
        for (const k of done) delete st.done[k];
        pendingDrops.add(uid);
        try { save(); }
        catch (e) {
          // Nothing reached the disk, so memory must not say it did: the next unrelated save would
          // otherwise carry this refused removal to disk and finish a deletion reported incomplete,
          // with the profile record still there. The hold keeps its deliveries until a retry lands.
          st.jobs = before.jobs;
          st.failed = before.failed;
          st.done = before.done;
          pendingDrops.delete(uid);
          if (fenceDirty) e.message += '; the delivery hold could not be saved';
          throw e;
        }
      }
      // The removal is on disk now, or there was nothing to remove: the hold has done its work.
      // A save that threw leaves the hold in place, because the removal is not on disk.
      if (!liftHold(uid)) {
        throw new Error('the removal is saved, but the delivery hold could not be lifted; the account stays held until the hold file can be written');
      }
    },
    counts(uid, conn) {
      const mine = j => j.uid === uid && j.conn === conn;
      return { queued: st.jobs.filter(mine).length, failed: st.failed.filter(mine).length };
    },
    snapshot: () => structuredClone(st),
  };
}
