// Several sessions logged from one pasted text, without the UI.
//
// Log from text reads every session the text holds (lib/log-text.js) and shows each on its own
// tab; each still has to be continued and finished on its own. These are the reusable halves of
// that, kept pure so a later run can wire the tabs to them: build one reviewed session the way
// beginBackfill builds it (sheets.jsx), finish one the way doFinishWorkout finishes a past
// session, and save many in order from one submission.
//
// A session payload is what the review tab hands over: { iso, name, note, items }, the day it
// logs on once resolved, the text's heading and closing lines, and the items read from it. The
// shared choices are the tab's day settings: the start time, the duration in minutes, and the id
// of the workout it replaces, or null. A payload may carry its own `id` (its workout's id) and
// its own `replaceId`; the shared replaceId is the fallback for a submission to one day.
//
// Saving is idempotent by workout id. Every session gets its id before anything is written, an
// id already in the log or on the given already-saved list is skipped rather than written
// twice, and a retry of the same submission with the same ids writes nothing. Each session is
// its own workout, never merged into another, and a session that fails is reported with its
// reason while the rest still save.
//
// Nothing here mutates what it is given; the finish returns a new state. The active being
// finished was never stored in the state, so there is nothing to clear: state.active passes
// through untouched.
import { historyAsOf, backfillStart, backfillEnd, completeBackfill } from './backfill.js'
import { logTextEntries } from './log-text.js'
import { buildCompletedWorkout } from './finish-workout.js'
import { stampWorkout } from './sync-merge.js'
import { replacementClaim, claimTime } from './replacement-lineage.js'
import { rebuildPrHistory } from './workout-date.js'
import { refillAfter } from './rotation.js'
import { markUsed } from './session-targets.js'
import { applyProgramAdvances, withoutAdvances } from './circuit.js'
import { statsPrs } from './stats-exclude.js'
import { workoutVolume } from './history.js'
import { routineAs, variantOf } from './routine-variants.js'
import { isCustomEx, EXIDX } from './exercises.js'
import { exerciseMuscleSnapshot } from './muscles.js'
import { isGymSplit, brandAt } from './gym-split.js'
import { uid, todayISO } from './format.js'
import { t } from './i18n-core.js'

/**
 * The backfilled active session for one reviewed session, the way beginBackfill builds one from
 * text: the entries the understood items open with, the text's heading as the name and its
 * closing lines as the note. Held against the history before its own day, so a session only
 * sees what came before it. Refuses a session with no day or nothing understood, the checks the
 * review tab runs before Continue. The payload's own id stands when it has one.
 */
export function buildLogTextSession(S, session, choices = {}) {
  const c = choices || {}
  const iso = session && session.iso
  if (!session || typeof session !== 'object' || typeof iso !== 'string' || !iso) throw new Error('Cannot log a session with no day')
  const replaceId = c.replaceId || null
  const start = backfillStart(iso, c.time)
  const past = historyAsOf(S, { d: iso, start, replaceId })
  const entries = logTextEntries(past, session.items)
  if (!entries.length) throw new Error('Cannot log a session with no understood exercises')
  return {
    id: session.id != null ? session.id : uid(),
    d: iso, start,
    routineIds: [],
    name: session.name || t('Freestyle'),
    ...(session.name ? { customName: true } : {}),
    ...(session.note ? { note: session.note } : {}),
    bw: null, cur: 0, entries,
    backfill: { durationMin: c.durationMin != null ? c.durationMin : 60, replaceId },
    workoutView: S.workoutView || 'cards',
  }
}

// The record a backfilled session's finish files, the way doFinishWorkout files a past one: the
// completed workout ending when it was said to, its volume, filed where its date belongs with
// the badges rebuilt, and the ladders, targets and rotation moved. `now` and `today` are the
// clock the stamps and the rotation read; they default to the real one.
export function finishLogTextSession(S, active, opts = {}) {
  if (!active || typeof active !== 'object' || !active.backfill) throw new Error('Not a backfilled session')
  const o = opts || {}
  const now = o.now != null ? o.now : Date.now()
  const today = o.today || todayISO()
  const prs = []
  const w = buildCompletedWorkout(active, {
    end: backfillEnd(active),
    prs,
    snapshotFor: e => isCustomEx(EXIDX[e.id]) ? exerciseMuscleSnapshot(EXIDX[e.id]) : null,
    brandFor: id => (isGymSplit(S, id) ? brandAt(S, id, active.gym?.id) : ''),
  })
  w.vol = workoutVolume(w)
  if (Array.isArray(w.circuits)) w.circuits = withoutAdvances(w.circuits)
  // Its start and end are in the past; the stamp says when it was logged (doFinishWorkout).
  stampWorkout(w, now)
  const replaced = active.backfill.replaceId ? (S.workouts || []).find(x => x.id === active.backfill.replaceId) : null
  const touched = [...new Set([...(replaced?.entries || []), ...w.entries].map(e => e?.id).filter(id => id != null))]
  const workouts = rebuildPrHistory(completeBackfill(S.workouts || [], active, w, now), touched, w)
  const shown = workouts.find(x => x === w || (w.id != null && x.id === w.id)) || w
  // Not the record of an exercise left out of statistics (R10, lib/stats-exclude.js).
  prs.push(...statsPrs(S, shown))
  // A run/walk ladder only moves when the session ran one; a log from text never did, so the
  // routines are copied only on the way to an advance.
  let routines = S.routines
  if (Array.isArray(active.circuits) && active.circuits.some(x => x && x.advance)) {
    routines = JSON.parse(JSON.stringify(S.routines || []))
    applyProgramAdvances(routines.map(r => routineAs(r, variantOf(active, r.id))), active.circuits)
  }
  const next = { ...S, workouts, routines, sessionTargets: markUsed(S.sessionTargets, active.entries, w.id, now) }
  // What this session replaced, recorded where a merge can read it (lib/replacement-lineage.js):
  // the same claim the one-session-at-a-time finish writes, so two devices that each re-logged
  // the same day and each chose Replace settle on one session.
  const claim = replacementClaim(replaced, w, claimTime(S, now))
  if (claim) next.replaceLineage = { ...(S.replaceLineage || {}), [claim.key]: { replaces: claim.replaces, at: claim.at } }
  // The refill sweeps day pins in place, so it gets its own copy to sweep.
  if (S.dayPlan) next.dayPlan = { ...S.dayPlan }
  refillAfter(next, w, today, now)
  return { state: next, workout: shown, prs }
}

/**
 * Every session of one submission, saved in the order given, each seeing the ones already
 * saved. `choices` are the shared day settings; `opts.savedIds` are the ids a previous attempt
 * already wrote, skipped on a retry. Returns the state after the last save and one report per
 * session, in order: { index, id, status: 'saved', workout, prs }, { index, id, status:
 * 'skipped', reason } or { index, id, status: 'failed', reason }. A failure never stops the
 * rest, and every session is reported, so nothing is lost.
 */
export function saveLogTextSessions(S, sessions, choices = {}, opts = {}) {
  if (!Array.isArray(sessions)) throw new Error('Sessions must be a list')
  const c = choices || {}
  const o = opts || {}
  const saved = new Set(Array.isArray(o.savedIds) ? o.savedIds : [])
  // Every session's workout id up front, before anything is written, so a retry with the same
  // submission meets its own ids and writes nothing twice.
  const planned = sessions.map(s => (s && typeof s === 'object' && s.id == null ? { ...s, id: uid() } : s))
  let state = S
  const results = []
  planned.forEach((session, index) => {
    const id = session && typeof session === 'object' ? session.id : undefined
    try {
      if (!session || typeof session !== 'object') throw new Error('Session is missing')
      if (id != null && (saved.has(id) || (state.workouts || []).some(w => w.id === id))) {
        results.push({ index, id, status: 'skipped', reason: 'already saved' })
        return
      }
      const replaceId = session.replaceId != null ? session.replaceId : c.replaceId
      if (replaceId && !(state.workouts || []).some(w => w.id === replaceId)) throw new Error('Replacement workout no longer exists')
      const active = buildLogTextSession(state, session, {
        time: c.time, durationMin: c.durationMin,
        replaceId,
      })
      const done = finishLogTextSession(state, active, { now: o.now, today: o.today })
      state = done.state
      if (active.id != null) saved.add(active.id)
      results.push({ index, id: active.id, status: 'saved', workout: done.workout, prs: done.prs })
    } catch (err) {
      results.push({ index, id: id != null ? id : null, status: 'failed', reason: err && err.message ? err.message : String(err) })
    }
  })
  return { state, results }
}
