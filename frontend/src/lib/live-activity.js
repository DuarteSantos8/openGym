// The running workout as one glanceable payload: the set to do now and the few after it, the
// rest's end, how far along the session is (buildLiveActivity). The workout screen draws it as
// the live strip (components/LiveCard.jsx, Settings > Workout > Live widget), and the settings
// page draws its previews from it (lib/live-samples.js).
//
// v1.4.5, the glance (lib/live-glance.js, LIVE_VERSION 4): every set says what kind it is and
// brings its own words (`kd`, `tv`, `ck`, `bg`, `sh`, `b`, `fr`, `img`, `adj`, see setExtras), and
// `state.g` carries the few choices from Settings (look, which session details, the clocks, the
// rest's buttons).
//
// No animations, ever (Gym visual licence).
import { stripBidi } from './bidi.js'
import { EXIDX, imgSrc, figureOf } from './exercises.js'
import { t } from './i18n.js'
import { exerciseNameText, fmtNum } from './format.js'
import { setLabel, supersetUnits, fmtSec, fmtMetres } from './history.js'
import { viewRow, exUnitTag, exUnitOf } from './ex-unit.js'
import { isWarmupRow } from './workout-model.js'
import { restSecFor } from './supersetFlow.js'
import { speedUnitOf, fmtSpeed } from './speed.js'
import { fmtDist, distUnitOf } from './distance.js'
import { hasIncline, hasLevel } from './incline.js'
import { accentPair, accentValue } from './accent.js'
import { circuitClock } from './circuit.js'
import { ACTIONS } from './live-layout.js'
import { setBandsOf, bandText, bandsOf } from './bands.js'
import { glanceOf, kindOf, plainLift, detailsFor, workButtons, restButtons, sessionDetails, detailRoom, bodyweightOf, KINDS } from './live-glance.js'
import { setValues, sessionValues, heartSource, clip, effortText } from './live-tiles.js'
import { adjustFor } from './live-adjust.js'
import { isPaused } from './workout-pause.js'

export const LIVE_VERSION = 4
// The sets after the current one the activity carries, so its Done can move on without the page.
export const LIVE_AHEAD = 8
// The first open set of this many later exercises, so Next exercise works without the page too.
export const LIVE_UNITS = 4
// ActivityKit drops an update over 4 KB. Long names in a script with 3-byte letters can get there,
// so the farthest sets go first until it fits (the page sends a fresh list after every tick anyway).
export const LIVE_BUDGET = 3600

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/* ---------- what the activity shows ---------- */

/**
 * The sets still to do, in the order the workout screen leads through them: from the current
 * exercise's unit on, a superset round by round (a1, b1, a2, b2), then the units after it, then
 * the ones before it that still have sets open. Each with the rest that follows it.
 */
export function upcomingSets (S) {
  const A = S && S.active
  if (!A || !Array.isArray(A.entries) || !A.entries.length) return []
  const units = supersetUnits(A.entries)
  const cur = Math.max(0, Math.min(A.entries.length - 1, A.cur || 0))
  const start = Math.max(0, units.findIndex(u => u.includes(cur)))
  const order = [...units.slice(start), ...units.slice(0, start)]
  const out = []
  for (const unit of order) {
    const rounds = Math.max(0, ...unit.map(i => (A.entries[i]?.sets || []).length))
    let rest = 0
    try { rest = restSecFor(A.entries, unit, num(S.restSec) || 0) || 0 } catch { rest = num(S.restSec) || 0 }
    for (let r = 0; r < rounds; r++) {
      const inRound = unit.filter(i => { const s = A.entries[i]?.sets?.[r]; return s && !s.done })
      inRound.forEach((i, k) => out.push({ entryIdx: i, setIdx: r, restAfter: k === inRound.length - 1 ? rest : 0, unit: unit[0] }))
    }
  }
  return out
}

// A still inside the app package: relative, no way out of it, a picture (lib/watch-sync.js inPackage).
const stillPath = p => (typeof p === 'string' && /\.(webp|jpe?g|png)$/i.test(p) && !/^[a-z]+:|^\//i.test(p) && !p.includes('..') && p.length <= 120 ? p : null)
const FIELD_OF = { wDown: 'w', wUp: 'w', rDown: 'r', rUp: 'r', effort: 'e' }
// A detail's key among the set's tile texts (lib/live-tiles.js setValues).
const DETAIL_TILE = { record: 'pr' }

/** The settings (lib/live-glance.js) and what follows from them for every set: worked out once per update. */
export function liveNeeds (S) {
  const G = glanceOf(S)
  return { G, sx: sessionDetails(G), room: detailRoom(G) }
}

const secText = sec => { const n = Math.max(0, Math.round(num(Number(sec)) || 0)); return n < 60 ? `${n} s` : fmtSec(n) }
function setView (S, A, { entryIdx, setIdx, restAfter, unit }, needs = null, withAdj = false) {
  const e = A.entries[entryIdx]
  const s = e.sets[setIdx]
  const target = e.target || {}
  const work = (e.sets || []).filter(x => !isWarmupRow(x))
  const warmup = !!isWarmupRow(s)
  const n = warmup ? (e.sets || []).filter(isWarmupRow).indexOf(s) + 1 : work.indexOf(s) + 1
  let label = ''
  // An exercise in a weight unit of its own (#657) reads in it, and says which.
  try { label = stripBidi(setLabel(e.id, viewRow(S, e.id, s), target, speedUnitOf(S))) + exUnitTag(S, e.id) } catch { label = '' }
  return {
    exId: String(e.id),
    entryIdx,
    setIdx,
    // Cased as the workout screen shows it: the stored names are lower-case and only CSS title-cases
    // them in the app, which the Lock Screen never sees (Discord).
    exName: clip(EXIDX[e.id] ? exerciseNameText(EXIDX[e.id]) : String(target.name || e.name || e.id), 60),
    setLine: clip(warmup ? t('Warm-up') + ' ' + n : t('Set {0} of {1}', n, work.length), 40),
    target: clip(label, 60),
    restAfter: Math.max(0, Math.min(3600, Math.round(num(restAfter) || 0))),
    // The superset unit's first entry: Next exercise moves on to the next set with another one.
    unit: Number.isInteger(unit) ? unit : entryIdx,
    // One set that cannot be worked out keeps its classic fields, never takes the activity down.
    ...(needs ? (() => { try { return setExtras(S, A, entryIdx, setIdx, needs, withAdj) } catch { return {} } })() : {}),
  }
}

/**
 * What a set brings to the glance (lib/live-glance.js), each only when it has something to say:
 * `kd` its kind; `tv` its texts (weight and reps of a plain lift, so − and + can rewrite the big
 * line on the Lock Screen, and its details); `ck` the details to show, in order; `bg` the big line
 * where it is not weight × reps (a hold's seconds, a carry's metres and load); `sh` a few letters
 * for the Dynamic Island's pill; `b` its buttons when they are not just Log set; `fr` it starts a
 * new exercise (the rest before it says "Next exercise"); `img` its still; `adj` the − + lists.
 */
function setExtras (S, A, entryIdx, setIdx, needs, withAdj) {
  const out = {}
  const e = A.entries[entryIdx]
  const s = e.sets[setIdx]
  const { G } = needs
  const kind = kindOf(e, s)
  if (kind !== 'lift') out.kd = kind
  const plain = plainLift(e, s)
  const details = detailsFor(G, kind).map(k => DETAIL_TILE[k] || k)
  const keys = [...(plain ? ['weight', 'reps'] : []), ...details]
  const btns = workButtons(G, kind, { bw: bodyweightOf(e) })
  if (btns.includes('effort') && !keys.includes('effort')) keys.push('effort')
  const tv = keys.length ? setValues(S, A, entryIdx, setIdx, keys) : {}
  // A detail is a chip without a caption, so the superset partner says what it is.
  if (tv.partner) tv.partner = clip(t('Superset with {0}', tv.partner))
  if (Object.keys(tv).length) out.tv = tv
  // The record hint is a sentence: its own line on the detailed look, never a chip. The set up
  // next is never rated yet ("RIR –"), so "Effort" on its own showed in no moment at all (owner,
  // TestFlight 67): then the last rated set of this exercise says how hard it was going. A rated
  // set with the effort button there needs no chip: the button says it ("RIR 2").
  const unrated = !!tv.effort && /–$/.test(tv.effort)
  if (unrated) {
    const last = lastEffort(e, setIdx)
    if (last != null) out.tv = { ...(out.tv || tv), effortLast: clip(t('Last set: {0}', effortText(S, last))) }
  }
  const effortChip = unrated ? (out.tv?.effortLast ? ['effortLast'] : []) : btns.includes('effort') ? [] : ['effort']
  const ck = details.flatMap(k => (k === 'effort' ? effortChip : [k])).filter(k => k !== 'pr' && (out.tv || tv)[k])
  if (ck.length) out.ck = ck
  const row = (() => { try { return viewRow(S, e.id, s) } catch { return s } })()
  const unit = (() => { try { return exUnitOf(S, e.id) } catch { return '' } })()
  if (kind === 'hold') {
    const sec = num(Number(row.sec)) ?? num(Number(e.target?.sec))
    if (sec != null) {
      out.sh = secText(sec)
      out.bg = out.sh + (Number(row.w) > 0 ? ` · ${fmtNum(Number(row.w))} ${unit}` : '')
    }
  } else if (kind === 'carry') {
    const m = num(Number(row.m)) ?? num(Number(e.target?.m))
    if (m != null) {
      out.sh = fmtMetres(m)
      out.bg = out.sh + (Number(row.w) > 0 ? ` · ${fmtNum(Number(row.w))} ${unit}` : '')
    }
  } else if (kind === 'cardio') {
    // Minutes and speed (or distance) as the big line; incline and level as details, so a long
    // treadmill line is not cut off on a small screen.
    const min = num(Number(row.min)) ?? num(Number(e.target?.min))
    if (min != null) out.sh = `${fmtNum(min)} min`
    const km = num(Number(row.km))
    const speed = num(Number(row.speed)) ?? num(Number(e.target?.speed))
    const parts = [min != null ? `${fmtNum(min)} min` : '', km > 0 ? fmtDist(km, distUnitOf(S)) : speed > 0 ? fmtSpeed(speed, speedUnitOf(S)) : '']
    if (parts.some(Boolean)) out.bg = parts.filter(Boolean).join(' · ')
    const extra = {}
    if (hasIncline(row)) extra.incline = t('{0}% incline', fmtNum(Number(row.incline)))
    if (hasLevel(row)) extra.level = t('Level {0}', fmtNum(Number(row.level)))
    if (Object.keys(extra).length) {
      out.tv = { ...(out.tv || {}), ...extra }
      out.ck = [...Object.keys(extra), ...(out.ck || [])]
    }
  } else if (kind === 'band') {
    const r = num(Number(row.r))
    const names = bandText(setBandsOf(s), bandsOf(S))
    if (r != null) {
      out.sh = `${fmtNum(Math.round(r))}×`
      out.bg = names ? `${fmtNum(Math.round(r))} × ${names}` : `${fmtNum(Math.round(r))}×`
    }
  } else if (!plain) {
    const r = num(Number(row.r))
    if (r != null) out.sh = `${fmtNum(Math.round(r))}×`
  }
  if (out.bg) out.bg = clip(out.bg, 40)
  if (out.sh) out.sh = clip(out.sh, 8)
  if (btns.length !== 1 || btns[0] !== 'log') out.b = btns
  // The first open set of a superset unit none of whose sets is ticked yet: a new exercise starts.
  const unit0 = supersetUnits(A.entries).find(u => u.includes(entryIdx)) || [entryIdx]
  if (!unit0.some(i => (A.entries[i]?.sets || []).some(x => x?.done))) out.fr = true
  if (G.show.picture) {
    const ex = EXIDX[e.id]
    const p = ex && ex.img ? stillPath(imgSrc(ex, figureOf(S))) : null
    if (p) out.img = p
  }
  const fields = [...new Set(btns.map(k => FIELD_OF[k]).filter(Boolean))]
  if (withAdj && fields.length) {
    const adj = adjustFor(S, A, entryIdx, setIdx, fields)
    if (Object.keys(adj).length) out.adj = adj
  }
  return out
}

const bytes = o => new TextEncoder().encode(JSON.stringify(o)).length

/** The effort of the last rated work set of entry `e` before set `setIdx`, or null. */
function lastEffort (e, setIdx) {
  for (let i = Math.min(setIdx, (e.sets || []).length) - 1; i >= 0; i--) {
    const x = e.sets[i]
    if (!x?.done || isWarmupRow(x)) continue
    const v = x.rir ?? x.rpe
    if (typeof v === 'number' && Number.isFinite(v)) return v
  }
  return null
}

/**
 * Trims until the activity fits ActivityKit's 4 KB: the − + lists of the sets after the current
 * one, then the farthest sets' stills, then the farthest sets, then the farthest exercises. If it
 * still does not fit (names of absurd length), the glance goes and the surfaces draw the classic card.
 */
export function fitLive (live) {
  const st = live.state
  const later = () => [...st.ahead, ...st.unitStarts]
  for (const x of later()) { if (bytes(live) <= LIVE_BUDGET) break; delete x.adj }
  for (const x of later().reverse()) { if (bytes(live) <= LIVE_BUDGET) break; delete x.img }
  while (bytes(live) > LIVE_BUDGET && (st.ahead.length || st.unitStarts.length)) {
    if (st.ahead.length > st.unitStarts.length) st.ahead.pop()
    else st.unitStarts.pop()
  }
  if (bytes(live) > LIVE_BUDGET && st.cur) { delete st.cur.adj; delete st.cur.tv; delete st.cur.ck }
  if (bytes(live) > LIVE_BUDGET) { delete st.g; delete st.tv; delete st.tl }
  return live
}

// The words the glance needs beyond the activity's fixed labels, in the page's language (`tl`),
// so the surfaces never need translations of their own: each button's name (for VoiceOver and
// Android's action titles) and a few headings.
function labelsFor (G) {
  const tl = {}
  const all = new Set(['log', 'restSkip', 'restAdd', 'finish'])
  for (const k of KINDS) for (const b of workButtons(G, k)) all.add(b)
  for (const k of KINDS) for (const b of workButtons(G, k, { bw: true })) all.add(b)
  for (const k of all) if (ACTIONS[k]) tl['a.' + k] = t(ACTIONS[k].label)
  if (tl['a.pause']) tl['a.resume'] = t('Resume')
  tl.nextEx = t('Next exercise')
  tl.elapsed = t('Time since start')
  tl.paused = t('Paused')
  return tl
}

/**
 * The activity's fixed part (`attributes`: what stays the same for the workout) and its state, or
 * null when no workout is running here. `timer` is the rest as useUI holds it; `hold` the hold
 * (`work`) and the count-in before one that starts by itself (`countIn`), also from useUI.
 */
export function buildLiveActivity (S, timer = null, hold = {}, ctx = {}) {
  const A = S && S.active
  if (!A || !Array.isArray(A.entries) || !A.entries.length || A.editingWorkoutId) return null
  const next = upcomingSets(S)
  let done = 0, total = 0
  for (const e of A.entries) for (const s of e?.sets || []) { total++; if (s?.done) done++ }
  // A circuit's clock (lib/circuit.js circuitClock) stands in for the rest and the hold it
  // replaces while it runs: its rests and get ready count down as a rest, its timed work as a hold.
  const cc = circuitClock(hold && hold.circuit)
  const rest = cc ? (cc.kind === 'rest' ? cc : null) : timer && !timer.ready && timer.kind !== 'switch' ? timer : null
  // A hold counting down, or the 3-2-1 before one (lib/auto-holds.js): the Lock Screen counts it
  // down like the rest, under its own word, and offers Stop auto beside Log set while a chain runs.
  const ci = !cc && hold && hold.countIn
  const wk = cc ? (cc.kind === 'hold' ? cc : null) : !ci && hold && hold.work ? hold.work : null
  const clock = ci || wk
  const auto = !!(ci || (wk && wk.auto) || (timer && !timer.ready && hold && hold.autoNext))
  const pair = accentPair(accentValue(S))
  let needs = null
  try { needs = liveNeeds(S) } catch { needs = null }
  // The first open set of each exercise after the current one, in the order the sets come.
  const starts = []
  for (const x of next) {
    if (x.unit === next[0].unit || starts.some(y => y.unit === x.unit)) continue
    if (starts.length >= LIVE_UNITS) break
    starts.push(x)
  }
  return fitLive({
    attributes: {
      v: LIVE_VERSION,
      wid: String(A.id || ''),
      start: num(A.start),
      accent: pair.accent,
      ink: pair.ink,
      labels: {
        // "Log set", not "Done": it ticks the set, and "Done" read like finishing the workout.
        done: t('Log set'),
        rest: t('Rest'),
        next: t('Up next'),
        allDone: t('All sets done'),
        restOver: t('Rest’s over. Next set!'),
        nextExercise: t('Next exercise'),
        skipRest: t('Skip rest'),
        // Sets are left, but the activity ran past the ones it carries (many taps, page asleep).
        openApp: t('Open openGym for the next set'),
        hold: t('Hold'),
        getReady: t('Get ready'),
        stopAuto: t('Stop auto'),
      },
    },
    state: {
      name: A.name || '',
      cur: next.length ? setView(S, A, next[0], needs, true) : null,
      ahead: next.slice(1, 1 + LIVE_AHEAD).map((x, i) => setView(S, A, x, needs, i === 0)),
      unitStarts: starts.map(x => setView(S, A, x, needs, true)),
      restEndsAt: rest && !rest.paused ? num(rest.endsAt) : null,
      restLeft: rest && rest.paused ? num(rest.left) : null,
      restTotal: rest ? num(rest.total) : null,
      holdEndsAt: clock && !clock.paused ? num(clock.endsAt) : null,
      holdLeft: clock && clock.paused ? num(clock.left) : null,
      holdTotal: clock ? num(clock.total) : null,
      holdKind: ci ? 'countin' : wk ? 'hold' : null,
      auto,
      done,
      total,
      ...(needs ? liveExtras(S, A, needs, ctx) : {}),
    },
  })
}

function liveExtras (S, A, needs, ctx) {
  const { G } = needs
  const g = { lk: G.look, el: G.show.elapsed, nx: G.show.next, rb: restButtons(G) }
  if (needs.sx.length) g.sx = needs.sx
  if (G.show.picture) g.pic = true
  const out = { g, tl: labelsFor(G) }
  const tv = sessionValues(S, A, needs.sx, ctx)
  if (Object.keys(tv).length) out.tv = tv
  if (tv.hr) out.hs = heartSource(A, ctx.live)
  if (isPaused(A)) out.paused = true
  return out
}
