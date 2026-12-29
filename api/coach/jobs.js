/* Running Coach jobs, and owning their results.
 *
 * Why the server owns proposals instead of the synced state blob: a client PUTs its whole
 * state and the newest `_ts` wins. A scheduled review that wrote its proposal in there would
 * be erased without trace by the next device to sync an older copy. So the proposal lives
 * here, in a file this server alone writes, until the user decides what to do with it — at
 * which point the *client* applies it to the plan and the outcome joins the synced log, which
 * is exactly where an audit trail belongs.
 *
 * Everything here is deliberately in-process and file-backed. A single-core box running one
 * household's gym app does not need a job queue with a broker; it needs jobs that cannot pile
 * up, cannot run forever, and cannot lie about what happened when the container restarts.
 */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import * as cfgStore from './config.js';
import { adapterFor } from './adapters/index.js';
import * as payloadLib from './core/payload.js';
import { runPipeline } from './core/pipeline.js';
import { jobMaxOutputTokens } from './core/context-window.js';
import { extractJSON } from './core/parse.js';
import { userMessageFor } from './core/failure.js';
import { hashPlan } from './core/plan-hash.js';
import { buildPrompt, taskOf, agentSystemPrompt } from './core/prompt.js';
import { modelEntries, latestCompacted, transcriptRow } from './core/session.js';
import * as sessions from './sessions.js';
import { waitingProposal } from './core/pending.js';
import { handleFor } from './handle.js';
import { fetchFor } from './node-fetch.js';
import { privilegeRefusal, unprivilegedIds } from './adapters/spawn.js';
import { cohortForPayload, invalidate as invalidateCohort } from './cohort.js';

// The prompt assembly, the plan fingerprint and the invoke→parse→validate→repair loop all
// live in ./core now, where the phone can import them too. Re-exported so nothing that
// reached them through this module has to move.
export { hashPlan, buildPrompt };

const DATA = process.env.DATA_DIR || '/data';
const COACH_DIR = path.join(DATA, 'coach');

// Ten minutes by default: a thinking model can take several, and the answer streams (#1035), so
// the wait is a live connection. A local model on a small CPU box can need more still.
// COACH_JOB_TIMEOUT_MS overrides, never below one minute.
export const TIMEOUT_MS = Math.max(60000, +process.env.COACH_JOB_TIMEOUT_MS || 10 * 60000);
const MAX_CONCURRENT = 2;          // these are minutes-scale jobs on often-single-core boxes
const PENDING_DAYS = 14;           // FR-33
const HISTORY_MAX = 20;

/* ---------- per-user store ---------- */

const safe = uid => String(uid).replace(/[^a-zA-Z0-9_-]/g, '');
const userFile = uid => path.join(COACH_DIR, safe(uid) + '.json');
const EMPTY = { daily: null, current: null, pending: null, history: [] };

export function readUser(uid) {
  try { return { ...EMPTY, ...JSON.parse(fs.readFileSync(userFile(uid), 'utf8')) }; }
  catch { return { ...EMPTY }; }
}
function writeUser(uid, rec) {
  fs.mkdirSync(COACH_DIR, { recursive: true, mode: 0o700 });
  const file = userFile(uid), tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(rec), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
function patchUser(uid, patch) {
  const rec = { ...readUser(uid), ...patch };
  writeUser(uid, rec);
  return rec;
}
/** Consent revoked, profile deleted, "reset everything" — no server-side residue (FR-51).
 *  Today's job count is the one thing that stays: it is the spending record the daily cap
 *  reads, not the profile's data, and forgetting must not hand out a fresh cap; the record
 *  outlives the day only until the next job or forget touches it, and counts for nothing once
 *  the date has passed. A job still waiting in the queue is dropped here; one already mid-call
 *  is cancelled where the adapter can be (the HTTP ones — a spawned runtime runs to its end),
 *  and either way finishes without writing anything back (see finish). */
export function clearUser(uid) {
  const { daily } = readUser(uid);
  try { fs.unlinkSync(userFile(uid)); } catch { /* nothing to clear */ }
  if (daily?.date === todayISO()) writeUser(uid, { ...EMPTY, daily });
  // Only a job still waiting in the queue releases its claim here: one already running keeps it
  // (released in the queue's finally) so a successor cannot start on the same key before the
  // old run ends — its finally would then delete the successor's abort controller.
  for (let i = queue.length - 1; i >= 0; i--) if (queue[i].uid === uid) { inflight.delete(queue[i].flightKey || queue[i].uid); queue.splice(i, 1); }
  for (const [k, ctl] of [...aborts]) if (k === uid || k.startsWith(uid + ':')) { ctl.abort(); aborts.delete(k); }
  forgetSeq.set(uid, (forgetSeq.get(uid) || 0) + 1);
  sessions.forget(uid);            // the session files go with the profile (no server-side residue)
  invalidateCohort();
}

/** The account is deleted: its Coach record (plans waiting for a yes, the history, the
 *  compare-with-others switch) goes with it, today's count too, and any job of its stops. */
export function removeUser(uid) {
  clearUser(uid);
  try { fs.unlinkSync(userFile(uid)); } catch { /* nothing kept */ }
}

/** Every profile with a state file — the population a cohort is drawn from. */
export function listUserIds() {
  try {
    return fs.readdirSync(DATA).filter(f => /^state-[a-zA-Z0-9_-]+\.json$/.test(f)).map(f => f.slice(6, -5));
  } catch { return []; }
}

/* ---------- "compare with others" opt-in ----------
   Held here, in the server's own per-profile record, rather than in the synced state: the
   flag decides whether this person's numbers reach other people, and a stale device syncing
   an older copy of S must not be able to flip it back on. */
export const isSharing = uid => !!readUser(uid).share;
export function setShare(uid, share) {
  patchUser(uid, { share: !!share });
  invalidateCohort();
  return !!share;
}

export function readState(uid) {
  try { return JSON.parse(fs.readFileSync(path.join(DATA, 'state-' + safe(uid) + '.json'), 'utf8')); }
  catch { return null; }
}

/* ---------- caps ---------- */

const todayISO = () => new Date().toISOString().slice(0, 10);
function bumpDaily(uid) {
  const rec = readUser(uid);
  const d = todayISO();
  const daily = rec.daily?.date === d ? { date: d, count: rec.daily.count + 1 } : { date: d, count: 1 };
  patchUser(uid, { daily });
  return daily.count;
}
// A run counts once here; an ask/adapt run in the agent loop may make up to 8 provider calls
// (summary + five tool rounds + final + repair), so this is a run cap, not a call cap.
export function capState(uid) {
  const caps = cfgStore.load().caps || {};
  const rec = readUser(uid);
  const used = rec.daily?.date === todayISO() ? rec.daily.count : 0;
  return { used, limit: caps.perProfileDaily || 0 };
}
// The instance-wide count is kept the same way in coach.json, not read off the job log: the
// log keeps its last hundred entries, and a count that stops at a hundred is not a cap.
function bumpInstanceDaily() {
  const cur = cfgStore.load().daily;
  const d = todayISO();
  cfgStore.save({ daily: cur?.date === d ? { date: d, count: cur.count + 1 } : { date: d, count: 1 } });
}
function instanceUsedToday() {
  const daily = cfgStore.load().daily;
  return daily?.date === todayISO() ? daily.count : 0;
}

/* ---------- status ---------- */

/** What the client polls. Expiry is enforced lazily here rather than on a timer. */
export function status(uid) {
  let rec = readUser(uid);
  if (rec.pending && rec.pending.expiresAt && rec.pending.expiresAt < Date.now()) {
    rec = archive(uid, rec, 'expired');
  }
  return {
    job: rec.current ? { id: rec.current.id, kind: rec.current.kind, state: rec.current.state, startedAt: rec.current.startedAt } : null,
    pending: rec.pending || null,
    cap: capState(uid),
    // How the most recent job ended, so the chat can say "nothing to change" or "that failed"
    // in the Coach's own bubble rather than leaving a job that silently stopped appearing.
    last: lastOutcome(rec)
  };
}
function lastOutcome(rec) {
  const h = (rec.history || []).at(-1);
  return h ? { id: h.id, kind: h.kind, outcome: h.outcome, errorClass: h.errorClass || null, at: h.at, ...(h.message ? { message: h.message } : {}), ...(h.trigger === 'scheduled' ? { trigger: 'scheduled' } : {}), ...(h.reading ? { reading: h.reading } : {}) } : null;
}
function archive(uid, rec, outcome) {
  const history = [...(rec.history || []), {
    id: rec.pending?.id, kind: rec.pending?.kind, outcome, at: Date.now()
  }].slice(-HISTORY_MAX);
  return patchUser(uid, { pending: null, history });
}

/* ---------- the queue ---------- */

const queue = [];
let running = 0;
const inflight = new Set();     // uids with a job queued or running (FR-07 single-flight)
const forgetSeq = new Map();    // uid → bumped by every clearUser; a job carries the value it saw at enqueue
const aborts = new Map();       // flight key (uid or uid:sessionId) → AbortController of the call in flight

class CoachError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
export { CoachError };

/**
 * Clamp a free-text note/refine message to the admin's configured `maxMessageLen` (issue #267).
 * The one place this is enforced — `routes.js` only applies a generous sanity ceiling before a
 * string reaches here, and `payload.js`'s own bound exists purely so a caller that skips this
 * module (coach-local.js's in-process pipeline) still has a limit. Exported so the clamp itself
 * is directly testable without walking the whole enqueue → execute pipeline.
 */
export function clampMessage(text) {
  if (!text) return null;
  const max = cfgStore.load().maxMessageLen || 1000;
  return String(text).slice(0, max);
}

/**
 * Enqueue a job. Throws CoachError with a code the routes layer maps to an HTTP status:
 * `off`, `busy`, `cap`, `consent`.
 */
export function enqueue(uid, opts) {
  if (!cfgStore.isEnabled() || !cfgStore.isConnected()) throw new CoachError('off', 'the Coach is not set up on this instance');

  const S = readState(uid);
  // Consent is enforced here, server-side, not by the screen that collects it: a UI-only gate
  // is not a gate (FR-08/13).
  if (!S?.coach?.consent?.agreedAt) throw new CoachError('consent', 'the Coach needs your go-ahead first');

  // Whose account pays. In instance mode the credential binds to the first profile that spends
  // it and every other profile is refused outright — not warned. A warning would move the
  // decision onto whoever clicks past it, and the decision is about spending somebody else's
  // personal subscription.
  const cred = cfgStore.credentialFor(uid);
  if (!cred.ok) {
    if (cred.reason === 'shared-account') throw new CoachError('shared', cred.message);
    throw new CoachError('off', 'this profile has no provider account connected');
  }
  // The privilege drop is what keeps a provider runtime out of ./data. If it cannot be
  // performed, there is no job — see canDropPrivileges for why this is not a warning either.
  // A provider that spawns nothing has no process to drop, and is not refused for it.
  // Asked before the bind below: a job refused here spends nothing, so it must not bind.
  const refusal = privilegeRefusal(adapterFor(cfgStore.load().provider));
  if (refusal) throw new CoachError('unprivileged', refusal);

  // The caps, before the bind for the same reason: a job refused for the day spends nothing.
  const caps = cfgStore.load().caps || {};
  const { used, limit } = capState(uid);
  if (limit > 0 && used >= limit) throw new CoachError('cap', 'daily limit reached');
  if (caps.instanceDaily > 0 && instanceUsedToday() >= caps.instanceDaily) throw new CoachError('cap', 'this instance has reached its daily limit');

  // Spending is what binds: a personal credential (setup token, OAuth) belongs to the first
  // profile that runs a job on it from here on; an API key binds to nobody and is shared.
  cfgStore.bindInstanceCredential(uid);

  // One job at a time per profile (FR-07), claimed before any session file is touched: a
  // refused enqueue leaves no session behind. The job record (current / pending) is one slot
  // per profile, so two jobs of one profile — across sessions or kinds — must never overlap.
  if (inflight.has(uid)) throw new CoachError('busy', 'the Coach is already thinking about your training');
  // The loop jobs (ask/adapt) belong to the coach session: resolve (or create) it now.
  let sessionId = opts.sessionId || null;
  if (!sessionId && (opts.kind === 'ask' || opts.kind === 'adapt')) {
    sessions.importCoachChat(uid, S?.coach?.chat);   // one-time import of the 1.4.7 chat
    sessionId = sessions.getOrCreateCoach(uid);
  }
  const flightKey = uid;

  const job = {
    id: crypto.randomBytes(8).toString('hex'),
    uid,
    forgetSeq: forgetSeq.get(uid) || 0,
    // The Coach session this job writes into (ask/adapt only), its turn id and the single-flight
    // key the queue releases on finish.
    sessionId,
    turnId: crypto.randomBytes(8).toString('hex'),
    flightKey,
    kind: opts.kind,                                  // 'create' | 'review' | 'debrief' | 'ask' | 'adapt'
    trigger: opts.trigger || 'manual',                // 'manual' | 'scheduled'
    workoutId: opts.workoutId ? String(opts.workoutId).slice(0, 40) : null,
    intake: opts.intake || null,
    note: clampMessage(opts.note),
    refine: clampMessage(opts.refine),
    // A question's running session, sent by the phone (the server never holds `active`). Kept on
    // the in-memory job only, never in the user's file; the payload builder bounds it.
    today: (opts.kind === 'ask' || opts.kind === 'adapt') && opts.today && typeof opts.today === 'object' ? opts.today : null,
    // The phone's health summary (sleep, heart rate, steps), only sent when the person shares
    // health with the Coach. In memory like `today`; the payload builder bounds it (cleanVitals).
    vitals: (opts.kind === 'ask' || opts.kind === 'review') && opts.vitals && typeof opts.vitals === 'object' ? opts.vitals : null,
    // Library routines the app found for a question (core/routine-library.js cleanHits bounds them).
    routines: opts.kind === 'ask' && Array.isArray(opts.routines) ? opts.routines.slice(0, 8) : null,
    // An adapt job's exercise and reason, and the session it belongs to (so the phone can tell a
    // proposal for this workout from one for a workout that has ended).
    focus: opts.kind === 'adapt' && opts.focus && typeof opts.focus === 'object' ? { entry: opts.focus.entry, reason: opts.focus.reason } : null,
    activeId: opts.kind === 'adapt' && typeof opts.activeId === 'string' ? opts.activeId.slice(0, 64) : null,
    lang: payloadLib.langTag(opts.lang),              // the language the app was showing (#303)
    state: 'queued',
    startedAt: Date.now()
  };
  // The write comes first: if it throws, nothing is left held for a job that was never queued.
  patchUser(uid, { current: { id: job.id, kind: job.kind, state: 'queued', startedAt: job.startedAt } });
  inflight.add(flightKey);
  // Counted at enqueue, not at completion: the cap exists to bound what one profile can spend
  // of the owner's provider account, and queueing twenty jobs spends it whether or not the
  // twentieth ever finishes.
  bumpDaily(uid);
  bumpInstanceDaily();
  queue.push(job);
  pump();
  return { id: job.id };
}

function pump() {
  while (running < MAX_CONCURRENT && queue.length) {
    const job = queue.shift();
    running++;
    execute(job)
      .catch(e => { console.error('coach job crashed', job.id, e); finish(job, { outcome: 'failed', errorClass: 'internal' }); })
      .catch(e => console.error('coach finish failed', job.id, e)) // a failed bookkeeping write must not become an unhandled rejection
      .finally(() => { running--; inflight.delete(job.flightKey || job.uid); pump(); });
  }
}

/* Why an answer was rejected, for the admin card. "Couldn't use" with no reason left people
   guessing whether the model, the key or the app was at fault. The validator's own lines say
   which rule broke; quoted values are cut out, because they can carry a routine name or other
   words from the person's plan, and the instance log carries outcomes, not content (FR-12/42). */
export function whyUnusable(errors) {
  if (!Array.isArray(errors) || !errors.length) return null;
  return errors.slice(0, 3).map(e => String(e).replace(/"[^"]*"/g, '"…"')).join('; ').slice(0, 300);
}

function finish(job, result) {
  // One short line for the person, one detailed line for whoever runs the box. The class is
  // what the app translates; `message` is the same thing in words, for a client that does not
  // know the class yet and for the admin card. `detail` is the provider's own (redacted by the
  // pipeline) account of what it refused, and it never leaves the server: it names models,
  // plans and endpoints, which is the owner's business and not a lifter's.
  const message = result.outcome === 'failed' ? userMessageFor(result.errorClass, result.detail) : null;
  if (result.outcome === 'failed' && result.errorClass !== 'forgotten') {
    console.warn(`coach job ${job.id} (${job.kind}) failed [${result.errorClass || 'internal'}]${result.detail ? ': ' + result.detail : ''}`);
  }
  cfgStore.logJob({
    at: new Date().toISOString(), uid: job.uid, kind: job.kind, trigger: job.trigger,
    outcome: result.outcome, errorClass: result.errorClass || null,
    ms: Date.now() - job.startedAt, detail: result.detail || null, message
  });
  // Forgotten while it ran: the record is gone and stays gone, and nobody is notified. The
  // job still ran and still spent, which is why the instance log above keeps its line.
  if ((forgetSeq.get(job.uid) || 0) !== job.forgetSeq) return;
  const rec = readUser(job.uid);
  const history = [...(rec.history || []), {
    id: job.id, kind: job.kind, trigger: job.trigger, outcome: result.outcome,
    errorClass: result.errorClass || null, at: Date.now(),
    // The short line lives beside the class, so the chat can say something specific even when
    // the client has no translated line for a class it has not seen before.
    ...(message ? { message } : {}),
    // "Nothing to change" is an answer with a reason attached, and throwing the reason away
    // leaves the user with a job that finished and nothing to show for it. It lives here, in
    // the profile's own file — deliberately not in `detail`, which goes to the instance log
    // the admin card renders, and which carries counts and outcomes only (FR-12/42).
    ...(result.reading ? { reading: String(result.reading).slice(0, 4000) } : {})
  }].slice(-HISTORY_MAX);
  writeUser(job.uid, {
    ...rec,
    current: null,
    pending: result.pending !== undefined ? result.pending : rec.pending,
    history
  });
  // Nothing else of this profile can be running (one job at a time), so the claim is released
  // here — before the cleanup, whose trim skips a session that still has a job in flight.
  inflight.delete(job.flightKey || job.uid);
  try { sessions.cleanup(job.uid); } catch (e) { console.error('coach sessions cleanup failed', e.message); }
  if (result.outcome === 'ready' && onProposal) {
    try { onProposal(job.uid, result.pending, job); } catch (e) { console.error('coach notify failed', e); }
  }
}

// Set by server.js so a finished job can raise a push notification without this module
// importing the web-push plumbing (and dragging it into every test that touches the queue).
let onProposal = null;
export function setProposalHook(fn) { onProposal = fn; }

/** Whether this profile (or one session of it) has a job queued or running. */
export function sessionBusy(uid, sid = null) {
  if (inflight.has(uid)) return true;
  return !!sid && inflight.has(`${uid}:${sid}`);
}
// A trim renumbers the session's ordinals: never while a job that read them is still running.
sessions.setBusyCheck((uid, sid) => sessionBusy(uid, sid));

/* ---------- execution ---------- */

async function execute(job) {
  patchUser(job.uid, { current: { id: job.id, kind: job.kind, state: 'running', startedAt: job.startedAt } });

  const S = readState(job.uid);
  if (!S) return finish(job, { outcome: 'failed', errorClass: 'nostate' });
  // Checked again here, not only at enqueue: a job can wait behind two others, and consent
  // withdrawn or the Coach switched off in the meantime means no payload leaves for it.
  if (!S.coach?.consent?.agreedAt) return finish(job, { outcome: 'failed', errorClass: 'consent' });
  if (!cfgStore.isEnabled()) return finish(job, { outcome: 'failed', errorClass: 'off' });

  const cfg = cfgStore.load();
  const adapter = adapterFor(cfg.provider);
  if (!adapter) return finish(job, { outcome: 'failed', errorClass: 'off' });
  // The gate again, for the provider this job actually runs on: enqueue asked about the one
  // configured then, and a job that waited behind two others would otherwise spawn without the
  // drop if the admin had switched from an HTTPS provider to a runtime-backed one meanwhile.
  const refusal = privilegeRefusal(adapter);
  if (refusal) return finish(job, { outcome: 'failed', errorClass: 'unprivileged', detail: refusal });

  if (job.kind === 'debrief' && !payloadLib.findWorkout(S, job.workoutId)) {
    return finish(job, { outcome: 'failed', errorClass: 'noworkout' });
  }

  const pendingCreate = job.refine ? readUser(job.uid).pending : null;
  // Web research: a chat question, with the owner allowing it, a provider that has a search tool,
  // and the person having switched it on for themselves.
  const useWeb = job.kind === 'ask' && !!cfg.web && !!cfgStore.providerMeta(cfg).web && S.coach?.web === true;
  const payload = payloadLib.build(S, {
    handle: handleFor(job.uid),
    kind: job.kind,
    intake: job.intake,
    note: job.note,
    refine: job.refine,
    previous: pendingCreate?.bundle || null,
    workoutId: job.workoutId,
    today: job.today,
    focus: job.focus,
    vitals: job.vitals,
    routines: job.routines,
    web: useWeb,
    // The app says which language it is in. A scheduled review has no app behind it: a profile
    // that never picked a language then gets the instance's DEFAULT_LANG, like its screens do.
    lang: job.lang || (S.langAuto === true ? payloadLib.langTag(process.env.DEFAULT_LANG) : null),
    // The room's medians ride along on a review or a debrief when the admin allows it and
    // this person opted in; null otherwise, and the payload then carries no `cohort` at all.
    cohort: (job.kind === 'review' || job.kind === 'debrief') ? cohortForPayload(job.uid) : null
  });
  // The payload is paid for with the instance's key, and it is built from state the client
  // wrote. The builder bounds each field; a payload that is still bigger than any real training
  // history makes is refused here, before a provider is called, rather than sent and billed.
  const size = JSON.stringify(payload).length;
  if (size > payloadLib.MAX_PAYLOAD_CHARS) {
    return finish(job, { outcome: 'failed', errorClass: 'toolarge', detail: `payload of ${Math.round(size / 1000)}k characters` });
  }

  // The session transcript for the loop jobs (ask/adapt): this turn's context, the world it
  // was shown, and the user's line go down before the loop runs. Best effort — a session
  // write must never fail the answer.
  const sid = job.sessionId || null;
  const sessionGen = sessions.generationOf(job.uid);
  let sessionLines = null;
  if (sid) {
    try {
      const task = taskOf(job.kind, payload);
      const model = cfgStore.modelFor(cfg);
      const system = agentSystemPrompt(task);
      const rows = [{
        type: 'turn_context',
        payload: {
          turn_id: job.turnId, task, model: model || null,
          lang: (payload.meta && payload.meta.lang) || null,
          prompt_hash: crypto.createHash('sha256').update(system).digest('hex').slice(0, 16)
        }
      }];
      const s0 = sessions.readSession(job.uid, sid);
      const prev = s0 ? sessions.worldStateOf(s0.lines) : null;
      if (!prev) rows.push({ type: 'world_state', payload: { full: true, state: payload } });
      else {
        const row = sessions.worldStateRow(prev, payload);
        if (row) rows.push({ type: 'world_state', payload: row });
      }
      const userText = job.kind === 'ask' ? (payload.question || '') : (payload.userNote || '');
      if (userText) rows.push({
        type: 'response_item',
        payload: { id: 'u-' + job.turnId, turn_id: job.turnId, type: 'message', role: 'user', content: [{ type: 'input_text', text: userText }], at: Date.now(), kind: 'text' }
      });
      sessions.append(job.uid, sid, rows);
      sessionLines = sessions.readSession(job.uid, sid)?.lines || null;
    } catch (e) { console.error('coach session write failed', e.message); }
  }
  const transcript = sid ? (item) => {
    if ((forgetSeq.get(job.uid) || 0) !== job.forgetSeq) return;
    if (sessions.generationOf(job.uid) !== sessionGen) return;
    try {
      const row = transcriptRow(item, job.turnId);
      if (row) sessions.append(job.uid, sid, [row]);
    } catch (e) { console.error('coach transcript write failed', e.message); }
  } : null;
  const onCompacted = sid ? ({ upTo, summary }) => {
    if ((forgetSeq.get(job.uid) || 0) !== job.forgetSeq) return;
    if (sessions.generationOf(job.uid) !== sessionGen) return;
    try { sessions.appendCompacted(job.uid, sid, upTo, summary); }
    catch (e) { console.error('coach compaction write failed', e.message); }
  } : null;
  const priorSummary = sid && sessionLines ? (latestCompacted(sessionLines)?.summary || null) : null;

  // An HTTPS provider has no child process, so no directory for one to live in either.
  const jobDir = adapter.spawns === false ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'coach-'));
  const env = cfgStore.jobEnv(jobDir || os.tmpdir(), cfgStore.credentialFor(job.uid));
  const ctl = new AbortController();
  aborts.set(job.flightKey || job.uid, ctl);
  try {
    const ids = jobDir && unprivilegedIds();
    if (ids) shareJobDir(jobDir, ids);

    const model = cfgStore.modelFor(cfg);
    // The output ceiling: the admin's value (0 = auto), capped by the model's own output limit
    // (provider listing or models.dev) and by half its window.
    const maxTokens = jobMaxOutputTokens({ id: adapter.id || cfg.provider, cfg, model, configured: cfg.maxOutputTokens || 0 });
    const attempt = await runPipeline({
      adapter, cfg, kind: job.kind, payload, model, timeoutMs: TIMEOUT_MS,
      // The ask/adapt tool loop reads the profile's state for its read-only tools and the chat
      // history for its messages (core/agent.js). The other kinds ignore both.
      state: S,
      // A tool round may happen minutes after the job started: re-read the profile before each
      // round so a "What the Coach sees" switch turned off while the Coach is thinking is
      // honoured by the next read (and never lets a tool read past it).
      stateAt: job.kind === 'ask' || job.kind === 'adapt' ? () => readState(job.uid) : null,
      // The loop's conversation history comes from the session file now (modelEntries keeps the
      // ordinals the compaction boundary needs); the other kinds never get a history here.
      history: job.kind === 'ask' || job.kind === 'adapt'
        ? (sessionLines ? modelEntries(sessionLines) : (S.coach?.chat || []))
        : null,
      priorSummary,
      onTranscript: transcript,
      onCompacted,
      // The HTTP adapters take the fetch and the abort signal they are given; the runtime
      // adapters ignore both.
      invokeOpts: { jobDir, env, fetch: fetchFor(TIMEOUT_MS), signal: ctl.signal, maxTokens, ...(useWeb ? { web: true } : {}) }
    });
    if (!attempt.ok) {
      // Cancelled by a forget, not failed by the provider: the log must not blame the job budget.
      const errorClass = ctl.signal.aborted ? 'forgotten' : attempt.errorClass;
      return finish(job, { outcome: 'failed', errorClass, detail: attempt.detail || whyUnusable(attempt.errors) });
    }
    if (attempt.nochange) {
      return finish(job, { outcome: 'nochange', pending: null, detail: null, reading: attempt.reading });
    }
    // A question whose answer is a plan or a change-set (core/ask-actions.js) waits as that kind.
    const kind = attempt.kind || job.kind;
    // The client shows an ask from the session's response_item and acknowledges it right away.
    // If that write failed (disk full, a deleted file), say so on the pending: the client then
    // shows `answer` itself instead of acknowledging an answer nobody can see.
    const answerUnwritten = !!sid && kind === 'ask' && !sessions.hasAnswerFor(job.uid, sid, job.turnId);
    const pending = {
      id: job.id,
      kind,
      createdAt: Date.now(),
      expiresAt: Date.now() + PENDING_DAYS * 86400000,
      planHash: hashPlan(payloadLib.canonicalPlan(S)),
      iteration: job.refine ? (pendingCreate?.iteration || 1) + 1 : 1,
      // Nobody asked for a scheduled one, so nobody is watching for it: a phone app has no web
      // push, and says so itself when it next comes to the foreground (lib/coach-schedule.js).
      ...(job.trigger === 'scheduled' ? { trigger: 'scheduled' } : {}),
      // A debrief names the session it read, so the card can show it after the fact.
      ...(job.kind === 'debrief' ? { workout: payloadLib.workoutMeta(S, job.workoutId) } : {}),
      ...(kind === 'ask' || kind === 'adapt' ? { prev: waitingProposal(readUser(job.uid).pending) } : {}),
      ...(kind !== job.kind ? { from: job.kind } : {}),
      ...(job.kind === 'adapt' ? { activeId: job.activeId, focus: payload.focus } : {}),
      ...(answerUnwritten ? { answer_unwritten: true } : {}),
      ...attempt.result
    };
    return finish(job, { outcome: 'ready', pending });
  } finally {
    aborts.delete(job.flightKey || job.uid);
    if (jobDir) removeJobDir(jobDir, unprivilegedIds());
  }
}

/* ---------- decisions ---------- */

/** The client has applied (or discarded) the pending proposal. Record it and clear. */
export function resolvePending(uid, { id = null, accepted = [], rejected = [], dismissed = false } = {}) {
  const rec = readUser(uid);
  // A decision names the proposal it is about: a late or resent one must not settle the next.
  if (!rec.pending || (id && rec.pending.id !== id)) return { ok: true };
  const history = [...(rec.history || []), {
    id: rec.pending.id, kind: rec.pending.kind,
    outcome: dismissed ? 'dismissed' : 'applied',
    accepted: accepted.length, rejected: rejected.length, at: Date.now()
  }].slice(-HISTORY_MAX);
  // A read answer gives back the proposal it was asked beside (core/pending.js).
  const back = rec.pending.kind === 'ask' || rec.pending.kind === 'adapt' ? waitingProposal(rec.pending.prev) : null;
  writeUser(uid, { ...rec, pending: back, history });
  return { ok: true };
}


/* ---------- admin test + boot recovery ---------- */

/** A2's "Test the Coach": the real adapter, a trivial round-trip, no user data anywhere near it. */
/* Give the unprivileged `coach` user its job directory without locking this process out of it.
 *
 * The obvious move is chown(jobDir, coach) — and it breaks the spawn outright. libuv chdir()s
 * into cwd BEFORE it drops to the child's uid, so the parent still has to be able to enter the
 * directory it just gave away; mkdtemp creates 0700, and a container started with `drop: [ALL]`
 * has no CAP_DAC_OVERRIDE for root to ignore that with. The child never starts and node reports
 * EACCES, which the Agent SDK renders as "the native binary failed to launch … does not match
 * this system's libc" — a guess, and a misleading one.
 *
 * So the directory stays owned by this process and `coach` reaches it through the group: 0770
 * with the coach gid. The child can write, the parent can still chdir and still clean up
 * afterwards, and nobody else on the container can read it. chmod before chown, while this
 * process is still the owner — CAP_FOWNER is not in the capability set either.
 */
function shareJobDir(jobDir, ids) {
  fs.chmodSync(jobDir, 0o770);
  fs.chownSync(jobDir, process.getuid ? process.getuid() : 0, ids.gid);
}

/* Remove a job directory whose contents belong to somebody else.
 *
 * The child writes as `coach` and its own directories come out 0700/0755 coach-owned — this
 * process cannot unlink inside them without CAP_DAC_OVERRIDE, which is the same capability the
 * handover above is written to avoid needing. Left to `fs.rmSync` it throws EACCES from a
 * `finally`, turning a completed run into a failed one.
 *
 * So the child's user clears its own files, and this process removes the directory it still
 * owns. Best effort throughout: a leaked temp directory is a worse outcome than a failed job
 * only in the sense that it is not one.
 */
function removeJobDir(jobDir, ids) {
  if (ids) {
    try {
      const mine = fs.readdirSync(jobDir).map(n => path.join(jobDir, n));
      // argv array, no shell — the same rule the provider spawn follows, and these paths are
      // this module's own mkdtemp output rather than anything a user chose.
      if (mine.length) spawnSync('/bin/rm', ['-rf', ...mine], { uid: ids.uid, gid: ids.gid, stdio: 'ignore' });
    } catch { /* fall through: the removal below is still worth attempting */ }
  }
  try { fs.rmSync(jobDir, { recursive: true, force: true }); } catch { /* leaked, not fatal */ }
}

export async function testRun() {
  const cfg = cfgStore.load();
  const adapter = adapterFor(cfg.provider);
  if (!adapter) return { ok: false, error: 'no provider configured' };
  // The same gate as enqueue: this spawns the runtime a job would, and without the drop the
  // child runs as this process and can read ./data.
  const refusal = privilegeRefusal(adapter);
  if (refusal) return { ok: false, error: refusal };
  const jobDir = adapter.spawns === false ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'coach-test-'));
  try {
    // No user asked for this, so there is no profile whose account is being spent. In instance
    // mode that is the bound profile's credential — the one the round-trip is meant to prove —
    // and in per-profile mode it is nobody's, which is the honest answer: an admin cannot test
    // a credential that belongs to a profile.
    const env = cfgStore.jobEnv(jobDir || os.tmpdir(), cfgStore.credentialFor(cfgStore.boundUidFor(cfg)));
    const ids = jobDir && unprivilegedIds();
    if (ids) shareJobDir(jobDir, ids);
    const check = await adapter.check(cfg, env);
    if (!check.ok) return { ok: false, error: check.error || 'the provider runtime could not be run' };
    const r = await adapter.invoke({
      cfg, jobDir, env, model: cfgStore.modelFor(cfg), timeoutMs: 90000, fetch: fetchFor(90000),
      prompt: 'Reply with exactly this JSON object and nothing else: {"coach_contract":1,"ok":true}'
    });
    if (r.timedOut) return { ok: false, version: check.version, error: 'the provider did not answer in time' };
    if (r.code !== 0) {
      const err = (r.stderr || r.text || '').trim();
      return { ok: false, version: check.version, error: err.slice(0, 300) || 'the provider runtime exited with an error' };
    }
    const parsed = extractJSON(r.text);
    if (parsed.error || !parsed.value?.ok) {
      return { ok: false, version: check.version, error: 'the provider answered, but not in the expected shape' };
    }
    return { ok: true, version: check.version };
  } finally {
    if (jobDir) removeJobDir(jobDir, unprivilegedIds());
  }
}

/**
 * A job that was running when the process died is not coming back. Say so plainly and let the
 * user retry, rather than leaving a spinner that never resolves or silently re-running work
 * that may already have cost them a provider call.
 */
export function recoverOnBoot() {
  let n = 0;
  try {
    for (const f of fs.readdirSync(COACH_DIR)) {
      if (!f.endsWith('.json')) continue;
      const uid = f.replace(/\.json$/, '');
      const rec = readUser(uid);
      if (!rec.current) continue;
      writeUser(uid, {
        ...rec, current: null,
        history: [...(rec.history || []), { id: rec.current.id, kind: rec.current.kind, outcome: 'failed', errorClass: 'restart', at: Date.now() }].slice(-HISTORY_MAX)
      });
      n++;
    }
  } catch { /* no coach dir yet */ }
  if (n) console.log(`coach: cleared ${n} job(s) interrupted by restart`);
  return n;
}
