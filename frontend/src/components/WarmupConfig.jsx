// The warm-up part of an exercise's settings (#156, #525): where its warm-ups come from, and the
// rows of a block of your own. The rules live in lib/warmup-ramp.js; this only edits the slot's
// `warmup`, `warmupRows` and the older `warmupSets` count.
import { useRef } from 'react'
import { t } from '../lib/i18n.js'
import { SelectRow, Stepper, Button } from './ui.jsx'
import { fmtNum } from '../lib/format.js'
import { MAX_PLANNED_WARMUPS, barFloor, isBw, modeOf } from '../lib/history.js'
import { dropGrid } from '../lib/plates.js'
import { warmupAutoOf, warmupModeOf, warmupBlock, isCompoundEx, ownRowsOf, ownRowAs, withShare, autoRungs, rampOf, MAX_OWN_WARMUPS, OWN_PCT_MAX } from '../lib/warmup-ramp.js'
import { isWarmupRow } from '../lib/workout-model.js'
import { isAssisted } from '../lib/exercises.js'
import { isoRun } from '../lib/bidi.js'

const LB_KG = 0.45359237
// The step the slot's own weight field takes (ExConfig), so a fixed warm-up moves the same way.
const FIXED_STEP = 2.5

/** Which of the five choices the sheet shows for a config. */
export const warmupChoiceOf = c => warmupModeOf(c) || ((Math.round(c?.warmupSets) || 0) > 0 ? 'count' : 'default')

/** The config with `choice` picked: the keys of the others cleared, a block of your own seeded. */
export function withWarmupChoice(c, choice, seedRows) {
  const { warmup: _w, warmupRows, warmupSets: _s, ...rest } = c
  if (choice === 'default') return rest
  if (choice === 'count') return { ...rest, warmupSets: Math.max(1, Math.round(c.warmupSets) || 2) }
  if (choice === 'own') return { ...rest, warmup: 'own', warmupRows: warmupRows?.length ? warmupRows : seedRows }
  return { ...rest, warmup: choice }
}

/** The rows today's work weight would open with, as "20 × 10 · 40 × 5". Null when there is none to show. */
function previewLine(st, cfg, work, unit) {
  if (!(work > 0)) return null
  const rows = warmupBlock(st, cfg, [{ w: work, r: cfg.reps || 5 }], { grid: dropGrid(st, cfg), floor: barFloor(st, cfg.id), unit })
  if (!rows) return null
  if (!rows.length) return t('Nothing at {0} {1}: that one starts cold.', fmtNum(work), unit)
  return rows.filter(isWarmupRow).map(r => isoRun(fmtNum(r.w) + ' × ' + (r.sides ? r.sides.L.r : r.r))).join(' · ')
}

export default function WarmupConfig({ st, ex, c, setC }) {
  const cfg = { ...c, id: ex.id }
  const mode = modeOf(cfg)
  const choice = warmupChoiceOf(c)
  const floor = barFloor(st, ex.id)
  const bw = isBw(cfg)
  const setting = warmupAutoOf(st)
  const followsAuto = setting === 'all' || (setting === 'compounds' && isCompoundEx(ex.id))
  const defaultLabel = followsAuto ? t('Default (auto)') : t('Default (none)')
  // The work weight the preview is built on: the slot's own, else the confirmed working weight.
  const work = Number(c.weight) > 0 ? Number(c.weight) : Number(st.exWeights?.[ex.id]?.w) || 0
  const unit = st.unit === 'lb' ? 'lb' : 'kg'
  const kg = unit === 'lb' ? work * LB_KG : work
  // A block of your own starts from your ramp in Settings (#1423), else from what Auto would do,
  // so there is something to edit.
  const ramp = rampOf(st)
  const seed = () => {
    // The ramp's bar row only where there is a bar: the body alone on a bodyweight lift, else left out.
    const own = ramp.flatMap(r => (!r.wb || floor > 0 ? [r] : bw ? [{ wp: 0, r: r.r }] : []))
    if (own.length) return own
    const rungs = autoRungs({ work: work || 100, kg: kg || 100, bar: floor, compound: isCompoundEx(ex.id), bw })
    return (rungs.length ? rungs : [{ wp: 50, r: 10 }]).slice(0, MAX_OWN_WARMUPS)
  }
  const pick = v => setC(x => withWarmupChoice(x, v, seed()))
  const rows = ownRowsOf(c)
  const grid = dropGrid(st, cfg)
  // A fixed row keeps the share it is today beside it, for an app that reads shares only.
  const setRows = next => setC(x => ({ ...x, warmup: 'own', warmupRows: work > 0 ? next.map(r => withShare(r, work, { grid, floor })) : next }))
  const options = [
    { value: 'default', label: defaultLabel, subtitle: t('Follows Settings → Workout → Automatic warm-ups.') },
    { value: 'auto', label: t('Auto'), subtitle: ramp.length ? t('Your warm-up ramp from Settings, scaled to the work weight.') : t('Ramped from the work weight: more rungs when it is heavy, fewer when it is light.') },
    { value: 'own', label: t('My own'), subtitle: t('Your rows, as a share of the work weight or as fixed weights.') },
    { value: 'count', label: t('A number of ramp sets'), subtitle: t('Each one closes half the gap to the work weight.') },
    { value: 'none', label: t('None'), subtitle: t('Straight into the work sets.') },
  ]
  const shown = choice === 'auto' || (choice === 'default' && followsAuto) || choice === 'own'
  const preview = shown && mode === 'reps' ? previewLine(st, cfg, work, unit) : null
  // The lightest a rung can be: the bar on a barbell lift, the body alone on a bodyweight one.
  const lowest = floor > 0 || bw ? 0 : 5
  return <div className="warmup-cfg" style={{ marginBottom: 18 }}>
    <div className="sect-b" style={{ marginBottom: 6 }}>
      <SelectRow icon="sunrise" iconTint="var(--orange)" title={t('Warm-ups')} value={choice} onChange={pick} options={options} />
    </div>
    {choice === 'count' && <div className="row cfgrow" style={{ marginBottom: 6 }}>
      <Stepper label={t('Warm-up sets')} value={c.warmupSets || 1} step={1} min={1} max={MAX_PLANNED_WARMUPS} decimal={false}
        onChange={v => setC(x => ({ ...x, warmupSets: Math.max(1, Math.min(MAX_PLANNED_WARMUPS, Math.round(v) || 1)) }))} />
    </div>}
    {choice === 'own' && <OwnWarmupRows rows={rows} setRows={setRows} lowest={lowest} bar={floor > 0} fixed={{ work, unit, floor, bw, grid }} />}
    <div className="small dim" style={{ marginTop: 6 }}>
      {/* Settings > Units can count warm-ups in volume (#719); records and progression never do. */}
      {preview ? t('With {0} {1} today: {2}', fmtNum(work), unit, preview)
        : choice === 'count'
          ? st.volumeWarmups === true
            ? isAssisted(cfg)
              ? t('Added before your work sets. They count in your volume (Settings), but stay out of records and progression. On an assistance machine each one has more help than the work set, stepping down toward it, and you can still change any of them mid-session.')
              : t('Added before your work sets. They count in your volume (Settings), but stay out of records and progression. Each one closes half the gap to the work weight, never below the bar on a barbell lift, and you can still change any of them mid-session.')
            : isAssisted(cfg)
              ? t('Added before your work sets and left out of volume, records and progression. On an assistance machine each one has more help than the work set, stepping down toward it, and you can still change any of them mid-session.')
              : t('Added before your work sets and left out of volume, records and progression. Each one closes half the gap to the work weight, never below the bar on a barbell lift, and you can still change any of them mid-session.')
          : choice === 'none' || (choice === 'default' && !followsAuto) ? t('Ramp-up sets added before the work sets, so you do not have to add them by hand each session.')
            : t('Built from your work weight when the workout starts.')}
    </div>
  </div>
}

const pctLabel = (r, unit) => (r.wb ? t('Bar') : r.wp === 0 ? t('Body') : Number(r.wf) > 0 ? fmtNum(r.wf) + ' ' + unit : r.wp + '%')

/**
 * The rows of a block of your own: a share of the work weight and the reps, per row. `lowest` is
 * the lightest a row may go (0 lets it reach the bar or the body alone), `bar` whether that 0 is
 * the bar. Shared by an exercise's settings and Settings → Your warm-up ramp (#1423). `fixed`
 * (`{ work, unit, floor, bw, grid }`, an exercise's only) lets a row be a fixed weight instead.
 */
export function OwnWarmupRows({ rows, setRows, lowest = 5, bar = false, fixed = null }) {
  const { work = 0, unit = 'kg', floor = 0, bw = false, grid } = fixed || {}
  // A row is a share of the work weight, or a fixed weight for a machine whose stack the shares
  // miss. Tapping its unit keeps what it weighs today; with no work weight yet a fixed row starts
  // a step over the bar, and a share at the one it carries, or half.
  const isFixed = r => !!fixed && Number(r.wf) > 0
  const fixedStart = floor > 0 ? floor + FIXED_STEP : FIXED_STEP
  // With no work weight to work a share out from, a fixed row keeps the one it had, for an older app.
  const shareOf = x => (x.wp > 0 ? { wp: x.wp } : {})
  const switchAt = i => setRows(rows.map((x, j) => {
    if (j !== i) return x
    const next = ownRowAs(x, !isFixed(x), { work, grid, floor })
    return next !== x ? next : isFixed(x) ? { wp: 50, r: x.r } : { wf: fixedStart, ...shareOf(x), r: x.r }
  }))
  const fixedOf = r => Number(r.wf) || 0
  // A warm-up at the work weight is a work set and is left out, so a fixed row stops a step short.
  // One already over a lighter work weight keeps its weight: that session simply leaves it out.
  const fixedMax = work > FIXED_STEP ? work - FIXED_STEP : undefined
  const fixedMaxOf = r => (fixedMax == null ? undefined : Math.max(fixedMax, fixedOf(r)))
  const fixedMin = floor > 0 ? floor : bw ? 0 : FIXED_STEP
  const fixedMinOf = r => Math.min(fixedMin, fixedOf(r))
  // The field reports every keystroke, so a weight typed digit by digit passes under the bar.
  const stepped = useRef(false)
  const setFixedAt = (i, v, step) => setRows(rows.map((x, j) => j !== i ? x
    : floor > 0 && (v <= 0 || (step && v <= floor)) ? { wb: true, r: x.r }
      : v <= 0 ? (bw ? { wp: 0, r: x.r } : { wf: FIXED_STEP, ...shareOf(x), r: x.r })
        : { wf: v, ...shareOf(x), r: x.r }))
  const setShareAt = (i, v) => setRows(rows.map((x, j) => j !== i ? x : v <= 0 ? (bar ? { wb: true, r: x.r } : { wp: 0, r: x.r }) : { wp: Math.max(5, v), r: x.r }))
  const ariaOf = (r, i) => t('Warm-up {0}', i + 1) + ': ' + pctLabel(r, unit)
  return <div className="warmup-rows">
    {rows.map((r, i) => <div className="row cfgrow warmup-row" key={i} style={{ marginBottom: 6, alignItems: 'flex-end' }}>
      {/* The load and its unit read as one control under one label; a tap on the unit switches
          the row. The bare bar and the body alone are neither, so they have no unit to switch. */}
      {fixed ? <div className="stp-w warmup-load-w">
        <span className="stp-l">{t('Warm-up {0}', i + 1)}</span>
        <div className="warmup-load">
          {isFixed(r)
            ? <Stepper value={fixedOf(r)} step={FIXED_STEP} min={fixedMinOf(r)} max={fixedMaxOf(r)}
              ariaLabel={ariaOf(r, i)}
              onStep={(v, s, d) => { stepped.current = true; return v + d * s }}
              onChange={v => { const step = stepped.current; stepped.current = false; setFixedAt(i, v, step) }} />
            : <Stepper value={r.wb ? 0 : r.wp} step={5} min={lowest} max={OWN_PCT_MAX} decimal={false}
              ariaLabel={ariaOf(r, i)}
              display={r.wb ? t('Bar') : r.wp === 0 ? t('Body') : undefined}
              // A hold that stepped a fixed row onto the bar keeps going here with the fixed row's onStep.
              onChange={v => { if (stepped.current) { stepped.current = false; return } setShareAt(i, v) }} />}
          {!r.wb && r.wp !== 0 && <Button size="sm" variant="tinted" onClick={() => switchAt(i)}
            aria-label={(isFixed(r) ? unit : '%') + ': ' + t('Switch to {0}', isFixed(r) ? '%' : unit)}>{isFixed(r) ? unit : '%'}</Button>}
        </div>
      </div>
        : <Stepper label={t('Warm-up {0}', i + 1)} value={r.wb ? 0 : r.wp} step={5} min={lowest} max={OWN_PCT_MAX} decimal={false}
          ariaLabel={ariaOf(r, i)}
          unit="%" display={r.wb ? t('Bar') : r.wp === 0 ? t('Body') : undefined}
          onChange={v => setShareAt(i, v)} />}
      <Stepper label={t('Reps')} value={r.r} step={1} min={1} max={30} decimal={false}
        onChange={v => setRows(rows.map((x, j) => j !== i ? x : { ...x, r: Math.max(1, Math.round(v) || 1) }))} />
      <Button size="sm" icon="trash" aria-label={t('Remove warm-up {0}', i + 1)} onClick={() => setRows(rows.filter((_, j) => j !== i))} />
    </div>)}
    {rows.length < MAX_OWN_WARMUPS && <Button size="sm" icon="plus" onClick={() => {
      const last = rows[rows.length - 1]
      const lastW = last ? fixedOf(last) : 0
      const next = last && isFixed(last)
        ? { wf: Math.min(fixedMax ?? Infinity, Math.max(fixedStart, lastW + 4 * FIXED_STEP)), ...(last.wp > 0 ? { wp: Math.min(OWN_PCT_MAX, last.wp + 20) } : {}), r: Math.max(1, last.r - 2) }
        : last ? { wp: Math.min(OWN_PCT_MAX, (last.wb ? 40 : last.wp) + 20), r: Math.max(1, last.r - 2) } : { wp: 50, r: 8 }
      setRows([...rows, next])
    }}>{t('Add a warm-up')}</Button>}
  </div>
}
