import { useEffect, useRef } from 'react'
import Icon from './Icon.jsx'
import { exOr } from '../lib/exercises.ts'
import { exerciseNameText } from '../lib/format.ts'
import { compactExerciseName } from '../lib/exercise-families.js'
import { workSetGroups } from '../lib/workout-reference-sets.js'
import './workout-overlay.css'
import { exerciseChips } from '../lib/exercise-chips.js'
import { revealChip } from '../lib/use-sheet-keyboard.js'
import { t } from '../lib/i18n.js'

// The chip row at the top of a running workout (#323, the "coloured dots" of #163): one numbered
// chip per exercise, a superset as one chip, filled in as far as its work sets are ticked (the fill
// rises and falls with them), so the state reads without the colour too. The current one wears the accent ring. A tap jumps
// there; what "there" means is the view's call (onPick), since Cards, List and Focus each go to
// an exercise differently.
//
// The row has one fixed height whatever happens in it, so ticking a set or typing a weight never
// moves the page under your thumb, and it scrolls sideways on its own (the .chips strip rules in
// index.css), never the page.
// Functions, so each word is a literal t() call the string checks can see.
const STATE_WORD = { done: () => t('Finished'), partial: () => t('Started'), todo: () => t('Not started yet') }

export default function WorkoutChips({ entries, cur, onPick }) {
  const strip = useRef(null)
  const chips = exerciseChips(entries, cur)
  const curKey = chips.find(c => c.current)?.key
  // Keep the current chip in view along the strip, as the filter strips do (useRevealActiveChip):
  // after a tap, a swipe to the next card, or the marker moving on. Only the strip scrolls.
  useEffect(() => {
    const el = strip.current
    const chip = el?.querySelector?.('[aria-current]')
    if (chip) revealChip(el, chip)
  }, [curKey, chips.length])
  if (!chips.length) return null
  return <nav ref={strip} className="chips wchips" aria-label={t('Exercises in this workout')}>
    {chips.map(c => {
      const names = c.unit.map(idx => exerciseNameText(exOr(entries[idx].id))).join(' + ')
      const shortNames = c.unit.map(idx => {
        const ex = exOr(entries[idx].id)
        return compactExerciseName(entries[idx].id, exerciseNameText(ex))
      }).join(' + ')
      const segments = c.unit.flatMap(idx => workSetGroups(entries[idx].sets).map(group => group.rows.every(s => s.done)))
      const label = c.unit.length > 1
        ? t('Superset {0}: {1} ({2})', c.n, names, STATE_WORD[c.state]())
        : t('Exercise {0}: {1} ({2})', c.n, names, STATE_WORD[c.state]())
      return <button key={c.key} type="button" className={'wchip ' + c.state + (c.current ? ' cur' : '')}
        data-unit-key={c.key} aria-current={c.current ? 'step' : undefined} aria-label={label} title={names}
        style={{ '--f': c.fill }} onClick={() => onPick(c)}>
        <span className="wchip-name"><span className="wchip-number">{c.n}</span><span className="wchip-title">{shortNames}</span>{c.unit.length > 1 && <Icon name="link" />}</span>
        <span className="wchip-segments" aria-hidden="true">{segments.map((done, i) => <i key={i} className={done ? 'done' : ''} />)}</span>
      </button>
    })}
  </nav>
}
