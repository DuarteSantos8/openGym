// The exercise sheet's percentage loads (lib/load-basis.ts, #2303): the load a slot opens at, its
// target and its step in kg/lb or as a share, each with the weight it comes to beside it, and apart
// from them the 1RM the shares are taken of. `st` is the profile as the exercise sees it
// (lib/ex-unit.js) and `c` the sheet's draft in that unit; an emptied field stays in the draft as it
// was typed, and Save writes only what reads as a load.
import React from 'react'
import { Button, SelectRow, Stepper } from './ui.jsx'
import { t } from '../lib/i18n.js'
import { fmtDate, fmtNum } from '../lib/format.ts'
import { betterRef, loadBasis, loadsToSave, logRef, usesRm, xrmOf } from '../lib/load-basis.ts'
import { loadsAtFor } from '../lib/progression.ts'
import { isAssisted } from '../lib/exercises.ts'
import { exView, viewTarget } from '../lib/ex-unit.js'
import { ltrRun } from '../lib/bidi.js'

const RMS = [1, 2, 3, 4, 5, 6, 8, 10, 12]
const rmOptions = () => RMS.map(n => ({ value: String(n), label: t('% of {0}RM', n) }))
const comesTo = (w, unit) => '= ' + ltrRun(fmtNum(w) + ' ' + unit)
const setText = ref => ltrRun(`${fmtNum(ref.w)} ${ref.u} × ${ref.reps}`)
const Hint = ({ children }) => <div className="small dim" style={{ marginBottom: 18 }}>{children}</div>

/** A share's field, with what it comes to beside it. */
function Share({ title, value, step, max, onChange, result }) {
  return <div className="row cfgrow" style={{ marginBottom: 8, alignItems: 'flex-end' }}>
    <Stepper label={title + ' (%)'} value={value} step={step} max={max} onChange={onChange} />
    <div className="load-is" aria-live="polite">{result}</div>
  </div>
}

// By what is picked, not by the number: an emptied field is still a share of a rep max.
const loadsOfRm = (c, offered) => !!((offered.start && c.loadStart) || (offered.goal && c.loadGoal?.rm))

/**
 * What the percentages are taken of, in a block of its own apart from the plan's fields: the 1RM and
 * the rep maxes in use, worked out from the log. It asks for a set only where the log has none to
 * work one out from, and hands an entered one back for the log's as soon as there is one.
 */
function RepMax({ cfg, setC, st }) {
  const unit = st.unit
  const basis = loadBasis(st, cfg), log = logRef(st, cfg)
  const entered = !!basis && !basis.ref.d
  const ref = cfg.loadRef || basis?.ref
  const set = loadRef => setC(x => ({ ...x, loadRef }))
  const rms = [...new Set([1, cfg.loadStart?.rm, cfg.loadGoal?.rm, cfg.loadStep?.rm])].filter(Boolean).sort((a, b) => a - b)
  const use = entered ? log : betterRef(st, cfg)
  const ask = !log && (!basis || entered)
  return <section className="sect-b load-rm">
    <h4>{t('Your 1RM')}</h4>
    {basis && <div className="load-is" aria-live="polite">{ltrRun(rms.map(n => `${n}RM ${fmtNum(Math.round(xrmOf(st, cfg, n) * 10) / 10)} ${unit}`).join(' · '))}</div>}
    <div className="small dim">{ask ? t('Your log has no set of 1 to 12 reps of this exercise yet. Enter a recent best set to work your 1RM out from. Only the percentages use it, it is not part of your plan. Leave it at 0 and your first workout sets your 1RM.')
      : entered ? t('Worked out from the set you entered: {0}.', setText(ref))
        : t('Worked out from your log, nothing to enter: {0}.', setText(ref) + ' · ' + fmtDate(ref.d))}</div>
    {ask && <div className="row cfgrow">
      <Stepper label={t('Best set: weight ({0})', unit)} value={ref?.w ?? 0} step={2.5} onChange={w => set({ w, reps: ref?.reps ?? 5, u: unit, d: '' })} />
      <Stepper label={t('Best set: reps')} value={ref?.reps ?? 5} step={1} min={1} max={12} decimal={false} onChange={reps => set({ w: ref?.w ?? 0, reps, u: unit, d: '' })} />
    </div>}
    {use && <Button size="sm" onClick={() => set(use)}>{t('Use your log: {0}', setText(use))}</Button>}
  </section>
}

/** The load the first session opens at and the target, then what their percentages are taken of. */
export function LoadFields({ ex, c, setC, st, offered, loadStepper }) {
  if (!offered.start && !offered.goal) return null
  const cfg = { ...c, id: ex.id }
  const unit = st.unit
  const at = loadsAtFor(st, cfg)
  const is = w => (w ? comesTo(w, unit) : '')
  const set = more => setC(x => ({ ...x, ...more }))
  const goal = c.loadGoal
  return <>
    <div className="sect-b" style={{ marginBottom: 8 }}>
      {offered.start && <SelectRow title={t('Initial load')} value={c.loadStart ? String(c.loadStart.rm) : ''}
        onChange={v => set(v ? { loadStart: { pct: c.loadStart?.pct ?? 75, rm: Number(v) } } : { loadStart: undefined, weight: at.start ?? c.weight })}
        options={[{ value: '', label: unit }, ...rmOptions()]} />}
      {offered.goal && <SelectRow title={t('Target load')} value={!goal ? '' : goal.rm ? String(goal.rm) : 'w'}
        onChange={v => set({ loadGoal: !v ? undefined : v === 'w' ? { w: at.goal ?? c.weight, u: unit } : { pct: goal?.pct ?? 90, rm: Number(v) } })}
        options={[{ value: '', label: t('None') }, { value: 'w', label: unit }, ...(isAssisted(cfg) ? [] : rmOptions())]} />}
    </div>
    {offered.start && c.loadStart && <Share title={t('Initial load')} value={c.loadStart.pct} step={2.5} max={200} result={is(at.start)}
      onChange={pct => set({ loadStart: { ...c.loadStart, pct } })} />}
    {offered.goal && goal && (goal.rm
      ? <Share title={t('Target load')} value={goal.pct} step={2.5} max={200} result={is(at.goal)} onChange={pct => set({ loadGoal: { ...goal, pct } })} />
      : <div className="row cfgrow" style={{ marginBottom: 8 }}>
        <Stepper label={t('Target load') + ` (${unit})`} value={goal.w} {...loadStepper} onChange={w => set({ loadGoal: { w, u: unit } })} />
      </div>)}
    <Hint>
      {[
        c.loadStart && t('Opens your first session, and every session when progression is off.'),
        offered.goal && goal && t('The weight goes up to the target and stays there.'),
      ].filter(Boolean).join(' ')}
    </Hint>
    {loadsOfRm(c, offered) && <RepMax cfg={cfg} setC={setC} st={st} />}
  </>
}

/** What a raise adds: the plain step, or a share of the load, the target or a rep max. */
export function LoadStepFields({ ex, c, setC, st, offered, routine }) {
  const cfg = { ...c, id: ex.id }
  const step = c.loadStep
  const at = loadsAtFor(st, cfg, routine)
  const set = loadStep => setC(x => ({ ...x, loadStep }))
  return <>
    <div className="sect-b" style={{ marginBottom: 8 }}>
      <SelectRow title={t('Raise by')} value={!step ? '' : step.of === 'rm' ? String(step.rm) : step.of}
        onChange={v => set(!v ? undefined : { pct: step?.pct ?? 2.5, ...(v === 'load' || v === 'goal' ? { of: v } : { of: 'rm', rm: Number(v) }) })}
        options={[{ value: '', label: st.unit }, { value: 'load', label: t('% of the current load') },
          ...(c.loadGoal || step?.of === 'goal' ? [{ value: 'goal', label: t('% of the target load') }] : []),
          ...(isAssisted(cfg) ? [] : rmOptions())]} />
    </div>
    {step && <Share title={t('Raise by')} value={step.pct} step={0.5} max={100} result={at.step ? comesTo(at.step, st.unit) : ''}
      onChange={pct => set({ ...step, pct })} />}
    {step?.of === 'rm' && !loadsOfRm(c, offered) && <RepMax cfg={cfg} setC={setC} st={st} />}
  </>
}

/**
 * The workout's line for a slot with percentage loads: its target and the set the percentages are
 * of, after the reason (`why`) where the view does not show that itself. `onUpdate(ref)` puts a
 * better set logged since in the routine; without it there is no offer. Rows set for the day by a
 * session target are not based on the routine's set, so it is not named beside them.
 */
export function LoadLine({ S, entry, why, onUpdate }) {
  const st = exView(S, entry.id)
  const target = { ...viewTarget(S, entry.id, entry.target), id: entry.id }
  const loads = loadsToSave(target, entry.plan?.policy || 'off', st.unit)
  if (!Object.keys(loads).length) return null
  const cfg = { ...target, loadGoal: undefined, loadStart: undefined, loadStep: undefined, ...loads }
  const { goal } = loadsAtFor(st, cfg)
  const ref = usesRm(cfg) && !entry.sessionTarget ? loadBasis(st, cfg)?.ref : null
  const facts = [goal && t('Target {0}', ltrRun(fmtNum(goal) + ' ' + st.unit)), ref && t('Based on {0}', setText(ref))].filter(Boolean).join(' · ')
  const better = ref && onUpdate && betterRef(st, cfg)
  if (!why && !facts) return null
  return <div className="small dim loadline">
    <span>{[why && t(...why), facts].filter(Boolean).join(' ')}</span>
    {better && <Button size="sm" onClick={() => onUpdate(better)}>{t('Update to {0}', setText(better))}</Button>}
  </div>
}
