// "Ask which gym when I start" (#2014, first by @lsopenad in #2236): with two gyms or more and the
// switch on (Settings → Equipment), a start asks where you are first, before the preview, the
// check-in and the weigh-in, so the session is built with that gym's weights, plates and dumbbells.
// One tap answers and goes on. Closing the sheet starts nothing.
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { asksGym, gymsOf, gymLabel, switchGym } from '../lib/gym-inventory.ts'
import { gymChosen } from '../lib/gym-auto.js'
import { Button } from './ui.jsx'
import Icon from './Icon.jsx'

function AskGym({ onward, close }) {
  const S = useStore(s => s.S)
  const pick = id => {
    close()
    // Your answer stands: a position still on its way from the gym reminder changes nothing now.
    gymChosen()
    if (id !== S.activeEquipId) useStore.getState().update(s => { switchGym(s, id) })
    onward()
  }
  return <>
    <h3 style={{ marginBottom: 2 }}>{t('Where are you training?')}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>{t('Weights, plates and dumbbells follow the gym you pick.')}</div>
    <div className="list menu-list" style={{ marginBottom: 14 }}>
      {gymsOf(S).map(g => {
        const on = g.id === S.activeEquipId
        return <button key={g.id} type="button" className="item menu-item ask-gym" aria-current={on || undefined} onClick={() => pick(g.id)}>
          <span className="lrow-i"><Icon name="house" /></span>
          <span className="grow"><span className="tt">{gymLabel(g)}</span></span>
          <span className={'menu-on' + (on ? ' is-on' : '')}><Icon name="check" /></span>
        </button>
      })}
    </div>
    <Button variant="ghost" className="dim" onClick={close}>{t('Cancel')}</Button>
  </>
}

/**
 * Asks for the gym when a start should, then runs `onward`. False when there is nothing to ask
 * (the switch is off, fewer than two gyms, or a workout is running already): the caller goes on.
 * `closeUnder` closes the sheet the start was tapped in, so the question takes its place and its
 * history entry (Modals.jsx). Two sheets closing at once on the way to the workout left one behind,
 * and the first back there did nothing. `onward` then has no sheet left to close.
 */
export function askGymFirst(onward, closeUnder = null) {
  const S = useStore.getState().S
  if (S.active || !asksGym(S)) return false
  closeUnder?.()
  useUI.getState().openSheet(close => <AskGym onward={onward} close={close} />)
  return true
}
