// Pure helpers for the Rest & alerts settings (compound rest, presets, heads-up warning, step,
// auto-hide Ready bar, countdown ticks). Kept framework-free with unit tests beside it.
import { isCompoundEx } from './warmup-ramp.js'

export const REST_WARN_OPTIONS = [0, 10, 30]
export const REST_STEP_OPTIONS = [15, 30]

export const REST_PRESETS = {
  strength: { restSec: 180, compoundRestSec: 210, restWarnSec: 30, restStepSec: 30, restAutoHide: false },
  hypertrophy: { restSec: 90, compoundRestSec: 150, restWarnSec: 30, restStepSec: 15, restAutoHide: false },
  conditioning: { restSec: 45, compoundRestSec: 75, restWarnSec: 10, restStepSec: 15, restAutoHide: true },
}

export const REST_PRESET_IDS = ['strength', 'hypertrophy', 'conditioning']

/** Compound rest override in seconds, 0 for "No timer", or null when it follows `S.restSec`. */
export function compoundRestOf(S) {
  const v = S?.compoundRestSec
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null
}

/** Profile default rest in seconds for an exercise id or target config. */
export function defaultRestFor(S, idOrCfg) {
  const comp = compoundRestOf(S)
  if (comp !== null && isCompoundEx(idOrCfg)) return comp
  const base = Number(S?.restSec)
  return Number.isFinite(base) && base > 0 ? Math.round(base) : 0
}

/** Pre-set warning seconds before rest ends: 0 (off), 10 (default), or 30. */
export function restWarnSecOf(S) {
  return REST_WARN_OPTIONS.includes(S?.restWarnSec) ? S.restWarnSec : 10
}

/** Step size for the rest bar − / + quick buttons: 15 (default) or 30. */
export function restStepOf(S) {
  return S?.restStepSec === 30 ? 30 : 15
}

/** Whether the Ready rest bar auto-dismisses shortly after 0:00 (off by default). */
export const restAutoHideOf = S => S?.restAutoHide === true

/** Whether the final 3-2-1 countdown beeps play when Sound is on (on by default). */
export const restTicksOn = S => S?.restTicks !== false

/** Active Training Intent preset ('strength' | 'hypertrophy' | 'conditioning' | 'custom'). */
export function restPresetOf(S) {
  const curRest = Number.isFinite(Number(S?.restSec)) ? Math.round(Number(S.restSec)) : 90
  const curComp = compoundRestOf(S)
  const curWarn = restWarnSecOf(S)
  const curStep = restStepOf(S)
  const curHide = restAutoHideOf(S)
  for (const id of REST_PRESET_IDS) {
    const p = REST_PRESETS[id]
    if (
      curRest === p.restSec &&
      curComp === p.compoundRestSec &&
      curWarn === p.restWarnSec &&
      curStep === p.restStepSec &&
      curHide === p.restAutoHide
    ) return id
  }
  return 'custom'
}

/** Applies a training intent preset onto a store draft `s`. */
export function applyRestPreset(s, id) {
  const p = REST_PRESETS[id]
  if (!p) return
  s.restSec = p.restSec
  s.compoundRestSec = p.compoundRestSec
  s.restWarnSec = p.restWarnSec
  s.restStepSec = p.restStepSec
  s.restAutoHide = p.restAutoHide
}
