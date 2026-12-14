/* What actually leaves this server.
 *
 * The consent screen makes a promise about which categories of data reach the provider, and
 * this file is where that promise is either kept or quietly broken. So it is built as an
 * allowlist: every field is copied in by name. Nothing is spread, nothing is passed through,
 * and a field added to the state blob next year cannot ride along by accident — which is the
 * property the FR-11 test actually asserts.
 *
 * Excluded on purpose and permanently: the profile's display name and user id (an opaque
 * handle stands in), passkey and credential material, push subscriptions, invite data, theme
 * and appearance settings, and every other profile's everything.
 */
import { glyphStr } from '../../domain/glyphs.js';
import { LIBRARY, LIB_BY_ID, libraryHas, libraryName, needsNoEquipment, librarySlice, swapSlice, isStretch, MAX_LIBRARY, ownsNoDumbbells, gymMachines, gymAccessories } from '../../domain/library.js';
import { muscleLoad, gymOf, challengesOf, recordsOf, measurementsOf, healthOf, nutritionOf, rotationOf, isStatsExcluded } from './context.js';
import { shareOf } from './categories.js';
import { asksForBodyweight, asksForBodyweightOnly, cleanHits } from '../../domain/routine-library.js';
import { draftForCoach } from './coach-draft.js';
import { programmeWeek } from '../../domain/programme-week.js';
import { STAGE_SCHEMES } from '../../domain/validate.js';

export const CONTRACT = 1;
// Bounds from FR-22. A review reads a training block, not a training career: more history
// makes the payload bigger and the reading vaguer, not better.
export const MAX_WEEKS = 12;
export const MAX_SESSIONS = 60;
// A review reads from the last review on, but never fewer than this many sessions: a review a
// day after the last one still needs enough training to judge a trend.
export const MIN_REVIEW_SESSIONS = 12;
// The most a session note can be: the app's own cap (frontend/src/lib/history.js NOTE_MAX, pinned
// by api/test/payload-parity.test.js), so a note the athlete wrote arrives whole and the bound only
// holds for a document edited outside the app. It was 300 here, and a 500-character note reached
// the model cut off mid-sentence.
export const NOTE_MAX = 2000;
// Last-resort ceiling for a free-text note/refine (issue #267). The real limit is the admin's
// `maxMessageLen`, enforced in jobs.js before a message ever reaches this module — this module
// stays a pure allowlist with no config import of its own, so it keeps its own constant instead.
// It has to stay >= config.js's MAX_MESSAGE_LEN_CEILING, or a raised admin limit would still get
// clipped back down here.
export const MAX_NOTE_CHARS = 4000;
// The ceiling on a whole payload, as JSON characters, which the server checks before a job
// leaves (jobs.js). Every field below is bounded on its own; this is the backstop for how many
// of them there are, and for a field added later that nobody bounded. A deliberately extreme
// history (30 routines of 12 exercises, 200 custom exercises, 60 twelve-exercise sessions in
// the review window) builds a review of about 240k; ordinary ones stay under 50k.
export const MAX_PAYLOAD_CHARS = 300_000;

/* ---------- what a person typed, bounded ----------
   Every free-text field below rides into the prompt, and the prompt is paid for by whoever runs
   the instance: the Coach spends one instance-wide key. The intake screen caps what it lets you
   type, but this module never sees that screen. It reads the profile from a POST body or from
   the synced state, and a client can fill either with megabytes (the only server limit is the
   5 MB body cap). So the text is cut here, the one place both the server and the phone build a
   payload, to the limits the intake screen shows (CoachIntake.jsx). The system prompt already
   reads this text as data rather than instruction (common rule 3); the bound is about size.
   A field of the wrong type reads as absent rather than as "[object Object]". */
// A routine exercise's plan note as the model reads it: enough for a cue or two.
export const EX_NOTE_MAX = 300;
export const PROFILE_TEXT_MAX = { limitations: 600, likes: 300, dislikes: 300, notes: 600 };
// Goal and experience are enum words today (strength, returning, ...); 40 leaves room for new
// ones without letting either carry a paragraph.
export const PROFILE_WORD_MAX = 40;
// The equipment taxonomy has 28 values, the longest 20 characters.
export const PROFILE_EQUIPMENT_MAX = 40;
// Routine, workout and custom-exercise names have no length limit in the app. The Coach writes
// its own names at 40 (validate.js); twice that keeps any name a person would really type.
export const NAME_MAX = 80;
const text = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const word = (v, n) => (typeof v === 'string' && v ? v.slice(0, n) : null);

/** A language tag's shape ('de', 'pt-BR', 'zh_Hant'), or null — for a language that arrives with
 *  a request or from the environment rather than from the state (#303). */
export const langTag = v => (typeof v === 'string' && /^[A-Za-z]{2,3}([-_][A-Za-z0-9]{2,8})?$/.test(v.trim()) ? v.trim() : null);
// Zero reads as absent, as `|| null` always made it; anything else is clamped into range.
const count = (v, lo, hi) => {
  const n = typeof v === 'number' || typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) && n ? Math.min(hi, Math.max(lo, Math.round(n))) : null;
};
// A weekday is 0-6, as a number or a one-digit string; null must not turn into Sunday.
const weekday = d => (typeof d === 'number' ? d : typeof d === 'string' && /^\d$/.test(d) ? Number(d) : NaN);

/* ---------- what the plan and the log hold, bounded by type ----------
   The plan, the logged sets, the body-weight series and the exercise ids come from the same
   client-written state as the profile, and PUT /api/data checks no more than that workouts and
   routines are arrays. A field copied as it came is a field that can carry a megabyte of text
   into the prompt, so each one is read by what it is meant to be. Anything else reads as
   absent, as a wrong-typed profile field does. */
// The app's own ids are uid() (13 characters) or a four-digit catalogue number; 64 is room for
// any id an import or an older build ever wrote, and no room for a paragraph.
export const ID_MAX = 64;
// The progression engine's policies (frontend/src/lib/progression.js POLICIES, validate.js).
const POLICIES = ['off', 'linear', 'greyskull', 'double', 'steady', 'triple', 'undulating', 'wave', 'density', 'ladder', 'sum', 'stages', 'time', 'distance'];
const ident = v => (typeof v === 'string' ? v.slice(0, ID_MAX) : typeof v === 'number' && Number.isFinite(v) ? v : null);
const policy = v => (POLICIES.includes(v) ? v : null);
// A finite number, or a number written as a short string (the app writes numbers, but a
// hand-made import may not, and the model reads "20" as well as 20). Kept as given rather than
// converted, so a Coach change's `before` still equals what the plan holds.
const NUMERIC = /^-?\d{1,9}(\.\d{1,6})?$/;
const num = v => ((typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && NUMERIC.test(v)) ? v : undefined);
// A date is the ISO day every screen writes; anything else is not a date.
const day = v => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const list = v => (Array.isArray(v) ? v : []);
// The PRs of a session the app still shows: one of an exercise left out of statistics and records
// (R10, frontend lib/stats-exclude.js statsPrs) is not one. The sets stay; they are the log.
const prCount = (S, w) => list(w.prs).filter(id => !isStatsExcluded(S, id)).length;
// The equipment of the profile the app is filtering by, or nothing when filtering is off.
function activeEquipment(S) {
  if (!S.equipFilterOn) return [];
  const prof = list(S.equipProfiles).find(x => x && x.id === S.activeEquipId);
  return list(prof?.equipment);
}
function cleanProfile(profile) {
  const days = Array.isArray(profile.preferredDays) ? profile.preferredDays : [];
  const equipment = Array.isArray(profile.equipment) ? profile.equipment : [];
  return {
    goal: word(profile.goal, PROFILE_WORD_MAX),
    experience: word(profile.experience, PROFILE_WORD_MAX),
    daysPerWeek: count(profile.daysPerWeek, 1, 7),
    // Weekdays 0-6, each once: seven entries is the whole week, so anything past that is noise.
    preferredDays: [...new Set(days.map(weekday).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))],
    sessionMin: count(profile.sessionMin, 1, 24 * 60),
    equipment: equipment.filter(e => typeof e === 'string' && e).slice(0, PROFILE_EQUIPMENT_MAX).map(e => e.slice(0, PROFILE_WORD_MAX)),
    limitations: text(profile.limitations, PROFILE_TEXT_MAX.limitations),
    likes: text(profile.likes, PROFILE_TEXT_MAX.likes),
    dislikes: text(profile.dislikes, PROFILE_TEXT_MAX.dislikes),
    notes: text(profile.notes, PROFILE_TEXT_MAX.notes)
  };
}

/* ---------- the data categories the consent screen names (FR-09/10) ----------
   Kept here, next to the code that acts on it, and rendered by the consent UI from the same
   list — a screen that drifts from the payload is worse than no screen. */
export { DATA_CATEGORIES } from './categories.js';

/* ---------- reading a session the way the engine reads it ----------
   Duplicated from frontend/src/lib/history.js rather than shared: the two runtimes have no
   build step in common, and this is the same trade-off server.js already made for
   effectiveRoutineId. frontend/src/lib/coach-parity.test.js pins modeOf, isBw and isPerSide
   against the frontend's own copies over a shared table of configs, so the duplicate cannot
   drift silently — which it otherwise would have, quietly, when v1.2.4 taught the app about
   bodyweight work. isWarmupSet and readSession are duplicated the same way but were pinned by
   nothing; api/test/payload-parity.test.js pins them now. It has to be a separate file: that
   test imports the frontend's own readSession, and a vitest test cannot import into a
   node:test file or back. */
export const modeOf = (cfg, ex) => {
  const m = cfg && cfg.mode;
  if (m === 'reps' || m === 'time' || m === 'cardio') return m;
  return ex && ex.bp === 'cardio' ? 'cardio' : 'reps';
};

/* Two flags that ride on top of a mode rather than making new ones (upstream #31/#32), and
   both matter to the Coach for the same reason: on a bodyweight exercise `w` is *added* load,
   so it is 0 on a perfectly good session, and every load-shaped signal — volume, e1RM, "is it
   going up" — reads as a flat zero. A Coach that could not see this would look at a push-up
   progression that is working and propose adding weight to a push-up.

   Absent reads as false on every plan written before these existed, exactly as upstream. */
export const isBw = (cfg, ex) =>
  (cfg && cfg.bodyweight != null ? !!cfg.bodyweight : (ex && ex.eq) === 'body weight');
export const isPerSide = cfg => !!(cfg && cfg.side);
// Mirror of frontend/src/lib/workout-model.js isWarmupRow: an explicit phase wins, else the
// legacy boolean. A warm-up row is prep, not the session: it is filtered out of the stall
// count exactly as progression.js filters it, it never counts as a done set or a top set,
// and where it does travel (the last few sessions in full) it is flagged so the model reads
// "0x12 warm-up" as what it is rather than as a failed set.
export const isWarmupSet = s => {
  const ph = typeof s?.phase === 'string' ? s.phase.trim().toLowerCase() : '';
  if (ph) return ph === 'warmup' || ph === 'warm-up' || ph === 'warm_up';
  return s?.warmup === true;
};
// Mirror of frontend/src/lib/workout-model.js isMissedAttempt (N15), for a row read without its
// plan: a done work set logged at exactly 0 reps was tried, not lifted, so it is no weight the
// athlete has handled. A timed hold or a cardio row carries no reps on purpose and is no miss.
// Pinned by api/test/payload-parity.test.js.
const SET_MODES = ['reps', 'time', 'cardio', 'distance'];
const tokenOf = v => (typeof v === 'string' ? v.trim().toLowerCase() : '');
function setMode(s) {
  const m = tokenOf(s.mode);
  if (SET_MODES.includes(m)) return m;
  const u = tokenOf(s.unit);
  if (['rep', 'reps', 'repetition', 'repetitions'].includes(u)) return 'reps';
  if (['sec', 'secs', 'second', 'seconds'].includes(u)) return 'time';
  if (['min', 'mins', 'minute', 'minutes'].includes(u)) return 'cardio';
  if (m === 'amrap') return 'reps';
  if (s.min != null || s.speed != null) return 'cardio';
  if (s.sec != null || s.seconds != null || s.durationSec != null) return 'time';
  return 'reps';
}
export const isMissedSet = s => !!s && typeof s === 'object' && s.done === true && !isWarmupSet(s)
  && s.r != null && s.r !== '' && Number(s.r) === 0 && setMode(s) === 'reps';
// Mirror of frontend/src/lib/workout-model.js blockOf and isRecoveryBlockEntry (N19): a routine
// slot's optional mobility or cool-down block. Work done in one is prep and recovery, kept out of
// the stall count, the bests, the volume and the coverage the way a warm-up row is.
export const ROUTINE_BLOCKS = ['mobility', 'cooldown'];
export const blockOf = x => (x && ROUTINE_BLOCKS.includes(x.block) ? x.block : null);
export const isRecoveryBlockEntry = en => !!(blockOf(en) || blockOf(en?.target));
function readSession(entry, fallback) {
  const target = (entry && entry.target) || fallback || {};
  const ex = LIB_BY_ID.get(entry?.id);
  const mode = modeOf(target, ex);
  const bw = isBw(target, ex);
  const logged = ((entry && entry.sets) || []).filter(s => !isWarmupSet(s));
  // Triple progression's per-set aims (frontend readSession): only on the session's own target.
  const rowGoals = mode === 'reps' && entry && entry.target && Array.isArray(target.rowReps) && target.rowReps.length
    ? target.rowReps.map(r => Math.max(0, Number(r) || 0)) : null;
  const planned = rowGoals ? rowGoals.length : (target.sets || logged.length);
  const enough = logged.length >= planned;
  // Only the sets the plan asked for decide whether the session was hit, exactly as
  // frontend/src/lib/progression.js readSession has done since issue #233. This copy graded
  // every logged set, so a fourth set taken short of the goal on a clean 3x10 was a hit in the
  // app and a miss here — and stallCount, reading only this copy, reported a stall the athlete
  // never had. `count` below stays the real total: extra sets are exactly how bodyweight work
  // is meant to grow (#33), they just do not decide whether the prescription was met.
  // Only a plan the session itself carried may decide where that line falls, as on the
  // frontend: a Hevy or CSV import has no target of its own, and slicing it to the `fallback`
  // config's set count would grade the warm-up end of a session nobody planned that way.
  const sets = entry && entry.target ? logged.slice(0, Math.max(1, planned)) : logged;
  if (mode === 'time') {
    const goal = target.sec || 0;
    const held = sets.map(s => (s.done ? (s.sec || 0) : 0));
    return { mode, bw, goal, ok: goal > 0 && enough && held.length > 0 && held.every(h => h >= goal) };
  }
  const goal = rowGoals ? Math.max(...rowGoals) : (target.reps || 0);
  const reps = sets.map(s => (s.done ? (s.r || 0) : 0));
  // Set count is the dimension bodyweight work grows once reps hit their ceiling (upstream
  // #33), so it travels alongside the reps rather than being inferred from them downstream.
  const done = logged.filter(s => s.done).length;
  // Sum of reps (frontend progression.js sumTargetOf and stallCount): the plan's rule decides,
  // and under it a session is a hit when its reps add up to the total, whatever each set did.
  if (fallback?.prog === 'sum') {
    const aim = sumTargetOf(fallback);
    return { mode, bw, goal, count: done, ok: reps.reduce((a, r) => a + r, 0) >= aim };
  }
  return { mode, bw, goal, count: done, ok: goal > 0 && enough && reps.length > 0 && reps.every((r, k) => r >= (rowGoals ? rowGoals[k] ?? goal : goal)) };
}
// The total a sum-of-reps rule aims at: frontend/src/lib/progression.js sumTargetOf, copied.
function sumTargetOf(cfg) {
  const n = Math.round(Number(cfg?.sumReps));
  if (Number.isFinite(n) && n > 0) return n;
  return Math.max(1, Math.max(1, Math.round(cfg?.sets) || 1) * Math.max(0, Math.round(cfg?.reps) || 0));
}
/** Consecutive misses counting back from the most recent session. */
export function stallCount(sessions) {
  let n = 0;
  for (let i = sessions.length - 1; i >= 0; i--) { if (sessions[i].ok) break; n++; }
  return n;
}

/* ---------- plan cleaning (mirrors plan-share.js cleanEx) ---------- */
// A slot's own stage schemes (frontend lib/progression.js stageSettingsOf): 2 to 5 of { sets
// 1-10, reps 1-30 }, left out when they are the T1 default every stages slot runs without a list.
const okStage = s => !!s && Number.isInteger(s.sets) && s.sets >= 1 && s.sets <= 10 && Number.isInteger(s.reps) && s.reps >= 1 && s.reps <= 30;
function ownStages(list) {
  if (!Array.isArray(list) || list.length < 2 || list.length > 5 || !list.every(okStage)) return null;
  const out = list.map(s => ({ sets: s.sets, reps: s.reps }));
  return JSON.stringify(out) === JSON.stringify(STAGE_SCHEMES.t1) ? null : out;
}
function cleanEx(e) {
  const o = { id: ident(e.id), name: LIB_BY_ID.get(e.id)?.n || null, sets: num(e.sets) };
  const mode = modeOf(e, LIB_BY_ID.get(e.id));
  o.mode = mode;
  const put = (k, v) => { if (num(v) !== undefined) o[k] = v; };
  if (mode === 'cardio') { put('min', e.min); put('speed', e.speed); }
  else if (mode === 'time') { put('sec', e.sec); if (e.weight) put('weight', e.weight); }
  else { put('reps', e.reps); if (e.weight) put('weight', e.weight); }
  if (policy(e.prog)) o.prog = e.prog;
  if (e.inc > 0) put('inc', e.inc);
  put('repsMin', e.repsMin);
  // repsMax is the ceiling that turns "+1 rep forever" into "add a set and start over"; without
  // it the Coach cannot see, or propose, how a bodyweight exercise is meant to progress.
  put('repsMax', e.repsMax);
  // Triple progression's set ceiling: `sets` is where its cycle starts, `setsMax` where it ends.
  put('setsMax', e.setsMax);
  // The total a sum-of-reps rule aims at.
  put('sumReps', e.sumReps);
  // The wave's training max.
  put('tm', e.tm);
  // The stages rule's own schemes (N14), as plan-share.js writes them: a clean list that is not
  // T1, the app's default. Without it the Coach saw a 3 × 10 slot and could not say what follows.
  if (mode === 'reps' && e.prog === 'stages') { const own = ownStages(e.stages); if (own) o.stages = own; }
  // Written out only when they disagree with the catalogue, matching plan-share.js — an
  // absent flag has always meant "whatever the exercise says", and still does.
  if (e.bodyweight != null) o.bodyweight = !!e.bodyweight;
  if (e.side) o.side = true;
  // A superset tag is an id the app mints (sg-0-1, hs + uid()), so it is bounded like one.
  if (e.sg) o.sg = ident(e.sg);
  // Its part of the session (N19): a mobility or cool-down block, only when it is in one.
  if (blockOf(e)) o.block = blockOf(e);
  // The plan's own note on the exercise and its backups (#1003), so a review or a revision
  // keeps what the person (or an earlier plan) wrote instead of starting it over.
  if (typeof e.note === 'string' && e.note.trim()) o.note = text(e.note.trim(), EX_NOTE_MAX);
  if (Array.isArray(e.subs)) { const subs = e.subs.filter(x => typeof x === 'string' && x).slice(0, 5).map(ident); if (subs.length) o.subs = subs; }
  // How the slot warms up (frontend/src/lib/warmup-ramp.js), so the Coach can explain it or
  // suggest another: its own choice, a block of its own as shares of the work weight, or the
  // older number of ramp sets. Absent means it follows the app's setting (`prefs.warmups`).
  if (WARMUP_MODES.includes(e.warmup)) o.warmup = e.warmup;
  if (e.warmup === 'own') { const rows = warmupRowsOut(e.warmupRows); if (rows.length) o.warmupRows = rows; }
  else if (!o.warmup && Number(e.warmupSets) > 0) o.warmupSets = Math.min(5, Math.round(Number(e.warmupSets)));
  return o;
}

export const WARMUP_MODES = ['auto', 'own', 'none'];
/* A block of your own the way the model reads and writes it: `{ bar: true, reps }` for the bare
   bar, `{ pct, reps }` for a share of the work weight (0 the body alone). Five rows at most. */
export function warmupRowsOut(rows) {
  return list(rows).filter(r => r && typeof r === 'object').slice(0, 5).map(r => {
    const reps = Math.round(Number(r.r));
    if (!(reps >= 1 && reps <= 30)) return null;
    if (r.wb === true) return { bar: true, reps };
    const pct = Number(r.wp);
    return Number.isFinite(pct) && pct >= 0 && pct <= 95 ? { pct: Math.round(pct), reps } : null;
  }).filter(Boolean);
}

/* ---------- programmes (frontend/src/lib/programmes.js) ----------
   A block of 1 to 16 weeks over the routines, each week with its own %1RM or RPE per exercise
   and maybe a deload. The Coach sees them so it can revise one, or write a new one. Bounded:
   the six most recent, and a week's targets cut at MAX_PROGRAMME_TARGETS. */
export const MAX_PROGRAMMES = 6;
export const MAX_PROGRAMME_TARGETS = 24;
const half = v => Math.round(v * 2) / 2;
function programmeWeekOut(w) {
  const out = {};
  if (!w || typeof w !== 'object') return out;
  if (w.deload === true) out.deload = true;
  const rpe = Number(w.rpe);
  if (rpe >= 6 && rpe <= 10) out.rpe = half(rpe);
  const targets = [];
  if (w.t && typeof w.t === 'object' && !Array.isArray(w.t)) {
    for (const [k, v] of Object.entries(w.t).slice(0, MAX_PROGRAMME_TARGETS)) {
      if (!v || typeof v !== 'object' || typeof k !== 'string') continue;
      const at = k.indexOf(':');
      const exId = ident(at < 0 ? k : k.slice(at + 1));
      const routineId = at < 0 ? null : ident(k.slice(0, at));
      const pct = Number(v.pct), r = Number(v.rpe);
      const t = { exId, ...(routineId ? { routineId } : {}), ...(pct >= 30 && pct <= 110 ? { pct: half(pct) } : {}), ...(r >= 6 && r <= 10 ? { rpe: half(r) } : {}) };
      if (t.pct != null || t.rpe != null) targets.push(t);
    }
  }
  if (targets.length) out.targets = targets;
  return out;
}
export function programmesOut(S, now) {
  const all = S?.programmes && typeof S.programmes === 'object' && !Array.isArray(S.programmes) ? Object.values(S.programmes) : [];
  const run = S?.programme && typeof S.programme === 'object' ? S.programme : null;
  // Where the running one stands, the week the app shows (api/domain/programme-week.js, a copy of the
  // app's programmeStatus): on the payload's own date, the one meta.today carries (the device's
  // local date when the request sent one, see deviceDate).
  const st = run ? programmeWeek(S, iso(new Date(Number.isFinite(now) ? now : Date.now()))) : null;
  return all.filter(p => p && typeof p === 'object' && typeof p.id === 'string' && p.id)
    .sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0))
    .slice(0, MAX_PROGRAMMES)
    .map(p => {
      const weeks = list(p.weeks).slice(0, 16).map(programmeWeekOut);
      const running = run && run.id === p.id && typeof run.startedOn === 'string';
      return {
        id: ident(p.id), name: text(String(p.name ?? ''), NAME_MAX), weeks: weeks.length ? weeks : [{}],
        // Its weeks move on by sessions done rather than by the calendar (R7), by any N or by each
        // scheduled routine (B10); absent for the calendar.
        ...(p.advance === 'sessions' || p.advance === 'sessions_each' ? { advance: p.advance } : {}),
        ...(running ? { running: runningOut(run, st, weeks.length || 1) } : {})
      };
    });
}
function runningOut(run, st, weeks) {
  if (!st) return { startedOn: day(run.startedOn), week: 1, ...(typeof run.pausedOn === 'string' ? { paused: true } : {}) };
  return {
    startedOn: day(run.startedOn), week: Math.min(st.week, weeks),
    ...(st.paused ? { paused: true } : {}),
    ...(st.done ? { done: true } : {}),
    // By sessions: how many of this week's are done, of how many it asks for.
    ...(st.sessions ? { sessions: { done: st.sessions.done, of: st.sessions.of } } : {}),
    // By each scheduled routine (B10): what this week still owes, so the Coach can name it.
    ...(st.sessions?.remaining ? { remaining: st.sessions.remaining.map(r => ({ routineId: ident(r.id), need: r.need })) } : {}),
    // By the calendar: this week runs once more next week.
    ...(st.again ? { again: true } : {})
  };
}
/**
 * The plan reduced to exactly the fields that decide whether it has *changed* — mode-aware,
 * with every absent value written out as a zero so "no weight" and "0 kg" cannot hash apart.
 *
 * frontend/src/lib/coach.js mirrors this function field for field. That duplication is the
 * price of the two runtimes sharing no build step, and it is load-bearing: if the two ever
 * disagree, every proposal reads as stale and the feature quietly stops working. coach.test.js
 * pins them together against shared fixtures.
 */
export function canonicalPlan(S) {
  const custom = new Map((S.customEx || []).map(c => [c.id, c]));
  const exOf = id => LIB_BY_ID.get(id) || custom.get(id);
  return {
    routines: (S.routines || []).map(r => ({
      id: r.id, name: r.name || '', prog: r.prog || '',
      ex: (r.ex || []).map(e => {
        const mode = modeOf(e, exOf(e.id));
        return {
          id: e.id, mode, sets: e.sets || 0,
          reps: mode === 'reps' ? (e.reps || 0) : 0,
          sec: mode === 'time' ? (e.sec || 0) : 0,
          min: mode === 'cardio' ? (e.min || 0) : 0,
          speed: mode === 'cardio' ? (e.speed || 0) : 0,
          weight: mode === 'cardio' ? 0 : (e.weight || 0),
          prog: e.prog || '', inc: e.inc || 0, repsMin: e.repsMin || 0, repsMax: e.repsMax || 0,
          // The total a sum-of-reps rule aims at (N9): changing it changes what counts as a success.
          sumReps: e.sumReps > 0 ? e.sumReps : 0,
          // Resolved rather than copied: the fingerprint has to change when a plan starts
          // disagreeing with the catalogue, and `bodyweight: undefined` and an exercise the
          // dataset already calls bodyweight are the same plan and must hash the same.
          bodyweight: isBw(e, exOf(e.id)), side: isPerSide(e),
          sg: e.sg || '',
          // Only when set, so a plan without blocks fingerprints exactly as it did before them.
          ...(blockOf(e) ? { block: blockOf(e) } : {})
        };
      })
    })),
    // A weekday holds a routine-id list. `[].concat` folds a legacy bare string and a
    // one-element list to the same shape (so their fingerprint is identical); `?.length` keeps
    // a stray `[]` out; insertion order is preserved and never sorted (it is the merge order).
    week: Object.fromEntries([1, 2, 3, 4, 5, 6, 0].filter(d => S.week?.[d]?.length).map(d => [d, [].concat(S.week[d])]))
  };
}

// `now` dates a running programme's week (the payload's clock: the device's day when the request
// carried one, so the Coach is told the week the app shows).
export function cleanPlan(S, now) {
  // Names are typed by the person, so they are cut like the profile's text. The icon is held to
  // what the validator lets a plan carry (an icon key or a legacy emoji, api/domain/glyphs.js): it is
  // the client's state, and free text in it would ride into every prompt.
  const routines = list(S.routines).filter(r => r && typeof r === 'object').map(r => ({
    id: ident(r.id), name: r.name == null ? r.name : text(String(r.name), NAME_MAX),
    emoji: r.emoji == null ? r.emoji : glyphStr(String(r.emoji)),
    ...(policy(r.prog) ? { prog: r.prog } : {}),
    ex: list(r.ex).filter(e => e && typeof e === 'object').map(cleanEx)
  }));
  // A weekday holds routine ids, so each entry is bounded like one.
  const week = {};
  [1, 2, 3, 4, 5, 6, 0].forEach(d => { if (S.week?.[d]?.length) week[d] = [].concat(S.week[d]).map(ident); });
  const programmes = programmesOut(S, now);
  return { routines, week, ...(programmes.length ? { programmes } : {}) };
}

// The catalogue lives in library.js; re-exported so older imports keep resolving.
export { LIBRARY, MAX_LIBRARY, libraryHas, libraryName, librarySlice, isStretch };

/* ---------- effort scale (mirrors history.js effortOf) ---------- */
const effortOf = S => {
  const e = S && S.effort;
  return e === 'none' || e === 'rir' || e === 'rpe' ? e : (S && S.showRir ? 'rir' : 'none');
};

/* ---------- window + aggregates ---------- */
const iso = d => d.toISOString().slice(0, 10);

/* The person's own day. The app counts a programme's weeks, this month's challenges and the food
 * diary's days by the device's local date (frontend lib/programmes.js programmeStatus), so each
 * Coach request carries that date (`date`, YYYY-MM-DD) and the payload is dated by it. It is the
 * client's word, so it is used only when it is a real calendar date within DEVICE_DATE_DAYS of
 * the server's own UTC date: every timezone is within a day of UTC, and a day more allows for a
 * clock a little off near midnight. Anything else, or nothing (an older app, a scheduled review
 * with no app behind it), is null and the server's date stands. */
export const DEVICE_DATE_DAYS = 2;
export function deviceDate(v, clock = Date.now()) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const t = Date.parse(v + 'T12:00:00Z');
  if (!Number.isFinite(t) || iso(new Date(t)) !== v) return null;
  const server = Date.parse(iso(new Date(clock)) + 'T12:00:00Z');
  return Math.abs(t - server) <= DEVICE_DATE_DAYS * 86400000 ? v : null;
}

// `since` is the last review's time: epoch ms (how lib/coach.js stores it) or an ISO string.
export function sinceDay(at) {
  if (at == null || at === '') return null;
  const t = typeof at === 'number' || /^\d+$/.test(String(at)) ? Number(at) : Date.parse(at);
  return Number.isFinite(t) ? iso(new Date(t)) : null;
}

export function reviewWindow(S, since, now = Date.now()) {
  const all = (S.workouts || []).filter(w => w && w.d);
  const cutoffDate = new Date(now); cutoffDate.setDate(cutoffDate.getDate() - MAX_WEEKS * 7);
  const cutoff = iso(cutoffDate);
  const recent = all.filter(w => w.d >= cutoff);
  const day = sinceDay(since);
  if (!day || day <= cutoff) return recent.slice(-MAX_SESSIONS);
  const fresh = recent.filter(w => w.d >= day);
  return (fresh.length >= MIN_REVIEW_SESSIONS ? fresh : recent.slice(-MIN_REVIEW_SESSIONS)).slice(-MAX_SESSIONS);
}

function aggregates(S, workouts) {
  // Per-exercise stall/deload picture, computed over the same sessions the engine would see.
  const byEx = new Map();
  const planCfg = new Map();
  (S.routines || []).forEach(r => (r.ex || []).forEach(e => planCfg.set(e.id, e)));
  (S.workouts || []).forEach(w => (w.entries || []).forEach(en => {
    if (!en.sets?.some(s => s.done) || isRecoveryBlockEntry(en)) return;
    if (!byEx.has(en.id)) byEx.set(en.id, []);
    byEx.get(en.id).push(readSession(en, planCfg.get(en.id)));
  }));
  const exercises = [];
  for (const [id, sessions] of byEx) {
    const stalls = stallCount(sessions);
    if (stalls > 0 || sessions.length >= 3) {
      exercises.push({ id: ident(id), name: libraryName(id), sessions: sessions.length, stalls, lastOk: !!sessions[sessions.length - 1]?.ok });
    }
  }

  // Adherence: what the week asked for against what actually happened.
  const trained = new Set(workouts.map(w => w.d));
  // A combined day already counts as 1 — this counts days scheduled, not routines.
  const plannedDays = Object.keys(S.week || {}).filter(k => S.week[k]?.length).length;
  const reschedules = Object.entries(S.dayPlan || {}).filter(([d]) => workouts.some(w => w.d === d) || d >= (workouts[0]?.d || '')).length;

  // Muscle coverage in the window, by body part — the "not trained" gap the Stats screen shows.
  const hit = {};
  workouts.forEach(w => (w.entries || []).forEach(en => {
    if (isRecoveryBlockEntry(en)) return;
    const work = (en.sets || []).filter(s => s.done && !isWarmupSet(s));
    if (!work.length) return;
    const bp = LIB_BY_ID.get(en.id)?.bp;
    if (bp) hit[bp] = (hit[bp] || 0) + work.length;
  }));

  const durations = workouts.map(w => (w.end && w.start ? Math.round((w.end - w.start) / 60000) : null)).filter(Boolean);
  return {
    exercises,
    adherence: { plannedPerWeek: plannedDays, sessionsInWindow: workouts.length, distinctDays: trained.size, dayOverrides: reschedules },
    setsByBodyPart: hit,
    sessionMinutes: durations.length
      ? { median: durations.slice().sort((a, b) => a - b)[Math.floor(durations.length / 2)], min: Math.min(...durations), max: Math.max(...durations) }
      : null
  };
}

/** Every exercise id the plan names or the given workouts logged — the ones a proposal has to
 *  be able to refer to, so they ride in the library slice whatever the cap or the filter. */
// What a person said they want more of: the note or refine text and the profile's free fields.
export const REVIEW_FRESH = 24;
const focusTexts = (profile, said) => [said, profile?.goal, profile?.likes, profile?.notes].filter(x => typeof x === 'string' && x);

function trainedIds(S, workouts) {
  const ids = new Set();
  (S.routines || []).forEach(r => (r.ex || []).forEach(e => ids.add(e.id)));
  (workouts || []).forEach(w => (w.entries || []).forEach(en => ids.add(en.id)));
  return [...ids];
}

// Only the most recent sessions carry full set-by-set detail; everything older in the window
// arrives as one line per exercise. The old payload sent every set of up to 60 sessions —
// 10k+ tokens a small local model cannot hold and a metered API should not be billed for —
// while stalls and trends already live in `aggregates`, computed over the full window.
export const FULL_DETAIL_SESSIONS = 3;
// The sessions a question in the chat sees: enough for "last week", not a review's whole window.
export const ASK_SESSIONS = 8;
// The library slice a chat question gets, for actions that name exercises (coach-146).
export const ASK_LIBRARY = 90;

// A set taken to failure (the app's "F", `failure: true`) is RIR 0 when nothing was rated.
const fmtSet = s => {
  const eff = s.rir != null ? '@RIR' + s.rir : s.rpe != null ? '@RPE' + s.rpe : s.failure === true && !isWarmupSet(s) ? '@failure' : '';
  if (s.sec != null) return s.sec + 's' + eff;
  if (s.min != null) return s.min + 'min' + (s.speed != null ? '/' + s.speed : '') + eff;
  return (s.w != null ? s.w + 'x' : '') + (s.r != null ? s.r : '?') + eff;
};

/** One logged set, its numbers only. */
function cleanSet(s) {
  const o = { done: !!s.done };
  if (isWarmupSet(s)) o.warmup = true;
  else if (s.failure === true) o.failure = true;
  for (const k of ['w', 'r', 'sec', 'min', 'speed', 'rir', 'rpe']) if (num(s[k]) !== undefined) o[k] = s[k];
  return o;
}
const entriesOf = w => list(w.entries).filter(en => en && typeof en === 'object');
const setsOf = en => list(en.sets).filter(s => s && typeof s === 'object');
const targetOf = en => (en.target && typeof en.target === 'object'
  ? { sets: num(en.target.sets), reps: num(en.target.reps), sec: num(en.target.sec), weight: num(en.target.weight) }
  : null);

/** One older workout as a summary: what was done, the top set, whether targets were hit. */
function compactWorkout(w, S) {
  return {
    d: day(w.d),
    name: word(w.name, NAME_MAX),
    minutes: w.end && w.start ? Math.round((w.end - w.start) / 60000) : null,
    prs: prCount(S, w),
    compact: true,
    entries: entriesOf(w).map(en => {
      const sets = setsOf(en).filter(s => !isWarmupSet(s)).map(cleanSet);
      const done = sets.filter(s => s.done);
      let top = null;
      done.forEach(s => {
        if (!top || (s.w || 0) * (s.r || 0) + (s.sec || 0) > (top.w || 0) * (top.r || 0) + (top.sec || 0)) top = s;
      });
      const target = targetOf(en);
      return {
        id: ident(en.id),
        name: libraryName(en.id),
        done: done.length + '/' + sets.length,
        // Done in a mobility or cool-down block (N19): prep and recovery, not a training result.
        ...(isRecoveryBlockEntry(en) ? { block: blockOf(en) || blockOf(en.target) } : {}),
        ...(target ? { target: fmtSet({ w: target.weight, r: target.reps, sec: target.sec }) } : {}),
        ...(top ? { top: fmtSet(top) } : {})
      };
    })
  };
}

/** One workout, reduced to what a coach reads. */
function cleanWorkout(w, S) {
  return {
    d: day(w.d),
    name: word(w.name, NAME_MAX),
    minutes: w.end && w.start ? Math.round((w.end - w.start) / 60000) : null,
    ...(w.rating ? { rating: typeof w.rating === 'number' ? w.rating : text(String(w.rating), 20) } : {}),
    ...(w.note ? { note: String(w.note).slice(0, NOTE_MAX) } : {}),
    prs: prCount(S, w),
    entries: entriesOf(w).map(en => ({
      id: ident(en.id),
      name: libraryName(en.id),
      ...(isRecoveryBlockEntry(en) ? { block: blockOf(en) || blockOf(en.target) } : {}),
      target: targetOf(en),
      // A set's own note rides along like the workout's note above (the app's set menu → Note).
      sets: setsOf(en).slice(0, MAX_SETS_PER_ENTRY).map(s => {
        const o = cleanSet(s);
        if (typeof s.note === 'string' && s.note.trim()) o.note = s.note.trim().slice(0, SET_NOTE_MAX);
        return o;
      })
    }))
  };
}
const SET_NOTE_MAX = 140;

// The most sets of one exercise a payload carries — far past any real session, and a bound on a
// running session the client sends along with a question (`today`).
const MAX_SETS_PER_ENTRY = 30;
const MAX_ENTRIES_TODAY = 40;

/** The session running on the phone as the question is asked, bounded like a logged one. */
function cleanToday(a, S) {
  if (!a || typeof a !== 'object' || !Array.isArray(a.entries)) return null;
  const w = { ...a, entries: a.entries.filter(en => en && typeof en === 'object').slice(0, MAX_ENTRIES_TODAY), end: null };
  const out = cleanWorkout(w, S);
  out.minutes = num(a.minutes) ?? null;
  return out;
}

/** The body-weight series between two days, each weigh-in a date and a number. */
function weighIns(S, from, to) {
  // `w` is the day's one value as Settings → Daily weigh-in value picks it (frontend lib/weigh-ins.js);
  // a day with several weigh-ins says how many, so a 1 kg jump between two days reads as what it is.
  return list(S.bodyweight)
    .map(b => ({ d: day(b?.d), w: num(b?.w), ...(Array.isArray(b?.ins) && b.ins.length > 1 ? { n: Math.min(b.ins.length, 99) } : {}) }))
    .filter(b => b.d && b.w !== undefined && (!from || b.d >= from) && (!to || b.d <= to));
}

// Which weigh-in stands for a day (Settings → Daily weigh-in value), said only when it is not the
// default first one of the morning, so a profile that never chose sends what it always sent.
const dailyOf = S => (S?.bwDaily === 'avg' || S?.bwDaily === 'last' ? { daily: S.bwDaily } : {});

/* The room's medians are computed on this server, but from other people's synced workouts —
   state their own clients wrote. cohort.js keeps only catalogue exercises; this copy bounds
   every field again, so what reaches one person's prompt never depends on that filter alone. */
function cleanCohort(c) {
  if (!c || typeof c !== 'object') return null;
  const spw = c.sessionsPerWeek && typeof c.sessionsPerWeek === 'object' ? c.sessionsPerWeek : {};
  return {
    unit: word(c.unit, 8),
    people: num(c.people) ?? null,
    sessionsPerWeek: { median: num(spw.median) ?? null, you: num(spw.you) ?? null },
    exercises: list(c.exercises).filter(x => x && typeof x === 'object').map(x => ({
      id: ident(x.id), name: word(x.name, NAME_MAX), median: num(x.median) ?? null, you: num(x.you) ?? null
    }))
  };
}

/* ---------- one workout, for a debrief ---------- */
export function findWorkout(S, workoutId) {
  const all = (S.workouts || []).filter(w => w && w.d);
  return (workoutId && all.find(w => w.id === workoutId)) || all[all.length - 1] || null;
}
/** The little a debrief's card needs to name the session: id, date, name and four numbers. */
export function workoutMeta(S, workoutId) {
  const w = findWorkout(S, workoutId);
  if (!w) return null;
  let vol = 0;
  let sets = 0;
  (w.entries || []).filter(en => !isRecoveryBlockEntry(en)).forEach(en => (en.sets || []).forEach(s => {
    if (!s.done || isWarmupSet(s)) return;
    sets++;
    vol += (s.w || 0) * (s.r || 0);
  }));
  return {
    id: w.id || null, d: w.d, name: w.name || null,
    minutes: w.end && w.start ? Math.round((w.end - w.start) / 60000) : null,
    vol: Number.isFinite(w.vol) ? Math.round(w.vol) : Math.round(vol),
    sets, prs: prCount(S, w)
  };
}

/**
 * Build a job payload.
 *
 * @param {object} S      the profile's synced state
 * @param {object} opts   { handle, kind, intake?, note?, refine?, previous?, workoutId?, cohort?, lang? }
 *
 * `handle` is the opaque per-profile pseudonym the payload carries instead of a uid. It is
 * supplied rather than derived because the two runtimes mint it differently: the server keys
 * an HMAC on its instance secret (api/coach/handle.js), the phone draws a random one once and
 * keeps it. Either way it is 16 characters and never the uid.
 */
export const TASKS = ['create', 'review', 'debrief', 'ask', 'adapt'];
// Why someone asks the Coach about an exercise in the middle of a workout (the `adapt` job).
export const ADAPT_REASONS = ['pain', 'busy', 'short', 'great', 'tired', 'other'];
export const ADAPT_RECENT = 3;

export function build(S, opts = {}) {
  if (typeof opts.handle !== 'string' || !opts.handle) throw new Error('payload.build: opts.handle is required');
  const coach = S.coach || {};
  const profile = opts.intake || coach.profile || null;
  // The one clock the payload reads, so a test can pin it. Its day is the person's own when the
  // request carried a believable one (deviceDate): the programme week, this month and the diary's
  // days then match what the app shows. Every reader of `now` below counts whole days, so noon
  // UTC of that day stands for it.
  const clock = Number.isFinite(opts.now) ? opts.now : Date.now();
  const date = deviceDate(opts.date, clock);
  const now = date ? Date.parse(date + 'T12:00:00Z') : clock;
  const p = {
    coach_contract: CONTRACT,
    task: TASKS.includes(opts.kind) ? opts.kind : 'create',
    meta: {
      profile: opts.handle,
      // Both are short codes in any real state; cut anyway, since the state is the client's.
      // `opts.lang` is the language the app is showing when it asked: a profile that never
      // picked one has it worked out per device and never stored (#303).
      lang: langTag(opts.lang) || word(S.lang, 16) || 'en',
      unit: word(S.unit, 8) || 'kg',
      effortScale: effortOf(S),
      // Settings → Workout → Automatic warm-ups, what a slot without a choice of its own follows.
      warmups: S.warmupAuto === 'compounds' || S.warmupAuto === 'all' ? S.warmupAuto : 'off',
      today: iso(new Date(now)),
      // The provider can search the web for this answer (a chat question with research on).
      ...(opts.web === true && opts.kind === 'ask' ? { web: true } : {})
    },
    coachProfile: profile && typeof profile === 'object' ? cleanProfile(profile) : null,
    plan: cleanPlan(S, now)
  };
  // The newer picture (core/context.js): weekly sets and recovery per muscle, the active gym's
  // loading, this month's challenges. Each only when there is something in it; a debrief reads
  // one session and gets none of it.
  if (opts.kind !== 'debrief') {
    const muscles = muscleLoad(S, now);
    if (muscles.length && opts.kind !== 'create') p.muscles = muscles;
    const gym = gymOf(S);
    if (gym) p.gym = gym;
    const challenges = opts.kind === 'review' || opts.kind === 'ask' ? challengesOf(S, now) : null;
    if (challenges) p.challenges = challenges;
  }
  // The switchable categories (core/categories.js OPTIONAL_CATEGORIES): strength trends, body
  // measurements and, only when switched on, health. A review and a question read them; the loop
  // order goes along with the plan.
  if (opts.kind === 'review' || opts.kind === 'ask') {
    const share = shareOf(S);
    if (share.records) { const r = recordsOf(S, now); if (r.length) p.records = r; }
    if (share.measurements) { const m = measurementsOf(S, now); if (m.length) p.measurements = m; }
    if (share.health) { const h = healthOf(S, now, opts.vitals); if (h) p.health = h; }
    if (share.nutrition) { const n = nutritionOf(S, now); if (n) p.nutrition = n; }
    const rot = rotationOf(S);
    if (rot) p.rotation = rot;
  }
  // Someone who set up a home gym under Settings → Equipment and left the Coach's own equipment
  // question empty was handed the whole catalogue, leverage machines and all. The profile they
  // are filtering the app with is the better answer than "everything".
  if (p.coachProfile && !p.coachProfile.equipment.length) {
    p.coachProfile.equipment = cleanProfile({ equipment: activeEquipment(S) }).equipment;
  }
  // Owning no dumbbells (the app's switch) wins over an equipment answer that lists them: they go
  // from what the model is told it has, and the validator turns a dumbbell lift away (noDumbbells).
  // The gym's machine list (#923) narrows the machine exercises the same way, in the library slice
  // and in the validator: a leg extension the gym does not have is not proposed.
  const machines = gymMachines(S);
  if (machines) p.machines = machines;
  // The bench, the bar and the dip bars the profile has (or lacks), held the same way: the
  // Coach's own equipment answer has no word for them.
  const accessories = gymAccessories(S);
  if (accessories) p.accessories = accessories;
  if (ownsNoDumbbells(S)) {
    p.noDumbbells = true;
    if (p.coachProfile) p.coachProfile.equipment = p.coachProfile.equipment.filter(e => e.toLowerCase() !== 'dumbbell');
  }

  // What the user already turned down, so the Coach does not re-propose it without new
  // evidence (FR-26). Summaries only — the log's full before/after stays on the device.
  // A change to one workout in progress (`adapt`) turned down is about that day, not the plan.
  const declined = (coach.log || []).filter(e => e && e.kind !== 'adapt')
    // `why` was the Coach's own sentence, but it comes back from the synced state, which the
    // client writes; it is cut at the length the intake allows a note.
    .flatMap(e => (e.decisions || []).filter(d => d.status === 'rejected').map(d => ({ type: word(d.type, PROFILE_WORD_MAX), why: text(d.why, PROFILE_TEXT_MAX.notes) })))
    .slice(-15);
  if (declined.length) p.previouslyDeclined = declined;

  if (opts.kind === 'debrief') {
    // One session, read closely: the workout itself, the last few times the same routine was
    // trained, and the stall picture for the exercises in it. No library — a debrief changes
    // nothing and names nothing new.
    const w = findWorkout(S, opts.workoutId);
    if (w) {
      const all = (S.workouts || []).filter(x => x && x.d);
      const idx = all.indexOf(w);
      const previous = all.slice(0, idx).filter(x => x.name && x.name === w.name).slice(-3);
      p.session = { id: ident(w.id) || null, ...cleanWorkout(w, S) };
      p.previous = previous.map(x => cleanWorkout(x, S));
      const inSession = new Set(entriesOf(w).map(en => ident(en.id)));
      const agg = aggregates(S, [w]);
      p.aggregates = { ...agg, exercises: agg.exercises.filter(e => inSession.has(e.id)) };
      // The four weeks before the session. A session whose date does not parse has no "before",
      // and used to throw here instead.
      const on = day(w.d);
      const since = new Date(on + 'T12:00:00');
      since.setDate(since.getDate() - 28);
      const dated = !!on && Number.isFinite(since.getTime());
      p.bodyweight = { goal: num(S.targetW) ?? null, ...dailyOf(S), series: dated ? weighIns(S, iso(since), on) : [] };
    } else {
      p.session = null;
      p.previous = [];
    }
    if (opts.cohort) p.cohort = cleanCohort(opts.cohort);
  } else if (opts.kind === 'ask') {
    // A question in the chat: the recent sessions (the newest in full), the stalls, and the
    // session running now when the phone sent it.
    p.question = String(opts.note || '').slice(0, MAX_NOTE_CHARS);
    // The switch itself, not only the data it opens: a meal action is allowed when the diary
    // is shared, even on a day the diary holds nothing yet. The validator and the prompt
    // (core/validate-output.js validateMeal, core/prompt.js) read this one flag. The diary is also the
    // Nutrition module's, which is opt-in (frontend lib/modules.js isOn: off unless switched
    // on), and the app's meal card writes nothing while it is off (components/CoachActions.jsx):
    // a meal the app would refuse is not offered.
    if (shareOf(S).nutrition && S?.modules?.nutrition === true) p.nutritionConsent = true;
    const workouts = (S.workouts || []).filter(w => w && w.d).slice(-ASK_SESSIONS);
    const detailFrom = Math.max(0, workouts.length - FULL_DETAIL_SESSIONS);
    p.window = {
      from: day(workouts[0]?.d),
      to: day(workouts[workouts.length - 1]?.d),
      workouts: workouts.map((w, i) => (i >= detailFrom ? cleanWorkout(w, S) : compactWorkout(w, S)))
    };
    p.aggregates = aggregates(S, workouts);
    const today = cleanToday(opts.today, S);
    if (today) p.today = today;
    // Four weeks of weigh-ins, typed in or synced from Apple Health / Health Connect (they land in
    // the same S.bodyweight). Without them "what do I weigh?" got "I don't know your weight" while
    // Home showed it (Discord, becory, a smart scale through Apple Health).
    const since = new Date(now);
    since.setDate(since.getDate() - 28);
    p.bodyweight = { goal: num(S.targetW) ?? null, ...dailyOf(S), series: weighIns(S, iso(since), null) };
    // What the Coach may do from the chat (core/ask-actions.js) names exercises by id, so the
    // question gets a library slice, leaning to what the question names. "Only bodyweight" narrows
    // it to exercises that need nothing.
    const eq = asksForBodyweight(opts.note) ? ['body weight'] : p.coachProfile?.equipment;
    const keep = trainedIds(S, workouts);
    const strict = asksForBodyweightOnly(p.question);
    p.library = librarySlice(S, eq, { keep, max: ASK_LIBRARY, focus: focusTexts(p.coachProfile, opts.note), equipmentFree: strict });
    // Routines from the library (api/domain/routine-library.js) the app found for this question.
    const hits = cleanHits(opts.routines).filter(h => !strict || (!h.equipment.length && h.sessions.every(s => s.ex.every(needsNoEquipment))));
    if (hits.length) p.routineLibrary = hits;
  } else if (opts.kind === 'adapt') {
    // An exercise in the workout running now, and why it needs a rethink: pain, a busy rack, a
    // short day, feeling great. The session as it stands (each entry with its index, so a change
    // can name exactly which one), the last few sessions for the usual loads, and candidates
    // like the exercise asked about (same muscle first) to swap to. The server never holds the
    // running session; the phone sends it, bounded here like a logged one.
    const today = cleanToday(opts.today, S);
    if (today) today.entries = today.entries.map((en, i) => ({ i, ...en }));
    p.today = today;
    const at = Number.isInteger(opts.focus?.entry) ? opts.focus.entry : -1;
    const entry = today && at >= 0 ? today.entries[at] : null;
    p.focus = entry ? {
      entry: at, exId: entry.id, name: entry.name,
      reason: ADAPT_REASONS.includes(opts.focus.reason) ? opts.focus.reason : 'other'
    } : null;
    if (opts.note) p.userNote = String(opts.note).slice(0, MAX_NOTE_CHARS);
    const recent = (S.workouts || []).filter(w => w && w.d).slice(-ADAPT_RECENT);
    p.window = { workouts: recent.map(w => compactWorkout(w, S)) };
    p.library = swapSlice(S, p.coachProfile?.equipment?.length ? p.coachProfile.equipment : (p.gym?.equipment || []), entry?.id, {
      keep: (today?.entries || []).map(en => en.id), max: 36
    });
  } else if (opts.kind === 'review') {
    const workouts = reviewWindow(S, coach.lastReview?.at, now);
    const detailFrom = Math.max(0, workouts.length - FULL_DETAIL_SESSIONS);
    p.window = {
      from: day(workouts[0]?.d),
      to: day(workouts[workouts.length - 1]?.d),
      workouts: workouts.map((w, i) => (i >= detailFrom ? cleanWorkout(w, S) : compactWorkout(w, S)))
    };
    p.aggregates = aggregates(S, workouts);
    p.bodyweight = { goal: num(S.targetW) ?? null, ...dailyOf(S), series: weighIns(S, p.window.from, null) };
    if (opts.note) p.userNote = String(opts.note).slice(0, MAX_NOTE_CHARS);
    if (opts.cohort) p.cohort = cleanCohort(opts.cohort);
    // A review names mostly what is already trained; 60 candidates is plenty for a swap. But
    // REVIEW_FRESH of them are always new to the plan, and the body parts the note or the
    // profile names get the bigger share (#829: "more core" offered four ab exercises).
    p.library = librarySlice(S, p.coachProfile?.equipment, { keep: trainedIds(S, workouts), max: 60, fresh: REVIEW_FRESH, focus: focusTexts(p.coachProfile, opts.note) });
  } else {
    // A fresh plan starts from the plan generator's draft (create.md, "The draft"): not a revision
    // of a proposal, and not a body-weight-only ask, which the draft's kit would break. Its
    // exercises are pinned in the library slice, so the Coach may keep them and the validator
    // reads them as offered. Design: docs/superpowers/specs/2026-12-08-plan-generator-coach-design.md.
    const bodyweightOnly = asksForBodyweightOnly(opts.refine);
    const draft = p.coachProfile && !(opts.refine && opts.previous) && !bodyweightOnly ? draftForCoach(S, p.coachProfile) : null;
    if (draft) p.draft = draft;
    const draftIds = draft ? draft.plan.routines.flatMap(r => r.ex.map(e => e.id)) : [];
    p.library = librarySlice(S, p.coachProfile?.equipment, { keep: [...draftIds, ...trainedIds(S, S.workouts || [])], focus: focusTexts(p.coachProfile, opts.refine), equipmentFree: bodyweightOnly });
    // Creation for a returning user: what they have actually handled, so proposed baselines
    // start from evidence rather than optimism (B2/FR-20).
    const best = {};
    (S.workouts || []).forEach(w => (w.entries || []).forEach(en => !isRecoveryBlockEntry(en) && en.sets?.forEach(s => {
      if (s.done && s.w > 0 && !isWarmupSet(s) && !isMissedSet(s)) best[en.id] = Math.max(best[en.id] || 0, s.w);
    })));
    if (Object.keys(best).length) {
      p.history = {
        sessions: (S.workouts || []).length,
        since: day((S.workouts || [])[0]?.d),
        workingWeights: Object.entries(best).map(([id, w]) => ({ id: ident(id), name: libraryName(id), best: w }))
      };
    }
    if (opts.refine && opts.previous) {
      p.refine = { text: String(opts.refine).slice(0, MAX_NOTE_CHARS), previous: opts.previous };
    } else if (opts.refine) {
      // "Refine" with nothing to refine: the first plan failed, or was dismissed, and the
      // person typed what they want instead. That is a fresh plan with a note, not a
      // revision of a plan that does not exist — refine.md would be reading `previous: null`.
      p.userNote = String(opts.refine).slice(0, MAX_NOTE_CHARS);
    }
  }
  if (opts.kind !== 'debrief' && opts.kind !== 'adapt') {
    const said = conversation(coach, [opts.note, opts.refine]);
    if (said.length) p.conversation = said;
  }
  return p;
}

// The last few lines of the chat, so "shorter, like last time" has something to point at.
// The user's own lines (data, never instruction — common.md rule 3) and the Coach's earlier
// verdicts; never proposals, errors or the intake card, which travel in their own fields or
// are noise. Six bounded lines: a verdict often puts its suggested replacement after the
// training summary, so 240 characters lost what "swap it for what you suggested" referred to.
// Keep enough of that answer to resolve the reference, not a transcript to argue
// with. The message being sent right now rides in userNote/refine, so it is left out here.
export const CONVERSATION_LINES = 6;
export const CONVERSATION_CHARS = 1200;
function conversation(coach, current) {
  const now = new Set((current || []).filter(Boolean).map(x => String(x).trim()));
  return (coach.chat || [])
    .filter(m => m && typeof m.text === 'string' && m.text.trim()
      && ((m.role === 'user' && m.kind === 'text') || (m.role === 'coach' && (m.kind === 'nochange' || m.kind === 'text'))))
    .filter(m => !(m.role === 'user' && now.has(m.text.trim())))
    .slice(-CONVERSATION_LINES)
    .map(m => ({ who: m.role === 'user' ? 'user' : 'coach', text: m.text.trim().slice(0, CONVERSATION_CHARS) }));
}
