// The Coach, within reach of a thumb on the tab screens: a small pill above the tab bar, on the
// start side, so it never stacks on Back to top or sits on the controls at the end of a row.
import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { noteCoachEntry } from '../lib/coach-entry.ts'
import { useCoachGate } from '../lib/use-coach-gate.js'
import { t } from '../lib/i18n.js'
import Icon from './Icon.jsx'

export const COACH_BUTTON_PATHS = ['/home', '/plan', '/workout', '/stats', '/library']

export default function CoachButton({ path }) {
  const nav = useNavigate()
  const { ok } = useCoachGate()
  const show = ok && COACH_BUTTON_PATHS.includes(path)
  // The page ends further up while it shows, so the last row scrolls clear of it (index.css).
  useEffect(() => {
    document.body.classList.toggle('coach-fab-on', show)
    return () => document.body.classList.remove('coach-fab-on')
  }, [show])
  if (!show) return null
  return (
    <button type="button" id="coach-fab" onClick={() => { noteCoachEntry(path); nav('/coach') }}>
      <Icon name="sparkles" />{t('Coach')}
    </button>
  )
}
