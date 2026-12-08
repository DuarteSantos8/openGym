// Pure helpers over the state object S (ported 1:1 from the vanilla app).
import { syncSupersetMeta } from './superset-meta.js'
import { isOn } from './modules.js'
import { todayISO, isoOf, weekKey, weekStartOf, fmtNum } from './format.js'
import { fmtSpeed, speedUnitOf } from './speed.js'
import { cardioStartSpeed } from './cardio-kind.js'
import { fmtDist, fmtPace } from './distance.js'
import { setBandsOf, bandText, bandsOf, usesBands, withSetBands, nextBandsUp } from './bands.js'
import { hasIncline, inclineFrom, hasLevel, levelFrom } from './incline.js'
import { isCardio, isHold, isDistanceEx, isOneLimb, isBodyweightEq, isAssisted, betterWeight, exerciseOf } from './exercises.js'
import { barWeightFor } from './bar.js'
import { phaseForSet, modeForSet, modeForEntry, isWarmupRow, isFailureSet, isDropSet, isRestPauseSet, isTotalSet, normalizeMode, completedVolumeOf, hasCompletedWork, nextDropWeight, splitBurstReps, splitClusterReps, makeSideSet, isSideSet, syncSideAggregate, WEIGHT_ORIGIN_MANUAL, dropsOf, clustersOf } from './workout-model.js'
import { backoffAt, backoffStepOf, backoffWeights } from './backoff.js'
import { dbLoadOf, bellsIn, volumeFactor, historyAs, ownedFloor } from './dumbbells.js'
import { isRungRow, rungWeight } from './warmup-snap.js'
import { bodyLoadOf, bodyweightFor, countsBodyweight } from './bw-load.js'
const objectOf = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {}
// Completed-state-independent work rows whose authoritative mode matches the requested mode.
const workRowsForMode = (entry = {}, mode = 'reps') => {
  const source = objectOf(entry)
  const target = objectOf(source.target || source)
  const expectedMode = normalizeMode(mode, 'reps')
  return (Array.isArray(source.sets) ? source.sets : [])
    .filter(set => phaseForSet(set) === 'work' && modeForSet(set, target) === expectedMode)
}
// i18n-core, not i18n: this file is imported by mcp/, which is plain Node with no Vite and no
// React. i18n.js is the Vite half — import.meta.glob over the locale packs, useSyncExternalStore
// for the hook — and it re-exports this very `t` from core, so nothing changes here except what
// gets dragged along behind it.
import { t } from './i18n-core.js'
import { isoRun, ltrRun } from './bidi.js'
import { gymSplitView } from './gym-split.js'
import { queueNext, pinState, queueLiveOn } from './queue.js'
import { isPyramid, pyramidLabel, pyramidTargetAt, pyramidWeightAt, PYRAMID_MAX } from './pyramid.js'

// When a workout happened, as epoch ms: its own recorded start, else noon on its calendar day.
// Noon rather than midnight because `new Date('2026-09-22')` parses as UTC midnight, which any
// negative UTC offset drags back into the day before; noon survives every zone and DST shift.
// Several copies of this rule had drifted apart — some onto UTC midnight, some onto `||`, which
// throws away a legitimate start of 0 — and readers that feed the strength/recovery decay off it
// dated start-less history up to 14 h out, in a direction set by the reader's timezone. NaN when
// the workout carries neither a start nor a usable day.
export const workoutAt = w => {
  if (Number.isFinite(w?.start)) return w.start
  const day = w?.d
  return typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)
    ? new Date(day + 'T12:00:00').getTime()
    : NaN
}

// How an exercise is logged (issue #16). This used to be derived from the body part alone,
// which meant a plank or a farmer's carry could only be timed by filing it under cardio.
// A routine entry can now say so explicitly:
//   reps   — weight × reps      sets look like { w, r }
//   time   — a work duration    sets look like { sec, w }   (w = 0 for bodyweight)
//   cardio — duration + speed   sets look like { min, speed }
// Older cardio configs have min/speed but no mode. Keep reading those as cardio even if the
// catalogue later corrects the exercise's body part (e.g. jumping jacks, issue #678).
export function modeOf(cfg) {
  const m = cfg && cfg.mode
  if (m === 'reps' || m === 'time' || m === 'cardio' || m === 'distance') return m
  if (cfg?.min != null || cfg?.speed != null) return 'cardio'
  return isCardio(cfg && cfg.id) ? 'cardio' : 'reps'
}
export const isTimed = cfg => modeOf(cfg) === 'time'

// Two flags that ride on top of a mode rather than making new ones (issues #31/#32), because
// "bodyweight" and "per side" are true of a rep set and of a timed hold alike:
//   bodyweight — the exercise carries no load of its own, so `w` means *added* weight and is
//                asked for only once you say there is some. Seeded from the equipment field.
//                Spelled out rather than `bw`, which a workout already uses for the weigh-in
//                it was logged at — two different things one letter apart is a bug waiting.
//   side       — the exercise is unilateral. You still log what you did: 16, the total across
//                both sides. The split is derived for planning ("8 per side"), never entered
//                — a number that sometimes means one side and sometimes both is the thing
//                that made this ambiguous in the first place, and one rep count that always
//                means the same thing beats two that need a legend.
// Both are absent on every plan, workout and backup written before they existed, and absent
// reads as false, so nothing needs migrating.
export const isBw = cfg => (cfg && cfg.bodyweight != null ? !!cfg.bodyweight : isBodyweightEq(cfg && cfg.id))
export const isPerSide = cfg => !!(cfg && cfg.side)
// What one side did, for display only. Half of an odd total is shown as it falls (8.5) rather
// than rounded away: it means the sides were not even, which is worth seeing.
export const sideReps = reps => (reps || 0) / 2
// Unilateral work moves in pairs, so its rep target steps by two — 16, 18, 20 — and a total
// that stayed odd would put a rep on one side and not the other.
export const repStep = cfg => (isPerSide(cfg) ? 2 : 1)
// How many planned sets a count of logged work rows stands for: the inverse of buildSets, which
// lays a per-side timed hold out as one left and one right row per set. Without it a copy of
// such a session (Repeat today, Save as routine) read 2 sets as 4 and buildSets doubled them
// again. A pair with only one side logged still counts as its set.
export const setsFromRows = (cfg, rows) => {
  const n = Math.max(0, Number(rows) || 0)
  return modeOf(cfg) === 'time' && isPerSide(cfg) ? Math.ceil(n / 2) : n
}

// mm:ss for a work duration — seconds alone read badly past a minute ("90 s" vs "1:30").
/** Metres on screen: "40 m", "1.2 km" from a kilometre on. */
export function fmtMetres(m) {
  const v = Math.max(0, Number(m) || 0)
  return v >= 1000 ? `${fmtNum(Math.round(v / 10) / 100)} km` : `${fmtNum(Math.round(v))} m`
}

export function fmtSec(sec) {
  const n = Math.max(0, Math.round(Number(sec) || 0))
  return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0')
}

// How hard a set felt, if the profile logs it at all. Two scales for the same thing, kept in
// their own fields: RIR counts the reps still in the tank, RPE reads the same effort off a
// 10-point scale from the top (RPE 8 ≈ RIR 2). A set logged on one scale is never silently
// rewritten as the other — switching the setting changes what new sets ask for, nothing else.
// `min`..`max` is the range the stepper walks. RIR bottoms out at 0 (a set taken to failure);
// RPE bottoms out at 6, since the scale is only meaningful for working sets and anything
// lighter is a warm-up nobody rates.
export const EFFORT = {
  rir: { f: 'rir', hd: 'RIR', step: 0.5, min: 0, max: 10 },
  rpe: { f: 'rpe', hd: 'RPE', step: 0.5, min: 6, max: 10 }
}
// One tap of an effort stepper. Empty is not 0 — an unlogged effort must not become "went to
// failure" from one stray tap — so − on an empty cell leaves it empty, and + starts at the
// bottom of the scale and walks up from there in even steps. Stepping back off the bottom
// clears the cell again, so a mistap is undoable. null means "nothing logged"; the caller
// stores that by dropping the key rather than writing a null.
export function stepEffort(kind, cur, dir) {
  const e = EFFORT[kind]
  if (!e) return cur ?? null
  if (cur == null) return dir < 0 ? null : e.min
  const n = Math.round((cur + dir * e.step) * 100) / 100
  if (dir < 0 && n < e.min) return null
  // only the ceiling is enforced on the way up: a value typed below the floor (nothing stops
  // someone entering RPE 3) still steps in even increments instead of snapping to the floor.
  return dir > 0 ? Math.min(e.max, n) : Math.max(e.min, n)
}
// A typed effort is capped but not floored — clamping up while someone types "10" would turn
// the first keystroke into the floor and fight the input.
export const capEffort = (kind, v) =>
  (v == null || !EFFORT[kind] ? v : Math.min(EFFORT[kind].max, v))
// Which scale a profile logs. `showRir` is the boolean this replaced and is only consulted
// when the profile has no answer of its own — an explicit 'none' has to win over it, or a
// backup or another device that still carries the old flag would switch the column back on.
// Settings → Modules: with Effort off there is no column to rate in; the ratings already logged stay.
export const effortOf = S => {
  if (S && !isOn(S, 'effort')) return 'none'
  const e = S && S.effort
  return e === 'none' || EFFORT[e] ? e : (S && S.showRir ? 'rir' : 'none')
}
// Settings → Workout → Rate warm-ups too (#1374). On unless switched off: off leaves warm-up rows
// without an effort cell, so the column asks only about the sets that count.
export const warmupEffortOn = S => S?.warmupEffort !== false
// The "(RIR 2)" / "(RPE 8)" tail on a set summary, empty when nothing was logged.
const effortTail = s => {
  const k = s.rir != null ? 'rir' : s.rpe != null ? 'rpe' : null
  return k ? ` (${EFFORT[k].hd} ${fmtNum(s[k])})` : ''
}

// One-line summary of a logged set. `cfg` carries the mode when the caller has it (a routine
// entry or a workout entry); passing an id alone keeps the old body-part behaviour.
// `speedUnit` is the profile's (lib/speed.js speedUnitOf); without one a cardio set reads km/h.
// `wUnit` ('kg' or 'lb'), when given, is written next to every weight and spaces it from the reps,
// "87.5 kg × 8", so a copied or printed set cannot be read with the weight and the reps swapped.
// Without it a set reads as the screens show it, "87.5×8".
const EXPLICIT_MODES = new Set(['reps', 'time', 'cardio', 'distance'])
// In Arabic and Persian the whole label is one isolated run (lib/bidi.js): left to right when it
// is numbers and Latin, so "25×10 (RIR 2)" never turns into "10×25", and first-strong when it has
// words of the page's script in it, with every weight×reps inside it a left-to-right run of its
// own. Native surfaces (watch, Live Activity, tiles) take it through stripBidi.
export function setLabel(id, s, cfg, speedUnit, wUnit) {
  return isoRun(setLabelText(id, s, cfg, speedUnit, wUnit))
}
function setLabelText(id, s, cfg, speedUnit, wUnit) {
  // The id is the caller's when the config does not carry one: a freestyle target is built
  // without it, and modeOf would then fall back to 'reps' and print a run as "0×0".
  const c = cfg ? { ...cfg, id: cfg.id ?? id } : { id }
  let mode = modeOf(c)
  // A set saved by an older build carries no target with it; the set's own fields still say what
  // it was — seconds for a timed set, minutes for cardio — so those are not read back as "0 reps".
  if (!cfg && !(s.r > 0)) { if (s.min > 0 || s.speed > 0) mode = 'cardio'; else if (s.sec > 0) mode = 'time'; else if (s.m > 0) mode = 'distance' }
  // A target with no mode of its own takes it from the exercise, and an exercise can change: a
  // custom one moved to Cardio after months of rep sets read them all as "0 min @ 0 km/h", next
  // to the volume those same sets still count. A set with reps and nothing cardio was a rep set.
  if (!EXPLICIT_MODES.has(cfg?.mode) && mode !== 'reps' && s.r > 0 && !(s.min > 0 || s.speed > 0 || s.sec > 0)) mode = 'reps'
  // A set logged in metres reads as one even where the target says nothing of it.
  if (!EXPLICIT_MODES.has(cfg?.mode) && Number(s.m) > 0 && !(s.r > 0) && !(s.sec > 0)) mode = 'distance'
  // A treadmill grade rides along when the set has one (lib/incline.js); a flat set reads as it did.
  // A set logged by its distance (#887, lib/distance.js) reads as the distance and the pace.
  if (mode === 'cardio' && Number(s.km) > 0) {
    const du = speedUnit === 'mph' ? 'mi' : 'km'
    return [`${s.min || 0} min`, fmtDist(s.km, du), fmtPace(s, du)].filter(Boolean).join(' · ') + (hasIncline(s) ? ' · ' + t('{0}% incline', fmtNum(Number(s.incline))) : '') + (hasLevel(s) ? ' · ' + t('Level {0}', fmtNum(Number(s.level))) : '')
  }
  if (mode === 'cardio') return `${s.min || 0} min @ ${fmtSpeed(s.speed || 0, speedUnit)}` + (hasIncline(s) ? ' · ' + t('{0}% incline', fmtNum(Number(s.incline))) : '') + (hasLevel(s) ? ' · ' + t('Level {0}', fmtNum(Number(s.level))) : '')
  // A set taken to failure carries its "F" behind the numbers, the mark lifting logs use for it;
  // the history, the text export and the set menu all read it from here.
  const fail = isFailureSet(s) ? ' ' + t('F') : ''
  const amount = w => fmtNum(w) + (wUnit ? ' ' + wUnit : '')
  if (mode === 'time') return fmtSec(s.sec) + (s.w > 0 ? ` · ${amount(s.w)}` : '') + fail
  // A carry or a sled (Reddit, #1011): the distance, then the load, "40 m · 32".
  if (mode === 'distance') return fmtMetres(s.m) + (s.w > 0 ? ` · ${amount(s.w)}` : '') + fail
  const bw = isBw(c)
  // A dumbbell weight that says what it means (lib/dumbbells.js, issue #474) says it here too:
  // "20 each × 8" is one 20 in each hand, "40 total × 8" both together. Spaced like the "+10 × 12"
  // of added weight, since the number is no longer the whole load on its own. As entered, and a
  // one-arm exercise (one bell, so both meanings are the same number), read as they always did.
  const meaning = !bw && bellsIn(c) === 2 ? dbLoadOf(c.dbLoad) : null
  const load = (w, reps) => (bw ? ltrRun((w > 0 ? `+${amount(w)} × ` : '') + reps)
    : meaning === 'each' ? `${t('{0} each', amount(w || 0))} × ${reps}`
      : meaning === 'total' ? `${t('{0} total', amount(w || 0))} × ${reps}`
        : ltrRun(wUnit ? `${amount(w || 0)} × ${reps}` : `${fmtNum(w || 0)}×${reps}`))
  // A rest-pause set's reps read as its bursts, "60×10+4+2", the way the protocol is written
  // down. The row's own `r` is the total either way; a planned set's bursts already add up to it
  // (applyIntensifierPlan), while bursts added live sit on top of the activation set, which is
  // then whatever the total leaves over. Bursts that do not fit the total are not shown.
  // A planned set has no activation set in front of its bursts, so when its total was raised by
  // hand the leftover is not one: "60×2+6+3+2+1" read as a two-rep set nobody did. Which burst
  // the extra reps belong to is not known, so such a set reads as its plain total. The target
  // says whether the exercise plans rest-pause; a row added to it and given bursts live can only
  // be told apart by that, and reads as its plain total too, which is still what was lifted.
  const planned = c.intensifier?.type === 'restpause' || c.intensifier?.type === 'cluster'
  const repsOf = side => {
    const reps = side.r || 0
    const bursts = clustersOf(side).map(b => Number(b?.r) || 0).filter(r => r > 0)
    const sum = bursts.reduce((a, b) => a + b, 0)
    // A row planned since 1.4.6 carries its activation set in `r` (`act`, #1252), so what the
    // bursts leave over is that set, however it was edited.
    if (!bursts.length || sum > reps || (planned && side.act !== true && sum !== reps)) return reps
    return (reps > sum ? [reps - sum, ...bursts] : bursts).join('+')
  }
  // One side's "weight×reps" (or bodyweight "reps" / "+belt × reps"), the same shape a whole
  // straight set reads as — reused for each side of a unilateral set below. A drop-set's drops
  // follow it ("100×8 ↘ 80×6"): the volume of the workout counts them, so the list has to show
  // them, or the total includes weight nobody can see where it came from.
  const oneSide = side => {
    const drops = dropsOf(side).filter(d => (Number(d?.r) || 0) > 0)
    return load(side.w, repsOf(side)) + drops.map(d => ' ↘ ' + load(Number(d.w) || 0, Number(d.r))).join('')
  }
  // A conditioning movement's session total (#1855): the movement's reps for the session, split
  // not recorded. `row` is the flat row or one completed side of a per-side one.
  const totalOf = row => {
    const loadText = !(row.w > 0) ? ''
      : bw ? '+' + amount(row.w)
        : meaning === 'each' ? t('{0} each', amount(row.w))
          : meaning === 'total' ? t('{0} total', amount(row.w))
            : amount(row.w)
    return (loadText ? loadText + ' · ' : '') + t('{0} reps total · split not recorded', fmtNum(row.r || 0))
  }
  // A unilateral set logged per side (issue #60) reads "L 15×8 · R 15×7" — the asymmetry is the
  // whole point, so both sides are shown rather than a single combined total. A per-side total
  // says each completed side's reps are that side's session total, and hides a side not done.
  if (isSideSet(s)) {
    const partial = s.sides.L.done !== s.sides.R.done
    return ['L', 'R'].map(key => {
      const side = s.sides[key]
      const text = partial && !side.done ? '–' : (isTotalSet(s) ? totalOf(side) : oneSide(side)) + effortTail(side)
      return `${t(key)} ${text}`
    }).join(' · ') + (setBandsOf(s).length ? ' · ' + bandText(setBandsOf(s)) : '') + fail
  }
  // A conditioning movement's session total (issue #1855) is every rep of that movement in the
  // session, broken up however the athlete got through them, and the split is not recorded. It is
  // not one unbroken set, so it reads as a total rather than "40×125". The load keeps its own
  // each/total meaning and any bands, exactly as the straight-set label would have shown them.
  if (isTotalSet(s)) {
    return totalOf(s) + (setBandsOf(s).length ? ' · ' + bandText(setBandsOf(s)) : '') + fail + effortTail(s)
  }
  // Bands (lib/bands.js, Reddit): "15 × Red + Yellow", or "20×15 + Red" with a weight as well.
  const bands = setBandsOf(s)
  if (bands.length && !isSideSet(s)) {
    const names = bandText(bands)
    return (Number(s.w) > 0 && !bw ? `${load(s.w, repsOf(s))} + ${names}` : `${repsOf(s)} × ${names}`) + fail + effortTail(s)
  }
  // Bodyweight reads as what you did — "12", or "+10 × 12" once there is a belt involved —
  // rather than "0×12", which says a set was performed with no weight and means nothing.
  return oneSide(s) + fail + effortTail(s)
}
// Default config for a freshly added exercise. A catalogue hold starts timed; `modeOf` itself is
// left alone, so an entry saved without a mode (a plank logged as reps) still reads as it did.
// Cardio starts at a pace that fits what it is (lib/cardio-kind.js): a walk at 5 km/h, a run at 8.
// With the profile's state `S` it is a round number in the unit that profile reads (3 mph).
export function defaultConfig(id, mode, S) {
  const m = mode || (isHold(id) ? 'time' : isDistanceEx(id) ? 'distance' : modeOf({ id }))
  if (m === 'cardio') {
    const ex = exerciseOf(id)
    return { sets: 1, min: 20, speed: cardioStartSpeed(ex?.n, ex?.eq, speedUnitOf(S)) }
  }
  // Written only when it is true, so a barbell config is byte-for-byte what it was before
  // the flag existed and a plan file gains nothing it does not need.
  const bw = isBodyweightEq(id) ? { bodyweight: true } : {}
  if (m === 'time') return { sets: 3, sec: 45, weight: 0, mode: 'time', ...bw }
  if (m === 'distance') return { sets: 3, m: 20, weight: 0, mode: 'distance', ...bw }
  return { sets: 3, reps: 10, weight: 0, mode: 'reps', ...bw }
}
// How `id` was logged last time, for the next time it is picked: `time` when its work sets were
// all timed holds (no reps, a time), `side` when they were all per side. Read from the sets, not
// the settings, so an imported history counts too. Both false with no history, or for cardio.
export function lastLoggedShape(S, id) {
  // lastEntryFor keeps the done work sets only.
  const work = (S && id && !isCardio(id) ? lastEntryFor(S, id)?.sets : null) || []
  if (!work.length) return { time: false, side: false }
  return {
    time: work.every(s => !(s.r > 0)) && work.some(s => s.sec > 0),
    side: work.every(isSideSet),
  }
}
// What an exercise picked from the library starts with: `defaultConfig`, and per side for a
// one-arm or one-leg exercise, at ten reps a side (per-side reps are both sides' total). Kept out
// of `defaultConfig` itself, which is also spread under saved targets: a lift switched off per
// side is stored without the flag, and must not get it back. With the profile's state `S`, an
// exercise also starts the way it was logged last time (`lastLoggedShape`): a timed hold, per
// side, or both, unless `mode` names the mode.
export function pickedExerciseConfig(id, mode, S) {
  const last = lastLoggedShape(S, id)
  const cfg = ownStart(defaultConfig(id, mode || (last.time ? 'time' : undefined), S), S)
  if (!(isOneLimb(id) || last.side) || !('mode' in cfg)) return cfg
  return { ...cfg, side: true, ...(cfg.mode === 'reps' ? { reps: cfg.reps * 2 } : {}) }
}

// What a newly added exercise starts with, the profile's own pick (Settings → Workout → New
// exercises start with, QOL Q10): S.newExDefaults = { sets, reps, sec }, each optional, clamped.
// Not cardio, which starts as one block of time. Without a pick it is 3 × 10 and 3 × 0:45.
export const NEW_EX_DEFAULTS = { sets: 3, reps: 10, sec: 45 }
const NEW_EX_LIMITS = { sets: [1, 10], reps: [1, 50], sec: [5, 600] }
export function newExDefaultsOf(S) {
  const own = S?.newExDefaults && typeof S.newExDefaults === 'object' ? S.newExDefaults : {}
  const out = {}
  for (const [k, [lo, hi]] of Object.entries(NEW_EX_LIMITS)) {
    const v = Math.round(Number(own[k]))
    out[k] = Number.isFinite(v) && v >= lo ? Math.min(hi, v) : NEW_EX_DEFAULTS[k]
  }
  return out
}
function ownStart(cfg, S) {
  if (!S?.newExDefaults || !('mode' in cfg) || cfg.mode === 'distance') return cfg
  const d = newExDefaultsOf(S)
  return cfg.mode === 'time' ? { ...cfg, sets: d.sets, sec: d.sec } : { ...cfg, sets: d.sets, reps: d.reps }
}
// A double-progression range is stored as its top (`reps`) and its bottom (`repsMin`), and
// reads as the range it is: "8–12". Printing the top alone made "Reps from 10, up to 15" read
// as "2 × 15" in the plan and then open at 10. `fmt` formats each bound (a per-side split).
const hasRange = cfg => cfg.repsMin > 0 && cfg.repsMin < cfg.reps
const repsOf = (cfg, fmt = v => String(v)) => (hasRange(cfg) ? `${fmt(cfg.repsMin)}–${fmt(cfg.reps)}` : fmt(cfg.reps))

/** "2 × 10", "3 × 8–12", "2 × 0:45": what a plan asks for per set, without its load. */
export function setsRepsOf(cfg) {
  return isoRun(setsRepsText(cfg))
}
function setsRepsText(cfg) {
  const mode = modeOf(cfg)
  const n = cfg.sets || 1
  if (mode === 'cardio') return `${n} × ${cfg.min || 20} min`
  if (mode === 'time') return `${n} × ${fmtSec(cfg.sec || 45)}`
  if (mode === 'distance') return `${n} × ${fmtMetres(cfg.m || 20)}`
  if (isPyramid(cfg)) return pyramidLabel(cfg.pyramid)
  // Triple progression's set range reads as a range too: "3–5 × 8–12".
  const sets = cfg.setsMax > n ? `${n}–${cfg.setsMax}` : n
  return `${sets} × ${repsOf(cfg)}`
}

// One-line summary of a planned exercise ("3 × 10 · 60 kg"), shared by the routine editor
// and the plan export so a mode is described the same way everywhere. `speedUnit` as setLabel.
export function exLine(cfg, unit, speedUnit) {
  return isoRun(exLineText(cfg, unit, speedUnit))
}
function exLineText(cfg, unit, speedUnit) {
  const mode = modeOf(cfg)
  const n = cfg.sets || 1
  // Added weight reads as added: "+10 kg" on a dip belt, "60 kg" on a barbell.
  // Back-off sets read as the sequence they open at: "3 × 6 · 26 → 24 → 22 kg".
  const backoff = mode === 'reps' && cfg.weight > 0 ? backoffStepOf(cfg, unit) : 0
  const load = !cfg.weight ? ''
    : backoff ? ' · ' + ltrRun((isBw(cfg) ? '+' : '') + backoffWeights(cfg.weight, n, backoff).map(fmtNum).join(' → ') + ' ' + unit)
      : ' · ' + ltrRun((isBw(cfg) ? '+' : '') + fmtNum(cfg.weight) + ' ' + unit)
  if (mode === 'cardio') return `${n} × ${cfg.min || 20} min @ ${fmtSpeed(cfg.speed || 8, speedUnit)}` + (hasIncline(cfg) ? ' · ' + t('{0}% incline', fmtNum(Number(cfg.incline))) : '') + (hasLevel(cfg) ? ' · ' + t('Level {0}', fmtNum(Number(cfg.level))) : '')
  // A timed hold has no rep count to spell a split out of ("8/side" below) — "per side" says it
  // happens twice, once each side (buildWorkSets), rather than trying to divide a duration.
  if (mode === 'time' || mode === 'distance') return `${setsRepsOf(cfg)}${load}${isPerSide(cfg) ? ' · ' + t('per side') : ''}`
  // This is the line with room for it, so the split is spelled out: "3 × 16 · 8/side".
  const split = isPerSide(cfg) ? ' · ' + t('{0}/side', repsOf(cfg, v => fmtNum(sideReps(v)))) : ''
  return `${setsRepsOf(cfg)}${load}${split}`
}

// Drop superset ids that no longer have an adjacent partner (after unlink/reorder/remove).
export function cleanupSg(ex) {
  ex.forEach((e, i) => {
    // A circuit may be one exercise (a one-movement EMOM, lib/circuit.js): its tag stays.
    if (e.sg && !(ex[i - 1]?.sg === e.sg || ex[i + 1]?.sg === e.sg) && !e.sgCircuit) delete e.sg
  })
  // A superset's name and rest (#292) follow its members in and out of the group.
  syncSupersetMeta(ex)
}

// Return the contiguous run around an entry that shares its superset id. A repeated id in a
// separated part of the list is deliberately not included: the display semantics are adjacent
// entries sharing one id, not every entry that happens to carry that id.
function contiguousSgGroup(items, idx) {
  const sg = items[idx]?.sg
  if (!sg) return [idx]
  let first = idx
  let last = idx
  while (first > 0 && items[first - 1]?.sg === sg) first--
  while (last + 1 < items.length && items[last + 1]?.sg === sg) last++
  return Array.from({ length: last - first + 1 }, (_, i) => first + i)
}

function freshSg(items, first, second) {
  const base = `sg-${Math.min(first, second)}-${Math.max(first, second)}`
  let sg = base
  let n = 2
  while (items.some(e => e.sg === sg)) sg = `${base}-${n++}`
  return sg
}

// Purely pair two adjacent entries. Existing contiguous groups on either side are merged, so
// pairing the end of one group with the start of another produces one display unit. A caller can
// provide a group id (useful when restoring a known id); otherwise an existing id is preferred,
// with a deterministic unused id for two previously ungrouped entries.
export function pairAdjacent(items, first, second, groupId) {
  if (!Array.isArray(items)) throw new TypeError('Superset entries must be an array')
  if (!Number.isInteger(first) || !Number.isInteger(second) || !items[first] || !items[second]) {
    throw new RangeError('Superset entry indexes are invalid')
  }
  if (Math.abs(first - second) !== 1) throw new RangeError('Superset entries must be adjacent')

  const next = items.map(e => ({ ...e }))
  const left = Math.min(first, second)
  const right = Math.max(first, second)
  const group = groupId || next[left].sg || next[right].sg || freshSg(next, left, right)
  const members = new Set([...contiguousSgGroup(next, left), ...contiguousSgGroup(next, right)])
  members.forEach(i => { next[i].sg = group })
  return next
}

// Remove one entry from its superset and clean any ids that no longer have an adjacent partner.
// This is pure so the active workout can replace its entries atomically through the store.
export function unpairSuperset(items, idx) {
  if (!Array.isArray(items)) throw new TypeError('Superset entries must be an array')
  if (!Number.isInteger(idx) || !items[idx]) throw new RangeError('Superset entry index is invalid')
  const next = items.map(e => ({ ...e }))
  delete next[idx].sg
  next.forEach((e, i) => {
    if (e.sg && !(next[i - 1]?.sg === e.sg || next[i + 1]?.sg === e.sg)) delete e.sg
  })
  return next
}

/**
 * Is this completed entry excluded from progression / session read-back?
 *
 * "Excluded" moved from a whole-workout flag to a per-entry one (ENG-11): a rehab routine
 * combined with real work excludes only its own exercises. A legacy workout carries the
 * whole-workout flag and no per-entry field, so every one of its entries reads as excluded.
 * `noProg` is frozen onto the entry from its source routine's `excludeFromProgression` at
 * build time — editing the routine flag later never rewrites a saved session.
 */
export function entryExcluded(w, entry) {
  return w?.excludeFromProgression === true || entry?.noProg === true
}

/**
 * Which routine a saved entry was planned by — the "slot" its numbers belong to (issue #216).
 *
 * Every entry of a session started since combined days carries its own `rid`. A session saved
 * before that has none, and there the workout's routine stands in for all of its entries. The one
 * exception is a newer session in which some entries carry a `rid` and this one does not: that is
 * an exercise added to a freestyle session, and it belongs to no routine at all.
 */
export function entryRoutineId(w, en) {
  if (en?.rid) return en.rid
  if ((w?.entries || []).some(e => e && e.rid)) return null
  return [].concat(w?.routineIds ?? [])[0] ?? w?.routineId ?? null
}

// The entry for one exercise in one saved workout. With a routine id it is that routine's own
// entry — a combined A+B day can hold the same exercise twice, and the second one is not the
// first one's history. Without, the first one, as it always was.
const entryIn = (w, exId, rid) => (w.entries || []).find(e => e && e.id === exId && (!rid || entryRoutineId(w, e) === rid))

/**
 * Whether "last time" is the exercise's last session in any workout rather than in the routine
 * it is planned in (Settings → "Last time means", #770). Per routine by default: a heavy Monday
 * and a light Thursday keep their own numbers (#216). 'any' is for the lifter who trains the same
 * lift twice a week and wants Thursday to start from Monday. Read by the rows a session opens
 * with, the "Your last session" line and the progression baseline alike, so they never disagree.
 */
export const lastAcrossRoutines = S => S?.lastFrom === 'any'

/**
 * The last counting session of an exercise: `{ d, sets, target, rid?, planned? }`, or null.
 *
 * Given a routine id, the routine's own last session of it (issue #216): the same bench press in
 * a heavy day and a light day is two lines of progress, not one that zigzags between them. A
 * routine that has never trained the exercise falls back to its last session anywhere, so a new
 * or copied routine starts from what you actually lift rather than from nothing. With "Last time
 * means → Any workout" (lastAcrossRoutines) the routine is ignored and the newest session wins.
 */
export function lastEntryFor(S, exId, rid) {
  // An exercise kept per gym (#988, lib/gym-split.js) reads only this gym's (or brand's) sessions.
  S = gymSplitView(S, exId)
  if (rid && !lastAcrossRoutines(S)) {
    const own = lastEntryIn(S, exId, rid)
    if (own) return own
  }
  return lastEntryIn(S, exId, null)
}

function lastEntryIn(S, exId, rid) {
  const workouts = S.workouts || []
  for (let i = workouts.length - 1; i >= 0; i--) {
    const w = workouts[i]
    const en = entryIn(w, exId, rid)
    if (!en) continue
    // A session that does not count — a planned deload, or a rehab block merged into a real
    // session — is not "last time" for the next regular prescription: its reps and durations
    // must not seed the rows any more than its weight seeds the progression.
    if (entryExcluded(w, en)) continue
    // Work sets only. Every caller asks the same question — "what did you actually lift last
    // time" — to seed the next session's rows, to size a freestyle config, and to print "Last
    // time" on the card. A warm-up answers none of them: seeding position 0 from a 50% ramp row
    // walks the working weight DOWN a little every session, and counting the ramp rows makes a
    // 3x5 come back as a 5-set exercise. Warm-ups are already excluded from volume, records and
    // progression; this is the same rule one level up.
    const done = en.sets.filter(s => s.done && !isWarmupRow(s))
    // `target` is what the session prescribed; finished workouts carry it so labels and the
    // progression engine can read a session back the way it was logged. Older workouts have
    // none — modeOf() falls back to the body part for them, which is what they were.
    if (done.length) {
      const slot = entryRoutineId(w, en)
      // The entry's warm-up rows ride along (done or not — a warm-up that was in the finished
      // session is one the lifter set up) so "start from your last session" can carry them
      // over. `sets` stays work-only: every existing caller reads what it always read.
      const warmups = en.sets.filter(isWarmupRow)
      return { d: w.d, sets: done, target: en.target || null, ...(slot ? { rid: slot } : {}), ...(en.planned ? { planned: en.planned } : {}), ...(warmups.length ? { warmups } : {}) }
    }
  }
  return null
}

/** How long any single note may get: a few paragraphs, so the long form cues people keep in Hevy or
 *  Strong come over whole on import (D#876) instead of being cut mid-sentence. */
export const NOTE_MAX = 2000

/**
 * The most recent session note the user pinned for this exercise, or null.
 *
 * A note written mid-session is about that session — "shoulder twinged today". Some of them are
 * about the NEXT one instead: "go a notch narrower". The pin is how the user says which, at the
 * moment of writing, when they are the only one who knows. Pinned notes surface again the next
 * time the exercise comes up; unpinned ones stay in that day's history.
 *
 * Only the newest pinned note is returned: a pin is a message to your next self, and a stack of
 * them from six sessions ago is noise, not context.
 */
export function pinnedNoteFor(S, exId) {
  const workouts = S?.workouts || []
  // Editing a logged workout: its own pinned note is already in the editor, as that entry's
  // note, so it is not shown a second time as the note from last time. The key is the one
  // session-edit.js gives the editor (id, or day|start for a workout logged before ids).
  const editing = S?.active?.editingWorkoutId
  for (let i = workouts.length - 1; i >= 0; i--) {
    const w = workouts[i]
    if (editing != null && (w.id != null ? w.id : `${w.d}|${w.start}`) === editing) continue
    const en = (w.entries || []).find(e => e.id === exId)
    const note = (en?.note || '').trim()
    if (note && en.notePin) return { note, d: workouts[i].d }
  }
  return null
}

/** The standing note for an exercise — the one that is true every session. */
export const exNoteFor = (S, exId) => ((S?.exNotes || {})[exId] || '').trim() || null

// A freestyle exercise starts with the last target the user actually trained, rather than the
// generic config sheet defaults used when there is no history. The set rows themselves are still
// built by buildSets(), which copies each completed set by position; only the target shape and
// number of rows need to be seeded here so the config sheet and the rows agree.
export function freestyleConfig(S, cfg) {
  const last = lastEntryFor(S, cfg.id)
  if (!last) return { ...cfg }
  // What a dumbbell weight meant last time is that session's stamp, not a choice to copy: a
  // freestyle add follows the exercise's own setting as it is now (lib/dumbbells.js).
  const { dbLoad: _meant, ...lastTarget } = last.target || {}
  return {
    ...cfg,
    ...lastTarget,
    id: cfg.id,
    sets: Math.max(1, last.sets.length)
  }
}
export function bestWeightFor(S, exId, as) {
  // `as`: the meaning of a dumbbell weight to compare in (lib/dumbbells.js) — the session's own
  // when a set is judged as a record — so a past "40 total" is the 20 each it was. Without one,
  // every weight counts as logged, as it always did.
  const H = as ? historyAs(S, exId, as) : S
  // 0 means "nothing logged with a load yet" and must not win a min() for an assisted machine.
  let best = 0
  H.workouts.forEach(w => w.entries.forEach(e => {
    if (e.id !== exId) return
    const entryBest = bestWeightForEntry(e)
    if (entryBest > 0) best = best > 0 ? betterWeight(exId, best, entryBest) : entryBest
  }))
  return best
}
/**
 * The routines planned for a date, in merge order. Plural is the primary form now that a
 * weekday can hold several routines (`S.week[wd]` is `string[]`); the singular helpers below
 * are thin wrappers. `[]` — a stray empty array, or a key that is absent — all mean rest, so
 * "is this a rest day?" is `effectiveRoutineIds(S, iso).length === 0`.
 *
 * `S.dayPlan[iso]` stays scalar (a routine id, the `'rest'` sentinel, or undefined): the
 * per-date override and Start-time are single-pick. All array-tolerance is on `S.week`.
 *
 * A coach week (`S.queue`, lib/queue.js) has no weekdays: its sessions are done in order, and
 * the first undone one is today's session — so it goes in front of whatever the weekday
 * holds. The planner's own weekday pointers (a week applied before the queue existed) are
 * hidden behind it; routines you planned yourself ride along as a combined day. `today` is a
 * parameter so tests and the reminder builder can pin the clock; the override still wins.
 *
 * An override naming a queue session is a PIN (queue.js): the session is that day's, with the
 * weekday's own routines riding along as on any queue day, and the floating rule skips it on
 * other days. Once the session is done the pin is fulfilled and the day reads as if unpinned;
 * from today on, only when it was done in the pinned day's own week (pinState).
 */
export function effectiveRoutineIds(S, iso, today = todayISO()) {
  const ov = S.dayPlan[iso]
  if (ov === 'rest') return []
  const pin = pinState(S, ov, today, iso)
  if (!pin && ov && S.routines.some(r => r.id === ov)) return [ov]
  const wd = new Date(iso + 'T12:00:00').getDay()
  const weekday = [].concat(S.week[wd] || []).filter(id => S.routines.some(r => r.id === id))
  const q = pin === 'open' ? ov : queueNext(S, iso, today)
  // The planner's weekday pointers stay hidden on the queue's day even when it has no session for
  // it (every remaining one pinned to another day): those sessions have their days.
  const own = q || queueLiveOn(S, iso, today) ? weekday.filter(id => !S.queue.ids.includes(id)) : weekday
  return q ? [q, ...own] : own
}
export function effectiveRoutines(S, iso) {
  return effectiveRoutineIds(S, iso).map(id => S.routines.find(r => r.id === id)).filter(Boolean)
}
export const effectiveRoutineId = (S, iso) => effectiveRoutineIds(S, iso)[0] ?? null
export const effectiveRoutine = (S, iso) => effectiveRoutines(S, iso)[0] ?? null

/**
 * The next day that actually has something to train, looking forward from `iso` (exclusive).
 *
 * Takes a date string rather than reading the clock so callers and tests agree on "today".
 * A routine with no exercises does not count: starting one lands you in an empty session, so
 * it is not an answer to "what is next" (the same guard TabBar applies before starting). On a
 * combined day, any one routine with exercises makes the day trainable.
 * Returns null when the whole week is rest.
 *
 * Return shape carries `routines` (the whole day) plus `routine` = `routines[0]` for the
 * "what's next" label.
 */
export function nextTrainingDay(S, iso) {
  for (let i = 1; i <= 7; i++) {
    const d = new Date(iso + 'T12:00:00')
    d.setDate(d.getDate() + i)
    const nextIso = isoOf(d)
    const routines = effectiveRoutines(S, nextIso)
    if (routines.some(r => (r.ex || []).length)) {
      return { iso: nextIso, weekday: d.getDay(), routines, routine: routines[0] }
    }
  }
  return null
}
/**
 * Build the rows a planned exercise starts a session with: its work sets, preceded by however
 * many warm-up sets the routine asks for (`cfg.warmupSets`, 0 by default so an existing plan
 * behaves exactly as before).
 *
 * The warm-ups are stacked with insertWarmupRow, one call each, so the ramp is the same one
 * the in-session "Add warm-up set" button produces: each row halves the gap left to the work
 * weight, giving 50% / 75% / 87.5% for three, and never under the bar on a barbell lift
 * (barFloor). `options.step` is the exercise's loading step, passed in by the caller (see
 * insertWarmupRow for why this module cannot read it itself).
 */
export function buildSets(S, cfg, options = {}) {
  const rows = seedBands(S, cfg, buildWorkSets(S, cfg, options), options)
  const warm = Math.max(0, Math.min(MAX_PLANNED_WARMUPS, Math.round(cfg.warmupSets) || 0))
  if (!warm) return rows
  const mode = modeOf(cfg)
  let out = rows
  const floor = barFloor(S, cfg.id)
  for (let i = 0; i < warm; i++) out = insertWarmupRow(out, mode, cfg, options.step, floor)
  return out
}

/**
 * The bands each work row starts with (lib/bands.js, Reddit): last time's, set by set, else the
 * plan's (`cfg.bands`). Bands go up like double progression goes up in weight: once every work
 * set last time reached the top of the reps (the range's top, else the plan's reps), each row
 * moves to the next heavier band and starts again from the bottom of the range. An exercise
 * that also carries weight, or whose progression is off, keeps last time's bands.
 */
function bandSeed(S, cfg, options = {}) {
  if (!cfg || modeOf(cfg) !== 'reps' || !usesBands(S, cfg.id, cfg)) return null
  const plan = setBandsOf({ bands: cfg.bands })
  const last = options.useTarget ? null : lastEntryFor(S, cfg.id, options.rid)
  // Per-side sets keep one band choice for the pair (#1351), so they seed like any work set.
  const lastWork = last ? (last.sets || []).filter(x => !isWarmupRow(x)) : []
  const anyBands = lastWork.some(x => setBandsOf(x).length)
  if (!anyBands && !plan.length) return null
  const top = cfg.repsMax > 0 ? cfg.repsMax : cfg.reps
  const climb = anyBands && cfg.prog !== 'off' && !(cfg.weight > 0) && top > 0 && lastWork.every(x => !isSideSet(x) && Number(x.r) >= top)
  const from = cfg.repsMin > 0 ? cfg.repsMin : cfg.reps
  return { plan, lastWork, anyBands, climb, from }
}

/**
 * The reps a session restarts at because its bands go up (seedBands), else 0. The prescription
 * that runs after the rows are built (progression.js applyPrescription) would otherwise hand
 * out one rep more on top of the heavier band (night QA 146).
 */
export function bandClimbReps(S, cfg, options = {}) {
  const seed = bandSeed(S, cfg, options)
  if (!seed?.climb || !(seed.from > 0)) return 0
  const list = bandsOf(S)
  const first = setBandsOf(seed.lastWork[0])
  return first.length && nextBandsUp(first, list) ? seed.from : 0
}

export function seedBands(S, cfg, rows, options = {}) {
  const seed = bandSeed(S, cfg, options)
  if (!seed) return rows
  const { plan, lastWork, anyBands, climb, from } = seed
  const list = bandsOf(S)
  let wi = 0
  return rows.map(r => {
    if (isWarmupRow(r)) return r
    const prev = lastWork[wi] || lastWork[lastWork.length - 1]
    wi++
    let ids = anyBands ? setBandsOf(prev) : plan
    if (!ids.length) ids = plan
    if (!ids.length) return r
    if (climb) {
      const up = nextBandsUp(ids, list)
      if (up) return { ...withSetBands(r, up), ...(from > 0 ? { r: from } : {}) }
    }
    return withSetBands(r, ids)
  })
}

/** Beyond this a "warm-up" is its own workout; the config stepper stops here too. */
export const MAX_PLANNED_WARMUPS = 5

/**
 * The lightest warm-up a lift can have: the bar it is done with (bar.js barWeightFor, the
 * athlete's own bar weight included), 0 for anything without one. Half of a 55 lb press is
 * 25 lb, which no one can load onto a 45 lb bar, so a warm-up rung never goes under it.
 */
export const barFloor = (S, exId) => barWeightFor(S, exId) || 0

function buildWorkSets(S, cfg, options = {}) {
  const preferLast = !!options.preferLast
  const useTarget = !!options.useTarget
  // `lastEntryFor` now skips any entry that does not count — a planned deload, or a rehab
  // block merged into a real session (entryExcluded) — so the rows seed from the last
  // *counting* session without this function pre-filtering the history itself. `options.rid`
  // is the routine the rows are for: its own last session of the exercise comes first (#216).
  const last = lastEntryFor(S, cfg.id, options.rid)
  const n = Math.max(1, cfg.sets || 1)
  const mode = modeOf(cfg)
  const sets = []
  // A deload routine must use its own prescription instead of carrying regular-session values
  // into the workout. Other planned sessions read the weight from history (and the reps too,
  // unless the plan owns them — see planReps below).
  const prevAt = i => (!useTarget && last ? (last.sets[i] || last.sets[last.sets.length - 1]) : null)
  // `options.planReps`: a planned session opens at the routine's own reps, and history only
  // decides the weight (Settings → "Planned sessions start from", lib/session-start.js). Without
  // it every row copied last session's reps, so a plan edited from 15 to 10 — or trained at 15
  // once — kept opening at 15 while the routine still read "2 × 10" (#275). Freestyle has no
  // plan to own anything and keeps reproducing what you did (preferLast).
  const planReps = !!options.planReps && !preferLast && cfg.reps > 0

  if (mode === 'cardio') {
    for (let i = 0; i < n; i++) {
      const prev = prevAt(i)
      // The grade is last time's when it had one, else the routine's own (set in the exercise's
      // settings, Discord "can not set incline"): a flat walk last time never hides it.
      sets.push({ min: prev ? prev.min : (cfg.min || 20), speed: prev ? prev.speed : (cfg.speed || 8), ...inclineFrom(hasIncline(prev) ? prev : cfg), ...levelFrom(hasLevel(prev) ? prev : cfg), done: false })
    }
    return sets
  }
  if (mode === 'distance') {
    // A carry or a sled (Reddit, #1011): a load over a distance. Last time's metres and load
    // carry over when that was a distance set, else the plan's; no progression of its own yet.
    for (let i = 0; i < n; i++) {
      const prev = prevAt(i)
      const carried = prev && prev.m > 0 ? prev : null
      sets.push({ m: carried ? carried.m : (cfg.m || 20), w: carried ? (carried.w || 0) : (cfg.weight || 0), done: false })
    }
    return sets
  }
  if (mode === 'time') {
    // A timed hold has no rep count to split in half, so "per side" here means the whole hold
    // happens once per side rather than once total: the planned sets double (2 sets of 30s
    // becomes 2 left + 2 right, each still 30s) instead of the duration being divided. Plain
    // rows tagged with `side`, not the L/R sub-row pair reps uses (isSideSet) — there is only
    // one duration to log per row, not two independent values to track side by side.
    const count = isPerSide(cfg) ? n * 2 : n
    for (let i = 0; i < count; i++) {
      // Only carry a previous value over when it came from a timed set — switching an
      // exercise from reps to time must not seed the duration from a rep count.
      const prev = prevAt(i)
      const carried = prev && prev.sec > 0 ? prev : null
      const row = { sec: carried ? carried.sec : (cfg.sec || 45), w: carried ? (carried.w || 0) : (cfg.weight || 0), done: false }
      if (isPerSide(cfg)) row.side = i % 2 === 0 ? 'L' : 'R'
      sets.push(row)
    }
    return sets
  }
  const conf = (S.exWeights || {})[cfg.id]
  for (let i = 0; i < n; i++) {
    const prev = prevAt(i)
    const usable = prev && prev.r > 0 ? prev : null
    // The weight comes from the last session this routine trained (or any, for a routine that
    // never has). The confirmed working weight is keyed by exercise alone, so it is only the
    // fallback once there is no session to read: taken first, it handed a light day the heavy
    // day's number (#216). A progression policy overwrites this anyway (applyPrescription).
    // A deload uses the routine's target weight; a routine that never set one (weight 0) falls
    // back to the last regular load rather than prescribing an empty bar.
    const lastRegular = last ? (last.sets[i] || last.sets[last.sets.length - 1]) : null
    const w = useTarget
      ? (cfg.weight > 0 ? cfg.weight : (lastRegular && lastRegular.r > 0 ? lastRegular.w : cfg.weight))
      : usable ? usable.w : (conf && conf.w > 0 ? conf.w : cfg.weight)
    const row = { w, r: planReps || !usable ? cfg.reps : usable.r, done: false }
    // A conditioning total is the session's reps for the movement, not one set: repeating the
    // session copies it back as a total, never as a straight set holding whole-session reps.
    // Only when those reps come from the recorded total: a plan that owns its reps opens a
    // straight planned set at the plan's number, whatever the last session did.
    if (!planReps && isTotalSet(usable)) row.type = 'total'
    // Pyramid sets: the plan owns each set's own target; a max set opens at what you managed
    // in that same set last time, so the number to beat is already there.
    if (isPyramid(cfg)) {
      const target = pyramidTargetAt(cfg.pyramid, i)
      // A pyramid is never progressed, so a planned session builds it with `useTarget` and
      // `usable` is null there: the max set reads the same set last time directly.
      const seed = usable || (lastRegular && lastRegular.r > 0 ? lastRegular : null)
      if (target === PYRAMID_MAX) { row.r = seed ? seed.r : 0; row.max = true }
      else row.r = target
      // Each set's weight is the plan's own for that set, else what that same set lifted last
      // time. The flat `weight` is no pyramid field the editor shows, so it is only the first
      // session's fallback — ahead of history it handed every set one hidden number (#445).
      // Freestyle keeps reproducing what you did (preferLast) once there is something to copy.
      const planned = pyramidWeightAt(cfg, i)
      if (planned > 0 && !(preferLast && usable)) row.w = planned
      else if (useTarget && seed) row.w = seed.w
    }
    // A unilateral exercise logs each side on its own (issue #60): the row splits into L/R,
    // each seeded with half the total reps at the same weight. When "last time" was itself a
    // per-side set, carry its two sides over so an asymmetry you logged persists — both sides'
    // weights always, their reps only when the plan does not own them.
    // A flat total stays flat (a total has no split to divide), but a per-side total recorded
    // its sides, so repeating it carries them over: same per-side volume, still a total.
    const keepSides = !isTotalSet(row) || isSideSet(usable)
    if (isPerSide(cfg) && keepSides) sets.push(usable && isSideSet(usable) ? seedSideFromLast(row, usable, planReps) : makeSideSet(row))
    else sets.push(row)
  }
  return sets
}

// Seed a fresh per-side row from a previous per-side set: same reps/weight each side, nothing
// done, no effort carried (that is logged afresh each session). Falls back to an even split if
// the previous row was not actually per-side. With `planReps` the reps are the row's own —
// the plan's total, split the way makeSideSet splits it — and only the weights carry over.
function seedSideFromLast(row, prev, planReps) {
  const base = makeSideSet(row)
  if (!isSideSet(prev)) return base
  const carry = (s, key) => ({ w: Number(s?.w) || 0, r: planReps ? base.sides[key].r : Number(s?.r) || 0, done: false })
  return syncSideAggregate({ ...base, sides: { L: carry(prev.sides.L, 'L'), R: carry(prev.sides.R, 'R') } })
}

/**
 * Stamp every work row with the exercise's planned intensifier and pre-fill its drops/clusters,
 * already computed and editable — the plan designs the set, not a button pressed mid-workout.
 *
 * Must run AFTER applyPrescription: a drop-set's chain of drops is a percentage of each row's
 * own `w`, so it has to be computed from the final prescribed weight, not the pre-progression
 * one buildSets started from — otherwise a bumped working weight would leave stale, cheaper
 * drops sitting underneath it. `grid` puts each drop on a loadable weight (nextDropWeight).
 */
/** Whether a planned drop-set drops on the last work set only (`on: 'last'`) rather than on every one. */
export const dropsOnLast = x => !!x && x.type === 'dropset' && x.on === 'last'

export function applyIntensifierPlan(sets, cfg, grid) {
  return applyFailurePlan(shapeRows(sets, cfg, grid), cfg)
}

/**
 * "Last set to failure" (`cfg.lastToFailure`, written only when on): the last work row of a
 * freshly built exercise is marked as taken to failure, the way Greyskull's final set is an
 * AMRAP. Only that one row, and only a row not logged yet; every other row keeps what it had, so
 * a plan without the flag builds exactly the rows it always did. Runs inside applyIntensifierPlan,
 * the step every way of building an exercise's rows ends with, so none of them can forget it.
 */
export function applyFailurePlan(sets, cfg) {
  if (!cfg || cfg.lastToFailure !== true || modeOf(cfg) === 'cardio') return sets
  let last = -1
  sets.forEach((s, i) => { if (!isWarmupRow(s)) last = i })
  // A timed per-side hold is an L row and an R row that read as one set: both halves are the set.
  const from = last > 0 && sets[last]?.side === 'R' && sets[last - 1]?.side === 'L' ? last - 1 : last
  if (last < 0) return sets
  return sets.map((s, i) => (i >= from && i <= last && !s.done && !isTotalSet(s) ? { ...s, failure: true } : s))
}

function shapeRows(sets, cfg, grid) {
  const kind = cfg && cfg.intensifier && cfg.intensifier.type
  if (kind !== 'dropset' && kind !== 'restpause' && kind !== 'cluster') return sets
  if (kind === 'cluster') {
    // Every work set becomes a cluster set: its own reps cut into mini-sets of `size` at the same
    // weight, `restSec` between them (lib/workout-model.js isClusterSet). The sets, the warm-ups
    // and the progression stay what they were; only how each set is done changes.
    const size = Math.max(1, Math.round(cfg.intensifier.size) || 3)
    const restSec = Math.max(5, Math.round(cfg.intensifier.restSec) || 20)
    const cut = row => ({ ...row, type: 'restpause', cluster: true, clusters: splitClusterReps(row.r, size).map(r => ({ r, restSec })) })
    return sets.map(s => {
      if (isWarmupRow(s) || isTotalSet(s) || modeForSet(s) === 'time') return s
      if (isSideSet(s)) return syncSideAggregate({ ...s, type: 'restpause', cluster: true, sides: { L: cut(s.sides.L), R: cut(s.sides.R) } })
      return cut(s)
    })
  }
  if (kind === 'dropset') {
    const count = Math.max(1, Math.round(cfg.intensifier.count) || 1)
    const pct = cfg.intensifier.pct
    // Stamp a descending chain of drops onto a row (or one side of a per-side row): each drop is
    // pct% lighter than the last, at that row/side's own rep count.
    const withDrops = row => {
      const drops = []
      let w = row.w || 0
      for (let k = 0; k < count; k++) { w = nextDropWeight(w, pct, grid); drops.push({ w, r: row.r }) }
      return { ...row, type: 'dropset', drops }
    }
    // Reddit: "drop sets only on the last set, in the plan". `on: 'last'` stamps the last work
    // row only; without it every work row drops, as plans always did.
    let lastWork = -1
    sets.forEach((s, i) => { if (!isWarmupRow(s)) lastWork = i })
    const onlyLast = dropsOnLast(cfg.intensifier)
    return sets.map((s, i) => {
      if (isWarmupRow(s) || isTotalSet(s) || (onlyLast && i !== lastWork)) return s
      // A unilateral set drops per side (issue #60): stamp each side, then resync the aggregate.
      if (isSideSet(s)) return syncSideAggregate({ ...s, sides: { L: withDrops(s.sides.L), R: withDrops(s.sides.R) } })
      return withDrops(s)
    })
  }
  // Rest-pause trains as exactly two sets, not one per configured `sets` count: a warm-up at
  // the exercise's own configured reps, then a single rest-pause work set. Doing the full
  // activation+bursts protocol several times over isn't how rest-pause is actually trained, so
  // planning it replaces whatever buildSets built rather than stamping each of those rows.
  // The work row's own reps are the total — not "the total minus what the bursts carry" — and
  // the bursts are the full breakdown of that same total, down to the last one. See
  // extraVolumeOf/setTonnage: a rest-pause row's `clusters` are read-only display of how `r`
  // breaks down, not extra volume on top of it, precisely so this doesn't double-count.
  //
  // #1252 (rebuilt from @jclainezr's #1253): the activation set used to be a row of its own,
  // marked as a warm-up at the full working weight, so it left volume, records and progression,
  // and read "Warm-up". It is the start of the one work row now: `r` is the activation set plus
  // the bursts, `clusters` the bursts alone, and `act` says the leftover in front of the bursts
  // is that activation set (the label reads "60×8+4+2+1+1"). That is the shape bursts added live
  // already have. Warm-ups the plan asks for stay in front of it.
  const restSec = Math.max(5, cfg.intensifier.restSec || 15)
  const burstReps = Math.max(1, Math.round(cfg.intensifier.totalReps) || 1)
  const activation = Math.max(1, Math.round(cfg.reps) || 1)
  const warm = sets.filter(isWarmupRow)
  const source = sets.find(s => !isWarmupRow(s))
  const w = (source || sets[0] || {}).w || 0
  const rowOf = (weight, a, b) => ({ w: weight, r: a + b, done: false, type: 'restpause', act: true, clusters: splitBurstReps(b).map(r => ({ r, restSec })) })
  if (isPerSide(cfg)) {
    // Both numbers cover both limbs (issue #60), split the way makeSideSet splits a row's reps.
    const sideW = key => source?.sides?.[key]?.w ?? w
    const row = rowOf(w, activation, burstReps)
    return [...warm, syncSideAggregate({ ...row, sides: {
      L: rowOf(sideW('L'), Math.ceil(activation / 2), Math.ceil(burstReps / 2)),
      R: rowOf(sideW('R'), Math.floor(activation / 2), Math.floor(burstReps / 2)),
    } })]
  }
  return [...warm, rowOf(w, activation, burstReps)]
}

/**
 * The reps a rest-pause row asks for (#1252): its activation set and its bursts. A row planned
 * since 1.4.6 carries both in `r` (`act`); an older one was the bursts alone, behind a warm-up.
 */
export function restPauseGoal(target, row) {
  const bursts = Math.max(1, Math.round(target?.intensifier?.totalReps) || 1)
  const activation = Math.max(1, Math.round(target?.reps) || 1)
  if (isSideSet(row)) {
    const act = row.sides?.L?.act === true || row.act === true
    return (act ? activation : 0) + bursts
  }
  return (row?.act === true ? activation : 0) + bursts
}
export function workoutVolume(w, { warmups = false, bodyweight = 0 } = {}) {
  let v = 0
  // Count each completed limb at its own load, including drops. A rest-pause side's r already
  // includes its bursts. Unchecked limbs and warm-ups contribute no volume.
  // Warm-ups are excluded here as everywhere else. The config sheet promises it in so many
  // words ("left out of volume, records and progression") and every other consumer already
  // does it; this line was the one that did not, which only stopped being harmless when a
  // routine started planning warm-ups by default. The number is written into the saved
  // workout, so an inflated one would stay wrong forever.
  // A per-side row's mirror is `w = max(L, R), r = L + R` (workout-model syncSideAggregate) —
  // right for a headline, wrong for a product: 14×10 left and 12.5×6 right is 215, not 14×16.
  // Each side is its own weight × reps, with its own drops and bursts.
  // A dumbbell entry logged per bell counts both bells (volumeFactor, lib/dumbbells.js); every
  // other entry, and every one saved before the setting existed, counts its weight once.
  // `bodyweight` (#794, lib/bw-load.js) is the session's body weight when the profile counts it:
  // a pull-up rep then moves that times the exercise's share plus the belt, an assisted one the
  // share less the machine's help (never below 0). Reps sets only; a hold has no tonnage.
  ;(Array.isArray(w?.entries) ? w.entries : []).forEach(e => {
    const f = volumeFactor(e)
    const body = bodyweight > 0 ? bodyLoadOf(e?.id) : null
    const own = body ? bodyweight * body.share : 0
    ;(Array.isArray(e?.sets) ? e.sets : []).forEach(s => {
      if (!warmups && isWarmupRow(s)) return
      if (body && modeForSet(s, e.target) === 'reps') {
        v += body.assisted
          ? completedVolumeOf(withLoad(s, x => Math.max(0, own - x)))
          : completedVolumeOf(s) * f + completedVolumeOf(withLoad(s, () => own))
      } else v += completedVolumeOf(s) * f
    })
  })
  return v
}
// The same set with every load in it (the row, each side, each drop) mapped through `fn`.
const loadOf = (row, fn) => {
  if (!row || typeof row !== 'object') return row
  const out = { ...row, w: fn(Number(row.w) || 0) }
  if (Array.isArray(row.drops)) out.drops = row.drops.map(d => ({ ...d, w: fn(Number(d?.w) || 0) }))
  return out
}
const withLoad = (s, fn) => (isSideSet(s)
  ? { ...s, sides: { L: loadOf(s.sides.L, fn), R: loadOf(s.sides.R, fn) } }
  : loadOf(s, fn))
export { countsBodyweight }
// Settings → Units → "Count warm-ups in volume" (#719), off by default. The saved `vol` stays
// work sets only whatever it says, so the switch only changes what screens show and can be
// flipped back without rewriting a single workout.
export const countsWarmups = S => S?.volumeWarmups === true
// The volume a screen shows for one session: counted from its sets, so units and the warm-up
// switch always apply. A legacy record without entries only has its cached number.
// With "Count body weight in bodyweight lifts" on (#794) the session's body weight goes in too.
export function sessionVolume(w, S) {
  if (Array.isArray(w?.entries)) {
    const bodyweight = countsBodyweight(S) ? bodyweightFor(w, S) : 0
    return Math.max(0, Number(workoutVolume(w, { warmups: countsWarmups(S), bodyweight })) || 0)
  }
  const v = Number(w?.vol)
  return Number.isFinite(v) ? Math.max(0, v) : 0
}
// Everything ever lifted, the Stats tile (Discord): each session counted the way it shows.
export const lifetimeVolume = S => (Array.isArray(S?.workouts) ? S.workouts : []).reduce((n, w) => n + sessionVolume(w, S), 0)
// Finished sessions carry their canonical local calendar day in `d`. Keep it aligned with
// History/calendar readers, and use the local start timestamp only for older records whose date
// is missing or malformed. Invalid records stay out of the activity map.
const timestampOf = value => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim()) {
    const n = Number(value)
    return Number.isFinite(n) ? n : null
  }
  return null
}
export function workoutDay(w) {
  const day = String(w?.d || '')
  if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    const date = new Date(day + 'T12:00:00')
    if (isoOf(date) === day) return day
  }
  const start = timestampOf(w?.start)
  if (start !== null) {
    const date = new Date(start)
    if (!Number.isNaN(date.getTime())) return isoOf(date)
  }
  return null
}

// Duration is derived from the completed session timestamps rather than a cached display value.
export function workoutDuration(w) {
  const start = timestampOf(w?.start)
  const end = timestampOf(w?.end)
  return start !== null && end !== null ? Math.max(0, end - start) : 0
}

// A unilateral row counts as two toward the "x / y sets" progress — one per side — since each
// side is logged and ticked on its own (issue #60). Every other row counts as one.
export const setUnits = s => (isSideSet(s) ? 2 : 1)
// How many of a row's units are done: both sides independently for a per-side row, else 0/1.
export const doneUnits = s => (isSideSet(s) ? (s.sides.L.done ? 1 : 0) + (s.sides.R.done ? 1 : 0) : (s.done ? 1 : 0))
// Total completion-units across a session's rows (both sides of every unilateral set counted).
export const setUnitsTotal = entries => (entries || []).reduce((n, e) => n + (e.sets || []).reduce((m, s) => m + setUnits(s), 0), 0)

export function setsDone(w) {
  let n = 0
  w.entries.forEach(e => e.sets.forEach(s => { n += doneUnits(s) }))
  return n
}
export function setsDoneActive(A) {
  let n = 0
  if (A) A.entries.forEach(e => e.sets.forEach(s => { n += doneUnits(s) }))
  return n
}
export const lastBW = S => (S.bodyweight.length ? S.bodyweight[S.bodyweight.length - 1] : null)

// Group consecutive items sharing a superset id (sg) into "units" of indices.
// items may be routine exercises ({sg}) or active-workout entries ({sg}).
export function supersetUnits(items) {
  const units = []
  items.forEach((e, i) => {
    const prev = items[i - 1]
    if (i > 0 && e.sg && prev && prev.sg && e.sg === prev.sg) units[units.length - 1].push(i)
    else units.push([i])
  })
  return units
}

// A saved session's entries in the sections its detail sheet shows: one per routine (by `rid`, in
// the order each first appears), the entries with no routine together, and inside each section its
// superset units. Indexes point into `entries`. A superset never spans two sections — in a combined
// session the last exercise of one routine can be paired with the first of the next, and they are
// read back apart, each under its own routine. The detail sheet and "Copy as text" both group a
// workout through this, so the text never shows a superset the sheet does not.
export function sessionSections(entries) {
  const list = Array.isArray(entries) ? entries : []
  const sections = []
  list.forEach((e, i) => {
    const rid = e?.rid || null
    let section = sections.find(x => x.rid === rid)
    if (!section) { section = { rid, items: [] }; sections.push(section) }
    section.items.push(i)
  })
  return sections.map(({ rid, items }) => ({
    rid, items, units: supersetUnits(items.map(i => list[i])).map(unit => unit.map(k => items[k])),
  }))
}

// Move the selected occurrence's complete display unit by one neighbouring unit. Returning a
// new array keeps this helper pure; the caller decides how to persist it. Index identity matters
// here because the same exercise id may appear more than once with different setup.
export function moveSupersetUnit(items, index, direction) {
  if (!Array.isArray(items) || (direction !== -1 && direction !== 1)) return null
  const units = supersetUnits(items)
  const source = units.findIndex(unit => unit.includes(index))
  const target = source + direction
  if (source < 0 || target < 0 || target >= units.length) return null
  const reordered = [...units]
  const selected = reordered[source]
  reordered[source] = reordered[target]
  reordered[target] = selected
  return reordered.flat().map(i => items[i])
}
// The routine editor's up/down arrows (#377). A member of a superset moves inside it, past the
// next member; at the superset's edge it leaves it — its position kept, its `sg` dropped — so the
// next press moves it on as an exercise of its own. Anything else (a single exercise, a lone
// leftover `sg`) moves as a whole unit, as moveSupersetUnit does: it jumps a superset and never
// joins one (that is the link button's job). Moving a whole superset is left to drag. Returns the
// new list — entries that change are copies, the others keep their identity — or null when the
// press would do nothing. A superset left with one member is dissolved here, like cleanupSg would.
export function moveRoutineEntry(items, index, direction) {
  if (!Array.isArray(items) || (direction !== -1 && direction !== 1)) return null
  if (!Number.isInteger(index) || index < 0 || index >= items.length) return null
  const group = contiguousSgGroup(items, index)
  if (group.length < 2) return moveSupersetUnit(items, index, direction)
  const next = items.slice()
  const other = index + direction
  if (group.includes(other)) {
    next[index] = items[other]
    next[other] = items[index]
    return next
  }
  const { sg, ...left } = items[index]
  next[index] = left
  const rest = group.filter(i => i !== index)
  if (rest.length === 1) {
    const { sg: _gone, ...alone } = items[rest[0]]
    next[rest[0]] = alone
  }
  return next
}
export function unitOf(units, idx) { return units.find(u => u.includes(idx)) || [idx] }

// The week streak, with its freezes and badges, lives in lib/streak.js.
export { streakWeeks } from './streak.js'

/**
 * Cascade an explicit work-set load edit through the later inherited work sets.
 *
 * Missing `weightOrigin` is inherited for compatibility with existing sessions. A row or side
 * marked `manual` is an explicit exception, so it stays put even when it is heavier or lighter.
 * `side` narrows a per-side edit to one limb; without it both limbs are eligible independently.
 * Completed rows (and completed limbs) never get rewritten. Clearing an inherited load removes
 * its `w` key just like a direct edit.
 *
 * Only a work-set edit cascades, and only onto work sets. Warm-ups are a ramp (buildSets), each
 * rung its own load, so editing one rung leaves the rungs after it where they were (setting
 * warm-up 1 of a 60/90/105 ramp to 65 used to turn it into 65/65/65).
 *
 * `backoffStep` (an entry built with back-off sets, lib/backoff.js): each later work row lands
 * one more step below the edited one rather than at the same load, so 26 → 27.5 on the top set
 * makes the back-off sets 25.5 and 23.5, not 27.5 three times.
 *
 * `opts.prev` (#1166): the edited row's weight before the edit. With it, only a later row that
 * still holds that same weight is inherited and follows; a row with a load of its own (a pyramid's
 * 70/85/100/110, or each set's weight carried from last time) keeps it. Without it, every later
 * undone row follows, as before. Back-off rows always follow, since they hang off the edited one.
 */
export function cascadeWeight(rows, from, value, side, backoffStep = 0, opts = {}) {
  const source = rows[from]
  if (!source || isWarmupRow(source)) return rows.slice()
  const sides = isSideSet(source) ? (side ? [side] : ['L', 'R']) : null
  const next = rows.slice()
  const stepDown = backoffStep > 0 && value != null
  const byPrev = !stepDown && opts != null && Object.prototype.hasOwnProperty.call(opts, 'prev')
  const sameW = (a, b) => (a == null || a === '' ? b == null || b === '' : Number(a) === Number(b))
  const inherits = w => !byPrev || sameW(w, opts.prev)
  let k = 0
  const setWeight = row => {
    const out = { ...row }
    if (value == null) delete out.w
    else out.w = stepDown ? backoffAt(value, k, backoffStep) : value
    return out
  }
  const setSideWeight = (row, key) => {
    const current = row.sides?.[key]
    if (!current || current.done === true || current.weightOrigin === WEIGHT_ORIGIN_MANUAL || !inherits(current.w)) return row
    const nextSide = setWeight(current)
    return syncSideAggregate({ ...row, sides: { ...row.sides, [key]: nextSide } })
  }
  for (let j = from + 1; j < next.length; j++) {
    const row = next[j]
    if (isWarmupRow(row)) continue
    // How many work sets below the edited one this row sits, done or not: a logged set in
    // between still holds its place in the sequence.
    k++
    if (sides) {
      if (!isSideSet(row)) continue
      let out = row
      for (const key of sides) out = setSideWeight(out, key)
      next[j] = out
    } else if (!isSideSet(row) && !row.done && row.weightOrigin !== WEIGHT_ORIGIN_MANUAL && inherits(row.w)) {
      next[j] = setWeight(row)
    }
  }
  return next
}

/**
 * Insert a warm-up row at the end of the warm-up block, ramping toward the working weight.
 *
 * Each added row halves what is left between the last warm-up and the first work set, so the
 * first one lands at half the working weight, a second at three quarters, and so on — and a
 * row you edited by hand is what the next one ramps from. `step` is the exercise's own loading
 * step (progression.js's defaultIncrement, passed in by the caller so this module keeps no
 * dependency on progression — that one already imports from here): a warm-up you cannot
 * actually load onto the bar is noise.
 *
 * The reference is the first WORK row, never `rows[at - 1]` alone: for the first warm-up
 * `at` is 0, and reading `rows[-1]` used to fall through to the *last* row — the heaviest
 * work set — so "add warm-up set" handed you a full-weight set to correct by hand.
 */
/**
 * Recompute the warm-up block so it ramps toward the weight the work rows ACTUALLY carry.
 *
 * buildSets prepends the warm-ups before a prescription is applied, and applyPrescription
 * deliberately rewrites work rows only — so without this the ramp still aims at last
 * session's weight. On a deload that put the last warm-up above every work set, which is
 * the exact opposite of what a warm-up is for.
 *
 * A warm-up already logged keeps its weight and becomes what the next one ramps from: it
 * happened, and rewriting performed work is data loss. Entries with nothing to ramp toward
 * — cardio, bodyweight, an unloaded hold — are returned untouched. `floor` is the lift's bar
 * (barFloor): no open warm-up is ramped under it.
 */
// A warm-up rung rounded down to something loadable: the step's grid, or — when `step` is the
// list of dumbbells the profile owns (lib/dumbbells.js ownedWeightsFor, issue #376) — the
// heaviest bell at or under it.
// A function is the gym's own plates (plates.js dropGrid), the heaviest load at or under `x`.
// 1e-9 and the rounding: with a 0.1 step, 52.3 / 0.1 is 522.999… and 3 × 0.1 is 0.30000000000000004.
const rungDown = (x, step) => (typeof step === 'function' ? step(x) : Array.isArray(step) ? ownedFloor(step, x) : Math.round(Math.floor(x / step + 1e-9) * step * 1000) / 1000)

// An assistance machine (exercises.js isAssisted) ramps from the other side: the stack carries
// part of your body weight, so less load is harder, and halving it made the warm-up harder than
// the work sets. Its warm-ups give MORE help instead: the first at 1.5× the work weight, each
// next one halving what is left down to it, rounded UP to the step (a notch more help is still a
// warm-up). `from` is the warm-up before it, 0 for the first. The step is never a dumbbell list
// here (ownedWeightsFor), but should one arrive the rung is kept as is rather than snapped down.
function assistedRung(from, to, step) {
  const top = from > 0 ? from : 2 * to
  if (!(top > to)) return to
  const x = to + (top - to) / 2
  if (Array.isArray(step) || typeof step === 'function') return x
  return Math.max(to, Math.round(Math.ceil(x / step - 1e-9) * step * 1000) / 1000)   // 1e-9: 37.5 / 2.5 must stay 15, not 16
}

// `keep` says which rows stay as they are: a logged one always (rewriting performed work is data
// loss), and during a workout a rung you typed yourself too (liveReramp below).
export function rerampWarmups(rows, step = 2.5, floor = 0, assisted = false, keep = row => row.done) {
  const firstWork = rows.findIndex(x => !isWarmupRow(x))
  if (firstWork <= 0) return rows
  const target = rows[firstWork].w || 0
  if (!(target > 0)) return rows
  const out = rows.slice()
  let from = 0
  for (let i = 0; i < firstWork; i++) {
    if (keep(out[i])) { from = out[i].w || 0; continue }
    // A rung of a generated or saved block (lib/warmup-ramp.js) keeps its own share of the work
    // weight instead of halving the gap: 60% stays 60% of whatever the work set now weighs.
    const w = isRungRow(out[i]) && !assisted
      ? rungWeight(out[i], target, step, floor)
      : assisted
      ? assistedRung(from, target, step)
      : target > from
        ? Math.min(target, Math.max(0, floor, rungDown(from + (target - from) / 2, step)))
        : target
    // A per-side warm-up ramps the same bar for both limbs: set each side's weight and resync
    // the aggregate, so the L/R rows and the row's own `w` agree. A straight row sets `w` alone.
    out[i] = isSideSet(out[i])
      ? syncSideAggregate({ ...out[i], sides: { L: { ...out[i].sides.L, w }, R: { ...out[i].sides.R, w } } })
      : { ...out[i], w }
    from = w
  }
  return out
}

/**
 * The open warm-ups re-aimed at the work weight after it changed mid-workout (#156): bump the first
 * work set from 100 to 110 and the rungs you have not done yet follow it. A warm-up already
 * logged, or one you set yourself, stays exactly as it is.
 */
export const liveReramp = (rows, step, floor = 0, assisted = false) =>
  rerampWarmups(rows, step, floor, assisted, row => row.done || hasCompletedWork(row) || row.edited === true)

export function insertWarmupRow(rows, mode, target, step = 2.5, floor = 0) {
  const firstWork = rows.findIndex(x => !isWarmupRow(x))
  const at = firstWork === -1 ? rows.length : firstWork
  const prev = at > 0 ? rows[at - 1] : null            // the warm-up this one ramps from
  const work = firstWork === -1 ? null : rows[firstWork]
  const rampTo = to => {
    const from = prev ? (prev.w || 0) : 0
    // Nothing to ramp toward: bodyweight, cardio, a timed hold with no load.
    if (!(to > 0)) return 0
    if (isAssisted(target)) return assistedRung(from, to, step)
    // Already at or past the work weight — which happens when a warm-up was edited by hand
    // above it. Returning `from` here handed the next warm-up that same too-heavy number and
    // let it propagate down the block. A warm-up is never heavier than the set it warms up for.
    if (to <= from) return to
    // Rounded DOWN to the step: a warm-up that lands a notch light costs nothing, one that
    // lands a notch heavy is a set you have to strip plates off before you can use it. Never
    // under `floor` (barFloor), and never over the work weight even when the bar is heavier.
    return Math.min(to, Math.max(0, floor, rungDown(from + (to - from) / 2, step)))
  }
  const warm = mode === 'cardio'
    ? {
      min: prev ? prev.min : (work ? work.min : (target.min || 20)),
      speed: prev ? prev.speed : (work ? work.speed : (target.speed || 8)),
      ...inclineFrom(prev || work),
      ...levelFrom(prev || work),
      done: false, phase: 'warmup', warmup: true,
    }
    : mode === 'distance'
      ? {
        m: prev ? prev.m : (work ? work.m : (target.m || 20)),
        w: rampTo(work ? (work.w || 0) : (target.weight || 0)),
        done: false, phase: 'warmup', warmup: true,
      }
    : mode === 'time'
      ? {
        sec: prev ? prev.sec : (work ? work.sec : (target.sec || 45)),
        w: rampTo(work ? (work.w || 0) : (target.weight || 0)),
        done: false, phase: 'warmup', warmup: true,
      }
      : {
        w: rampTo(work ? (work.w || 0) : (target.weight || 0)),
        r: work ? work.r : (prev ? prev.r : target.reps),
        done: false, phase: 'warmup', warmup: true,
      }
  // A unilateral exercise warms up per side too (issue #60): the warm-up row splits into L/R
  // like the work sets it ramps toward, each side logged and ticked on its own with its own
  // reps and effort. The reps `r` above is the combined total (the work set's, or the plan's
  // even target), so makeSideSet halves it the same way a work row is split; both sides share
  // the ramped weight. Only reps-mode warm-ups split — a timed hold or a cardio warm-up is not
  // per-side. makeSideSet spreads the row, so `phase`/`warmup` carry onto the side set.
  const warmRow = mode === 'reps' && isPerSide(target) ? makeSideSet(warm) : warm
  const next = rows.slice()
  next.splice(at, 0, warmRow)
  return next
}

// The set-number menu's "Make it a warm-up set": the row takes the shape insertWarmupRow gives a
// warm-up (its weight, reps and tick kept; drops, bursts, sides and effort dropped, since a
// warm-up has none) and moves to the end of the warm-ups, so it is numbered, rested and left out
// of progression and records like any other warm-up. A row that is one already is left alone.
// It is a warm-up you chose, so it is marked `edited` (workout-model.js markWarmupEdited).
// Only a straight set: a warm-up is one weight times one rep count, so a drop set would lose its
// drops and a rest-pause row would add its bursts into one inflated rep count. A per-side row
// (#575) stays per side, the way insertWarmupRow adds a warm-up to a unilateral exercise: each
// side keeps its own weight, reps and tick, so it can be made a work set again with nothing lost.
export const canBeWarmup = row => !!row && !isWarmupRow(row) && !isDropSet(row) && !isRestPauseSet(row)

// It is still the same set: its id (what the watches name it by, #1162), when it was ticked and
// edited, and the heart rate measured on it stay. Without the id a late tick or correction from a
// watch finds no such row and adds a second one, and the set is saved twice.
function keepIdentity(warm, src) {
  for (const k of ['sid', 'at', 'eat', 'hr', 'restHr']) if (src[k] != null) warm[k] = src[k]
}

export function makeWarmupAt(rows, i) {
  const src = rows[i]
  if (!canBeWarmup(src)) return rows
  if (isSideSet(src)) {
    const side = v => ({ w: v.w || 0, r: v.r, done: !!v.done })
    const warm = syncSideAggregate({ phase: 'warmup', warmup: true, edited: true, sides: { L: side(src.sides.L), R: side(src.sides.R) } })
    keepIdentity(warm, src)
    return placeRow(rows, i, warm)
  }
  const warm = { w: src.w || 0, r: src.r, done: !!src.done, phase: 'warmup', warmup: true, edited: true }
  keepIdentity(warm, src)
  return placeRow(rows, i, warm)
}
// And back: "Count it as a working set" makes it the first work set.
export function makeWorkAt(rows, i) {
  const src = rows[i]
  if (!src || !isWarmupRow(src)) return rows
  const { phase, warmup, edited: _edited, ...work } = src
  return placeRow(rows, i, work)
}
// Takes row i out and puts `row` where the work sets begin.
const placeRow = (rows, i, row) => {
  const next = rows.filter((_, j) => j !== i)
  const firstWork = next.findIndex(x => !isWarmupRow(x))
  next.splice(firstWork === -1 ? next.length : firstWork, 0, row)
  return next
}

/** The rows one set takes up at `i`: a timed per-side hold is an L row and an R row that read
 *  as one set number (addSet pushes them as a pair), so taking one out takes its partner too.
 *  Anything else is the row alone. Returns [start, count]. */
export function setSpanAt(rows, i) {
  const row = rows[i]
  if (row?.side === 'L' && rows[i + 1]?.side === 'R') return [i, 2]
  if (row?.side === 'R' && rows[i - 1]?.side === 'L') return [i - 1, 2]
  return [i, 1]
}


// What a copied set leaves behind (v1.3.11, swipe right or "Copy this set"): the tick and when it
// happened, a hold's set-aside plan, the manual-weight marker (the copy follows a weight change
// above it like any inherited row) and the drop/burst sub-rows, which belong to the set that was
// actually done, and so does the set's form video (lib/set-videos.js). Weight, reps, time,
// speed, effort, the warm-up phase, a pyramid's Max and the side layout all come along.
const NOT_COPIED = ['done', 'at', 'planSec', 'weightOrigin', 'type', 'drops', 'clusters', 'media']
const bare = src => {
  const out = { ...src }
  for (const k of NOT_COPIED) delete out[k]
  return out
}
function copyOfRow(src) {
  if (isSideSet(src)) {
    const side = sd => ({ ...bare(sd), done: false })
    return syncSideAggregate({ ...bare(src), sides: { L: side(src.sides.L), R: side(src.sides.R) }, done: false })
  }
  return { ...bare(src), done: false }
}

/** "One more like this one": a copy of row `i` right below it, unticked and without sub-rows.
 *  A timed per-side hold is planned as an L row then an R row (buildSets), so copying either
 *  half copies the pair and puts it after the pair, keeping every L next to its R. */
export function copySpanAt(rows, i) {
  const work = r => r && !isWarmupRow(r) ? r.side : null
  const start = work(rows[i]) === 'R' && work(rows[i - 1]) === 'L' ? i - 1 : i
  const end = work(rows[start]) === 'L' && work(rows[start + 1]) === 'R' ? start + 1 : start
  return { start, end }
}
export function copyRowAt(rows, i) {
  if (!rows[i]) return rows.slice()
  const { start, end } = copySpanAt(rows, i)
  const next = rows.slice()
  next.splice(end + 1, 0, ...rows.slice(start, end + 1).map(copyOfRow))
  return next
}

/** Undo for a removed set: `row` back at index `i` exactly as it was (tick, values, sub-rows).
 *  An index past the end (the entry lost rows since) lands it last. */
export function insertRowAt(rows, i, row) {
  const next = rows.slice()
  const at = Number.isInteger(i) ? Math.max(0, Math.min(i, next.length)) : next.length
  next.splice(at, 0, row)
  return next
}

/** Remove the set at `i` (both halves of a per-side pair), never emptying the entry. */
export function removeRowAt(rows, i) {
  const [start, count] = setSpanAt(rows, i)
  if (rows.length <= count) return rows.slice()
  const next = rows.slice()
  next.splice(start, count)
  return next
}

/** "Remove set": the last set, which for a timed per-side exercise is its last L/R pair. */
export const removeLastSet = rows => rows.length ? removeRowAt(rows, rows.length - 1) : rows.slice()

/** Completed non-warm-up sets across a workout's entries, counted the way setsDone counts them —
 *  each side of a unilateral row on its own — so "22 sets · 19 work" never reads as three
 *  warm-ups on a workout that had none. */
export function workSetsDone(w) {
  return (w?.entries || []).reduce(
    (n, e) => n + (e.sets || []).reduce((m, s) => m + (isWarmupRow(s) ? 0 : doneUnits(s)), 0), 0,
  )
}

const METRIC_MODES = ['reps', 'time', 'cardio', 'distance']
const completedRowsForMode = (entry, mode) => workRowsForMode(entry, mode).filter(s => hasCompletedWork(s) && !isWarmupRow(s))

export function metricRowsForEntry(entry, mode) {
  const requested = typeof mode === 'string' ? mode.trim().toLowerCase() : ''
  const resolved = METRIC_MODES.includes(requested) ? requested : metricModeForEntry(entry)
  return resolved ? completedRowsForMode(entry, resolved) : []
}

/** The authoritative metric for an entry; reps rows take precedence over timed/cardio rows. */

export function metricModeForEntry(entry, fallback = null) {
  for (const mode of METRIC_MODES) {
    if (completedRowsForMode(entry, mode).length) return mode
  }
  return modeForEntry(entry, fallback)
}

/** Every saved occurrence of an exercise in one workout, in its stored order. */
export function entriesForExercise(workout, exId) {
  if (exId == null || exId === '') return []
  return (workout?.entries || []).filter(entry => entry?.id === exId)
}

/** Metric data for every occurrence in one workout, including legacy reps topW-only records. */
export function metricEntriesForExercise(workout, exId) {
  return entriesForExercise(workout, exId)
    .map(entry => ({ entry, mode: metricModeForEntry(entry) }))
    .map(({ entry, mode }) => ({ entry, mode, rows: mode ? metricRowsForEntry(entry, mode) : [] }))
    .filter(item => item.rows.length || (item.mode === 'reps' && bestWeightForEntry(item.entry) > 0))
}

/** Total reps from one completed row, counting only completed limbs of a per-side row. */
export function completedRepsOf(set = {}) {
  if (isSideSet(set)) {
    return [set.sides.L, set.sides.R]
      .filter(side => side?.done === true)
      .reduce((total, side) => total + Math.max(0, Number(side.r) || 0), 0)
  }
  return set?.done === true ? Math.max(0, Number(set.r) || 0) : 0
}

/** Best load from completed work rows, with a guarded reps-only legacy topW fallback. */

export function bestWeightForEntry(entry = {}) {
  const target = entry.target || entry
  const workRows = Array.isArray(entry.sets)
    ? entry.sets.filter(s => phaseForSet(s) === 'work')
    : []
  const repsRows = metricRowsForEntry(entry, 'reps')
  // Reps rows are the authoritative load metric for a mixed entry. Otherwise use every
  // completed work row (timed holds can carry an added load too). A conditioning total's load
  // is the load of the movement, not of a set, so it is never this entry's best set (#1855), and
  // it must not shadow a weighted hold either: drop it before choosing which rows to read.
  const realRepsRows = repsRows.filter(set => !isTotalSet(set))
  const completedRows = realRepsRows.length
    ? realRepsRows
    : workRows.filter(set => hasCompletedWork(set) && !isWarmupRow(set) && !isTotalSet(set))
  // On an assistance machine the smallest load is the best set, so "best" folds the other way
  // (issue #232). Everything below still returns a plain number — the caller does not branch.
  const assisted = isAssisted(entry.id ? { id: entry.id } : entry)
  let best = 0
  let hasUsableWeight = false
  completedRows.forEach(set => {
    const completedSets = isSideSet(set)
      ? [set.sides.L, set.sides.R].filter(side => side?.done === true)
      : [set]
    completedSets.forEach(completedSet => {
      const weight = Number(completedSet?.w)
      if (!Number.isFinite(weight)) return
      // A 0 on an assistance machine is a row with no load entered, not a set done with no help
      // at all — folding it in as "the least assistance ever" would invent a record nobody did
      // and then ask for negative help next time. Anyone truly needing none has left the machine
      // behind and should log the unassisted exercise instead.
      if (assisted && !(weight > 0)) return
      best = hasUsableWeight ? betterWeight(entry.id, best, weight) : weight
      hasUsableWeight = true
    })
  })

  // A real completed row, including an explicit zero for an unloaded bodyweight set, always
  // wins. A manual topW is only useful for old records whose rows did not carry a usable load.
  if (hasUsableWeight) return best

  const parentMode = modeForSet({}, target)
  const hasNonRepsWorkRow = workRows.some(set => modeForSet(set, target) !== 'reps')
  const hasWarmupRow = Array.isArray(entry.sets) && entry.sets.some(isWarmupRow)
  // A conditioning total's load is not a working weight, so a topW derived from one (an older
  // build wrote it that way) must not become the entry's best either (#1855).
  const hasTotalRow = workRows.some(isTotalSet)
  const topWeight = Number(entry.topW)
  // topW predates phase-tagged warm-ups. It remains a fallback for legacy all-work records,
  // but cannot override resolved work rows once any warm-up marker exists.
  if (parentMode === 'reps' && !hasNonRepsWorkRow && !hasWarmupRow && !hasTotalRow && Number.isFinite(topWeight)
    && (best <= 0 || (assisted ? topWeight > 0 && topWeight < best : topWeight > best))) best = topWeight
  return best
}
