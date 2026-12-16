// The floor map in a workout (#1583): a small map under the exercise you are on, with where it is
// and where the next one waits, and a line when the exercise has no machine on the map, or its
// machine is out of order or gone. Only with the Gym floor map module on, and only once the active
// gym's map has a pin that names an exercise. A tap opens the whole map. The rules: lib/gym-floor.ts.
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { isOn } from '../lib/modules.js'
import { nav, closeThenNav } from '../lib/nav.js'
import { exerciseNameText } from '../lib/format.ts'
import { exOr } from '../lib/exercises.ts'
import { supersetUnits } from '../lib/history.ts'
import { floorOf, guideFor, hasPins, stopsOf } from '../lib/gym-floor.ts'
import FloorPlan from './FloorPlan.jsx'
import Icon from './Icon.jsx'
import { Button } from './ui.jsx'

const exName = id => exerciseNameText(exOr(id))
const where = s => (s.pin ? s.pin.name || t('Unnamed pin') : null)

/** The line about one stop: where it is, or why the map cannot say. */
function stopLine(s) {
  const name = exName(s.exId)
  if (s.gone) return t('{0}: its machine was removed from the map.', name)
  if (!s.pin) return t('{0} is not on the map yet.', name)
  if (s.out) return t('{0}: {1}, marked out of order.', name, where(s))
  return t('{0}: {1}', name, where(s))
}

function WholeMap({ guide, close }) {
  const S = useStore(s => s.S)
  const floor = floorOf(S)
  if (!floor) return null
  return <>
    <h3>{t('Floor map')}</h3>
    <div className="card floor-card">
      <FloorPlan floor={floor} now={guide.now.map(s => s.pin?.id).filter(Boolean)} next={guide.next?.pin?.id || null} route={guide.route} />
    </div>
    <ul className="floor-lines">
      {guide.now.map(s => <li key={s.exId}><span className="floor-dot now" aria-hidden="true" />{stopLine(s)}</li>)}
      {guide.next && <li><span className="floor-dot next" aria-hidden="true" />{t('Next: {0}', stopLine(guide.next))}</li>}
    </ul>
    <div style={{ height: 12 }} />
    <Button variant="plain" icon="pencil" onClick={() => closeThenNav(close, '/gym-floor')}>{t('Edit the map')}</Button>
  </>
}

export default function FloorGuide({ entryIdx }) {
  const S = useStore(s => s.S)
  const A = S.active
  if (!A || A.backfill || A.editingWorkoutId || !isOn(S, 'floor')) return null
  const floor = floorOf(S)
  if (!hasPins(floor)) return null
  const entries = A.entries || []
  const units = supersetUnits(entries)
  const cur = Number.isInteger(A.cur) ? A.cur : 0
  const unit = units.find(u => u.includes(cur))
  // Once per unit, under its first exercise: a superset shares one map.
  if (!unit || unit[0] !== entryIdx) return null
  const { nowIds, nextId, first } = stopsOf(entries, units, cur)
  const guide = guideFor(floor, nowIds, nextId, { first })
  const nowPins = guide.now.map(s => s.pin?.id).filter(Boolean)
  const missing = guide.now.filter(s => !s.pin || s.out || s.gone)
  const open = () => useUI.getState().openSheet(close => <WholeMap guide={guide} close={close} />)
  const say = [
    ...guide.now.map(stopLine),
    guide.next ? t('Next: {0}', stopLine(guide.next)) : null,
    guide.toNext > 0 ? t('about {0} m', guide.toNext) : null,
  ].filter(Boolean).join(' ')
  return (
    <div className="floor-guide">
      <button className="floor-guide-map" onClick={open} aria-label={t('Open the floor map. {0}', say)}>
        <FloorPlan floor={floor} now={nowPins} next={guide.next?.pin?.id || null} route={guide.route} compact />
      </button>
      <div className="floor-guide-t">
        {guide.now.filter(s => s.pin && !s.out).map(s => (
          <div key={s.exId} className="floor-guide-l"><span className="floor-dot now" aria-hidden="true" />{where(s)}</div>
        ))}
        {guide.next?.pin && <div className="floor-guide-l dim"><span className="floor-dot next" aria-hidden="true" />
          {t('Next: {0}', where(guide.next))}{guide.toNext > 0 ? ' · ' + t('about {0} m', guide.toNext) : ''}</div>}
        {missing.map(s => (
          <div key={'m' + s.exId} className="floor-guide-l warn">
            <Icon name={s.out ? 'warning' : 'mapPin'} />
            <span>{stopLine(s)}{!s.pin && !s.gone && <> <button className="floor-link" onClick={() => nav('/gym-floor')}>{t('Add it')}</button></>}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
