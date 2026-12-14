// The lines a set and a plan read as: one logged set ("87.5×8", "L 15×8 · R 15×7", "20 min @ 8
// km/h"), what a plan asks for per set ("3 × 8–12"), and a planned exercise's one-line summary.
import { fmtNum } from '../format.ts'
import { fmtSpeed } from '../speed.js'
import { fmtDist, fmtPace } from '../distance.js'
import { setBandsOf, bandText } from '../bands.js'
import { hasIncline, hasLevel } from '../incline.js'
import { isFailureSet, isSideSet, isWarmupRow, isTotalSet, dropsOf, clustersOf } from '../workout-model.ts'
import { backoffStepOf, backoffWeights, backoffPctOf, backoffPctAt, backoffRepsOf } from '../backoff.js'
import { dbLoadOf, bellsIn } from '../dumbbells.ts'
// i18n-core, not i18n: this file is imported by mcp/, which is plain Node with no Vite and no
// React. i18n.js is the Vite half — import.meta.glob over the locale packs, useSyncExternalStore
// for the hook — and it re-exports this very `t` from core, so nothing changes here except what
// gets dragged along behind it.
import { t } from '../i18n-core.ts'
import { isoRun, ltrRun } from '../bidi.js'
import { failureSuffix } from '../failure-selection.ts'
import { isPyramid, pyramidLabel, normalizePyramidWeight } from '../pyramid.js'
import { modeOf, isBw, isPerSide, sideReps, fmtMetres, fmtSec, repStep } from './modes.ts'
import { WENDLER_CYCLE, tmParams } from '../training-max.ts'
import { normalizeRepRange } from '../rep-range.js'
import { effortTail } from './effort.ts'
import { repHoldOf } from '../rep-hold.ts'
import type { SetRow } from '../../types/model.ts'
import type { ExerciseCfg } from '../../types/training.ts'

// One-line summary of a logged set. `cfg` carries the mode when the caller has it (a routine
// entry or a workout entry); passing an id alone keeps the old body-part behaviour.
// `speedUnit` is the profile's (lib/speed.js speedUnitOf); without one a cardio set reads km/h.
// `wUnit` ('kg' or 'lb'), when given, is written next to every weight and spaces it from the reps,
// "87.5 kg × 8", so a copied or printed set cannot be read with the weight and the reps swapped.
// Without it a set reads as the screens show it, "87.5×8".
const EXPLICIT_MODES: Set<string | undefined> = new Set(['reps', 'time', 'cardio', 'distance'])
// In Arabic and Persian the whole label is one isolated run (lib/bidi.js): left to right when it
// is numbers and Latin, so "25×10 (RIR 2)" never turns into "10×25", and first-strong when it has
// words of the page's script in it, with every weight×reps inside it a left-to-right run of its
// own. Native surfaces (watch, Live Activity, tiles) take it through stripBidi.
export function setLabel(id: string | undefined, s: SetRow, cfg?: ExerciseCfg | null, speedUnit?: string | null, wUnit?: string | null): string {
  return isoRun(setLabelText(id, s, cfg, speedUnit, wUnit))
}
function setLabelText(id: string | undefined, s: SetRow, cfg?: ExerciseCfg | null, speedUnit?: string | null, wUnit?: string | null): string {
  // The id is the caller's when the config does not carry one: a freestyle target is built
  // without it, and modeOf would then fall back to 'reps' and print a run as "0×0".
  const c: ExerciseCfg = cfg ? { ...cfg, id: cfg.id ?? id } : { id }
  let mode = modeOf(c)
  // A set saved by an older build carries no target with it; the set's own fields still say what
  // it was — seconds for a timed set, minutes for cardio — so those are not read back as "0 reps".
  if (!cfg && !(s.r! > 0)) { if (s.min! > 0 || s.speed! > 0) mode = 'cardio'; else if (s.sec! > 0) mode = 'time'; else if (s.m! > 0) mode = 'distance' }
  // A target with no mode of its own takes it from the exercise, and an exercise can change: a
  // custom one moved to Cardio after months of rep sets read them all as "0 min @ 0 km/h", next
  // to the volume those same sets still count. A set with reps and nothing cardio was a rep set.
  if (!EXPLICIT_MODES.has(cfg?.mode) && mode !== 'reps' && s.r! > 0 && !(s.min! > 0 || s.speed! > 0 || s.sec! > 0)) mode = 'reps'
  // A set logged in metres reads as one even where the target says nothing of it.
  if (!EXPLICIT_MODES.has(cfg?.mode) && Number(s.m) > 0 && !(s.r! > 0) && !(s.sec! > 0)) mode = 'distance'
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
  // Hold each rep (lib/rep-hold.ts): " · hold 5 s" after a rep set done with one, the set's own
  // or the plan's it was logged under. A warm-up is not held; a set without a hold reads as before.
  const hold = mode === 'reps' && !isWarmupRow(s) ? holdTail(repHoldOf(cfg, s)) : ''
  const amount = (w: number): string => fmtNum(w) + (wUnit ? ' ' + wUnit : '')
  if (mode === 'time') return fmtSec(s.sec) + (s.w! > 0 ? ` · ${amount(s.w!)}` : '') + fail
  // A carry or a sled (Reddit, #1011): the distance, then the load, "40 m · 32".
  if (mode === 'distance') return fmtMetres(s.m) + (s.w! > 0 ? ` · ${amount(s.w!)}` : '') + fail
  const bw = isBw(c)
  // A dumbbell weight that says what it means (lib/dumbbells.js, issue #474) says it here too:
  // "20 each × 8" is one 20 in each hand, "40 total × 8" both together. Spaced like the "+10 × 12"
  // of added weight, since the number is no longer the whole load on its own. As entered, and a
  // one-arm exercise (one bell, so both meanings are the same number), read as they always did.
  const meaning = !bw && bellsIn(c) === 2 ? dbLoadOf(c.dbLoad) : null
  const load = (w: number | null | undefined, reps: string | number): string => (bw ? ltrRun((w! > 0 ? `+${amount(w!)} × ` : '') + reps)
    : meaning === 'each' ? `${t('{0} each', amount(w || 0))} × ${reps}`
      : meaning === 'total' ? `${t('{0} total', amount(w || 0))} × ${reps}`
        : ltrRun(wUnit ? `${amount(w || 0)} × ${reps}` : `${fmtNum(w || 0)}×${reps}`))
  // A rest-pause set's reps read as its bursts, "60×10+4+2" (burstRepsOf).
  const repsOf = (side: SetRow): string | number => burstRepsOf(side, c)
  // One side's "weight×reps" (or bodyweight "reps" / "+belt × reps"), the same shape a whole
  // straight set reads as — reused for each side of a unilateral set below. A drop-set's drops
  // follow it ("100×8 ↘ 80×6"): the volume of the workout counts them, so the list has to show
  // them, or the total includes weight nobody can see where it came from.
  const oneSide = (side: SetRow): string => {
    const drops = dropsOf(side).filter(d => (Number(d?.r) || 0) > 0)
    return load(side.w, repsOf(side)) + drops.map(d => ' ↘ ' + load(Number(d.w) || 0, Number(d.r))).join('')
  }
  // A conditioning movement's session total (#1855): the movement's reps for the session, split
  // not recorded. `row` is the flat row or one completed side of a per-side one.
  const totalOf = (row: SetRow): string => {
    const loadText = !(row.w! > 0) ? ''
      : bw ? '+' + amount(row.w!)
        : meaning === 'each' ? t('{0} each', amount(row.w!))
          : meaning === 'total' ? t('{0} total', amount(row.w!))
            : amount(row.w!)
    return (loadText ? loadText + ' · ' : '') + t('{0} reps total · split not recorded', fmtNum(row.r || 0))
  }
  // A unilateral set logged per side (issue #60) reads "L 15×8 · R 15×7" — the asymmetry is the
  // whole point, so both sides are shown rather than a single combined total. A per-side total
  // says each completed side's reps are that side's session total, and hides a side not done.
  if (isSideSet(s)) {
    const partial = s.sides.L.done !== s.sides.R.done
    return (['L', 'R'] as const).map(key => {
      const side = s.sides[key]
      const text = partial && !side.done ? '–' : (isTotalSet(s) ? totalOf(side) : oneSide(side)) + effortTail(side)
      return `${t(key)} ${text}`
    }).join(' · ') + (setBandsOf(s).length ? ' · ' + bandText(setBandsOf(s)) : '') + fail + hold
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
    return (Number(s.w) > 0 && !bw ? `${load(s.w, repsOf(s))} + ${names}` : `${repsOf(s)} × ${names}`) + fail + effortTail(s) + hold
  }
  // Bodyweight reads as what you did — "12", or "+10 × 12" once there is a belt involved —
  // rather than "0×12", which says a set was performed with no weight and means nothing.
  return oneSide(s) + fail + effortTail(s) + hold
}

/**
 * A set's reps as its label writes them: a rest-pause set's bursts, "8+4+2+1+1", a cluster's
 * mini-sets, and any other set its plain count. The row's own `r` is the total either way; a
 * planned set's bursts already add up to it (applyIntensifierPlan), while bursts added live sit on
 * top of the activation set, which is then whatever the total leaves over. Bursts that do not fit
 * the total are not shown. A planned set has no activation set in front of its bursts, so when its
 * total was raised by hand the leftover is not one: "60×2+6+3+2+1" read as a two-rep set nobody
 * did. Which burst the extra reps belong to is not known, so such a set reads as its plain total.
 * The target (`cfg`) says whether the exercise plans rest-pause; a row added to it and given bursts
 * live can only be told apart by that, and reads as its plain total too, which is still what was
 * lifted. Also the finish summary's "Today" line (sheets.jsx setsLine).
 */
export function burstRepsOf(side: SetRow, cfg?: ExerciseCfg | null): string | number {
  const planned = cfg?.intensifier?.type === 'restpause' || cfg?.intensifier?.type === 'cluster'
  const reps = side.r || 0
  const bursts = clustersOf(side).map(b => Number(b?.r) || 0).filter(r => r > 0)
  const sum = bursts.reduce((a, b) => a + b, 0)
  // A row planned since 1.4.6 carries its activation set in `r` (`act`, #1252), so what the
  // bursts leave over is that set, however it was edited.
  if (!bursts.length || sum > reps || (planned && side.act !== true && sum !== reps)) return reps
  return (reps > sum ? [reps - sum, ...bursts] : bursts).join('+')
}

/** " · hold 5 s" for a hold of that many seconds, '' for none. */
export function holdTail(sec: number): string {
  return sec > 0 ? ' · ' + t('hold {0} s', sec) : ''
}

// A double-progression range is stored as its top (`reps`) and its bottom (`repsMin`), and
// reads as the range it is: "8–12". Printing the top alone made "Reps from 10, up to 15" read
// as "2 × 15" in the plan and then open at 10. `fmt` formats each bound (a per-side split).
const hasRange = (cfg: ExerciseCfg): boolean => cfg.repsMin! > 0 && cfg.repsMin! < cfg.reps!
const repsOf = (cfg: ExerciseCfg, fmt: (v: number | undefined) => string = v => String(v)): string => (hasRange(cfg) ? `${fmt(cfg.repsMin)}–${fmt(cfg.reps)}` : fmt(cfg.reps))

/** "2 × 10", "3 × 8–12", "2 × 0:45": what a plan asks for per set, without its load. */
export function setsRepsOf(cfg: ExerciseCfg): string {
  return isoRun(setsRepsText(cfg))
}
function setsRepsText(cfg: ExerciseCfg): string {
  const mode = modeOf(cfg)
  const n = cfg.sets || 1
  if (mode === 'cardio') return `${n} × ${cfg.min || 20} min`
  if (mode === 'time') return `${n} × ${fmtSec(cfg.sec || 45)}`
  if (mode === 'distance') return `${n} × ${fmtMetres(cfg.m || 20)}`
  if (isPyramid(cfg)) return pyramidLabel(cfg.pyramid)
  // Triple progression's set range reads as a range too: "3–5 × 8–12".
  const sets = cfg.setsMax! > n ? `${n}–${cfg.setsMax}` : n
  return `${sets} × ${repsOf(cfg)}`
}

// One-line summary of a planned exercise ("3 × 10 · 60 kg"), shared by the routine editor
// and the plan export so a mode is described the same way everywhere. `speedUnit` as setLabel.
// `at` is where a training-max rule stands (the 5/3/1 week of the next session, progression.ts
// tmWeekFor) when the caller knows; without it 5/3/1 reads as its first week.
export function exLine(cfg: ExerciseCfg, unit: string, speedUnit?: string | null, at?: TmAt): string {
  return isoRun(exLineText(cfg, unit, speedUnit, at))
}
// The training-max rules (package P1 owns their logic); read straight off the slot here.
// `at.tm` is the TM the workout derives when the slot's own is empty (progression.ts tmAtFor).
const isTmRule = (cfg: ExerciseCfg, at?: TmAt): boolean => (cfg.prog === 'wendler' || cfg.prog === 'accumulation') && (Number(cfg.tm) > 0 || Number(at?.tm) > 0)

/**
 * Where a training-max rule stands for the line: the 5/3/1 week (0 to 3) and the accumulation
 * phase, and the training max the next session builds on (`tm` in `tmU`), which the line reads
 * over the slot's own when given.
 */
export interface TmAt { wk?: unknown; ph?: unknown; tm?: unknown; tmU?: unknown }
// `side`: one side's reps for a per-side split, null when the sets differ.
interface TmTarget { text: string; sets: number; side: string | null }
// A training-max rule decides its own sets and reps (lib/training-max.ts), so its line reads those,
// not the slot's leftovers: 5/3/1 the week of the cycle ("3 × 5+", "5 · 3 · 1+" in week 3, the "+"
// its as-many-as-you-can last set), the first week when the week is not known; accumulation its
// sets across the rep range it climbs ("3 × 8–12"), and intensification its heavy sets ("3 × 4").
function tmTarget(cfg: ExerciseCfg, at: TmAt = {}): TmTarget {
  const stride = repStep(cfg)
  if (cfg.prog === 'wendler') {
    const wk = Number.isInteger(at.wk) && (at.wk as number) >= 0 && (at.wk as number) < WENDLER_CYCLE.length ? at.wk as number : 0
    const week = WENDLER_CYCLE[wk]!
    const reps = week.map(s => s.reps * stride)
    const same = reps.every(r => r === reps[0])
    const mark = week.some(s => s.amrap) ? '+' : failureSuffix(cfg, week.length)
    return { text: (same ? `${week.length} × ${reps[0]}` : reps.join(' · ')) + mark, sets: week.length, side: same ? fmtNum(sideReps(reps[0])) : null }
  }
  if (at.ph === 'int') {
    const p = tmParams(cfg)
    const reps = p.intReps * stride
    return { text: `${p.intSets} × ${reps}` + failureSuffix(cfg, p.intSets), sets: p.intSets, side: fmtNum(sideReps(reps)) }
  }
  const sets = Math.max(1, Math.round(Number(cfg.sets)) || 1)
  const range = normalizeRepRange(cfg.reps || 12, cfg.repsMin, stride)
  return { text: `${sets} × ${range.repsMin}–${range.reps}` + failureSuffix(cfg, sets), sets, side: `${fmtNum(sideReps(range.repsMin))}–${fmtNum(sideReps(range.reps))}` }
}
// " · TM 100 kg": in the unit the TM was stored in, else the line's.
const tmTag = (cfg: ExerciseCfg, unit: string, at?: TmAt): string => {
  const own = Number(at?.tm) > 0 ? { tm: Number(at!.tm), tmU: at!.tmU } : { tm: cfg.tm as number, tmU: cfg.tmU }
  return ' · ' + ltrRun(t('TM {0}', fmtNum(own.tm) + ' ' + (own.tmU === 'kg' || own.tmU === 'lb' ? own.tmU : unit)))
}

/** What a workout entry's plan line reads: the plan with its failure mark, and a TM rule's own sets and TM. */
export interface EntryPlan { text: string; sets: number; tm: boolean }
/**
 * The plan an entry was built from, as the workout's plan line reads it: "3 × 12(+)", or a TM
 * rule's "3 × 5+ · TM 100 kg" for the week or phase the session was stamped with. `planned` is
 * the routine's numbers (progression.ts plannedOf), `target` the session's (it carries the slot's
 * failure plan, its rule and the TM the session was built on). `sets` is what today's set count is
 * held against. Without a failure plan or a TM the text is exactly setsRepsOf of the plan.
 */
export function entryPlan(planned: Partial<ExerciseCfg>, target: ExerciseCfg | null | undefined, mode: string, unit: string): EntryPlan {
  const today: ExerciseCfg = target || {}
  // The routine's numbers over the session's: the session's reps and sets are the rule's for today.
  // A session stamped before `planned` kept a carry's metres: today's, not the 20 m default.
  const cfg: ExerciseCfg = {
    ...today,
    sets: planned.sets, reps: planned.reps, repsMin: planned.repsMin, setsMax: planned.setsMax, sec: planned.sec,
    m: planned.m ?? (mode === 'distance' && Number(today.m) > 0 ? today.m : undefined),
    weight: planned.weight, mode,
  } as ExerciseCfg
  if (mode === 'reps' && isTmRule(cfg)) {
    const rule = tmTarget(cfg, { wk: today.wk, ph: today.ph })
    return { text: isoRun(rule.text + tmTag(cfg, unit)), sets: rule.sets, tm: true }
  }
  const n = cfg.sets || 1
  return { text: isoRun(setsRepsText(cfg) + failureSuffix(cfg, Math.max(n, cfg.setsMax || 0))), sets: n, tm: false }
}

function exLineText(cfg: ExerciseCfg, unit: string, speedUnit?: string | null, at?: TmAt): string {
  const mode = modeOf(cfg)
  const n = cfg.sets || 1
  // Added weight reads as added: "+10 kg" on a dip belt, "60 kg" on a barbell.
  // Back-off sets read as the sequence they open at: "3 × 6 · 26 → 24 → 22 kg".
  const backoff = mode === 'reps' && cfg.weight! > 0 ? backoffStepOf(cfg, unit) : 0
  // Or at a share of the top set, "100 → 85 → 85 kg", at reps of their own when the plan names
  // them: the numbers the workout builds (session-start.js), so the row and the printout agree.
  const pct = backoff ? backoffPctOf(cfg) : 0
  const pctReps = pct && n > 1 ? backoffRepsOf(cfg) : 0
  const backoffLoads = !backoff ? [] : pct
    ? Array.from({ length: n }, (_, k) => (k === 0 ? cfg.weight! : backoffPctAt(cfg.weight, pct, backoff)))
    : backoffWeights(cfg.weight, n, backoff)
  // A pyramid keeps its own weight per set (the flat weight is only the fallback for a set planned
  // at 0), so the line reads those: one number when they match, else the sequence, "–" for a set
  // left to open at what it lifted last time.
  const perSet = mode === 'reps' && isPyramid(cfg) ? normalizePyramidWeight(cfg.pyramidWeight, (cfg.pyramid as unknown[]).length) : []
  const perSetLoad = !perSet.length ? ''
    : perSet.every(w => w === perSet[0]) ? ' · ' + ltrRun((isBw(cfg) ? '+' : '') + fmtNum(perSet[0]!) + ' ' + unit)
      : ' · ' + ltrRun((isBw(cfg) ? '+' : '') + perSet.map(w => (w > 0 ? fmtNum(w) : '–')).join(' → ') + ' ' + unit)
  // A training-max rule (5/3/1, accumulation/intensification) works every set out of its TM, so
  // the TM is the number the line has room for: "3 × 5+ · TM 100 kg".
  const rule = mode === 'reps' && isTmRule(cfg, at) ? tmTarget(cfg, at) : null
  const tm = rule ? tmTag(cfg, unit, at) : ''
  const load = tm || (perSet.length ? perSetLoad : !cfg.weight ? ''
    : backoff ? ' · ' + ltrRun((isBw(cfg) ? '+' : '') + backoffLoads.map(fmtNum).join(' → ') + ' ' + unit)
      : ' · ' + ltrRun((isBw(cfg) ? '+' : '') + fmtNum(cfg.weight) + ' ' + unit))
  if (mode === 'cardio') return `${n} × ${cfg.min || 20} min @ ${fmtSpeed(cfg.speed || 8, speedUnit)}` + (hasIncline(cfg) ? ' · ' + t('{0}% incline', fmtNum(Number(cfg.incline))) : '') + (hasLevel(cfg) ? ' · ' + t('Level {0}', fmtNum(Number(cfg.level))) : '')
  // A timed hold has no rep count to spell a split out of ("8/side" below) — "per side" says it
  // happens twice, once each side (buildWorkSets), rather than trying to divide a duration.
  // "+" after the reps (or the time) when every set goes to failure, "(+)" when some do: the
  // number is the least, not the end. Counted over the most sets the plan can have.
  const count = isPyramid(cfg) ? (cfg.pyramid as unknown[]).length : Math.max(n, cfg.setsMax || 0)
  // Back-off reps of their own read as the two parts they are: "1 × 5 + 2 × 8".
  const plain = pctReps && !rule && !isPyramid(cfg) && !(cfg.setsMax! > n) ? `1 × ${repsOf(cfg)} + ${n - 1} × ${pctReps}` : setsRepsText(cfg)
  const target = isoRun(rule ? rule.text : plain + failureSuffix(cfg, count))
  if (mode === 'time' || mode === 'distance') return `${target}${load}${isPerSide(cfg) ? ' · ' + t('per side') : ''}`
  // This is the line with room for it, so the split is spelled out: "3 × 16 · 8/side".
  // A TM rule's split is of its own reps, and only when every set has the same.
  const split = !isPerSide(cfg) ? ''
    : rule ? (rule.side != null ? ' · ' + t('{0}/side', rule.side) : '')
      : ' · ' + t('{0}/side', repsOf(cfg, v => fmtNum(sideReps(v))))
  // Hold each rep (lib/rep-hold.ts) comes last, "3 × 10 · hold 5 s": a line without one is as it was.
  return `${target}${load}${split}${holdTail(repHoldOf(cfg))}`
}
