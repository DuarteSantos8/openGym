// Spoken cues (Settings → Timer alerts → Spoken cues, off by default): the timer says what it
// knows, so the phone can stay in the pocket.
//
//   an exercise      briefed before its first set (at the start, or at the rest before it): "Bench Press. Last
//                    time, 80 kilos for 8 reps. 2 warm-up sets, building up to 60 kilos. Then 3 sets of 8 reps
//                    at 80 kilos." A superset or circuit is briefed once, before its first round.
//   rest starts      the next set: "Set 3, 80 kilos, 8 reps" (with the exercise's name first when
//                    the next set is another exercise's, as in a superset or after the last set)
//   trainer mode     (level "every", not style own) a debrief first in each rest, after a beat: the set's reps, the
//                    tally and what is left, and on the last set what the rule does next time (voice-next.js);
//                    then the lines above, with no style line between sets. It says less when there is less to say: a
//                    briefing shrinks when nothing changed since last time, the debrief goes quiet or minimal, each rest
//                    and the whole workout have a word budget, and the finish reads one counter and a rotating closer
//   10 s to go       "10 seconds" (rests of 20 seconds or more, when nothing is still being said)
//   rest over        "Rest is over"
//   workout starts   the first set, after a greeting, today's place in the week's plan and at most
//                    one fact, a lift's rising estimate said again only when its number moves (not on
//                    the level "Records and the end", never in style `own`); counts such as
//                    "Workout number 100." and the streak are said at the finish
//   a milestone      "1,000 work sets." right after a set's news, once, when a set crosses a rung
//                    (not on the level "Records and the end"; the finish recap still says it)
//   workout ends     "Done in 52 minutes.", up to three facts, a closer (every level): the style's,
//                    or one for a record day or the week's last workout
//   timed holds      "3", "2", "1", "Go!" through the count-in of a hold that starts by itself,
//                    and "3", "2", "1" at the end of every hold
//
// All of it in the app's language, through lib/speech.js (the phone's voice, which turns music
// down for a moment and never pauses it; the browser's elsewhere). Only while a workout runs and
// the page is on screen: a locked phone keeps the end tone and the notification it always had.
// useUI calls these at the moments above; what to say is worked out here, from the state.
//
// Settings → Timer alerts → Voice (v1.4.5) adds a voice, a speed and a pitch (lib/speech.js), a
// style for the moments (lib/voice-styles.js: a line after the next set, at 10 s, at the end, on
// the last set and on a record) and clips of one's own per moment (lib/voice-clips.js), played
// instead of that moment's line. A clip and a spoken line never talk over each other: a line
// waits for a clip to finish, and a clip for the lines before it (by an estimate of how long
// they take to say, since a phone's voice only says when it took a line, not when it is done).
import { isWarmupRow, isSideSet, isFailureSet, modeForSet } from './workout-model.ts'
import { modeOf, supersetUnits, lastEntryFor, exNoteFor } from './history.ts'
import { fmtNum, isoOf } from './format.ts'
import { t, tn, tnf, exerciseNameFor, dateLocale, getLang } from './i18n-core.ts'
import { EXIDX } from './exercises.ts'
import { viewEntry, exUnitOf, shownWeight } from './ex-unit.js'
import { speak, hush, voiceOpts, speechRateNum } from './speech.js'
import { useCaption, caption } from './voice-caption.js'
import { isNatural } from './natural-voice.js'
import { spokenName, weightWords, speechMs, durationWords, factLine, startText, finishText, usedFacts, speakableNote } from './voice-lines.js'
import { factsFor } from './voice-facts.js'
import { rankFacts, noteSaid, oneCounter, pickCloser } from './voice-news.js'
import { prepareNative } from './rest-alert.js'
import { pickLine, linesFor, cueLevelOf, cueStyleOf, readNotesOn, shortSetsOn, stakesOn, trainerGoLine, NEWS, BRIEF, TRAINER, CLOSERS, FACT_LINES } from './voice-styles.js'
import { setOutcome } from './set-outcome.js'
import { sessionHistory } from './backfill.js'
import { opensNext, stakesFor } from './voice-next.js'
import { dayJobLine, finishStory } from './voice-plan.js'
import { coachVoiceOn, getCachedVoiceScript, pickCoachLine, refreshVoiceScripts } from './voice-coach-script.js'
import { plannedConfigOf } from './session-start.js'
import { recordBaseline, recordHint, recordHintsOn } from './set-records.js'
import { entryDbLoad } from './dumbbells.js'
import { formulaOf } from './onerm.js'
import { pickClip, voiceClipsOf } from './voice-clips.js'
import { MOBILE } from './mobile.js'

/** Whether cues are on for this profile, and a workout is running. */
export const cuesOn = S => S?.spokenCues === true && !!S?.active

// The number a set row goes by: work sets and warm-ups are counted apart, a per-side timed pair is one.
function setNumber(sets, i) {
  const warm = isWarmupRow(sets[i])
  const n = sets.slice(0, i + 1).filter(x => isWarmupRow(x) === warm).length
  return sets[i]?.side ? Math.ceil(n / 2) : n
}

const notDone = s => !!s && !(isSideSet(s) ? s.sides.L.done && s.sides.R.done : s.done)

/**
 * The set that comes after a rest started by entry `forIdx`: in a superset the next exercise of
 * the group that still has a set to do (round and round), else the same exercise, else the next
 * exercise down the list with one. `{ idx, i }` or null when the workout is done.
 */
export function nextSetAfter(active, forIdx) {
  const entries = active?.entries || []
  if (!entries.length) return null
  const firstOpen = idx => { const i = (entries[idx]?.sets || []).findIndex(notDone); return i >= 0 ? { idx, i } : null }
  const at = Number.isInteger(forIdx) && forIdx >= 0 && forIdx < entries.length ? forIdx : (active.cur || 0)
  const unit = supersetUnits(entries).find(u => u.includes(at)) || [at]
  if (unit.length > 1) {
    const k = unit.indexOf(at)
    for (let j = 1; j <= unit.length; j++) { const hit = firstOpen(unit[(k + j) % unit.length]); if (hit) return hit }
  } else {
    const hit = firstOpen(at)
    if (hit) return hit
  }
  for (let j = 1; j < entries.length; j++) { const hit = firstOpen((at + j) % entries.length); if (hit) return hit }
  return null
}

// What a row says: its weight ('' for none) and its amount (reps, per side, seconds or minutes),
// in the words of the set line, the briefing and everything else that speaks a set.
function rowWords(row, entry, mode, unit) {
  const w = mode !== 'cardio' && Number(row.w) > 0 ? weightWords(Number(row.w), unit) : ''
  let amt = ''
  if (mode === 'cardio') {
    const min = Number(row.min) || 0
    if (min > 0) amt = tnf('{0} minute', '{0} minutes', min, fmtNum(min))
  } else if (mode === 'time') {
    const sec = Number(row.sec ?? entry.target?.sec) || 0
    if (sec > 0) amt = row.side ? tn('{0} second per side', '{0} seconds per side', sec) : tn('{0} second', '{0} seconds', sec)
  } else if (mode === 'distance') {
    const m = Math.round(Number(row.m ?? entry.target?.m) || 0)
    if (m > 0) amt = tn('{0} metre', '{0} metres', m)
  } else if (isSideSet(row)) {
    const r = Number(row.sides.L.r) || 0
    if (r > 0) amt = tn('{0} rep per side', '{0} reps per side', r)
  } else {
    const r = Number(row.r) || 0
    if (r > 0) amt = tn('{0} rep', '{0} reps', r)
  }
  return { w, amt }
}
const modeOfEntry = entry => modeOf({ ...(entry.target || {}), id: entry.id })

/**
 * What to say for set `i` of `entry` ("Set 3, 80 kilos, 8 reps"). `name` (the exercise's) goes
 * first when given. Weights are read in the unit the exercise is shown in.
 */
export function setCueText(S, entry, i, { name = null } = {}) {
  const view = viewEntry(S, entry) || entry
  const s = view?.sets?.[i]
  if (!s) return ''
  const { w, amt } = rowWords(s, entry, modeOfEntry(entry), exUnitOf(S, entry.id))
  const line = [isWarmupRow(s) ? t('Warm-up') : t('Set {0}', setNumber(view.sets, i)), w, amt].filter(Boolean).join(', ')
  return name ? `${name}. ${line}` : line
}

/** The line said when a rest starts after a set of entry `forIdx`, or '' when nothing is left. */
export function restStartText(S, forIdx) {
  const next = nextSetAfter(S?.active, forIdx)
  if (!next) return ''
  const entry = S.active.entries[next.idx]
  const other = next.idx !== forIdx
  const name = other ? nameOf(entry) || null : null
  return setCueText(S, entry, next.i, { name })
}

/** Whether the next set (`next`, from nextSetAfter) is the last work set of its exercise. */
export function isLastSet(active, next) {
  const sets = active?.entries?.[next?.idx]?.sets || []
  const s = sets[next?.i]
  if (!s || isWarmupRow(s)) return false
  // The other half of a per-side pair is the same set.
  return !sets.some((x, j) => j !== next.i && notDone(x) && !isWarmupRow(x))
}

/* ------------------------------ the moments useUI calls ------------------------------ */

let readStore = null
let writeStore = null
/** useUI hands over how to read the profile and how to change it (it owns no copy of it). */
export function bindCueState(get, update) { readStore = get; writeStore = update }

const live = () => {
  const S = readStore?.()
  return cuesOn(S) && !(typeof document !== 'undefined' && document.hidden) ? S : null
}

export { speechMs }
const GAP = 150
// The voice is heard whatever the end-of-rest sound and the ring/silent switch say (TestFlight
// 11-08: "the voice can only be heard if I have the notification sound activated"). Spoken cues
// are their own opt-in, so a lifter who switched them on wants to hear them, the iPhone on silent
// included. On the iPhone that is the .playback session with mixWithOthers and duckOthers
// (CueAudioLedger): music still only turns down for a line, it never stops.
export const VOICE_ON_SILENT = true
let freeAt = 0      // when everything handed over so far should be done
let clipUntil = 0   // until when a clip is playing: a line waits for it

// `plain` keeps a line off the voice pill (the hold count). The pill shows first and learns after:
// a line the phone could not say, or was muted for, shows again as silent (if still the caption).
const voice = (S, text, { plain, ...opts } = {}) => {
  const speed = speechRateNum(S)
  if (!plain) caption.show(text, { speed })
  Promise.resolve(speak(text, { ...voiceOpts(S), onSilent: VOICE_ON_SILENT, ...opts })).then(r => {
    if (!plain && (r === false || r === 'muted') && useCaption.getState().text === text) caption.show(text, { silent: true, speed })
  }).catch(() => {})
}
const sayNow = (S, text, opts = {}) => {
  voice(S, text, opts)
  freeAt = Math.max(freeAt, Date.now()) + speechMs(text, voiceOpts(S).rate)
}
// Lines and clips waiting for their turn; the go line cuts them (a trainer's "When you're ready." is the last word of a rest).
const waiting = new Set()
const later = (fn, ms) => { const id = setTimeout(() => { waiting.delete(id); fn() }, ms); waiting.add(id) }
const cutWaiting = () => { waiting.forEach(clearTimeout); waiting.clear() }
const say = (S, text, opts = {}) => {
  if (!text) return
  if (S.active?.voiceMuted === true) { if (!opts.plain) caption.show(text, { muted: true }); return }
  if (trainerOn(S)) tsaid.words += wordsIn(text) // R97: what trainer mode has said so far this workout
  if (opts.queue === false) { clipUntil = 0; freeAt = Date.now(); sayNow(S, text, opts); return }
  const wait = clipUntil - Date.now()
  if (wait > 0) {
    freeAt = Math.max(freeAt, clipUntil) + speechMs(text, voiceOpts(S).rate)
    later(() => voice(readStore?.() || S, text, opts), wait)
    return
  }
  sayNow(S, text, opts)
}

// How a clip is played: the phone's own player in the apps (music ducks for it, as for the end
// tone), Web Audio elsewhere or when that fails. Resolves false when the file is not here.
let clipPlayer = async clip => {
  const { mediaStore } = await import('./media-store.js')
  if (!(await mediaStore.has(clip.m.hash))) return false
  const tone = 'u:' + clip.m.hash
  if (MOBILE) {
    const { toneNative } = await import('./rest-alert.js')
    if (await toneNative(tone, { onSilent: VOICE_ON_SILENT })) return true
  }
  const { playUserTone, unlock } = await import('./sound.js')
  unlock(true)
  return playUserTone(true, tone)
}
/** Test seam: how a clip is played. */
export function _setClipPlayer(fn) { clipPlayer = fn }
export function _resetCueQueue() { cutWaiting(); freeAt = 0; clipUntil = 0; owner = at = undefined; clearMarkers() }

// A clip after whatever was said before it; `fallback`, the moment's line, if it cannot play.
function playClip(S, clip, fallback) {
  const now = Date.now()
  const start = Math.max(now, freeAt, clipUntil)
  const dur = Math.max(300, Math.round((Number(clip.m.dur) || 2) * 1000))
  clipUntil = freeAt = start + dur + GAP
  const go = () => {
    // Muted (or the workout gone) while the clip waited its turn: it stays quiet, and so does its line.
    const active = readStore?.()?.active
    if (!active || active.voiceMuted === true) { clipUntil = 0; return }
    Promise.resolve().then(() => clipPlayer(clip)).then(ok => {
      if (ok) return
      clipUntil = 0
      if (fallback) say(S, fallback)
    }, () => { clipUntil = 0; if (fallback) say(S, fallback) })
  }
  if (start > now) later(go, start - now); else go()
}

/** A moment: a clip of one's own when it has one, else a line of the style ('' says nothing). */
function moment(S, name) {
  const clip = S.active?.voiceMuted === true ? null : pickClip(S, name)
  if (clip) { playClip(S, clip, pickLine(S, name)); return }
  say(S, pickLine(S, name))
}
const hasSomething = (S, name) => voiceClipsOf(S, name).length > 0 || linesFor(S, name).length > 0

const nameOf = entry => { const ex = EXIDX[entry?.id]; return spokenName((ex ? exerciseNameFor(ex) : (entry?.n || '')) || '') }
const repsWords = (r, side) => (side ? tn('{0} rep per side', '{0} reps per side', r) : tn('{0} rep', '{0} reps', r))

// The set a record trophy was just shown for (cheerRecord runs before the rest starts), so that
// set's rest says no outcome line: the record was its news. Cleared by the next rest, and by a
// new or finished workout, so a record with no rest after it (the last set, rest off) cannot
// leak onto a set of the same position later.
let recordFor = null
// The set whose news was said, so a rest restarted for it (+15 s, the wheel, a watch) does not
// say it again. The tick time tells a set ticked again from the same one.
let newsFor = null
const setKey = (S, idx, i) => `${idx}:${i}:${S.active.entries[idx]?.sets?.[i]?.at ?? ''}`

// What the voice said at the last workouts' start and finish, so the news changes (voice-news.js).
// Kept in the browser's storage, never in S: it is per device and not worth syncing.
const SAID_KEY = 'og_voice_said'
let saidGet = () => localStorage.getItem(SAID_KEY)
let saidSet = v => localStorage.setItem(SAID_KEY, v)
/** Tests hand over a store; `get` returns the stored JSON text, `set` takes it. */
export function _setSaidStore(get = () => localStorage.getItem(SAID_KEY), set = v => localStorage.setItem(SAID_KEY, v)) { saidGet = get; saidSet = set }
function readSaid() {
  try { const v = JSON.parse(saidGet()); return Array.isArray(v) ? v.filter(x => x && typeof x.kind === 'string' && Number.isFinite(x.at)) : [] } catch { return [] }
}
function writeSaid(list) { try { saidSet(JSON.stringify(list)) } catch { /* storage full or blocked: say it again next time */ } }
// The exercises whose note was read this workout (by entry index).
// lean: keyed by entry index, so an exercise added or reordered mid-workout can shift it; key by entry id if that shows up.
const notesRead = new Set()
const notesWaiting = new Set() // notes held back by a short rest
// Entries whose briefing already said the last time, so the rest after their warm-ups does not say it again.
const briefed = new Set()
// Entries whose briefing already announced a weight jump ("Today, X."), so Set 1 does not repeat "X more than last time."
const briefedToday = new Set()
// An exercise's note, said once on its first set: the slot's note, else the exercise's own. The
// lifter's own words, so no level or style silences it.
// `maxMs` is the room the rest leaves: under 5 s the note is not read now and stays unread, so the
// exercise's next rest tries again (even though the exercise has begun by then).
function noteLine(S, idx, maxMs = 30000) {
  const entry = S.active.entries[idx]
  if (!entry) return ''
  const userText = readNotesOn(S) ? (entry.target?.note || exNoteFor(S, entry.id) || '') : ''
  if (userText && (!started(entry) || notesWaiting.has(idx)) && !notesRead.has(idx)) {
    if (maxMs < 5000) { notesWaiting.add(idx); return '' }
    notesWaiting.delete(idx)
    notesRead.add(idx)
    return speakableNote(userText, maxMs, voiceOpts(S).rate, maxMs < 30000)
  }
  if (!tsaid.coachCues.has(idx) && !started(entry) && maxMs >= 8000) {
    const cue = activeCoachScript(S)?.script?.exercises?.[entry.id]?.cue
    if (cue) { tsaid.coachCues.add(idx); return cue }
  }
  return ''
}
// The milestones said mid-workout ({ what, n }), so the recap does not say them again.
let milestonesSaid = []
// All the markers above belong to one workout, the one that started at `owner`. A cue for another
// one (the last was discarded, or a watch started this one and never called began()) drops them first.
// The id, not `start`: a pause and resume moves `start`. `at` is the start time the said list was
// written under, so the finish pairs with the start after a resume.
let owner, at
const keyOf = A => A.id ?? A.start
function clearMarkers() { recordFor = newsFor = callFor = called = noNext = null; milestonesSaid = []; notesRead.clear(); notesWaiting.clear(); briefed.clear(); briefedToday.clear(); clearBeat(); tsaid = freshSaid() }
function own(S) { const id = keyOf(S.active); if (id !== owner) { clearMarkers(); owner = id; at = S.active.start } }

// What beat last time, in words: "1 rep", "2.5 kilos" (the unit the exercise is shown in).
function beatLine(S, entry, beat) {
  if (beat.kind === 'plan') return t(NEWS.beatPlan)
  const words = beat.kind === 'reps' ? repsWords(beat.n, beat.side)
    : beat.kind === 'sec' ? tn('{0} second', '{0} seconds', beat.n)
    : weightWords(beat.n, exUnitOf(S, entry.id))
  return t(NEWS.beatLast, words)
}

/** What is worth saying about the set just done and the one coming: the first that applies, or ''. */
function newsLine(S, forIdx, forSet, next, outcomeOnly, trainer) {
  if (cueStyleOf(S) === 'own' || trainer) return '' // trainer mode: the debrief says what is left, the briefing says last time (R105)
  const done = S.active.entries[forIdx]
  const o = Number.isInteger(forSet) ? setOutcome(S, done, forSet) : null
  if (o?.outcome === 'short') return t(NEWS.short)
  if (o?.outcome === 'hard') return t(NEWS.hard)
  if (o?.outcome === 'beat') return beatLine(S, done, o.beat)
  if (outcomeOnly) return ''
  if (isLastSet(S.active, next)) { const name = nameOf(S.active.entries[next.idx]); return name ? t(NEWS.last, name) : '' }
  return introLine(S, next)
}

// "Last time, 80 kilos for 8 reps." for the first set of an exercise that has a last time, in the
// unit the exercise is shown in and per side for a per-side set.
function introLine(S, next) {
  if (briefed.has(next.idx)) return ''
  const entry = S.active.entries[next.idx]
  const row = entry.sets[next.i]
  if (!row || isWarmupRow(row) || entry.sets.slice(0, next.i).some(x => !isWarmupRow(x))) return ''
  return lastTimeLine(S, entry)
}
function lastTimeOf(S, entry) {
  const prev = lastEntryFor(sessionHistory(S), entry.id, entry.rid)?.sets?.[0]
  if (!prev || modeOf({ ...(entry.target || {}), id: entry.id }) !== 'reps') return null
  const side = isSideSet(prev)
  const reps = side ? Math.min(Number(prev.sides.L.r) || 0, Number(prev.sides.R.r) || 0) : Number(prev.r) || 0
  const w = shownWeight(S, entry.id, Number(prev.w) || 0)
  return w > 0 && reps > 0 ? { w, reps, side } : null
}
function lastTimeLine(S, entry) {
  const l = lastTimeOf(S, entry)
  return l ? t(NEWS.intro, weightWords(l.w, exUnitOf(S, entry.id)), repsWords(l.reps, l.side)) : ''
}

// "Bench Press. Last time, 80 kilos for 8 reps. 2 warm-up sets, building up to 60 kilos. Then 3 sets
// of 8 reps at 80 kilos." The weight and the amount of a work set, joined the ways the lines below say.
const forWords = ({ w, amt }) => (w && amt ? t(BRIEF.for, w, amt) : amt || w)
// A row already done (ticked out of order): the exercise is under way, no briefing.
const started = e => (e.sets || []).some(x => !notDone(x))

// R94: today's work rows (count, weight, amount) are those of this exercise's last session in this routine, in the shown unit.
function sameAsLast(S, entry, workRows, work, mode, uw) {
  const prev = lastEntryFor(sessionHistory(S), entry.id, entry.rid)
  if (!prev || !workRows.length) return false
  const before = (viewEntry(S, prev) || prev).sets.filter(x => !isWarmupRow(x)).map(x => rowWords(x, entry, mode, uw))
  return before.length === work.length && work.every((x, i) => x.w === before[i].w && x.amt === before[i].amt && (x.w || x.amt))
}

/**
 * What the voice says before an exercise (or a superset or circuit): its name, last time, the
 * warm-ups, the work sets, and the rest it has. '' when `next` is not the first set of its
 * exercise (or of a group that has not begun), so the set line is said instead.
 */
export function briefingText(S, next, { restSec = 0, trainer = false, marks = null } = {}) {
  const entries = S?.active?.entries || []
  const entry = entries[next?.idx]
  if (!entry) return ''
  const unit = supersetUnits(entries).find(u => u.includes(next.idx)) || [next.idx]
  const workRow = e => { const v = viewEntry(S, e) || e; return v.sets.find(x => !isWarmupRow(x)) || v.sets[0] }
  const short = restSec > 0 && restSec < 45 // a short rest: no last time and no rest line, warm-ups kept (R35, R54)
  // Trainer mode says a rest length once a workout (R95); `marks` run when the briefing is said.
  const restLine = restSec > 0 && !short && !(trainer && tsaid.restLens.has(restSec)) ? (marks?.push(() => tsaid.restLens.add(restSec)), t(BRIEF.rest, durationWords(restSec))) : ''
  const workOf = e => (viewEntry(S, e) || e).sets.filter(x => !isWarmupRow(x))
  if (unit.length > 1) {
    if (unit.some(j => !entries[j].sets?.[0] || started(entries[j]))) return ''
    const list = new Intl.ListFormat(dateLocale(), { type: 'conjunction' }).format(unit.map(j => nameOf(entries[j])))
    const members = unit.map(j => {
      const e = entries[j]
      const what = forWords(rowWords(workRow(e), e, modeOfEntry(e), exUnitOf(S, e.id)))
      return what ? t(BRIEF.member, nameOf(e), what) : nameOf(e) && t('{0}.', nameOf(e))
    })
    // circuit and intervals have their rounds in the group config; AMRAP and EMOM have none; a superset counts its rows
    const cfg = entry.sgCircuit
    const rounds = cfg?.mode === 'amrap' || cfg?.mode === 'emom' ? 0
      : Number(cfg?.rounds) || Math.max(...unit.map(j => workOf(entries[j]).filter(x => x.side !== 'R').length))
    return [t(cfg ? BRIEF.circuit : BRIEF.superset, list), rounds > 0 && tn('{0} round.', '{0} rounds.', rounds), ...members, restLine].filter(Boolean).join(' ')
  }
  if (next.i !== 0 || started(entry)) return ''
  const view = viewEntry(S, entry) || entry
  const mode = modeOfEntry(entry)
  const uw = exUnitOf(S, entry.id)
  const warm = mode === 'reps' ? view.sets.filter(isWarmupRow) : []
  const top = Math.max(0, ...warm.map(x => Number(x.w) || 0))
  const workRows = workOf(entry)
  let work = workRows.map(x => rowWords(x, entry, mode, uw))
  const n = workRows.filter(x => x.side !== 'R').length // a timed per-side pair is one set
  const same = work.every(x => x.w === work[0]?.w && x.amt === work[0]?.amt)
  const last = short ? null : lastTimeOf(S, entry)
  const shrunk = trainer && !short && !!nameOf(entry) && sameAsLast(S, entry, workRows, work, mode, uw)
  // "Today, 82.5 kilos." when it is not last time's weight: the sets then leave the weight out.
  const today = last && same && work[0]?.w && work[0].w !== weightWords(last.w, uw) ? work[0].w : ''
  if (today) { work = work.map(x => ({ ...x, w: '' })); marks?.push(() => briefedToday.add(next.idx)) }
  const then = top > 0 || (!!last && !shrunk)
  let sets = ''
  const first = work.find(x => x.w || x.amt) || {} // the first row that says something
  const { w, amt } = first
  if (n && !w && !amt) sets = tn('{0} set.', '{0} sets.', n)
  else if (n && same) sets = w && amt
    ? (then ? tn('Then {0} set of {1} at {2}.', 'Then {0} sets of {1} at {2}.', n, amt, w) : tn('{0} set of {1} at {2}.', '{0} sets of {1} at {2}.', n, amt, w))
    : (then ? tn('Then {0} set of {1}.', 'Then {0} sets of {1}.', n, amt || w) : tn('{0} set of {1}.', '{0} sets of {1}.', n, amt || w))
  else if (n) sets = then ? tn('Then {0} set, starting with {1}.', 'Then {0} sets, starting with {1}.', n, forWords(first)) : tn('{0} set, starting with {1}.', '{0} sets, starting with {1}.', n, forWords(first))
  return [nameOf(entry) && (shrunk ? t('{0}. Same as last time.', nameOf(entry)) : t('{0}.', nameOf(entry))), last && !shrunk && lastTimeLine(S, entry), today && t('Today, {0}.', today), top > 0 ? tn('{0} warm-up set, up to {1}.', '{0} warm-up sets, building up to {1}.', warm.length, weightWords(top, uw)) : '', sets, restLine].filter(Boolean).join(' ')
}

/* ---------------- trainer mode: a word after every work set (level "every", not style own) ---------------- */

const trainerOn = S => cueLevelOf(S) === 'every' && cueStyleOf(S) !== 'own'
const freshSaid = () => ({ offer: new Set(), weight: new Set(), firstDay: new Set(), stakes: new Set(), workSets: new Set(), coachCues: new Set(), coachUsed: new Set(), invite: false, restLens: new Set(), run: 0, words: 0 })
const wordsIn = s => String(s).split(/\s+/).filter(Boolean).length

function activeCoachRoutine(S) {
  const A = S?.active
  const rids = A?.routineIds?.length ? A.routineIds : A?.routineId ? [A.routineId] : []
  if (rids.length !== 1) return null
  return (S?.routines || []).find(r => r?.id === rids[0]) || null
}

function activeCoachScript(S) {
  if (!trainerOn(S) || !coachVoiceOn(S)) return null
  const r = activeCoachRoutine(S)
  return r ? getCachedVoiceScript(r, cueStyleOf(S), getLang()) : null
}
// What trainer mode said this workout: once-per-exercise lines (by entry index), the one invite, the rest lengths already
// said (R95), the run of long debriefs with no event (R96) and a count of the words said (R97).
let tsaid = freshSaid()

// A beat after the set before any word (psych S3). What follows the debrief in the same rest waits for it, in order.
const WORKOUT_WORDS = 450 // R97: from this many words said, debriefs are the reps and what is left only
const BEAT_MS = 1500
let beat = null // { timer, run: [fn] }
function afterBeat(fn) {
  if (beat) { beat.run.push(fn); return }
  const b = beat = { run: [fn], timer: setTimeout(() => { beat = null; b.run.forEach(f => { try { if (live()) f() } catch { /* a failed line costs only itself */ } }) }, BEAT_MS) }
}
function clearBeat() { if (beat) clearTimeout(beat.timer); beat = null }

// The reps a work row was planned for: its own in a per-row plan, else the target's (per side for a per-side row).
const plannedReps = (entry, row) => {
  const tg = entry.target || {}
  const k = entry.sets.filter(x => !isWarmupRow(x)).indexOf(row)
  return Number(Array.isArray(tg.rowReps) ? tg.rowReps[k] : 0) || Number(tg.reps) || 0
}

// "First day at this weight.": the set's weight is not the one of the lift's last session, and that session had no short set.
function firstDayLine(S, entry, row, forIdx, marks) {
  if (tsaid.firstDay.has(forIdx)) return ''
  const last = lastEntryFor(sessionHistory(S), entry.id, entry.rid)
  const prev = last?.sets?.find(x => !isWarmupRow(x))
  if (!prev || Number(prev.w) === Number(row.w) || last.sets.some((x, j) => setOutcome(S, last, j)?.outcome === 'short')) return ''
  marks.push(() => tsaid.firstDay.add(forIdx))
  return t(TRAINER.firstDay)
}

// What the rule does next time (voice-next.js): a rise always; a hold or a deload only after a short or hard last set.
function nextTimeLine(S, entry, forIdx, row, problem) {
  const nx = opensNext(S, forIdx, Date.now())
  if (!nx) return ''
  const shown = w => weightWords(shownWeight(S, entry.id, w), exUnitOf(S, entry.id))
  if (nx.up) return t(TRAINER.moves, shown(nx.weight))
  if (!problem) return ''
  const first = entry.sets.find(x => !isWarmupRow(x))
  if (nx.kind === 'hold' && nx.weight === Number(first.w) && nx.reps === plannedReps(entry, row)) return t(TRAINER.same)
  return nx.kind === 'deload' ? t(TRAINER.deloadNext, shown(nx.weight)) : ''
}

// A short or hard (0 in reserve) set already in this exercise: no stakes and no invite after it (R86, R106).
const hadTrouble = (S, entry) => entry.sets.some((x, j) => ['short', 'hard'].includes(setOutcome(S, entry, j)?.outcome))

// Before the exercise's last work set, when hitting it moves the weight up and one rep fewer does not. Facts only, once per exercise.
function stakesLine(S, entry, forIdx, left, marks) {
  if (!stakesOn(S) || left !== 1 || tsaid.stakes.has(forIdx) || modeOfEntry(entry) !== 'reps') return ''
  if (hadTrouble(S, entry)) return ''
  const j = entry.sets.findIndex(x => !isWarmupRow(x) && notDone(x))
  const planned = j >= 0 ? plannedReps(entry, entry.sets[j]) : 0
  const w = planned > 0 ? stakesFor(S, forIdx, j, planned, Date.now()) : null
  if (w == null) return ''
  marks.push(() => tsaid.stakes.add(forIdx))
  return t(TRAINER.stakes, planned, weightWords(shownWeight(S, entry.id, w), exUnitOf(S, entry.id)))
}

// An extra rep, offered once a workout before an open-ended set (rep range or to failure) that a rep or two would make a record.
function inviteLine(S, entry, forIdx, next, marks) {
  if (!stakesOn(S) || !recordHintsOn(S) || tsaid.invite || modeOfEntry(entry) !== 'reps' || hadTrouble(S, entry)) return ''
  const row = next?.idx === forIdx ? entry.sets[next.i] : null
  if (!row || isWarmupRow(row)) return ''
  const tg = plannedConfigOf(entry) // the routine's range, not today's aim inside it
  // lean: an AMRAP row is read as a to-failure row; give it its own mark here if AMRAP rows ever get one
  if (!(Number(tg.repsMin) > 0 && Number(tg.repsMin) < Number(tg.reps)) && !isFailureSet(row)) return ''
  const f = formulaOf(S)
  const side = row.sides ? (!row.sides.L?.done ? row.sides.L : row.sides.R) : row
  const more = recordHint({ w: side?.w, r: side?.r }, recordBaseline(sessionHistory(S), entry.id, { as: entryDbLoad(entry), formula: f }), f)?.moreReps
  if (!(more >= 1 && more <= 2)) return ''
  marks.push(() => { tsaid.invite = true })
  return tn(TRAINER.invite[0], TRAINER.invite[1], Math.round(Number(side.r)) + more)
}

// A set's number in the words a debrief starts with: "8", "8 reps per side", "45 seconds". '' for cardio and distance.
function countWords(row, mode) {
  if (mode === 'time') return tn('{0} second', '{0} seconds', Number(row.sec) || 0)
  if (mode !== 'reps') return ''
  return isSideSet(row) ? repsWords(Math.min(Number(row.sides.L.r) || 0, Number(row.sides.R.r) || 0), true) : fmtNum(Number(row.r) || 0)
}

/**
 * The debrief of set `forSet` of entry `forIdx` (R82-R88), one line, or ''. Warm-ups say nothing but
 * "Work sets now." after the last. The first that applies: short, hard, a beat, on target; then
 * what is left, what is at stake, an extra rep, or what the rule does next time.
 */
// A drop or a ramp: "Next one: 60 kilos." so the walk to the rack starts early (R92).
function nextOneLine(S, entry, forIdx, row, next) {
  const nx = next?.idx === forIdx ? entry.sets[next.i] : null
  if (!nx || isWarmupRow(nx) || !(Number(nx.w) > 0) || Number(nx.w) === Number(row.w)) return ''
  return t(TRAINER.nextOne, weightWords(shownWeight(S, entry.id, Number(nx.w)), exUnitOf(S, entry.id)))
}

// `drop` (R97): how many optional parts the budget has taken out, in order: 1 the invite, 2 the stakes, 3 the rest offer, 4
// "First day at this weight.", 5 the tally; 6 (the workout's words are spent) also the beat. `minimal` (R96): only the reps.
function debriefText(S, forIdx, forSet, next, marks, long, { drop = 0, minimal = false } = {}) {
  const entry = S.active.entries[forIdx]
  const row = entry?.sets?.[forSet]
  if (!row) return ''
  if (isWarmupRow(row)) {
    if (tsaid.workSets.has(forIdx) || next?.idx !== forIdx || entry.sets.some(x => isWarmupRow(x) && notDone(x))) return ''
    marks.push(() => tsaid.workSets.add(forIdx))
    return t(TRAINER.workSets)
  }
  const o = setOutcome(S, entry, forSet)
  const cnt = o ? countWords(row, modeForSet(row, entry.target || {})) : ''
  if (!cnt) return ''
  // lean: a timed per-side pair counts as one set (its L row); a pair done out of order can be off by one
  const work = entry.sets.filter(x => !isWarmupRow(x) && x.side !== 'R')
  const left = work.filter(notDone).length
  const problem = o.outcome === 'short' || o.outcome === 'hard'
  if (minimal && !problem) { marks.push(() => { tsaid.run = 0 }); return [t('{0}.', cnt), left === 0 && nextTimeLine(S, entry, forIdx, row, false)].filter(Boolean).join(' ') } // a short set keeps its next step, R115: the last set what it moves to
  const parts = []
  let beatText = ''
  let event = problem // the debrief says more than the reps and what is left (R96)
  if (o.outcome === 'beat' && o.beat.kind === 'weight' && briefedToday.has(forIdx) && Number(row.w) === Number(work[0]?.w)) {
    marks.push(() => tsaid.weight.add(forIdx))
  } else if (o.outcome === 'beat' && drop < 6 && !tsaid.weight.has(forIdx)) { // R114: any beat, once per exercise
    beatText = beatLine(S, entry, o.beat)
    marks.push(() => tsaid.weight.add(forIdx))
  }
  const exScript = !minimal && drop < 3 ? activeCoachScript(S)?.script?.exercises?.[entry.id] : null
  const usedCopy = new Set(tsaid.coachUsed)
  let coachText = ''
  if (o.outcome === 'short') {
    const fd = shortSetsOn(S) && drop < 4 ? firstDayLine(S, entry, row, forIdx, marks) : ''
    const ns = left === 0 ? nextTimeLine(S, entry, forIdx, row, true) : (tsaid.offer.has(forIdx) || drop >= 3 ? tn(TRAINER.setsLeft[0], TRAINER.setsLeft[1], left) : (marks.push(() => tsaid.offer.add(forIdx)), t(TRAINER.longerRest)))
    const step = [fd, ns].filter(Boolean).join(' ')
    if (shortSetsOn(S) && exScript?.short?.length && step) coachText = pickCoachLine(exScript.short, { reps: cnt, nextStep: step }, usedCopy)
    if (!coachText) parts.push(shortSetsOn(S) ? t('{0}.', cnt) : t(TRAINER.shortPlain), fd, ns)
  } else if (o.outcome === 'hard') {
    const ns = left === 0 ? nextTimeLine(S, entry, forIdx, row, true) : (tsaid.offer.has(forIdx) || drop >= 3 ? tn(TRAINER.setsLeft[0], TRAINER.setsLeft[1], left) : (marks.push(() => tsaid.offer.add(forIdx)), t(TRAINER.longerRest)))
    if (exScript?.hard?.length && ns) coachText = pickCoachLine(exScript.hard, { reps: cnt, nextStep: ns }, usedCopy)
    if (!coachText) parts.push(t(TRAINER.allOfIt, cnt), ns)
  } else {
    // The tally while every work set so far hit its plan: "8, 8 and 8."
    const done = work.filter(x => !notDone(x))
    event = !!beatText
    const flat = drop < 5 && tsaid.run < 2 && !beatText && !isSideSet(row) && done.length > 1 && done.every(x => !isSideSet(x) && Number(x.r) === plannedReps(entry, x))
    const stakes = left > 0 && drop < 2 ? stakesLine(S, entry, forIdx, left, marks) : ''
    const invite = left > 0 && !stakes && drop < 1 ? inviteLine(S, entry, forIdx, next, marks) : ''
    event ||= !!(stakes || invite)
    const tail = left === 0 ? (() => { const nt = nextTimeLine(S, entry, forIdx, row, false); event ||= !!nt; return nt })() : (stakes || tn(TRAINER.setsLeft[0], TRAINER.setsLeft[1], left))
    if (beatText && exScript?.beat?.length) {
      const head = pickCoachLine(exScript.beat, { reps: cnt, delta: beatText }, usedCopy)
      if (head) coachText = [head, tail, invite].filter(Boolean).join(' ')
    } else if (!beatText && !flat && !stakes && !invite && left === 1 && exScript?.last?.length) {
      coachText = pickCoachLine(exScript.last, { reps: cnt }, usedCopy)
    } else if (!beatText && !flat && !stakes && !invite && left > 0 && exScript?.hit?.length) {
      coachText = pickCoachLine(exScript.hit, { reps: cnt, left: tn(TRAINER.setsLeft[0], TRAINER.setsLeft[1], left) }, usedCopy)
    }
    if (!coachText) {
      parts.push(t('{0}.', flat ? new Intl.ListFormat(dateLocale(), { type: 'conjunction' }).format(done.map(x => fmtNum(Number(x.r)))) : cnt), beatText, tail, invite)
    }
  }
  if (coachText) {
    parts.push(coachText)
    marks.push(() => { for (const x of usedCopy) tsaid.coachUsed.add(x) })
  }
  if (long) parts.push(nextOneLine(S, entry, forIdx, row, next)) // shorter rests say the numbers right after
  const text = parts.filter(Boolean).join(' ')
  marks.push(() => { tsaid.run = event || wordsIn(text) < 6 ? 0 : tsaid.run + 1 }) // two long, eventless debriefs in a row make the next quiet
  return text
}

// The next set's weight and amount in one phrase, the way the briefing joins them: "81.5 kilos for 8 reps".
function setNumbers(S, entry, i) {
  const row = (viewEntry(S, entry) || entry)?.sets?.[i]
  return row ? forWords(rowWords(row, entry, modeOfEntry(entry), exUnitOf(S, entry.id))) : ''
}
// The rest the call at 10 s belongs to ({ forIdx, key }) and the set whose call was said: a restarted rest does not call twice.
let callFor = null
let called = null
let noNext = null // the rest has no set after it: no go line

// Whole days from the workout before to this one (by their days), 0 when there is none.
const daysSinceLast = (S, w) => {
  const noon = d => Date.parse(`${d}T12:00:00`)
  const prev = Math.max(...(S.workouts || []).map(x => noon(x.d)).filter(Number.isFinite))
  return Number.isFinite(prev) ? Math.round((noon(w.d || isoOf(new Date(w.start))) - prev) / 864e5) : 0
}

const markBriefed = (S, idx, brief) => { const l = lastTimeLine(S, S.active.entries[idx]); if (l && brief.includes(l)) briefed.add(idx) }

const rotateCoach = (arr, n) => (Array.isArray(arr) && arr.length > 1 && n % arr.length ? [...arr.slice(n % arr.length), ...arr.slice(0, n % arr.length)] : arr)

export const cues = {
  /** A rest began after set `forSet` of entry `forIdx`: the next set, then what to say about the
   *  set that was done and the one coming, by how much the profile wants said (voice-styles cueLevel). */
  restStarted(forIdx, forSet, restSec) {
    const S = live()
    if (!S) return
    own(S)
    const next = nextSetAfter(S.active, forIdx)
    const level = cueLevelOf(S)
    const trainer = trainerOn(S)
    const key = Number.isInteger(forSet) ? setKey(S, forIdx, forSet) : null
    // R91: from 45 s of rest the next set's numbers are the call at 10 s; a shorter rest says them after the debrief.
    // A timed or cardio set keeps its amount at the start: "30 seconds. 10 seconds." would be two durations in a row (R110).
    const long = trainer && restSec >= 45 && !!next && modeOfEntry(S.active.entries[next.idx]) === 'reps'
    const callKey = key || (next ? `next:${next.idx}:${next.i}` : null)
    callFor = long ? { forIdx, key: callKey } : null
    noNext = !next
    // A rest restarted for the set whose news was said: the facts again, never the news.
    const again = !!key && newsFor?.key === key
    const wasRecord = again ? newsFor.wasRecord : !!recordFor && recordFor.idx === forIdx && recordFor.i === forSet
    if (key && !again) newsFor = { key, wasRecord }
    recordFor = null
    // A newer rest cancels a beat still waiting, except the record debrief of this very set, which this rest follows.
    if (trainer) { if (again && beat) return; if (!(wasRecord && beat)) clearBeat() }
    // A new exercise (or group) is briefed in place of its set line and intro: outcome, milestone, briefing.
    const bmarks = [] // the briefing's once-per markers, set when it is said
    let brief = ''
    if (next && level !== 'end' && !again) { try { brief = briefingText(S, next, { restSec, trainer, marks: bmarks }) } catch { /* the set line below */ } }
    // The debrief is the first thing said after the beat (a record's was said with the trophy); everything else follows it.
    let debrief = ''
    const marks = [] // the once-per markers, set when the line is said, so a cancelled beat keeps them for the next rest
    if (trainer && !again && !wasRecord && Number.isInteger(forSet)) {
      try {
        // R97: drop optional parts until the rest-start speech fits a quarter of the rest; the reps, a short set's next step, the numbers, the briefing and the note stay.
        const rate = voiceOpts(S).rate
        const room = restSec > 0 ? restSec * 250 : Infinity
        // lean: a milestone and a note are said after this is decided and not counted in `fixed`; count them if a rest with one runs long.
        const fixed = (brief ? speechMs(brief, rate) : 0) + (next && !brief && !long ? speechMs(t('{0}.', setNumbers(S, S.active.entries[next.idx], next.i)), rate) : 0)
        const minimal = (restSec > 0 && restSec < 30) || (supersetUnits(S.active.entries).find(u => u.includes(forIdx))?.length > 1) // R96
        let drop = tsaid.words >= WORKOUT_WORDS ? 6 : 0
        do {
          marks.length = 0
          debrief = debriefText(S, forIdx, forSet, next, marks, long, { drop, minimal })
          if (!debrief || speechMs(debrief, rate) + fixed <= room) break
        } while (++drop <= 5)
      } catch { /* the rest goes on without it */ }
    }
    // R118: the workout's last set is answered too; there is no next set, so no numbers, briefing or go.
    if (!next) { if (debrief) afterBeat(() => { marks.forEach(f => f()); say(S, debrief) }); return }
    const emit = () => {
      const m = isLastSet(S.active, next) && hasSomething(S, 'lastSet') ? 'lastSet' : 'restStart'
      // A record set's news was the record line, said when the trophy showed. "Records and the end"
      // says only that; an own clip for the moment is played in place of the news line.
      if (brief) markBriefed(S, next.idx, brief)
      let news = again || wasRecord || level === 'end' ? '' : newsLine(S, forIdx, forSet, next, !!brief, trainer)
      // An own clip for the moment replaces the outcome line, unless a briefing is said and the clip is skipped (R14).
      if (level === 'rest' && news && !brief && voiceClipsOf(S, m).length) news = ''
      if (!brief && !trainer) say(S, restStartText(S, forIdx))
      else if (!brief && !long) say(S, t('{0}.', setNumbers(S, S.active.entries[next.idx], next.i)))
      if (news) say(S, news)
      if (!again && level !== 'end' && cueStyleOf(S) !== 'own') {
        try { // a failure here costs only the milestone
          const ms = factsFor(S, 'set', { now: Date.now() }).find(f => f.kind === 'milestone')
          const line = ms && !milestonesSaid.some(x => x.what === ms.vals.what && x.n === ms.vals.n) && factLine(S, ms)
          if (line) { milestonesSaid.push(ms.vals); say(S, line) }
        } catch { /* the rest goes on */ }
      }
      if (brief) { say(S, brief); bmarks.forEach(f => f()) }
      // the room left in the rest after what is queued, less 12 s so nothing runs past "10 seconds"
      const note = noteLine(S, next.idx, restSec > 0 ? Math.min(30000, restSec * 1000 - Math.max(0, freeAt - Date.now()) - 12000) : 30000)
      if (note) say(S, note)
      if (level === 'end' || ((news || brief) && level === 'rest')) return
      if (wasRecord && level !== 'every') return
      if (!trainer) moment(S, m) // trainer mode has no style line between sets (R81)
    }
    if (debrief) afterBeat(() => { marks.forEach(f => f()); say(S, debrief); emit() })
    else if (beat) beat.run.push(emit)
    else emit()
  },
  /** A rest's second ticked: 10 s before the end once, on rests long enough for it to help. */
  restLeft(left, total) {
    const S = left === 10 ? live() : null
    if (!S) return
    if (trainerOn(S)) { // the call (R91), queued behind what is being said; the style's quips are not used (R81)
      if (total >= 45 && callFor) {
        if (callFor.key && called === callFor.key) return
        const row = nextSetAfter(S.active, callFor.forIdx)
        const numbers = row && setNumbers(S, S.active.entries[row.idx], row.i)
        if (numbers) {
          called = callFor.key
          const unit = supersetUnits(S.active.entries).find(u => u.includes(row.idx))
          const nextEntry = S.active.entries[row.idx]
          const line = unit && unit.length > 1 && row.idx !== callFor.forIdx && nameOf(nextEntry)
            ? t(TRAINER.callEx, numbers, nameOf(nextEntry))
            : t(TRAINER.call, numbers)
          say(S, line)
          return
        }
      }
      if (total >= 20 && freeAt <= Date.now()) say(S, t('10 seconds'))
    } else if (total >= 20 && freeAt <= Date.now()) moment(S, 'tenLeft')
  },
  /** The rest ran out on screen. In trainer mode the go, which cuts off what is still being said and ends the rest's talk (R93). */
  restOver() {
    const S = live()
    if (!S) return
    if (!trainerOn(S)) { moment(S, 'restOver'); return }
    clearBeat(); cutWaiting()
    if (noNext) return
    const go = trainerGoLine(S)
    const clip = S.active.voiceMuted === true ? null : pickClip(S, 'restOver')
    if (clip) { hush(); freeAt = clipUntil = 0; playClip(S, clip, go) } else say(S, go, { queue: false })
  },
  /** A set just earned a record trophy (views/Workout.jsx cheerRecord): a clip of one's own, else
   *  the style's line, else "That's a new best on ..."; one record line, and that set's rest says
   *  no outcome line after it. */
  record(forIdx, forSet) {
    const S = live()
    if (!S) return
    own(S)
    recordFor = { idx: forIdx, i: forSet }
    // `lead` (trainer mode: the set's reps) is said first, joined to the record line when that is plain text; `tail` (what moves next time) last.
    const saySet = (lead, tail) => {
      const name = nameOf(S.active.entries?.[forIdx])
      const hasClip = S.active?.voiceMuted !== true && voiceClipsOf(S, 'record').length > 0
      const customRec = !hasClip && name && cueStyleOf(S) !== 'own'
        ? pickCoachLine(activeCoachScript(S)?.script?.record, { exercise: name }, tsaid.coachUsed)
        : ''
      if (customRec) { say(S, [lead, customRec, tail].filter(Boolean).join(' ')); return }
      if (hasSomething(S, 'record')) { if (lead) say(S, lead); moment(S, 'record'); if (tail) say(S, tail); return }
      const line = cueStyleOf(S) !== 'own' && name ? t(NEWS.record, name) : ''
      say(S, [lead, line, tail].filter(Boolean).join(' '))
    }
    if (!trainerOn(S)) { saySet(); return }
    // Trainer mode: the set's reps first, then the record line, after the beat; this set's rest says no outcome after it.
    let reps = '', next = ''
    try {
      const e = S.active.entries[forIdx], row = e?.sets?.[forSet]
      reps = row && !isWarmupRow(row) ? countWords(row, modeForSet(row, e.target || {})) : ''
      // the set that ends the exercise still says what the rule does next time (R83)
      if (reps && !e.sets.some(x => !isWarmupRow(x) && x.side !== 'R' && notDone(x))) next = nextTimeLine(S, e, forIdx, row, false)
      else if (reps) next = nextOneLine(S, e, forIdx, row, nextSetAfter(S.active, forIdx)) // the rest's numbers follow, so only a drop is said here
    } catch { /* the line alone */ }
    afterBeat(() => { tsaid.run = 0; saySet(reps && t('{0}.', reps), next) })
  },
  /** A workout begins: the start line (greeting and facts), the first exercise's briefing or its first
   *  set named, and its note. Only a rest announced anything before, so the first exercise went
   *  unsaid until its first set was done (#1210). */
  began() {
    const S = live()
    clearMarkers(); owner = S?.active && keyOf(S.active); at = S?.active?.start
    const entry = S?.active?.entries?.[Number.isInteger(S?.active?.cur) ? S.active.cur : 0]
    const i = (entry?.sets || []).findIndex(notDone)
    if (!entry || i < 0) return
    if (cueLevelOf(S) !== 'end' && cueStyleOf(S) !== 'own') {
      try { // a failure here must never cost the lifter the first set
        const trainer = trainerOn(S)
        const said = readSaid()
        const cr = trainer ? activeCoachRoutine(S) : null
        const cached = trainer ? activeCoachScript(S) : null
        let rawFacts = factsFor(S, 'start', { now: Date.now() })
        const nW = S.workouts?.length || 0
        const coachOpener = cached?.script?.opener?.length ? pickCoachLine(rotateCoach(cached.script.opener, nW), { routine: cr?.name?.trim() || t('Workout') }, tsaid.coachUsed) : ''
        const extra = trainer ? (coachOpener || dayJobLine(S)) : ''
        if (trainer) rawFacts = rawFacts.map(f => (f.kind === 'planToday' ? { ...f, vals: { ...f.vals, trainer: true } } : f))
        if (trainer && extra) rawFacts = rawFacts.filter(f => f.kind !== 'trend4w')
        const facts = rankFacts(rawFacts, said, { max: 1, at })
        const text = startText(S, facts, { extra, trainer })
        if (text) { say(S, text); writeSaid(noteSaid(said, usedFacts(S, facts, text), at)) }
        if (cr && coachVoiceOn(S) && (!cached || cached.stale) && S?.coach?.consent?.agreedAt) {
          Promise.resolve().then(() => refreshVoiceScripts(S, { routineId: cr.id, silent: true, getState: () => readStore?.() })).catch(() => {})
        }
      } catch { /* the first set is still said below */ }
    }
    let brief = ''
    const bmarks = []
    if (cueLevelOf(S) !== 'end') { try { brief = briefingText(S, { idx: S.active.entries.indexOf(entry), i }, { trainer: trainerOn(S), marks: bmarks }) } catch { /* the set line below */ } }
    if (brief) { say(S, brief); bmarks.forEach(f => f()); markBriefed(S, S.active.entries.indexOf(entry), brief) }
    else say(S, setCueText(S, entry, i, { name: nameOf(entry) || null }))
    if (!brief && cueLevelOf(S) !== 'end' && cueStyleOf(S) !== 'own') { const intro = introLine(S, { idx: S.active.entries.indexOf(entry), i }); if (intro) say(S, intro) }
    const note = noteLine(S, S.active.entries.indexOf(entry))
    if (note) say(S, note)
    cues.prepareFixed()
  },
  /** Has the Natural voice make the lines that never change ahead (so they play at once): the
   *  count, "Go!" and the style's lines without a number to fill in. Set announcements change per
   *  set, so they are made when said. Called when a workout begins and when a voice is picked. */
  prepareFixed() {
    const S = readStore?.() // not live(): the picker calls this with no workout running
    const o = S && voiceOpts(S)
    if (!isNatural(o?.voice)) return
    const lines = ['restOver', 'restStart', 'tenLeft', 'lastSet', 'record'].flatMap(m => linesFor(S, m)).filter(l => !/\{\d+\}/.test(l))
    if (trainerOn(S)) lines.push(trainerGoLine(S))
    prepareNative([...new Set(['1', '2', '3', t('Go!'), ...lines])], { voice: o.voice, rate: o.rate })
  },
  /** The focus moved to another exercise with no rest between (a superset's next member,
   *  views/Workout.jsx): its next set, named. A rest is what announced the next set before, and
   *  a circuit has none between its members, so only the round's first exercise was ever said
   *  (#1210). No style line here: it is not a rest, and every member would shout one. */
  movedOn(forIdx) {
    const S = live()
    if (!S) return
    own(S)
    const text = restStartText(S, forIdx)
    if (text) say(S, text)
    const next = nextSetAfter(S.active, forIdx)
    if (text && next && cueLevelOf(S) !== 'end' && cueStyleOf(S) !== 'own') { const intro = introLine(S, next); if (intro) say(S, intro) }
    const note = next ? noteLine(S, next.idx) : ''
    if (note) say(S, note)
  },
  /** The workout is being saved (sheets.jsx doFinishWorkout, before it is cleared): how long it
   *  took, the minutes the summary shows (`w`, the workout as built: its end is cut at a pause). */
  finished(S, w) {
    const A = S?.active
    if (A) own(S)
    const mid = milestonesSaid
    const sameAt = (A && at) ?? w?.start
    const coachCached = trainerOn(S) ? activeCoachScript(S) : null
    const coachUsed = new Set(tsaid.coachUsed)
    clearMarkers(); owner = at = undefined
    if (!A || A.backfill || !live() || cueStyleOf(S) === 'own' || !(A.entries || []).some(e => (e.sets || []).some(x => x.done && !isWarmupRow(x)))) return
    const min = Math.floor(((Number(w?.end) || 0) - (Number(w?.start) || 0)) / 60000)
    // Ended by itself: nobody is there to hear a recap, only the length.
    if (w?.autoEnded) { if (min >= 1) say(S, t(NEWS.closer, durationWords(min * 60))); return }
    try {
      const said = readSaid()
      const trainer = trainerOn(S)
      let all = factsFor(S, 'finish', { now: w.end, workout: w })
        .filter(f => !(f.kind === 'milestone' && mid.some(m => m.what === f.vals.what && m.n === f.vals.n)))
      // Trainer mode: no streak on the day back after 14 days or more (R99), and one counter at most (R98).
      if (trainer && daysSinceLast(S, w) >= 14) all = all.filter(f => f.kind !== 'streak')
      if (trainer) all = oneCounter(all, said, { at: sameAt })
      const facts = rankFacts(all, said, { max: 3, at: sameAt })
      const coachCloser = coachCached?.script?.closer?.length ? pickCoachLine(rotateCoach(coachCached.script.closer, S.workouts?.length || 0), {}, coachUsed) : ''
      const closer = trainer ? (coachCloser || (cueStyleOf(S) === 'plain' ? pickCloser(said, sameAt) : CLOSERS[cueStyleOf(S)])) : null
      const story = trainer ? finishStory(S, w) : ''
      const text = finishText(S, facts, min, closer, { story })
      say(S, text)
      const used = usedFacts(S, facts, text).filter(f => f.kind !== 'planNext') // what comes next is never cooled, so it is not noted
      const key = trainer && [closer, FACT_LINES.weekFull].find(k => k && text.endsWith(t(k)))
      writeSaid(noteSaid(said, key ? [...used, { kind: 'closer', vals: { n: key } }] : used, sameAt)) // the closer is kept so the next finish does not repeat it (R98)
    } catch { try { if (min >= 1) say(S, t(NEWS.closer, durationWords(min * 60))) } catch { /* the save goes on */ } }
  },
  /** A count-in or the end of a hold: a number, cutting off whatever is still being said. */
  count(n) { if (n >= 1 && n <= 3) { const S = live(); if (S) say(S, String(n), { queue: false, plain: true }) } },
  /** Mute the voice for this workout, or unmute: it goes with `S.active`. */
  mute(on) {
    writeStore?.(S => { if (S.active) S.active.voiceMuted = on ? true : undefined }, false)
    if (on) { clearBeat(); hush() }
  },
  /** Say the last pill line again (shows, speaks, respects mute). */
  replay() { const S = live(); const text = useCaption.getState().last; if (S && text) say(S, text) },
  /** The count-in is over and the hold begins. */
  go() { const S = live(); if (S) say(S, t('Go!'), { queue: false, plain: true }) },
}

/** The line the Settings row says when tried: what a rest would announce. */
export const sampleCue = (unit = 'kg') => [t('Set {0}', 3), weightWords(unit === 'lb' ? 185 : 80, unit), tn('{0} rep', '{0} reps', 8)].join(', ')

/** Locked-phone Trainer Mode rest-over line: includes the next set's numbers on rests >= 45s (R112). */
export function trainerLockedRestLine (S, forIdx, restSec) {
  if (!trainerOn(S)) return ''
  const next = nextSetAfter(S?.active, forIdx)
  if (!next) return ''
  const entry = S.active.entries[next.idx]
  const numbers = restSec >= 45 && modeOfEntry(entry) === 'reps' ? setNumbers(S, entry, next.i) : ''
  const go = trainerGoLine(S)
  return numbers ? [t('{0}.', numbers), go].join(' ') : go
}
