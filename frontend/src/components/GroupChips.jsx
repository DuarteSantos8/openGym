import { useEffect, useState } from 'react'
import { t } from '../lib/i18n.js'
import { capFirst } from '../lib/format.ts'
import Icon from './Icon.jsx'

/**
 * A strip of group chips (lib/equipment-groups.js): a tap on a group filters by all of it, the
 * chevron at its right edge opens a second strip of its kinds, each filtering by itself. A group
 * of one kind is a plain chip of that kind. `picks` is the filter, several at once: kinds and
 * groups' values (`gv(id)`, read back by `gidOf`), none for any; `kindGroup(k)` is a kind's group.
 * `onToggle(v)` is a chip tapped, `onClear` the "any" chip.
 */
export function GroupStrip({ groups, picks, onToggle, onClear, anyLabel, gv, gidOf, kindGroup, kindLabel = k => capFirst(t(k)), style }) {
  // A chosen kind's group is open, so the chosen chip is in sight: at first, and whenever the
  // kind lands in a group of several (another body part's list), until the chevron shuts it. Of
  // several such kinds the last chosen: one alone in its group is a plain chip, in sight anyway.
  const last = picks.filter(v => !gidOf(v) && groups.some(g => g.id === kindGroup(v) && g.kinds.length > 1)).at(-1)
  const [open, setOpen] = useState(last ? kindGroup(last) : null)
  useEffect(() => { if (last) setOpen(kindGroup(last)) }, [last]) // eslint-disable-line react-hooks/exhaustive-deps
  const sub = groups.find(g => g.id === open && g.kinds.length > 1)
  // The group a chosen kind belongs to is outlined, so the choice shows with its strip shut too.
  const holds = id => picks.some(v => !gidOf(v) && kindGroup(v) === id)
  return <>
    <div className="chips" style={{ ...style, marginBottom: sub ? 6 : style?.marginBottom }}>
      <button className={'chip nocap' + (!picks.length ? ' on' : '')} aria-pressed={!picks.length} onClick={onClear}>{anyLabel}</button>
      {groups.map(g => {
        const v = gv(g.id)
        const whole = picks.includes(v)
        if (g.kinds.length === 1) {
          const k = g.kinds[0]
          // The whole group, chosen where it had more kinds, is this one kind here.
          const on = whole || picks.includes(k)
          return <button key={g.id} className={'chip' + (on ? ' on' : '')} aria-pressed={on}
            onClick={() => onToggle(whole ? v : k)}>{kindLabel(k)}</button>
        }
        const label = capFirst(t(g.label))
        const shown = sub?.id === g.id
        return <span key={g.id} className={'chip gchip' + (whole ? ' on' : holds(g.id) ? ' some' : '')}>
          <button type="button" className="gchip-t" aria-pressed={whole} onClick={() => onToggle(v)}>{label}</button>
          <button type="button" className="gchip-x" aria-expanded={shown}
            aria-label={shown ? t('Hide {0}', label) : t('Show {0}', label)}
            onClick={() => setOpen(o => (o === g.id ? null : g.id))}><Icon name={shown ? 'chevronUp' : 'chevronDown'} /></button>
        </span>
      })}
    </div>
    {sub && <div className="chips gchip-strip" style={{ marginBottom: style?.marginBottom }}>
      {sub.kinds.map(k => <button key={k} className={'chip' + (picks.includes(k) ? ' on' : '')} aria-pressed={picks.includes(k)}
        onClick={() => onToggle(k)}>{kindLabel(k)}</button>)}
    </div>}
  </>
}
