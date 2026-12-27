// The words around the first weight of an exercise (lib/first-weight.ts) and the way to a planned
// backup, shared by the card, the list and Focus (views/Workout.jsx, views/FocusView.jsx).
import { t } from '../lib/i18n.js'
import { fmtWeight, exerciseNameText } from '../lib/format.ts'
import { firstBar } from '../lib/first-weight.ts'
import { menuSheet } from '../sheets.jsx'
import Icon from './Icon.jsx'

/** How to pick a first weight, where the progression line stands later. Never a number to lift. */
export function FirstWeightLine({ S, id }) {
  const bar = firstBar(S, id)
  return <div className="progline first-w">
    <Icon name="lightbulb" />
    <span>{t('First time: pick a weight you could lift 2 or 3 more times than asked.')}{bar > 0 && <> {t('The empty bar is {0} and counts too.', fmtWeight(bar, S.unit))}</>}</span>
  </div>
}

// The field (or the wheel's button) of the row the line sits under: a tap goes straight to it.
const openField = (el, side) => {
  const cells = [...(el.parentElement?.querySelectorAll('.stp.w .val') || [])]
  const field = cells[side === 'R' ? 1 : 0]?.querySelector('input,button')
  if (!field) return
  field.focus()
  if (field.type === 'button') field.click()   // with the number wheel on, the field is TapNumber's <input type="button">
}

/** The quiet line for a set ticked without a weight. The set is logged either way. */
export function NoWeightLine({ side, say, onOpen }) {
  return <button type="button" className="setnote-line no-w" aria-label={say} onClick={e => (onOpen ? onOpen() : openField(e.currentTarget, side))}>
    <Icon name="pencil" /><span>{onOpen ? say : t('No weight yet. Tap to add it.')}</span>
  </button>
}

/** The slot's planned backups as menu rows (#649), one tap each. */
export const backupItems = (entry, backups, onSwap, busy) => backups.map(b => ({
  icon: 'swap', label: t('Swap to {0}', exerciseNameText(b)),
  sub: entry.target?.subCfg?.[b.id] ? t('Planned backup, with its own plan') : t('Planned backup, same sets and reps'),
  onClick: () => onSwap(b.id), disabled: busy,
}))

/** "Swap" on the card while nothing is ticked: one planned backup goes in at once, several ask which. */
export function SwapChip({ entry, backups, busy, onSwap, say = x => x }) {
  if (!backups.length || (entry.sets || []).some(s => s.done || s.sides?.L?.done || s.sides?.R?.done)) return null
  const one = backups.length === 1 ? backups[0] : null
  const label = say(one ? t('Swap to {0}', exerciseNameText(one)) : t('Swap exercise'))
  return <button type="button" className="chip swap-chip" aria-label={label} title={label} disabled={busy}
    onClick={() => (one ? onSwap(one.id) : menuSheet({ title: t('Swap exercise'), items: backupItems(entry, backups, onSwap, busy) }))}>
    <Icon name="swap" />{t('Swap')}
  </button>
}
