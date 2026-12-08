// Cached, slot-filled AI Coach spoken scripts per routine/style/language (#1393, T9).
import { getLang } from './i18n-core.js'
import { cueStyleOf } from './voice-styles.js'

const SCRIPT_KEY = 'og_voice_scripts'
const MAX_ENTRIES = 12
export const STALE_MS = 7 * 86400000
export const RETRY_MS = 15 * 60000

let storeGet = () => { try { return localStorage.getItem(SCRIPT_KEY) } catch { return null } }
let storeSet = v => { try { localStorage.setItem(SCRIPT_KEY, v) } catch { /* ignore */ } }
const failAt = new Map()
const inFlight = new Map()

/** Test seam: swap the storage backend (default: localStorage og_voice_scripts). */
export function _setScriptStore(
  get = () => { try { return localStorage.getItem(SCRIPT_KEY) } catch { return null } },
  set = v => { try { localStorage.setItem(SCRIPT_KEY, v) } catch { /* ignore */ } }
) {
  storeGet = get
  storeSet = set
  failAt.clear()
  inFlight.clear()
}

/** Whether AI Coach spoken script lines are enabled in Trainer Mode (on until switched off). */
export const coachVoiceOn = S => S?.cueCoach !== false

/** Deterministic hash of the routine exercises, voice style and UI language. */
export function routineVoiceHash(routine, voiceStyle = 'plain', lang = 'en') {
  const sig = JSON.stringify({
    id: routine?.id || '',
    name: routine?.name || '',
    style: voiceStyle || 'plain',
    lang: lang || 'en',
    ex: (routine?.ex || []).map(e => [e?.id, e?.sets, e?.reps, e?.repsMin, e?.repsMax, e?.sec, e?.prog])
  })
  let h = 2166136261
  for (let i = 0; i < sig.length; i++) {
    h ^= sig.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(16)
}

function readAll() {
  try {
    const arr = JSON.parse(storeGet())
    return Array.isArray(arr) ? arr.filter(x => x && typeof x.routineId === 'string' && x.script && typeof x.script === 'object') : []
  } catch {
    return []
  }
}

function writeAll(list) {
  try { storeSet(JSON.stringify(list.slice(0, MAX_ENTRIES))) } catch { /* ignore */ }
}

const keyOf = (routineId, voiceStyle, lang) => `${routineId}:${voiceStyle}:${lang}`

/** Read a cached script matching routine shape, style and language (even if past STALE_MS, marked stale). */
export function getCachedVoiceScript(routine, voiceStyle = 'plain', lang = 'en', now = Date.now()) {
  if (!routine?.id) return null
  const hash = routineVoiceHash(routine, voiceStyle, lang)
  const hit = readAll().find(x => x.routineId === routine.id && x.voiceStyle === voiceStyle && x.lang === lang && x.hash === hash)
  if (!hit) return null
  return { script: hit.script, updatedAt: hit.updatedAt || 0, stale: now - (hit.updatedAt || 0) > STALE_MS }
}

/** Persist a validated AI Coach script for one routine/style/language, pruning oldest past MAX_ENTRIES. */
export function putCachedVoiceScript({ routine, voiceStyle = 'plain', lang = 'en', script, now = Date.now() }) {
  if (!routine?.id || !script || typeof script !== 'object') return null
  const entry = { routineId: routine.id, voiceStyle, lang, hash: routineVoiceHash(routine, voiceStyle, lang), updatedAt: now, script }
  const k = keyOf(routine.id, voiceStyle, lang)
  const next = [entry, ...readAll().filter(x => keyOf(x.routineId, x.voiceStyle, x.lang) !== k)].slice(0, MAX_ENTRIES)
  writeAll(next)
  return entry
}

/** Replace `{slot}` tokens; returns '' if any slot remains unfilled, braces are stray, or result is blank. */
export function fillVoiceLine(template, slots = {}) {
  if (typeof template !== 'string' || !template.trim()) return ''
  if (/[{}]/.test(template.replace(/\{[a-zA-Z0-9_]+\}/g, ''))) return ''
  let missing = false
  const filled = template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) => {
    const val = slots[k] != null ? String(slots[k]).trim() : ''
    if (!val) { missing = true; return '' }
    return val
  })
  if (missing) return ''
  return filled.replace(/([.!?])\s*[.,;]+/g, '$1').replace(/\s+/g, ' ').trim()
}

/** Pick an unused template variant from `bucket` (preferring unseen in `usedSet`), fill slots, and record use. */
export function pickCoachLine(bucket, slots = {}, usedSet = null) {
  const list = Array.isArray(bucket) ? bucket : typeof bucket === 'string' ? [bucket] : []
  if (!list.length) return ''
  const ordered = usedSet ? [...list.filter(x => !usedSet.has(x)), ...list.filter(x => usedSet.has(x))] : list
  for (const tpl of ordered) {
    const line = fillVoiceLine(tpl, slots)
    if (line) {
      usedSet?.add(tpl)
      return line
    }
  }
  return ''
}

const wait = ms => new Promise(r => setTimeout(r, ms))

/**
 * Request, poll, cache and settle one personalized routine script through the Coach pipeline.
 * Safe in the background (`silent: true`): skips without prompting if unconsented or another job/proposal is active.
 */
export async function refreshVoiceScripts(S, { routineId = null, silent = false, pollMs = 1500, maxPolls = 120, getState = null, signal = null } = {}) {
  if (signal?.aborted) return { ok: false, aborted: true, error: 'aborted' }
  const routines = S?.routines || []
  const activeRids = S?.active?.routineIds?.length ? S.active.routineIds : S?.active?.routineId ? [S.active.routineId] : []
  const routine = routineId
    ? (routines.find(r => r?.id === routineId) || null)
    : ((activeRids.length === 1 ? routines.find(r => r?.id === activeRids[0]) : null) || routines[0] || null)
  if (!routine?.id || !(routine.ex || []).length) return { ok: false, error: 'noroutine' }
  const style = cueStyleOf(S)
  if (style === 'own') return { ok: false, skipped: true }
  const lang = getLang()
  const key = keyOf(routine.id, style, lang)
  if (silent && failAt.has(key) && Date.now() - failAt.get(key) < RETRY_MS) return { ok: false, skipped: true }
  if (inFlight.has(key)) return inFlight.get(key)

  const matchesTarget = v => Boolean(v && v.outcome === 'ready' && v.script && v.routineId === routine.id && v.voiceStyle === style && v.lang === lang)
  const latestRoutine = () => {
    const liveList = getState?.()?.routines
    return (Array.isArray(liveList) ? liveList.find(r => r?.id === routine.id) : null) || routine
  }

  const run = (async () => {
    try {
      const { coachStatus, requestVoiceCoach, cancelCoachJob } = await import('./coach-api.js')
      const cur0 = await coachStatus().catch(() => null)
      if (!cur0 || cur0.job) return { ok: false, skipped: true }
      const reserve = cur0.cap?.limit > 1 ? 1 : 0
      if (silent && cur0.cap?.limit > 0 && cur0.cap.used >= cur0.cap.limit - reserve) return { ok: false, skipped: true }
      if (silent && matchesTarget(cur0.voice)) {
        const target = latestRoutine()
        const cached = getCachedVoiceScript(target, style, lang)
        if (!cached || (cur0.voice.createdAt || 0) > cached.updatedAt) {
          putCachedVoiceScript({ routine: target, voiceStyle: style, lang, script: cur0.voice.script })
          return { ok: true, routineId: routine.id, script: cur0.voice.script }
        }
      }
      if (signal?.aborted) return { ok: false, aborted: true, error: 'aborted' }
      const queued = await requestVoiceCoach({ routineId: routine.id, voiceStyle: style, silent })
      if (!queued?.job?.id) return { ok: false, skipped: true }
      if (signal?.aborted) {
        await cancelCoachJob?.(queued.job.id).catch(() => {})
        return { ok: false, aborted: true, error: 'aborted' }
      }
      let cur = await coachStatus().catch(() => null)
      let errs = 0
      for (let i = 0; i < maxPolls; i++) {
        if (signal?.aborted) {
          await cancelCoachJob?.(queued.job.id).catch(() => {})
          return { ok: false, aborted: true, error: 'aborted' }
        }
        if (cur && cur.job?.id !== queued.job.id) break
        await wait(pollMs)
        if (signal?.aborted) {
          await cancelCoachJob?.(queued.job.id).catch(() => {})
          return { ok: false, aborted: true, error: 'aborted' }
        }
        const next = await coachStatus().catch(() => null)
        if (!next) {
          if (++errs >= 3) break
          continue
        }
        errs = 0
        cur = next
      }
      if (cur?.voice?.id === queued.job.id && matchesTarget(cur.voice)) {
        putCachedVoiceScript({ routine: latestRoutine(), voiceStyle: style, lang, script: cur.voice.script })
        return { ok: true, routineId: routine.id, script: cur.voice.script }
      }
      if (silent) failAt.set(key, Date.now())
      return { ok: false, error: cur?.voice?.errorClass || 'failed', ...(cur?.voice?.detail ? { detail: cur.voice.detail } : {}) }
    } catch (e) {
      if (silent) failAt.set(key, Date.now())
      return { ok: false, error: e?.code || e?.data?.code || 'failed', ...(e?.message ? { detail: e.message } : {}) }
    } finally {
      inFlight.delete(key)
    }
  })()

  inFlight.set(key, run)
  return run
}
