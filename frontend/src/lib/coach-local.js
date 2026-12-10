// The Coach, on a phone that brings its own API key.
//
// No server. The pipeline the server runs — payload allowlist, prompt, provider call, parser,
// validator, one repair round — is imported from api/coach/core and run here, in-process, so
// the phone gets exactly the code the server has and not a second opinion of it. The apply
// engine, staleness, snapshot/revert and the log are the ones every build already uses.
//
// This module is the one static importer of the core, which makes `import('./coach-local.js')`
// the whole lazy chunk: the exercise catalogue, the prompts and the validator arrive together
// and only after the user chose this mode. coach-api.js dispatches here the same way it
// dispatches to the demo provider, so the screens never learn that there is no server.
//
// What is different from the server, and on purpose:
//   - the user pays. There is no cfg.caps to lean on, so a local daily cap is not optional —
//     but on a LAN model even that is friction, so it is one of the three dials the setup
//     screen's Advanced section keeps in the device file (#527).
//   - the pseudonym is drawn at random once and kept, rather than derived from a secret.
//   - a proposal waits in the device file, not in S, so it survives an app kill without
//     riding into a backup or a sync.
import * as payloadLib from '../../../api/coach/core/payload.js'
import { runPipeline } from '../../../api/coach/core/pipeline.js'
import { waitingProposal } from '../../../api/coach/core/pending.js'
import { isDue, FINAL_FAILURES, RETRY_AFTER_MS } from '../../../api/coach/core/due.js'
import { HTTP_PROVIDERS, baseUrlFor, phoneMayCall } from '../../../api/coach/core/providers.js'
import anthropic from '../../../api/coach/core/adapters/anthropic.js'
import openai from '../../../api/coach/core/adapters/openai.js'
import gemini from '../../../api/coach/core/adapters/gemini.js'
import minimax from '../../../api/coach/core/adapters/minimax.js'
import openrouter from '../../../api/coach/core/adapters/openrouter.js'
import compatible from '../../../api/coach/core/adapters/compatible.js'
import { modelSubstitute, compatProfile, rememberCompatProfile } from '../../../api/coach/core/adapters/http.js'
import { nativeFetch } from './capacitor-fetch.js'
import { getApiKey } from './coach-secrets.js'
import { loadCoachDevice, saveCoachDevice, coachLimits } from './coach-device.js'
import { planHash } from './coach.js'
import { todayISO } from './format.ts'
import { t, getLang } from './i18n.js'
import { routineVoiceHash } from '../../../api/coach/core/voice-hash.js'

export const ADAPTERS = { anthropic, openai, gemini, minimax, openrouter, compatible }
// Ten minutes for a cloud API: a thinking model can take several before its last word, and the
// answer streams (#1035), so a long wait is a live connection, not a hung one. A model on
// somebody's laptop is slower still, so the OpenAI-compatible endpoint gets the long budget.
export const TIMEOUT_MS = 10 * 60000
export const LOCAL_ENDPOINT_TIMEOUT_MS = 25 * 60000
export const VOICE_TIMEOUT_MS = 90000
export const VOICE_MAX_TOKENS = 4096
export const timeoutFor = provider => (provider === 'compatible' ? LOCAL_ENDPOINT_TIMEOUT_MS : TIMEOUT_MS)
const PENDING_DAYS = 14
const HANDLE_LENGTH = 16

let job = null
let jobAbort = null
let forgetSeq = 0
let lastError = null
let last = null   // how the most recent job ended — the same shape the server's status() reports
// Reported to the screens through the same status shape the server answers with; a toast is
// also raised because on the server a failed job lands in the admin card, and here there is
// no admin card — the user is the operator.
let notify = null
export function setNotifier(fn) { notify = fn }

/* ---------- what this phone is configured with ---------- */

// Every request the phone's Coach sends goes through here: https:// anywhere, plain http:// only
// to an address on the home network (#913, providers.js phoneMayCall). The setup screen refuses
// anything else up front; this is the same rule at the moment of the call, for a device file
// written some other way and for every URL the adapters derive from the base.
export const guardedFetch = (url, init) => (phoneMayCall(url)
  ? nativeFetch(url, init)
  : Promise.reject(new Error(t('Plain http:// only works for an address on your home network, like 192.168.x.x, a .local name or a Tailscale 100.x address. Anything on the internet needs https://.'))))

const cfgOf = d => ({ provider: d.provider, providerOptions: d.baseUrl ? { [d.provider]: { baseUrl: d.baseUrl } } : {} })
const envOf = (d, key) => (key ? { [HTTP_PROVIDERS[d.provider].apiKeyEnv]: key } : {})

function mintHandle() {
  const bytes = new Uint8Array(12)
  ;(globalThis.crypto || {}).getRandomValues ? crypto.getRandomValues(bytes) : bytes.forEach((_, i) => { bytes[i] = Math.floor(Math.random() * 256) })
  let bin = ''; bytes.forEach(b => { bin += String.fromCharCode(b) })
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '').slice(0, HANDLE_LENGTH)
}
async function handle() {
  const d = await loadCoachDevice()
  if (d.handle && d.handle.length === HANDLE_LENGTH) return d.handle
  const h = mintHandle()
  await saveCoachDevice({ handle: h })
  return h
}

/* ---------- the cap ---------- */

async function capState() {
  const d = await loadCoachDevice()
  const today = todayISO()
  const used = d.daily && d.daily.d === today ? d.daily.n : 0
  return { used, limit: coachLimits(d).daily }
}
async function bumpDaily() {
  const { used } = await capState()
  await saveCoachDevice({ daily: { d: todayISO(), n: used + 1 } })
}

/* ---------- the API surface coach-api.js dispatches to ---------- */

export async function localStatus() {
  let d = await loadCoachDevice()
  if (d.pending && d.pending.expiresAt && d.pending.expiresAt < Date.now()) d = await saveCoachDevice({ pending: null })
  return { job, pending: d.pending || null, voice: d.voice || null, cap: await capState(), lastError, last, maxMessageLen: coachLimits(d).maxMessageLen }
}

export const localReview = async (S, note, vitals) => {
  const d = await loadCoachDevice()
  return start(S, 'review', { note: note ? String(note).slice(0, coachLimits(d).maxMessageLen) : null, vitals: vitals || null })
}
export const localPlan = (S, intake) => start(S, 'create', { intake: intake || null })
export const localRefine = async (S, text) => {
  const d = await loadCoachDevice()
  const pendingCreate = d.pending && d.pending.kind === 'create' ? d.pending : null
  return start(S, 'create', { refine: String(text || '').slice(0, coachLimits(d).maxMessageLen), previous: pendingCreate?.bundle || null, iteration: (pendingCreate?.iteration || 1) + 1 })
}
export const localDebrief = (S, workoutId) => start(S, 'debrief', { workoutId: workoutId || null })
export const localAsk = async (S, text, today, vitals, routines) => {
  const d = await loadCoachDevice()
  return start(S, 'ask', { note: String(text || '').slice(0, coachLimits(d).maxMessageLen), today: today || null, vitals: vitals || null, routines: routines || null })
}

// An exercise of the running session, and why it needs a rethink (the `adapt` job).
export const localAdapt = async (S, { today, entry, reason, text, activeId } = {}) => {
  const d = await loadCoachDevice()
  return start(S, 'adapt', {
    today: today || null, focus: { entry, reason }, activeId: typeof activeId === 'string' ? activeId : null,
    note: text ? String(text).slice(0, coachLimits(d).maxMessageLen) : null,
  })
}
export const localVoice = (S, { routineId = null, voiceStyle = null, silent = false } = {}) =>
  start(S, 'voice', { routineId, voiceStyle, scheduled: !!silent })

/* Automatic reviews. On a server the cadence tick runs them (api/coach/cadence.js); a phone with
   its own key has no server, and for a long time nothing ran them at all: the setting saved, the
   reviews never came (Discord, 10-19). So the phone asks the same question, with the same rule
   (core/due.js), whenever the app is open (lib/coach-schedule.js): right after a workout, and on
   the first open after a weekly slot. `reviewedAt` in the device file is the run marker, kept
   the way the server keeps its job history: a review the model answered counts, whether it
   proposed something, found nothing to change, or answered unusably (paid for all the same).
   Returns the started job, or null when nothing is due. Never throws: a skip is silent. */
let scheduledFailAt = 0
export async function localScheduled(S, now = new Date()) {
  const cadence = S?.coach?.cadence
  if (job || !cadence || cadence === 'off' || !S?.coach?.consent?.agreedAt) return null
  if (now.getTime() - scheduledFailAt < RETRY_AFTER_MS) return null
  const d = await loadCoachDevice()
  if (d.mode !== 'byok' || !ADAPTERS[d.provider]) return null
  // A proposal nobody has answered is not replaced by the next one, as on the server.
  if (d.pending && !(d.pending.expiresAt && d.pending.expiresAt < now.getTime())) return null
  const cap = await capState()
  if (cap.limit > 0 && cap.used >= cap.limit) return null
  const tz = deviceZone()
  if (!isDue(S.coach, S, wallClock(now), d.reviewedAt || 0, tz)) return null
  try { return await start(S, 'review', { scheduled: true }) } catch { return null }
}
// The phone's own clock, in the shape the server's userNow() hands the tick.
export function wallClock(now) {
  const p = n => String(n).padStart(2, '0')
  return { date: `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`, hhmm: `${p(now.getHours())}:${p(now.getMinutes())}`, weekday: now.getDay() }
}
const deviceZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null } catch { return null } }
// A read answer gives back the proposal it was asked beside, as the server does.
export async function localResolve(body) {
  const d = await loadCoachDevice()
  // As on the server: a decision about another proposal (late, or resent) settles nothing.
  if (!d.pending || (body?.id && d.pending.id !== body.id)) return { ok: true }
  await saveCoachDevice({ pending: d.pending?.kind === 'ask' || d.pending?.kind === 'adapt' ? waitingProposal(d.pending.prev) : null })
  return { ok: true }
}
export async function localForget() {
  jobAbort?.abort()
  jobAbort = null
  forgetSeq++
  job = null
  lastError = null
  last = null
  foregroundWaiters.splice(0).forEach(f => f())
  await saveCoachDevice({ pending: null, voice: null, daily: null, reviewedAt: null })
  return { ok: true }
}

export async function localDisclosure() {
  const d = await loadCoachDevice()
  const meta = HTTP_PROVIDERS[d.provider] || {}
  const base = d.provider ? baseUrlFor(d.provider, cfgOf(d)) : ''
  return {
    provider: d.provider, providerLabel: meta.label || t('the configured AI provider'),
    categories: payloadLib.DATA_CATEGORIES, version: 1,
    // The honest difference from the self-hosted flow: it is the user's own account.
    payer: 'you', host: hostOf(base)
  }
}

/** The models the configured endpoint serves — the setup screen's list, and its reachability test. */
export async function localModels(settings, key) {
  const adapter = ADAPTERS[settings.provider]
  if (!adapter) return { ok: false, error: 'unknown provider', models: [] }
  return adapter.models(cfgOf(settings), envOf(settings, key), { fetch: guardedFetch, timeoutMs: 20000 })
}

const hostOf = url => { try { return new URL(url).host } catch { return url || '' } }

/* ---------- the app going to the background (#1290) ----------
   The request runs inside the app, and Android and iOS cut its socket a little after the app
   leaves the screen ("Software caused connection abort" after a minute). The web app never saw
   it; on a phone it ended every longer answer the person did not watch. A job whose connection
   dropped after the app went to the background is now asked again, once, when the app is back:
   the same job, so the chat gets one reply, not two. */
let inBackground = false
let wentBackground = false
const foregroundWaiters = []
export function _appState(isActive) {
  if (!isActive) { inBackground = true; if (job) wentBackground = true; return }
  inBackground = false
  foregroundWaiters.splice(0).forEach(f => f())
}
let appWatched = false
function watchApp() {
  if (appWatched) return
  appWatched = true
  import('@capacitor/app').then(({ App }) => App.addListener('appStateChange', ({ isActive }) => _appState(isActive))).catch(() => {})
  try { document.addEventListener('visibilitychange', () => _appState(document.visibilityState !== 'hidden')) } catch { /* no document */ }
}
const backInForeground = () => (inBackground ? new Promise(r => foregroundWaiters.push(r)) : Promise.resolve())
// The connection failures a backgrounded app causes; a refusal or a bad answer is not one of them.
const DROPPED = new Set(['cutoff', 'unreachable'])

/* ---------- running a job ---------- */

export function localCancel(id) {
  if (!job || (id && job.id !== id)) return { ok: false }
  const cur = job
  job = null
  jobAbort?.abort()
  jobAbort = null
  if (cur.kind !== 'voice') {
    last = { id: cur.id, kind: cur.kind, outcome: 'cancelled', errorClass: null, at: Date.now() }
  }
  return { ok: true }
}

async function start(S, kind, opts) {
  if (job) throw Object.assign(new Error(t('The Coach is already thinking about your training.')), { status: 409, code: 'busy' })
  if (!S?.coach?.consent?.agreedAt) throw Object.assign(new Error(t('The Coach needs your go-ahead first.')), { status: 403, code: 'consent' })
  const seq = forgetSeq
  // Claim the slot before the first await, so a second request during startup sees it busy.
  const ctl = new AbortController()
  const myJob = { id: 'local-' + Date.now().toString(36), kind, state: 'running', startedAt: Date.now(), ...(opts.scheduled ? { trigger: 'scheduled' } : {}) }
  job = myJob
  jobAbort = ctl
  const release = () => { if (job === myJob) job = null; if (jobAbort === ctl) jobAbort = null }
  let d, adapter
  try {
    d = await loadCoachDevice()
    adapter = ADAPTERS[d.provider]
    if (d.mode !== 'byok' || !adapter) throw Object.assign(new Error(t('The Coach isn’t set up on this phone.')), { status: 503, code: 'off' })
    const cap = await capState()
    // 0 is the documented "no limit" (the dial's own floor), same as the instance cap.
    if (cap.limit > 0 && cap.used >= cap.limit) throw Object.assign(new Error(t('The Coach is taking a breather. You’ve used today’s {0} runs on this phone.', cap.limit)), { status: 429, code: 'cap' })

    await bumpDaily()
    if (seq !== forgetSeq) throw Object.assign(new Error(t('The Coach isn’t set up on this phone.')), { status: 503, code: 'off' })
  } catch (e) {
    release()
    throw e
  }
  // Cancelled while starting (localCancel): nothing runs.
  if (ctl.signal.aborted) { release(); return { job: null } }
  watchApp()
  wentBackground = inBackground
  // A voice script runs beside the chat: its failure is its own, never the chat's error.
  if (kind !== 'voice') lastError = null
  // Not awaited: the screens poll, exactly as they do against a server.
  run(S, kind, opts, d, adapter, myJob, seq, ctl.signal)
    .catch(e => { if (seq === forgetSeq && !ctl.signal.aborted && kind !== 'voice') lastError = { errorClass: 'internal', detail: String(e && e.message || e) } })
    .finally(release)
  return { job: myJob }
}

async function run(S, kind, opts, d, adapter, myJob, seq, signal) {
  const key = await getApiKey()
  if (seq !== forgetSeq) return
  // Web research on a chat question, with a provider that can search and the person's switch on.
  const useWeb = kind === 'ask' && !!HTTP_PROVIDERS[d.provider]?.web && S.coach?.web === true
  const payload = payloadLib.build(S, {
    handle: await handle(), kind, intake: opts.intake, note: opts.note, refine: opts.refine, previous: opts.previous, workoutId: opts.workoutId, today: opts.today, focus: opts.focus,
    routineId: opts.routineId, voiceStyle: opts.voiceStyle,
    vitals: opts.vitals || null, web: useWeb, routines: opts.routines || null,
    lang: getLang()   // what the app shows, which a profile that never picked a language does not store (#303)
  })
  if (seq !== forgetSeq) return
  if (kind === 'voice' && !payload.routine) {
    await saveCoachDevice({ voice: { id: myJob.id, outcome: 'failed', errorClass: 'unusable', at: Date.now() } })
    return
  }
  const startVoiceRoutine = kind === 'voice' ? ((S.routines || []).find(r => r && r.id === payload.routine?.id) || null) : null
  const startVoiceHash = startVoiceRoutine ? routineVoiceHash(startVoiceRoutine, payload.voiceStyle, payload.lang) : null
  const model = d.model || HTTP_PROVIDERS[d.provider].defaultModel
  // What this endpoint and model needed last time (#804), so a gateway that only takes a
  // simpler request is asked that way first instead of paying for the same 400s every launch.
  const base = baseUrlFor(d.provider, cfgOf(d))
  if (d.compat && d.compat.provider === d.provider && d.compat.base === base && d.compat.model === model) rememberCompatProfile(d.provider, cfgOf(d), model, d.compat.steps)
  const limits = coachLimits(d)
  const timeoutMs = kind === 'voice' ? Math.min(timeoutFor(d.provider), VOICE_TIMEOUT_MS) : timeoutFor(d.provider)
  const maxTokens = kind === 'voice' ? Math.min(limits.maxOutputTokens, VOICE_MAX_TOKENS) : limits.maxOutputTokens
  const ask = () => runPipeline({
    adapter, cfg: cfgOf(d), kind, payload,
    model, timeoutMs,
    invokeOpts: { env: envOf(d, key), fetch: guardedFetch, signal, maxTokens, ...(useWeb ? { web: true } : {}) }
  })
  let attempt = await ask()
  if (seq !== forgetSeq) return
  // Cut off because the app was in the background (#1290): once more, when it is back.
  if (!signal.aborted && !attempt.ok && DROPPED.has(attempt.errorClass) && (wentBackground || inBackground)) {
    await backInForeground()
    if (seq !== forgetSeq || signal.aborted) return
    wentBackground = false
    myJob.resumed = true
    if (notify && !opts.scheduled) notify({ kind: 'resumed' })
    attempt = await ask()
    if (seq !== forgetSeq) return
  }
  // The saved model was refused and another one answered (#758): keep that one, so the next
  // launch does not pay for the same 404 again. The setup screen shows the new name.
  const swapped = model && modelSubstitute(d.provider, cfgOf(d), model)
  if (swapped && swapped !== d.model) {
    await saveCoachDevice({ model: swapped })
    if (seq !== forgetSeq) return
  }
  // …and the request shape that endpoint took, the same way. Only a job that got an answer
  // teaches anything: compatProfile is cleared when every fallback was refused.
  const used = swapped || model
  const steps = compatProfile(d.provider, cfgOf(d), used)
  const had = d.compat && d.compat.provider === d.provider && d.compat.base === base && d.compat.model === used ? d.compat.steps : null
  if (JSON.stringify(steps || null) !== JSON.stringify(had || null)) {
    await saveCoachDevice({ compat: steps ? { provider: d.provider, base, model: used, steps } : null })
    if (seq !== forgetSeq) return
  }
  // Cancelled (localCancel): nothing of this job is kept but a voice run's failure.
  if (signal.aborted) {
    if (kind === 'voice') await saveCoachDevice({ voice: { id: myJob.id, outcome: 'failed', errorClass: 'aborted', at: Date.now() } })
    return
  }
  if (!attempt.ok) {
    // There is no admin card on a phone, so the reason has to reach the person holding it:
    // the provider's own words for a refusal, the validator's for an answer that did not fit.
    const detail = attempt.detail || (Array.isArray(attempt.errors) && attempt.errors.length
      ? attempt.errors.slice(0, 3).map(String).join(' · ').slice(0, 300)
      : null)
    if (kind === 'voice') {
      await saveCoachDevice({ voice: { id: myJob.id, outcome: 'failed', errorClass: attempt.errorClass, ...(detail ? { detail } : {}), at: Date.now() } })
      return
    }
    lastError = { errorClass: attempt.errorClass, detail }
    last = { id: myJob.id, kind, outcome: 'failed', errorClass: attempt.errorClass, at: Date.now() }
    // A failure no retry fixes settles the round, as on the server (core/due.js); a passing one
    // waits a quarter of an hour before the schedule tries again, instead of every minute.
    if (kind === 'review' && FINAL_FAILURES.has(attempt.errorClass)) await markReviewed()
    else if (kind === 'review' && opts.scheduled) scheduledFailAt = Date.now()
    if (seq !== forgetSeq) return
    if (notify) notify({ kind: 'failed', errorClass: attempt.errorClass, detail, scheduled: !!opts.scheduled })
    return
  }
  if (attempt.nochange) {
    last = { id: myJob.id, kind, outcome: 'nochange', errorClass: null, at: Date.now(), reading: attempt.reading }
    if (kind === 'review') await markReviewed()
    if (seq !== forgetSeq) return
    if (notify) notify({ kind: 'nochange', reading: attempt.reading, scheduled: !!opts.scheduled })
    return
  }
  if (kind === 'voice') {
    await saveCoachDevice({ voice: { id: myJob.id, outcome: 'ready', createdAt: Date.now(), ...(startVoiceHash ? { routineHash: startVoiceHash } : {}), ...attempt.result } })
    return
  }
  if (seq !== forgetSeq) return // Forget came while the answer was on its way
  // A question whose answer is a plan or a change-set (core/ask-actions.js) waits as that kind.
  const as = attempt.kind || kind
  const prev = as === 'ask' || as === 'adapt' ? waitingProposal((await loadCoachDevice()).pending) : undefined
  if (seq !== forgetSeq) return
  const pending = {
    id: myJob.id, kind: as, createdAt: Date.now(), expiresAt: Date.now() + PENDING_DAYS * 86400000,
    planHash: planHash(S), iteration: opts.iteration || 1,
    ...(kind === 'debrief' ? { workout: workoutMetaOf(S, opts.workoutId) } : {}),
    ...(prev !== undefined ? { prev } : {}),
    ...(as !== kind ? { from: kind } : {}),
    ...(kind === 'adapt' ? { activeId: opts.activeId || null, focus: payload.focus } : {}),
    ...attempt.result
  }
  await saveCoachDevice({ pending, ...(kind === 'review' ? { reviewedAt: Date.now() } : {}) })
  if (seq !== forgetSeq) return
  last = { id: myJob.id, kind, outcome: 'ready', errorClass: null, at: Date.now() }
  if (notify) notify({ kind: 'ready', pending, scheduled: !!opts.scheduled })
}
// Any review the model read counts as the latest one, asked for or scheduled, as on the server.
const markReviewed = () => saveCoachDevice({ reviewedAt: Date.now() })

// The session a debrief is about, in the shape the card reads. The core builds it for the
// server; the fallback covers a core that predates it.
function workoutMetaOf(S, workoutId) {
  if (typeof payloadLib.workoutMeta === 'function') return payloadLib.workoutMeta(S, workoutId)
  const all = (S.workouts || []).filter(w => w && w.d)
  const w = all.find(x => x.id === workoutId) || all[all.length - 1]
  return w ? { id: w.id, d: w.d, name: w.name || null } : null
}

// Test seam.
export function _resetLocal() {
  jobAbort?.abort()
  jobAbort = null
  forgetSeq++
  job = null; lastError = null; last = null; inBackground = false; wentBackground = false; foregroundWaiters.length = 0
}
