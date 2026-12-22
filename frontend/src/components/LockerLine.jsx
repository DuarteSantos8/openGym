// Your locker number on Home's check-in card (#1096): one tap to write it down on the way in, big
// enough to read at arm's length on the way out. On this device only, for today (lib/locker.ts).
import { useEffect, useRef, useState } from 'react'
import { t } from '../lib/i18n.js'
import { nameIn } from '../lib/a11y-name.js'
import { LOCKER_MAX, lockerNumber, setLocker } from '../lib/locker.ts'
import Icon from './Icon.jsx'
import { Button } from './ui.jsx'

export default function LockerLine() {
  const [n, setN] = useState(() => lockerNumber())
  const [draft, setDraft] = useState(null)
  const line = useRef(null)
  const back = useRef(false)
  // The app left open overnight: yesterday's number goes when you come back to it.
  useEffect(() => {
    const fresh = () => { if (!document.hidden) setN(lockerNumber()) }
    document.addEventListener('visibilitychange', fresh)
    return () => document.removeEventListener('visibilitychange', fresh)
  }, [])
  // The field is gone once saved or cleared: focus goes to the line that took its place.
  useEffect(() => { if (back.current) { back.current = false; line.current?.focus() } }, [draft, n])
  const keep = v => { back.current = true; setN(setLocker(v)); setDraft(null) }

  if (draft !== null) return <form className="locker" onSubmit={e => { e.preventDefault(); keep(draft) }}>
    <div className="locker-edit">
      <input className="input" autoFocus autoComplete="off" autoCorrect="off" enterKeyHint="done" maxLength={LOCKER_MAX} value={draft}
        aria-label={t('Locker number')} placeholder={t('Locker number')} aria-describedby="locker-hint"
        onChange={e => setDraft(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); back.current = true; setDraft(null) } }} />
      <Button size="sm" variant="tinted" type="submit">{t('Save')}</Button>
    </div>
    <div className="small muted" id="locker-hint">{t('Stays on this device and clears itself tomorrow.')}</div>
  </form>
  return <div className="locker">
    <button ref={line} type="button" className="locker-line" onClick={() => setDraft(n)}>
      <Icon name="lock" /><span className="grow">{t('Locker number')}</span>
      {n ? <b className="locker-n"><bdi>{n}</bdi></b> : <Icon name="plus" />}
    </button>
    {n && <button type="button" className="iconbtn" aria-label={nameIn(t('Locker number'), t('Clear'))} title={t('Clear')} onClick={() => keep('')}><Icon name="xmark" /></button>}
  </div>
}
