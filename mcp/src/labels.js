// Formatting glue between lib helpers (which speak {0}/{1} templates) and the JSON returned
// to the LLM.
import { MUSCLE_NAME, MUSCLES } from '../../frontend/src/lib/muscles.js'
import { modeOf, fmtSec, setLabel, isBw, isPerSide, sideReps } from '../../frontend/src/lib/history.js'
import { POLICY_NAME } from '../../frontend/src/lib/progression.js'
import { isPyramid, pyramidLabel, PYRAMID_MAX } from '../../frontend/src/lib/pyramid.js'
import { fmtDate, fmtNum, fmtDur } from '../../frontend/src/lib/format.js'
import { t } from './i18n.js'

// Apply {0},{1},… substitutions to the template strings the lib returns.
export function fmt(template, args) {
  let v = template
  for (let i = 0; i < (args || []).length; i++) v = v.replaceAll('{' + i + '}', String(args[i]))
  return v
}

export { setLabel }

export function exLine(cfg, unit) {
  const mode = modeOf(cfg)
  const n = cfg.sets || 1
  const load = cfg.weight ? ' · ' + (isBw(cfg) ? '+' : '') + fmtNum(cfg.weight) + ' ' + unit : ''
  const perSide = isPerSide(cfg)
  if (mode === 'cardio') return `${n} × ${cfg.min || 20} min @ ${fmtNum(cfg.speed || 8)} km/h`
  if (mode === 'time') return `${n} × ${fmtSec(cfg.sec || 45)}${load}${perSide ? ' · per side' : ''}`
  // Pyramid sets read as their per-set targets, the way the app shows them ("12 · 8 · 6 · Max · 12").
  // Per side, the targets are both sides' total, so the line also lists one side's share.
  if (isPyramid(cfg)) {
    const split = perSide ? ` · ${pyramidLabel(cfg.pyramid.map(v => (v === PYRAMID_MAX ? v : fmtNum(sideReps(v)))))} per side` : ''
    return pyramidLabel(cfg.pyramid) + split
  }
  // A double-progression range is stored as its top (`reps`) and bottom (`repsMin`); it reads
  // as the range, the way the app's routine editor shows it ("3 × 8–12").
  const reps = cfg.repsMin > 0 && cfg.repsMin < cfg.reps ? `${cfg.repsMin}–${cfg.reps}` : `${cfg.reps}`
  // Triple progression's set range reads the same way ("3–5 × 8–12").
  const sets = cfg.setsMax > n ? `${n}–${cfg.setsMax}` : n
  // Per-side reps are both sides' total, so the line also says what one side does ("3 × 16–24 · 8–12 per side").
  const split = perSide ? ` · ${cfg.repsMin > 0 && cfg.repsMin < cfg.reps ? `${fmtNum(sideReps(cfg.repsMin))}–` : ''}${fmtNum(sideReps(cfg.reps))} per side` : ''
  return `${sets} × ${reps}${load}${split}`
}

export function muscleName(slug) {
  return t('muscle_names')[slug] || MUSCLE_NAME[slug] || slug
}

export function policyName(policy) {
  return t('policy_names')[policy] || POLICY_NAME[policy] || policy
}

export function friendlyDate(iso) {
  if (!iso) return null
  return fmtDate(iso)
}

export function friendlyDuration(ms) {
  return ms ? fmtDur(ms) : null
}

export function ratio(done, total) {
  return `${done}/${total}`
}

export function muscleOrder() { return MUSCLES.slice() }
