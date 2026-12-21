import { useState } from 'react'
import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import { fmtDate, todayISO } from '../lib/format.ts'
import { cleanLocker, lockerOf, setLocker, LOCKER_MAX } from '../lib/locker.ts'
import Icon from './Icon.jsx'

/* Your locker number, on the check-in card (#1096, lib/locker.ts). Empty: one quiet button. Set: the
   number large enough to read with a bag in one hand, the day it was set when that is not today, and
   a way to change or clear it. The card itself opens Check in (CardHead `open`); every control here
   sits above that layer (index.css .tap-host), so typing a number never opens the QR screen. */
export default function LockerLine() {
  const locker = useStore(s => s.S.locker)
  const update = useStore(s => s.update)
  const today = todayISO()
  const view = lockerOf({ locker }, today)
  const [draft, setDraft] = useState(null)
  const save = () => { update(s => setLocker(s, draft, today)); setDraft(null) }

  if (draft != null) return <form className="locker-line" onSubmit={e => { e.preventDefault(); save() }}>
    <Icon name="key" className="locker-i" />
    <input className="input locker-in" value={draft} maxLength={LOCKER_MAX} autoFocus enterKeyHint="done"
      autoComplete="off" autoCorrect="off" spellCheck={false} placeholder={t('Locker number')} aria-label={t('Locker number')}
      onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setDraft(null) }} />
    <button type="submit" className="iconbtn" aria-label={t('Save')} disabled={!cleanLocker(draft) && !view}><Icon name="check" /></button>
  </form>

  if (!view) return <div className="locker-line">
    <button type="button" className="btn ghost sm dim locker-add" onClick={() => setDraft('')}>
      <Icon name="key" /><span>{t('Locker number')}</span>
    </button>
  </div>

  return <div className="locker-line">
    <Icon name="key" className="locker-i" />
    <button type="button" className="locker-num" aria-label={t('Locker {0}', view.n) + ', ' + t('Edit')} onClick={() => setDraft(view.n)}>
      <span className="lbl2">{t('Locker')}</span>
      <span className="locker-n">{view.n}</span>
    </button>
    {!view.today && view.d && <span className="small dim">{t('Since {0}', fmtDate(view.d))}</span>}
    <button type="button" className="iconbtn locker-clear" aria-label={t('Clear locker number')}
      onClick={() => update(s => setLocker(s, '', today))}><Icon name="xmark" /></button>
  </div>
}
