// The warm-up part of an exercise's settings (#156, #525): where its warm-ups come from, and the
// rows of a block of your own. The rules live in lib/warmup-ramp.js; this only edits the slot's
// `warmup`, `warmupRows` and the older `warmupSets` count.
import { useRef, useState } from 'react'
import { t } from '../lib/i18n.js'
import { Row, SelectRow, Stepper, Switch, Button } from './ui.jsx'
import { fmtNum } from '../lib/format.ts'
import { MAX_PLANNED_WARMUPS, barFloor, isBw, modeOf } from '../lib/history.ts'
import { dropGrid } from '../lib/plates.ts'
import { warmupAutoOf, warmupModeOf, warmupBlock, isCompoundEx, ownRowsOf, autoRungs, rampOf, MAX_OWN_WARMUPS, OWN_PCT_MAX } from '../lib/warmup-ramp.js'
import { isWarmupRow } from '../lib/workout-model.ts'
import { isAssisted } from '../lib/exercises.ts'
import { isoRun } from '../lib/bidi.js'
import { pyramidWeightAt } from '../lib/pyramid.js'

const LB_KG = 0.45359237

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
  // The work weight the preview is built on: the slot's own, else the confirmed working weight.
  // A pyramid with weights per set opens at its first set's.
  const firstSet = pyramidWeightAt(c, 0)
  const work = firstSet > 0 ? firstSet : Number(c.weight) > 0 ? Number(c.weight) : Number(st.exWeights?.[ex.id]?.w) || 0
  const unit = st.unit === 'lb' ? 'lb' : 'kg'
  const kg = unit === 'lb' ? work * LB_KG : work
  // A block of your own starts from your ramp in Settings (#1423), else from what Auto would do,
  // so there is something to edit.
  const ramp = rampOf(st)
  const seed = () => {
    // The ramp's bar row only where there is a bar: the body alone on a bodyweight lift, else left out.
    const own = ramp.flatMap(r => (isAssisted(cfg) ? (r.wb || r.wp === 0 ? [] : [r]) : !r.wb || floor > 0 ? [r] : bw ? [{ wp: 0, r: r.r }] : []))
    if (own.length) return own
    const rungs = autoRungs({ work: work || 100, kg: kg || 100, bar: floor, compound: isCompoundEx(ex.id), bw })
    return (rungs.length ? rungs : [{ wp: 50, r: 10 }]).slice(0, MAX_OWN_WARMUPS)
  }
  const pick = v => setC(x => withWarmupChoice(x, v, seed()))
  const rows = ownRowsOf(c)
  const setRows = next => setC(x => ({ ...x, warmup: 'own', warmupRows: next }))
  const options = [
    { value: 'default', label: followsAuto ? t('Default (auto)') : t('Default (none)'), subtitle: t('Follows Settings → Workout → Automatic warm-ups.') },
    { value: 'auto', label: t('Auto'), subtitle: ramp.length ? t('Your warm-up ramp from Settings, scaled to the work weight.') : t('Ramped from the work weight: more rungs when it is heavy, fewer when it is light.') },
    { value: 'own', label: t('My own'), subtitle: t('Your rows, as a share of the work weight, so they grow with it.') },
    { value: 'count', label: t('A number of ramp sets'), subtitle: t('Each one closes half the gap to the work weight.') },
    { value: 'none', label: t('None'), subtitle: t('Straight into the work sets.') },
  ]
  const shown = choice === 'auto' || (choice === 'default' && followsAuto) || choice === 'own'
  const on = shown || choice === 'count'
  // Off is a "none" of the exercise's own, which stays when Settings starts adding warm-ups. Where it
  // opened as off already, off is what it was, so a switch tried and put back changes nothing.
  const [off] = useState(on || (choice === 'default' && followsAuto) ? 'none' : choice)
  // Switched off and on again, the warm-ups are the ones that were there, edits included.
  const last = useRef(null)
  const flip = v => {
    if (!v) { last.current = Object.fromEntries(['warmup', 'warmupRows', 'warmupSets'].filter(k => c[k] !== undefined).map(k => [k, c[k]])); return pick(off) }
    if (!last.current) return pick(rows.length ? 'own' : 'auto')
    const was = last.current
    setC(x => { const { warmupRows: _rows, ...rest } = withWarmupChoice(x, 'default'); return { ...rest, ...was } })
  }
  const preview = shown && mode === 'reps' ? previewLine(st, cfg, work, unit) : null
  // The lightest a rung can be: the bar on a barbell lift, the body alone on a bodyweight one.
  // An assistance machine has neither: its rows are how hard the set is, never nothing.
  const assisted = isAssisted(cfg)
  const lowest = !assisted && (floor > 0 || bw) ? 0 : 5
  return <div className="warmup-cfg" style={{ marginBottom: 18 }}>
    <div className="sect-b" style={{ marginBottom: 6 }}>
      {/* On is what was there before it was switched off, else the rows of your own, else Auto. */}
      <Row icon="sunrise" iconTint="var(--orange)" title={t('Warm-ups')} subtitle={on ? undefined : t('Straight into the work sets.')}>
        <Switch checked={on} onChange={flip} />
      </Row>
      {on && <SelectRow title={t('Warm-up sets')} sheetTitle={t('Warm-up sets')} value={choice} onChange={pick} options={options} />}
    </div>
    {choice === 'count' && <div className="row cfgrow" style={{ marginBottom: 6 }}>
      <Stepper label={t('Warm-up sets')} value={c.warmupSets || 1} step={1} min={1} max={MAX_PLANNED_WARMUPS} decimal={false}
        onChange={v => setC(x => ({ ...x, warmupSets: Math.max(1, Math.min(MAX_PLANNED_WARMUPS, Math.round(v) || 1)) }))} />
    </div>}
    {choice === 'own' && <OwnWarmupRows rows={rows} setRows={setRows} lowest={lowest} bar={floor > 0 && !assisted} />}
    {choice === 'own' && assisted && <div className="small dim" style={{ marginTop: 6 }}>{t('On an assistance machine a lower share is an easier set: 50% gives you one and a half times the help.')}</div>}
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

const pctLabel = r => (r.wb ? t('Bar') : r.wp === 0 ? t('Body') : r.wp + '%')

/**
 * The rows of a block of your own: a share of the work weight and the reps, per row. `lowest` is
 * the lightest a row may go (0 lets it reach the bar or the body alone), `bar` whether that 0 is
 * the bar. Shared by an exercise's settings and Settings → Your warm-up ramp (#1423).
 */
export function OwnWarmupRows({ rows, setRows, lowest = 5, bar = false }) {
  return <div className="warmup-rows">
    {rows.map((r, i) => <div className="row cfgrow warmup-row" key={i} style={{ marginBottom: 6, alignItems: 'flex-end' }}>
      <Stepper label={t('Warm-up {0}', i + 1)} value={r.wb ? 0 : r.wp} step={5} min={lowest} max={OWN_PCT_MAX} decimal={false}
        ariaLabel={t('Warm-up {0}', i + 1) + ': ' + pctLabel(r)}
        unit="%" display={r.wb ? t('Bar') : r.wp === 0 ? t('Body') : undefined}
        onChange={v => setRows(rows.map((x, j) => j !== i ? x : v <= 0 ? (bar ? { wb: true, r: x.r } : { wp: 0, r: x.r }) : { wp: Math.max(5, v), r: x.r }))} />
      <Stepper label={t('Reps')} value={r.r} step={1} min={1} max={30} decimal={false}
        onChange={v => setRows(rows.map((x, j) => j !== i ? x : { ...x, r: Math.max(1, Math.round(v) || 1) }))} />
      <Button size="sm" icon="trash" aria-label={t('Remove warm-up {0}', i + 1)} onClick={() => setRows(rows.filter((_, j) => j !== i))} />
    </div>)}
    {rows.length < MAX_OWN_WARMUPS && <Button size="sm" icon="plus" onClick={() => {
      const last = rows[rows.length - 1]
      const next = last ? { wp: Math.min(OWN_PCT_MAX, (last.wb ? 40 : last.wp) + 20), r: Math.max(1, last.r - 2) } : { wp: 50, r: 8 }
      setRows([...rows, next])
    }}>{t('Add a warm-up')}</Button>}
  </div>
}
