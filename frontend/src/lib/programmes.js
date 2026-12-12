// Programmes (#159, #679): your routines run as a block of 1 to 16 weeks, each week with its own
// intensity (a %1RM or an RPE per exercise, a week-wide RPE, a deload week).
//
//   S.programmes = { [id]: Programme }            one entry per programme, stamped per key
//   S.programme  = null | Run                       the one that is running, a plain setting
//
//   Programme = { id, name, at, weeks: Week[], days?: { [getDay()]: rid[] }, sequence?: (rid|'rest')[], src?, advance?: 'sessions' }
//   Week      = { deload?: true, rpe?: number, t?: { [exId | 'rid:exId']: { pct?: number, rpe?: number } } }
//   Run       = { id, startedOn: iso, pausedOn?: iso, cycle: 1, bump: 0, saved: { week, scheduleMode, rotation, pass }, from?: Mark }
//   Mark      = { week, d: iso, n?: number, ts?: ms }   where the week count picks up (R7), see below
//
// THE SCHEDULE IS APPLIED, NOT RESOLVED. A programme holds a schedule of its own: weekdays
// (`days`) or a loop (`sequence`, lib/rotation.js), taken from your plan when you make it. Starting
// it writes that schedule into S.week or S.rotation, keeping the plan you had in `saved`; ending it
// puts that plan back. So Home's Today, Plan, the reminders, the MCP and an older app that has
// never heard of programmes all follow the programme's days without a line of their own: they
// read the same S.week and S.queue as always. One schedule for every week of the block; what the
// weeks change is the intensity.
//
// THE WEEK IS THE CALENDAR WEEK. Week 1 is the calendar week (the profile's week start) the
// programme was started in, week 2 the next one, and so on, for a loop as for weekdays: a missed
// session does not hold the block up, a pause does (`pausedOn`; resuming moves the start on by the
// whole weeks it was paused). Past the last week the programme is done: its targets stop, the
// schedule stays until you choose to run it again or go back to your plan.
//
// OR THE WEEK IS ITS SESSIONS (R7, `advance: 'sessions'`). A week then ends once the sessions it
// asks for are done, on whatever days: a missed session waits instead of skipping the week's
// targets. A week asks for every routine its schedule holds (sessionsPerWeek): each routine of
// each weekday, or each session of the loop once round (rest days are not sessions). The count is
// read from the log every time, never kept: a finished workout counts once for each of the
// programme's routines in it (A + B merged is two, as the queue ticks two), a workout of another
// routine or of none does not count, a deleted workout stops counting (the week can step back),
// and a workout logged after the fact counts by the day and time it happened, so one dated inside
// the run counts and one dated before it does not. Today's own session counts once it is finished.
//
// OR EACH SCHEDULED ROUTINE (B10, `advance: 'sessions_each'`). A week then ends only when every
// routine its schedule holds has been done as often as the schedule asks for it: A on Monday and
// Wednesday asks for two sessions of A, and four sessions of A never stand in for the B and C the
// week also asks for. A workout credits each of its routines at most once, a routine's credits are
// capped at its own slots, and the workout that ends a week is never reused for the next one.
// Programmes on `advance: 'sessions'` keep counting any N sessions, exactly as they always have.
//
// THE WEEK MATHS IS ONE ENGINE. api/coach/core/programme-progress.js holds it; the app and the Coach
// both read that file, so the week the Coach is told is the week the app shows and there is no
// second implementation to drift.
//
// THE MARK. `Run.from` says where the count picks up: week `week`, with `n` of its sessions
// already done, from day `d` (and on that day from the moment `ts`, so a session done that
// morning before the start is not the programme's). Starting a sessions programme writes one;
// pausing writes one and nothing counts until resuming writes the next. By each scheduled routine
// the mark also carries `r`, what has been credited per routine, because a bare count cannot say
// which routines are done; a mark without it credits nothing of the new mode's week. A sessions run without
// one (written by an older app or another tool) counts from its start date. A calendar run has
// a mark only once a week was repeated or the way it moves on was changed while it ran: then the
// week is `week` plus the calendar weeks since `d`, never less than `week`.
//
// REPEAT THIS WEEK (repeatWeek) runs a week once more, for either way of moving on. It is the
// week you are in when you have trained in it, else the one before it (the week that just ended
// is the bad one), or the last week once the programme is done. By sessions it starts that week
// over from now; by the calendar, it is that week again next calendar week (the one you are in,
// trained in) or this calendar week (the one before). Pause still holds a block for time off,
// and "run it again" (repeatProgramme) still starts the whole block over.
//
// TARGETS WIN WHILE IT RUNS. session-start.js asks programmeSlot for every planned exercise of a
// routine the programme schedules. A %1RM resolves against the exercise's best estimated 1RM
// (onerm.js best1RM, the profile's formula), snapped to the exercise's own step or to the weights
// you own (dumbbells, a machine's stack): that weight replaces whatever the progression policy or
// "Your last session" would have opened with, and the reps are the routine's. An RPE target is
// shown with it and leaves the weight to the policy; without a %1RM, the weight that reps at that
// RPE come to (rpeWeight) is shown beside it as a suggestion. A deload week without a %1RM takes the policy's
// weight down by the usual deload factor, and none of its sessions count for progression.
import { isoOf, todayISO, uid, weekKey, MONDAY, SUNDAY } from './format.js'
import { programmeProgress, sessionsPerWeekOf, advanceOf as advanceModeOf, isSessionsAdvance } from '../../../api/coach/core/programme-progress.js'
import { queueOf } from './queue.js'
import { REST, saveRotation, startPass, stopPass, chooseFixedWeek } from './rotation.js'
import { best1RM, rpePct } from './onerm.js'
import { t } from './i18n-core.js'

export const MAX_WEEKS = 16
export const PCT_MIN = 30
export const PCT_MAX = 110
export const RPE_MIN = 6
export const RPE_MAX = 10
export const REPEAT_BUMP = 2.5
// What a plan file may bring (importedProgramme, plan-share.js parsePlan): far past any real
// programme, and a bound on what a stranger's file can put into the synced profile.
export const IMPORT_MAX_PROGRAMMES = 32
export const IMPORT_MAX_SEQUENCE = 64
export const IMPORT_MAX_TARGETS = 200

const isMap = v => !!v && typeof v === 'object' && !Array.isArray(v)
const clone = v => (v == null ? v : JSON.parse(JSON.stringify(v)))
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : Number.NaN)
const half = v => Math.round(v * 2) / 2

/** A %1RM kept to the half percent and inside 30 to 110, else null. */
export const cleanPct = v => {
  const n = num(v)
  return n >= PCT_MIN && n <= PCT_MAX ? half(n) : null
}
/** An RPE kept to the half point and inside 6 to 10, else null. */
export const cleanRpe = v => {
  const n = num(v)
  return n >= RPE_MIN && n <= RPE_MAX ? half(n) : null
}

function cleanTarget(x) {
  if (!isMap(x)) return null
  const pct = cleanPct(x.pct), rpe = cleanRpe(x.rpe)
  if (pct == null && rpe == null) return null
  return { ...(pct != null ? { pct } : {}), ...(rpe != null ? { rpe } : {}) }
}

/** One week as stored: only what it says, so an empty week is `{}`. */
export function cleanWeek(w) {
  const out = {}
  if (!isMap(w)) return out
  if (w.deload === true) out.deload = true
  const rpe = cleanRpe(w.rpe)
  if (rpe != null) out.rpe = rpe
  if (isMap(w.t)) {
    const t = {}
    for (const [k, v] of Object.entries(w.t)) {
      const c = cleanTarget(v)
      // "__proto__" from a parsed file is an own key there, but here it would set t's prototype.
      if (c && k && k !== '__proto__') t[k] = c
    }
    if (Object.keys(t).length) out.t = t
  }
  return out
}

const cleanDays = days => {
  const out = {}
  if (!isMap(days)) return out
  for (const d of [0, 1, 2, 3, 4, 5, 6]) {
    const ids = [].concat(days[d] ?? []).filter(x => typeof x === 'string' && x)
    if (ids.length) out[d] = ids
  }
  return out
}

/**
 * A programme as this app keeps it: 1 to 16 weeks, a schedule of weekdays or a loop, a name.
 * Null for something that is not one. Fields a newer app adds are kept as they are, so a phone a
 * version behind never strips them on its next edit.
 */
export function normalizeProgramme(p) {
  if (!isMap(p) || typeof p.id !== 'string' || !p.id) return null
  const weeks = (Array.isArray(p.weeks) ? p.weeks : []).slice(0, MAX_WEEKS).map(cleanWeek)
  if (!weeks.length) weeks.push({})
  const seq = Array.isArray(p.sequence) ? p.sequence.filter(x => typeof x === 'string' && x) : []
  const out = { ...p, name: String(p.name ?? '').trim().slice(0, 80), weeks }
  if (seq.some(x => x !== REST)) { out.sequence = seq; delete out.days }
  else { delete out.sequence; out.days = cleanDays(p.days) }
  return out
}

/** Every programme, newest first; the malformed ones are left out. */
export const programmesOf = S => Object.values(isMap(S?.programmes) ? S.programmes : {})
  .map(normalizeProgramme).filter(Boolean)
  .sort((a, b) => (b.at || 0) - (a.at || 0))

export const programmeById = (S, id) => normalizeProgramme(isMap(S?.programmes) ? S.programmes[id] : null)

/**
 * How a programme's weeks move on: 'sessions' or 'sessions_each' when it says so, else the
 * calendar (every programme before R7). The reading itself lives with the engine the Coach runs
 * too (api/coach/core/programme-progress.js), so the two can never disagree (B10).
 */
export const advanceOf = advanceModeOf

/**
 * The sessions one week of `p` asks for: every routine its schedule holds that still exists, each
 * routine of each weekday or each session of the loop once round (a rest day is not a session).
 */
export function sessionsPerWeek(S, p) {
  return sessionsPerWeekOf(p, new Set((S?.routines || []).map(r => r.id)))
}

/** The routine ids a programme schedules that still exist, each once, in schedule order. */
export function programmeRoutineIds(S, p) {
  const have = new Set((S?.routines || []).map(r => r.id))
  const ids = p?.sequence ? p.sequence : Object.keys(p?.days || {}).sort().flatMap(d => p.days[d])
  return [...new Set(ids)].filter(id => id !== REST && have.has(id))
}

/** The schedule you train by right now, the way a programme stores it. */
export function currentSchedule(S) {
  const q = queueOf(S)
  const seq = Array.isArray(S?.rotation?.sequence) ? S.rotation.sequence : []
  if ((q || S?.scheduleMode === 'rotation') && seq.some(x => x !== REST)) return { sequence: seq.slice() }
  return { days: cleanDays(S?.week) }
}

/** A new programme over the schedule you train by now; not saved yet. */
export function newProgramme(S, name, weeks = 4, now = Date.now()) {
  const n = Math.max(1, Math.min(MAX_WEEKS, Math.round(weeks) || 1))
  return normalizeProgramme({ id: uid(), name, at: now, weeks: Array.from({ length: n }, () => ({})), ...currentSchedule(S) })
}

/** Writes `p` into the draft state (store.update), cleaned. */
export function saveProgramme(s, p) {
  const clean = normalizeProgramme(p)
  if (!clean) return null
  s.programmes = { ...(isMap(s.programmes) ? s.programmes : {}), [clean.id]: clean }
  return clean
}

/** Removes a programme, ending it first when it is the one running. */
export function deleteProgramme(s, id, today = todayISO()) {
  if (s.programme?.id === id) endProgramme(s, today)
  if (!isMap(s.programmes) || !(id in s.programmes)) return
  const next = { ...s.programmes }
  delete next[id]
  s.programmes = next
}

/** A week list of `n` weeks: the ones kept as they were, new ones copied from the last. */
export function resizeWeeks(weeks, n) {
  const k = Math.max(1, Math.min(MAX_WEEKS, Math.round(n) || 1))
  const out = (weeks || []).slice(0, k).map(cleanWeek)
  while (out.length < k) out.push(out.length ? { ...clone(out[out.length - 1]), deload: undefined } : {})
  return out.map(cleanWeek)
}

/** Week `from`'s targets, every %1RM raised by `step` points (the RPEs as they are), for "same as last week, a bit heavier". */
export function stepWeek(week, step = REPEAT_BUMP) {
  const w = cleanWeek(week)
  const out = { ...(w.rpe != null ? { rpe: w.rpe } : {}) }
  if (w.t) {
    out.t = Object.fromEntries(Object.entries(w.t).map(([k, v]) => [k, {
      ...v, ...(v.pct != null ? { pct: cleanPct(Math.min(PCT_MAX, v.pct + step)) ?? v.pct } : {}),
    }]))
  }
  return cleanWeek(out)
}

/* ------------------------------- the running programme ------------------------------- */

const wsOf = S => (S?.weekStart === SUNDAY ? SUNDAY : MONDAY)
const daysBetween = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 86400000)
const weeksBetween = (a, b, ws) => Math.round(daysBetween(weekKey(a, ws), weekKey(b, ws)) / 7)
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return isoOf(d) }
const isISO = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
const count = v => Math.max(0, Math.round(Number(v)) || 0)

/** The run's mark (see THE MARK above), cleaned; null without a usable one. */
function markOf(run) {
  const f = run?.from
  if (!isMap(f) || !isISO(f.d)) return null
  return { week: Math.max(1, count(f.week)), n: count(f.n), d: f.d, ...(Number.isFinite(f.ts) ? { ts: f.ts } : {}) }
}

const routinesIn = w => (Array.isArray(w?.routineIds) ? w.routineIds : (w?.routineId ? [w.routineId] : []))

/**
 * The sessions of `p` logged from `from` (`{ d, ts? }`: on day `d` only from the moment `ts`) up
 * to and including day `to`, and before day `before` when given: each finished workout once for
 * every routine of the programme in it.
 */
function sessionsSince(S, p, from, to, before) {
  const ids = new Set(programmeRoutineIds(S, p))
  let n = 0
  for (const w of Array.isArray(S?.workouts) ? S.workouts : []) {
    const d = w?.d
    if (!isISO(d) || d < from.d || d > to || (before && d >= before)) continue
    if (d === from.d && Number.isFinite(from.ts) && Number.isFinite(w.start) && w.start < from.ts) continue
    n += new Set(routinesIn(w).filter(id => ids.has(id))).size
  }
  return n
}

/**
 * Where the running programme stands on `today`: `{ programme, run, week (1-based), weeks, paused,
 * done, current (the Week, or null once done), advance ('calendar' | 'sessions') }`, and while a
 * sessions programme is not done `sessions: { done, of }` (this week's, done so far of asked
 * for); `again: true` while a calendar week runs once more next week. Null with no programme
 * running, or one whose definition is gone (removed on another device: the schedule it wrote
 * just stays).
 */
export function programmeStatus(S, today = todayISO()) {
  const run = S?.programme
  if (!isMap(run) || !isISO(run.startedOn)) return null
  const p = programmeById(S, run.id)
  if (!p) return null
  // The week maths is the canonical engine the Coach reads too (B10): one implementation of the
  // rule, by the calendar, by any-N sessions and by each scheduled routine.
  const st = programmeProgress(S, p, run, today)
  if (!st) return null
  const done = st.done
  return {
    programme: p, run, week: st.week, weeks: st.weeks, done,
    paused: st.paused, cycle: Math.max(1, Math.round(Number(run.cycle) || 1)),
    current: done || st.paused ? null : p.weeks[st.week - 1],
    advance: st.advance,
    ...(st.sessions ? { sessions: st.sessions } : {}),
    ...(st.again ? { again: true } : {}),
  }
}

/** What applying a schedule must keep of the plan it replaces, to put back at the end. */
const snapshot = s => ({
  week: clone(s.week || {}),
  scheduleMode: s.scheduleMode ?? null,
  rotation: clone(s.rotation ?? null),
  // A pass of this app's own loop was running: ending puts a fresh one back.
  pass: !!queueOf(s) && !!s.rotation && queueOf(s).rotationId === s.rotation.id,
})

function applySchedule(s, p, today, now) {
  const have = new Set((s.routines || []).map(r => r.id))
  if (p.sequence) {
    const seq = p.sequence.filter(id => id === REST || have.has(id))
    if (seq.some(id => id !== REST)) {
      // A loop of its own, with an id of its own: the one you had is in `saved`, untouched.
      stopPass(s, today)
      s.rotation = null
      saveRotation(s, seq, p.name || '', today, now)
      s.scheduleMode = 'rotation'
      return
    }
  }
  chooseFixedWeek(s, today)
  const days = {}
  for (const [d, ids] of Object.entries(p.days || {})) {
    const kept = ids.filter(id => have.has(id))
    if (kept.length) days[d] = kept
  }
  s.week = days
}

/**
 * Starts programme `id` today (inside store.update). A programme already running is ended first,
 * its plan put back, so `saved` always holds the plan you had before any programme. Returns false
 * when there is no such programme.
 */
export function startProgramme(s, id, today = todayISO(), now = Date.now(), { cycle = 1, bump = 0 } = {}) {
  const p = programmeById(s, id)
  if (!p) return false
  if (s.programme) endProgramme(s, today)
  const saved = snapshot(s)
  applySchedule(s, p, today, now)
  s.programme = { id, startedOn: today, cycle, bump, saved, ...(isSessionsAdvance(advanceOf(p)) ? { from: markFor(advanceOf(p), 1, today, now) } : {}) }
  return true
}

// A sessions run's mark for "from now on, where it stands now". By any-N it is the count; by each
// scheduled routine (B10) it also carries what has been credited per routine, because a bare count
// cannot say which routines are done. `st` is the status it starts from, none for a fresh start.
const markFor = (advance, week, today, now, st) => {
  if (advance === 'sessions_each') {
    const credited = { ...(st?.sessions?.credited || {}) }
    return { week, n: Object.values(credited).reduce((a, b) => a + b, 0), r: credited, d: today, ts: now }
  }
  return { week, n: st?.sessions?.done || 0, d: today, ts: now }
}
const markHere = (st, today, now) => markFor(st.advance, st.week, today, now, st)

/** Pauses the running programme: its targets stop, and by sessions nothing counts until it resumes. */
export function pauseProgramme(s, today = todayISO(), now = Date.now()) {
  if (!isMap(s.programme) || isISO(s.programme.pausedOn)) return
  const st = programmeStatus(s, today)
  const mark = isSessionsAdvance(st?.advance) && !st.done ? { from: markHere(st, today, now) } : {}
  s.programme = { ...s.programme, pausedOn: today, ...mark }
}

/**
 * Resumes where it was paused: the start moves on by the whole weeks the pause lasted (and a
 * calendar mark with it); by sessions the count picks up again from now.
 */
export function resumeProgramme(s, today = todayISO(), now = Date.now()) {
  const run = s.programme
  if (!isMap(run) || !isISO(run.pausedOn)) return
  const st = programmeStatus(s, today)
  const gap = Math.max(0, weeksBetween(run.pausedOn, today, wsOf(s)))
  const { pausedOn, ...rest } = run
  const next = { ...rest, startedOn: addDays(run.startedOn, gap * 7) }
  if (isSessionsAdvance(st?.advance)) { if (!st.done) next.from = markHere(st, today, now) }
  else if (markOf(run)) next.from = { ...run.from, d: addDays(run.from.d, gap * 7) }
  s.programme = next
}

/**
 * The week "repeat this week" would run once more on `today`, or null: none while paused or with
 * nothing running, and none before the first session of a sessions programme (it would change
 * nothing). The week you are in once you have trained in it, else the one before; the last week
 * once the programme is done.
 */
export function repeatableWeek(S, today = todayISO()) {
  const st = programmeStatus(S, today)
  if (!st || st.paused) return null
  if (st.done) return st.weeks
  const trained = isSessionsAdvance(st.advance)
    ? st.sessions.done > 0
    : sessionsSince(S, st.programme, { d: weekKey(today, wsOf(S)) }, today) > 0
  if (trained) return st.week
  if (st.week > 1) return st.week - 1
  return st.advance === 'sessions' ? null : 1
}

/**
 * Runs a week of the programme once more (repeatableWeek says which); returns that week, or
 * false when there is none to repeat. By sessions it starts over from now; by the calendar it is
 * that week again next calendar week when it is the one you are in, else this calendar week.
 */
export function repeatWeek(s, today = todayISO(), now = Date.now()) {
  const week = repeatableWeek(s, today)
  if (week == null) return false
  const st = programmeStatus(s, today)
  const thisWeek = weekKey(today, wsOf(s))
  s.programme = {
    ...s.programme,
    from: isSessionsAdvance(st.advance)
      ? markFor(st.advance, week, today, now)
      : { week, d: !st.done && week === st.week ? addDays(thisWeek, 7) : thisWeek },
  }
  return week
}

/**
 * Sets how programme `id` moves on ('sessions', anything else the calendar) inside store.update.
 * Running, it stays on the week it is in: by sessions with none of that week's done yet, by the
 * calendar counting on from the calendar week it is in (the one it was paused in, when paused).
 */
export function setProgrammeAdvance(s, id, advance, today = todayISO(), now = Date.now()) {
  const p = programmeById(s, id)
  if (!p) return null
  const st = s.programme?.id === id ? programmeStatus(s, today) : null
  const next = { ...p }
  if (advance === 'sessions' || advance === 'sessions_each') next.advance = advance
  else delete next.advance
  const saved = saveProgramme(s, next)
  if (st && advanceOf(next) !== st.advance) {
    const week = st.done ? st.weeks + 1 : st.week
    const at = st.paused && s.programme.pausedOn < today ? s.programme.pausedOn : today
    s.programme = {
      ...s.programme,
      from: isSessionsAdvance(advanceOf(next)) ? markFor(advanceOf(next), week, today, now) : { week, d: weekKey(at, wsOf(s)) },
    }
  }
  return saved
}

/** Ends the programme and puts back the plan you had before it (weekdays, loop, mode). */
export function endProgramme(s, today = todayISO(), now = Date.now()) {
  const run = s.programme
  if (!isMap(run)) { s.programme = null; return }
  const saved = isMap(run.saved) ? run.saved : null
  s.programme = null
  if (!saved) return
  const ownQ = queueOf(s)
  if (ownQ && (!s.rotation || ownQ.rotationId === s.rotation.id)) stopPass(s, today)
  s.week = isMap(saved.week) ? clone(saved.week) : {}
  s.rotation = clone(saved.rotation ?? null)
  s.scheduleMode = saved.scheduleMode ?? null
  if (saved.pass && s.rotation) startPass(s, today, now)
}

/**
 * Runs the same programme again from week 1. `bump` raises every %1RM of the new round by that
 * many points on top of the last round's: the estimate already grew with the work, this is for
 * anyone who wants the next block heavier still.
 */
export function repeatProgramme(s, today = todayISO(), bump = 0, now = Date.now()) {
  const run = s.programme
  if (!isMap(run)) return false
  const next = { cycle: Math.max(1, Number(run.cycle) || 1) + 1, bump: (Number(run.bump) || 0) + (Number(bump) || 0) }
  // Its schedule is already in place: keep the plan from before the first round in `saved`.
  s.programme = { ...run, startedOn: today, ...next }
  delete s.programme.pausedOn
  delete s.programme.from
  const adv = advanceOf(programmeById(s, run.id))
  if (isSessionsAdvance(adv)) s.programme.from = markFor(adv, 1, today, now)
  return true
}

/** "Week 2 of 6", "Push block, paused", "Programme done": the running programme in a few words, or null. */
export function programmeChip(S, today = todayISO()) {
  const st = programmeStatus(S, today)
  if (!st) return null
  if (st.done) return t('Programme done')
  if (st.paused) return t('{0}, paused', st.programme.name || t('Programme'))
  return t('Week {0} of {1}', st.week, st.weeks)
}

/* ------------------------------- targets for a session ------------------------------- */

/**
 * The programme's target for one exercise of one routine on `iso`: `{ pct?, rpe?, deload, week,
 * weeks, name, bump }`, or null when no running programme speaks to it (paused, done, a routine it
 * does not schedule, a week with nothing for it).
 */
export function programmeSlot(S, rid, exId, iso = todayISO()) {
  const st = programmeStatus(S, iso)
  if (!st || !st.current || !rid) return null
  if (!programmeRoutineIds(S, st.programme).includes(rid)) return null
  const w = st.current
  const own = w.t?.[`${rid}:${exId}`] || w.t?.[exId] || {}
  const pct = own.pct != null ? own.pct : null
  const rpe = own.rpe != null ? own.rpe : w.rpe != null ? w.rpe : null
  const deload = w.deload === true
  if (pct == null && rpe == null && !deload) return null
  const bump = Number(S.programme?.bump) || 0
  return {
    ...(pct != null ? { pct: Math.min(PCT_MAX, pct + bump) } : {}),
    ...(rpe != null ? { rpe } : {}),
    deload, week: st.week, weeks: st.weeks, name: st.programme.name, bump,
  }
}

const round1 = v => Math.round(v * 10) / 10

/**
 * The weight `pct` percent of the exercise's best estimated 1RM comes to, on something you can
 * load: the nearest owned weight when the profile lists them (`owned`), else the nearest multiple
 * of `step`, never under the bar (`floor`). Null without an estimate to take it from.
 */
export function pctWeight(S, exId, pct, { step = 2.5, owned = null, floor = 0, as } = {}) {
  // `as`: the dumbbell meaning S's history is already in (session-start.js reads it as the
  // routine logs it); without it, the exercise's own default.
  const best = best1RM(S, exId, undefined, as)
  if (!(best?.est > 0) || !(pct > 0)) return null
  const ideal = best.est * pct / 100
  let w
  if (Array.isArray(owned) && owned.length) {
    w = owned.reduce((b, x) => (Math.abs(x - ideal) < Math.abs(b - ideal) ? x : b), owned[0])
  } else {
    w = step > 0 ? round1(Math.round(ideal / step) * step) : round1(ideal)
  }
  return Math.max(w, floor || 0)
}

/**
 * What `reps` at a target `rpe` come to on the bar (N1): the RTS share of the best estimated 1RM
 * (onerm.js rpePct), loaded the way pctWeight loads a %1RM. Null without an estimate, or for reps
 * and an RPE the table does not cover. A suggestion only: the session keeps the policy's weight.
 */
export function rpeWeight(S, exId, reps, rpe, opts = {}) {
  const pct = rpePct(reps, rpe)
  return pct == null ? null : pctWeight(S, exId, pct, opts)
}

/** The RPE as the profile logs effort: "RPE 8", or "RIR 2" for a profile that logs reps in reserve. */
export const rpeAs = (rpe, effort) => (effort === 'rir' ? { k: 'RIR', v: Math.max(0, 10 - rpe) } : { k: 'RPE', v: rpe })

/* ------------------------------- for a shared plan file ------------------------------- */

/** A programme as it travels in a plan file: no run state, no ids but the routines'. */
export function bundleProgramme(p) {
  const n = normalizeProgramme(p)
  if (!n) return null
  const { at, src, ...rest } = n
  return rest
}

/**
 * A programme from a plan file, with its routine ids mapped to the ones the import just created
 * (`ridMap`) and its exercise ids to the recipient's (`exMap`); one that names none of them is
 * dropped. A new id of its own, never running.
 */
export function importedProgramme(p, ridMap, exMap = {}, now = Date.now()) {
  // A file is someone else's: only the fields this app reads come in (no blob riding along into
  // the synced profile), and a loop or a week of targets only as long as anyone writes one.
  if (!isMap(p)) return null
  const n = normalizeProgramme({
    id: 'x', name: p.name, weeks: p.weeks, days: p.days,
    ...(Array.isArray(p.sequence) ? { sequence: p.sequence.slice(0, IMPORT_MAX_SEQUENCE) } : {}),
    // How its weeks move on is part of the programme (R7); only the value this app knows.
    ...(p.advance === 'sessions' || p.advance === 'sessions_each' ? { advance: p.advance } : {}),
  })
  if (!n) return null
  // Own keys only: an id like "constructor" must not find Object's.
  const own = (m, k) => (isMap(m) && Object.hasOwn(m, k) && typeof m[k] === 'string' ? m[k] : null)
  const rid = id => (id === REST ? REST : own(ridMap, id))
  const key = k => {
    const i = k.indexOf(':')
    if (i < 0) return own(exMap, k) || k
    const r = own(ridMap, k.slice(0, i))
    return r ? `${r}:${own(exMap, k.slice(i + 1)) || k.slice(i + 1)}` : null
  }
  const weeks = n.weeks.map(w => {
    if (!w.t) return w
    const t = {}
    for (const [k, v] of Object.entries(w.t).slice(0, IMPORT_MAX_TARGETS)) { const nk = key(k); if (nk) t[nk] = v }
    return { ...w, t }
  })
  const out = { ...n, id: uid(), at: now, weeks }
  if (n.sequence) {
    out.sequence = n.sequence.map(rid).filter(Boolean)
    if (!out.sequence.some(x => x !== REST)) return null
  } else {
    out.days = Object.fromEntries(Object.entries(n.days || {}).map(([d, ids]) => [d, ids.map(rid).filter(Boolean)]).filter(([, ids]) => ids.length))
    if (!Object.keys(out.days).length) return null
  }
  return normalizeProgramme(out)
}
