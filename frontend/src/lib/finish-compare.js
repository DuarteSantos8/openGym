// The finish summary's "last time / next time" (#324): one line per lift, today against the
// previous session of the same exercise, and what the next session will open at. "Next" has no
// rule of its own: it is buildPlannedEntry, the same call Start makes, run on the state right
// after this workout was saved, so the summary cannot promise a number the next session won't.
import { isWarmupRow, isFailureSet, isSideSet, hasCompletedWork, dropsOf } from './workout-model.ts'
import { buildPlannedEntry } from './session-start.js'
import { workoutAt, modeOf, burstRepsOf, entryRoutineId, lastAcrossRoutines, effectiveRoutineIds, completedRepsOf } from './history.ts'
import { setBandsOf, setBandLoad, bandLoadUnknown, bandsHelp, bandsOf } from './bands.js'
import { gymSplitView, entryContext } from './gym-split.js'
import { entryDbLoad, entryReadings } from './dumbbells.ts'
import { isAssisted } from './exercises.ts'
import { todayISO, isoOf } from './format.ts'

const SIDES = ['L', 'R']
const workSets = entry => (Array.isArray(entry?.sets) ? entry.sets : [])
  .filter(s => s && hasCompletedWork(s) && !isWarmupRow(s) && completedRepsOf(s) > 0)
  // `f`: taken to failure, so the summary can mark it; written only when true.
  // `bands`: the colours of a band set, so "Today" says "12 × Red" as History does (QA 1.4.5).
  // `rt` and `drops`: a rest-pause set's reps as its label writes them ("8+4+2+1+1") and a drop
  // set's drops, so "Today" reads special sets as the set labels do, not as "60 kg × 16" (QA 1.4.7).
  // `sides`: a per-side set also keeps what each side did, so the line can say "10 per side" and
  // not both sides' 20 (#2065). Only ticked sides count, in the totals too (#2096).
  .map(s => {
    if (!isSideSet(s)) return shapeOf(s, entry)
    const extra = { ...(isFailureSet(s) ? { f: true } : {}), ...(setBandsOf(s).length ? { bands: setBandsOf(s) } : {}) }
    const sides = Object.fromEntries(SIDES.map(k => [k, s.sides[k]?.done === true ? { ...shapeOf(s.sides[k], entry), ...extra, done: true } : { w: 0, r: 0, done: false }]))
    const loads = SIDES.filter(k => sides[k].done).map(k => sides[k].w)
    return { w: refLoad(loads, isAssisted(entry)), r: Math.round(completedRepsOf(s)), ...extra, sides }
  })

function shapeOf(s, entry) {
  const r = Math.round(Number(s.r))
  const rt = burstRepsOf(s, entry.target)
  const drops = dropsOf(s).filter(d => Number(d?.r) > 0).map(d => ({ w: Number(d.w) || 0, r: Math.round(Number(d.r)) }))
  return { w: Number(s.w) || 0, r, ...(isFailureSet(s) ? { f: true } : {}), ...(setBandsOf(s).length ? { bands: setBandsOf(s) } : {}),
    ...(String(rt) !== String(r) ? { rt: String(rt) } : {}), ...(drops.length ? { drops } : {}) }
}

// The load that stands for a session: the heaviest, and on an assistance machine the least help
// (#2066), where a 0 beside other weights is a row with no help entered.
function refLoad(ws, assisted) {
  const some = ws.filter(w => w > 0)
  return !some.length ? 0 : assisted ? Math.min(...some) : Math.max(...some)
}

// The timed holds of an entry (a plank, a dead hang): done, not a warm-up, a time and no reps.
// `side`: a per-side hold is one row per side (buildWorkSets), so the summary can say which.
const holdSets = entry => (Array.isArray(entry?.sets) ? entry.sets : [])
  .filter(s => s && s.done && !isWarmupRow(s) && Number(s.sec) > 0 && !(Number(s.r) > 0))
  .map(s => ({ sec: Math.round(Number(s.sec)), w: Number(s.w) || 0, ...(s.side === 'L' || s.side === 'R' ? { side: s.side } : {}), ...(isFailureSet(s) ? { f: true } : {}) }))

const secs = sets => sets.reduce((n, s) => n + s.sec, 0)
/**
 * -1, 0 or 1 for holds: by the heaviest added weight first, then by the time held in total. On an
 * assistance machine (`assisted`) less help first.
 */
export function holdTrendOf(today, last, { assisted = false } = {}) {
  if (!last?.length) return null
  const dw = top(today, assisted) - top(last, assisted)
  if (Math.abs(dw) > 1e-9) return dw > 0 === assisted ? -1 : 1
  const ds = secs(today) - secs(last)
  return ds ? Math.sign(ds) : 0
}

const top = (sets, assisted = false) => refLoad(sets.map(s => s.w), assisted)
const reps = sets => sets.reduce((n, s) => n + s.r, 0)

// Both sessions with each set's band load on top of its weight, the way the set arrows count it
// (set-trend.js): only when some set has bands and every band named has a resistance, else null
// and the weights stay as logged.
function withBandLoads(today, last, unit, list) {
  const all = [...today, ...last]
  if (!all.some(s => setBandsOf(s).length) || all.some(s => bandLoadUnknown(s, list))) return null
  const add = sets => sets.map(s => ({ ...s, w: s.w + (setBandLoad(s, unit, list) || 0) }))
  return [add(today), add(last)]
}

/**
 * -1, 0 or 1: today against last time, by the heaviest set first, then by total reps. Bands with a
 * resistance count in that weight; where they assist (`helps`), more load is a step down. On an
 * assistance machine (`assisted`) the kilos are help too, so less of them is the step up (#2066).
 */
export function trendOf(today, last, { unit = 'kg', bands, helps = false, assisted = false } = {}) {
  if (!last?.length) return null
  const loaded = withBandLoads(today, last, unit, bands)
  const [a, b] = loaded || [today, last]
  const dw = top(a, assisted) - top(b, assisted)
  if (Math.abs(dw) > 1e-9) return (dw > 0 ? 1 : -1) * (assisted || (loaded && helps) ? -1 : 1)
  const dr = reps(today) - reps(last)
  return dr ? Math.sign(dr) : 0
}

// The day `routine` is planned for next, after this workout (#2098): a deload week or a programme's
// next week starts on that day, not on the evening the summary is read. A workout logged into the
// past looks from today on. Null when the next weeks hold no day for it.
const LOOK_AHEAD = 28
function nextDayOf(st, routine, d) {
  const today = todayISO()
  const day = new Date((d >= today ? d : today) + 'T12:00:00')
  for (let i = 0; i <= LOOK_AHEAD; i++) {
    const iso = isoOf(day)
    if (iso !== d && effectiveRoutineIds(st, iso, today).includes(routine.id)) return iso
    day.setDate(day.getDate() + 1)
  }
  return null
}

/**
 * Rows for the summary of `w`, read from `st` (which already holds `w`). Cardio is left out (it
 * has its own block, finishCardio).
 * A timed hold is a row like a lift: `holds` today, `lastHolds`, and `nextHold` { sec, w, kind,
 * side } where the routine's progression has one. An exercise that was done both ways in one
 * session (reps, then switched to time) carries both `today` and `holds` in its one row.
 */
export function finishCompare(st, w) {
  const workouts = (st?.workouts || []).filter(x => x && x !== w && x.id !== w?.id && workoutAt(x) < workoutAt(w))
  const rows = []
  const seen = new Set()
  const days = new Map()
  // The state Start will build the next session from: on the day the routine is next planned for,
  // at the gym this workout was done at (an exercise kept per gym continues its own numbers).
  const stateFor = routine => {
    if (!days.has(routine.id)) {
      let d = null
      try { d = nextDayOf(st, routine, w.d) } catch { /* a week the planner cannot read: as of today */ }
      days.set(routine.id, d)
    }
    const d = days.get(routine.id)
    return d || w.gym ? { ...st, active: { ...(d ? { d } : {}), ...(w.gym ? { gym: w.gym } : {}) } } : st
  }
  for (const entry of w?.entries || []) {
    if (!entry?.id || seen.has(entry.id)) continue
    const mode = modeOf(entry.target || entry)
    if (mode !== 'reps' && mode !== 'time') continue
    const today = workSets(entry)
    const holds = holdSets(entry)
    if (!today.length && !holds.length) continue
    seen.add(entry.id)
    const assisted = isAssisted(entry)
    // "Last time" as the workout screen means it: this routine's own last session first unless
    // Settings says any workout (#2095), and for an exercise kept per gym only the gym this one was
    // done at, whichever gym is active now.
    const before = gymSplitView({ ...st, workouts }, entry.id, entryContext(w, entry)).workouts
    const rid = lastAcrossRoutines(st) ? null : entryRoutineId(w, entry)
    const lastWith = setsOf => {
      for (const slot of rid ? [rid, null] : [null]) {
        for (let i = before.length - 1; i >= 0; i--) {
          const prev = (before[i].entries || []).find(e => e?.id === entry.id && (!slot || entryRoutineId(before[i], e) === slot) && setsOf(e).length)
          if (prev) return prev
        }
      }
      return null
    }
    // A dumbbell weight in today's meaning; two readings where nobody can say what it meant.
    const lastLift = today.length ? lastWith(workSets) : null
    const readings = lastLift ? entryReadings(lastLift, entryDbLoad(entry)).map(workSets) : []
    const last = readings[0] || null
    const lastHold = holds.length ? lastWith(holdSets) : null
    const lastHolds = lastHold ? holdSets(lastHold) : null
    let next = null, nextHold = null
    const routine = entry.rid ? (st.routines || []).find(r => r.id === entry.rid) : null
    const cfg = routine && !routine.excludeFromProgression && !entry.noProg && !w.noProg
      ? (routine.ex || []).find(c => c?.id === entry.id) : null
    if (cfg && modeOf(cfg) === 'time') {
      // What Start will put in the first hold's row, and whether the plan moved it.
      try {
        const built = buildPlannedEntry(stateFor(routine), cfg, routine)
        const first = (Array.isArray(built.sets) ? built.sets : []).find(s => s && !isWarmupRow(s))
        const sec = Math.round(Number(first?.sec ?? built.target?.sec)) || 0
        if (sec > 0 && holds.length) {
          const was = Math.round(Number(entry.target?.sec)) || holds.reduce((m, s) => Math.max(m, s.sec), 0)
          const nw = Number(first?.w ?? built.target?.weight) || 0
          const step = (nw - top(holds, assisted)) * (assisted ? -1 : 1)
          const kind = built.plan?.kind === 'deload' || built.deload ? 'deload'
            : step > 1e-9 ? 'up' : step < -1e-9 ? 'down'
              : sec > was ? 'up' : sec < was ? 'shorter' : 'hold'
          nextHold = { sec, w: nw > 0 ? nw : null, kind, ...(first?.side ? { side: true } : {}) }
        }
      } catch { /* a routine the builder cannot read keeps its row without a "next" */ }
    } else if (cfg && today.length) {
      try {
        const built = buildPlannedEntry(stateFor(routine), cfg, routine)
        let nw = built.target?.weight, nr = built.target?.reps
        let shown = null   // the row the line below speaks for, where it is not the first work set
        // No progression (switched off, or pyramid sets, which never progress): the target's
        // weight says nothing (a pyramid keeps it at 0, its weights are per set), so the next
        // session is read off the rows Start will build, by their heaviest set, the same
        // reference set the trend uses. Nothing to open at (no weight anywhere) says nothing,
        // rather than "0 kg, lighter" for every lift (TestFlight 11-04).
        if (built.plan?.kind === 'off') {
          const rows = (Array.isArray(built.sets) ? built.sets : []).filter(s => s && !isWarmupRow(s))
          // On an assistance machine the least help is the set that counts, as everywhere.
          const ref = rows.reduce((m, s) => {
            const a = Number(s.w) || 0, b = Number(m?.w) || 0
            return !m || (assisted ? a > 0 && (a < b || !(b > 0)) : a > b) ? s : m
          }, null)
          const rw = Number(ref?.w) || 0, rr = Math.round(Number(ref?.r)) || 0
          nw = rw > 0 ? rw : null
          nr = rr > 0 ? rr : null
          shown = ref
          if (nw == null && top(today, assisted) > 0) nr = null
        }
        // A first session the plan has no weight for: what its rows open at, or nothing to say. Not
        // "0 kg, lighter" after a day edited to a weight.
        if (built.plan?.kind === 'first' && !(nw > 0) && top(today, assisted) > 0) {
          const row = (Array.isArray(built.sets) ? built.sets : []).find(s => s && !isWarmupRow(s))
          if (Number(row?.w) > 0) nw = Number(row.w)
          else nw = nr = null
        }
        // Nothing on the bar today and nothing next time (a dip, a band curl): no "0 kg" either,
        // the way the Today line leaves it out (night QA 146).
        if (nw === 0 && top(today, assisted) === 0) nw = null
        // A training-max rule plans every set's weight (lib/training-max.ts): 5/3/1 opens each week
        // light and ends on its heaviest set, so its first set against today's top set said
        // "lighter" going into the heaviest week (QA 1.4.7). Its top set against today's is the
        // like-for-like, and the rule's own steps decide the word: a deload week is the deload, a
        // TM raised or a phase moved on (accumulation's reps, intensification) is the step up.
        let tmTop = null
        if (Number(built.target?.tm) > 0 && Array.isArray(built.target?.rowWeights)) {
          const rows = (Array.isArray(built.sets) ? built.sets : []).filter(s => s && !isWarmupRow(s))
          tmTop = rows.reduce((m, s) => (!m || (Number(s.w) || 0) >= (Number(m.w) || 0) ? s : m), null)
          if (tmTop && Number(tmTop.w) > 0) {
            nw = Number(tmTop.w)
            nr = Math.round(Number(tmTop.r)) || nr
          } else tmTop = null
        }
        // A band lift says which bands it opens with; going to a heavier one is the step up.
        const firstWork = (Array.isArray(built.sets) ? built.sets : []).find(s => s && !isWarmupRow(s))
        const nb = firstWork ? setBandsOf(firstWork) : []
        const todayBands = (entry.sets || []).filter(s => s && s.done && !isWarmupRow(s)).map(setBandsOf).filter(b => b.length).at(-1) || []
        const bandUp = nb.length > 0 && todayBands.length > 0 && nb.join('+') !== todayBands.join('+')
        if (nw != null || nr != null) {
          const topR = today.reduce((m, s) => Math.max(m, s.r), 0)
          // Today's weight was your own call, not the plan's (a heavier top set, then back-offs,
          // #1964): opening at that weight for more reps than you got there is a step up, not
          // "same again". A planned weight you just fell short on stays "same again".
          const planned = Number(entry.target?.weight)
          const offPlan = !(planned > 0) || Math.abs(planned - nw) > 1e-9
          const repsAt = today.filter(s => nw != null && Math.abs(s.w - nw) < 1e-9).reduce((m, s) => Math.max(m, s.r), 0)
          const tmDeload = tmTop && built.plan?.policy === 'wendler' && built.target?.wk === 3
          // Harder than today's weight: more of it, or less help from an assistance machine (#2066).
          const step = nw == null ? 0 : (nw - top(today, assisted)) * (assisted ? -1 : 1)
          // With no weight the reps say it all, held against what today's plan asked for: its own reps
          // again are "same again", whether today fell short of them or went past them. A step the
          // rule itself makes is the step up.
          const askedR = Number(entry.target?.reps) || topR
          const repsUp = nw == null && nr != null && (built.plan?.kind === 'up' || (nr > topR && nr > askedR))
          const repsDown = nw == null && nr != null && nr < topR && nr < askedR
          const plannedSets = Number(built.target?.sets) || 0
          // A set more than today's plan had, the reps back at the bottom (#2099): that is the step.
          const moreSets = built.plan?.kind === 'up' && plannedSets > (Number(entry.target?.sets) || today.length)
          // A deload week of your own or a programme's (`deload`), or the rule's own step back.
          const kind = built.plan?.kind === 'deload' || built.deload || tmDeload ? 'deload'
            : tmTop && built.plan?.kind === 'up' ? 'up'
            : bandUp ? 'up'
              : step > 1e-9 ? 'up'
                : step < -1e-9 ? 'down'
                  : moreSets || repsUp ? 'up'
                    : repsDown ? 'down'
                      // The same weight for more reps, where the rule itself moved up (accumulation
                      // climbing its rep range, double progression a rep at a time): that is the
                      // step up, not "same again" (QA 1.4.7).
                      : built.plan?.kind === 'up' && nr != null && nr > topR ? 'up'
                        : nw != null && nr != null && offPlan && repsAt > 0 && nr > repsAt ? 'up' : 'hold'
          // `amrap`: the top set of a 5/3/1 week is as many reps as you can, "95 kg × 1+".
          // `sides`: what each side opens at, where the row is a per-side one (#2065).
          // `showSets`: the number of sets is the news, one more or a deload week's fewer.
          const row = shown || tmTop || firstWork
          const sides = isSideSet(row) && nr != null ? { L: openAt(row.sides.L), R: openAt(row.sides.R) } : null
          next = { w: nw ?? null, r: nr ?? null, sets: built.target?.sets ?? null, kind, ...(sides ? { sides } : {}),
            ...(plannedSets > 0 && (moreSets || built.plan?.kind === 'deloadweek') ? { showSets: true } : {}), ...(nb.length ? { bands: nb } : {}), ...(tmTop && isFailureSet(tmTop) ? { amrap: true } : {}) }
        }
      } catch { /* a routine the builder cannot read keeps its row without a "next" */ }
    }
    // Lifted and held in one session: the lift decides the arrow where it has a last time.
    const against = sets => trendOf(today, sets, { unit: st?.unit, bands: bandsOf(st), helps: bandsHelp(entry), assisted })
    // Both readings of an old dumbbell weight have to agree, or there is no arrow.
    const lifts = readings.map(against)
    const trend = today.length && (last || !holds.length) ? (lifts.length && lifts.every(x => x === lifts[0]) ? lifts[0] : null) : holdTrendOf(holds, lastHolds, { assisted })
    rows.push({ id: entry.id, today, last, trend, next, ...(holds.length ? { holds, lastHolds, nextHold } : {}) })
  }
  return rows
}

const openAt = side => ({ w: Number(side?.w) || 0, r: Math.round(Number(side?.r)) || 0, done: true })

/**
 * The cardio of `w` for the finish summary, which the rows above leave out: one row per cardio
 * exercise with the sets that were done, warm-ups included (a walk to warm up is still a walk).
 * The summary prints them with setLabel, so a treadmill's speed and incline read as logged.
 */
export function finishCardio(w) {
  const rows = []
  for (const entry of w?.entries || []) {
    if (!entry?.id || modeOf({ ...(entry.target || {}), id: entry.id }) !== 'cardio') continue
    const sets = (Array.isArray(entry.sets) ? entry.sets : []).filter(s => s && s.done && (Number(s.min) > 0 || Number(s.speed) > 0))
    if (sets.length) rows.push({ id: entry.id, target: entry.target, sets })
  }
  return rows
}
