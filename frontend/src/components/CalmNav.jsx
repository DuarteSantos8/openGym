// The one bar (BadgeFit, once a plan is set up): Road, Community and My PCT. It replaces the app's
// tab bar and the hub's own row of tabs, so there is one way to move about and it never changes.
import { useLocation, useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { todayISO } from '../lib/format.js'
import { todayNow } from '../lib/police/today-now.js'
import { seenPatch } from '../lib/police/first-steps.js'
import { effectiveRoutineIds } from '../lib/history.js'
import { startFlow } from '../sheets.jsx'
import Icon from './Icon.jsx'
import HaydenQuick from './HaydenQuick.jsx'
import ProgramUpload from './ProgramUpload.jsx'
import { DEMO } from '../lib/demo.js'

/** Hayden's "upload my own program": a member's own plan from a file or pasted text. */
export function uploadProgram() {
  if (!useStore.getState().user && !DEMO) { useUI.getState().toast('Sign up to upload your own program'); return }
  useUI.getState().openSheet(close => <ProgramUpload close={close} />)
}

/** Hayden, opened from the Road: his text sheet, today's session one tap away. */
export function openHayden(nav) {
  const now = todayNow(useStore.getState().S, todayISO())
  // Meeting Hayden ticks it off the first steps (lib/police/first-steps.js).
  const patch = seenPatch(useStore.getState().S.police, 'hayden')
  if (patch) useStore.getState().update(s => { s.police = { ...(s.police || {}), ...patch } })
  useUI.getState().openSheet(close => <HaydenQuick close={close} today={now.today} done={now.done} onCommand={cmd => {
    if (cmd === 'upload') return uploadProgram()
    if (cmd === 'plan') return nav('/home', { replace: true })
    if (cmd === 'tests') return nav('/police?tab=tests', { replace: true })
    // Start: straight in, today's session fitted to the time (no list to tap through).
    const st = useStore.getState().S
    if (st.active) return nav('/workout')
    const ids = effectiveRoutineIds(st, todayISO())
    if (ids.length) startFlow(ids, { auto: true }); else nav('/workout')
  }} />)
}

/** Which of the bar's three places a screen belongs to: the Road, Community, or My PCT. */
export function navKey(pathname) {
  if (pathname === '/home' || pathname === '/plan') return 'road'
  if (pathname === '/community') return 'community'
  return 'pct'
}

/**
 * The one bar (BadgeFit, once a plan is set up): the Road, Community and My PCT, on every screen
 * that has a bar. Hayden lives on the Road; settings, food, care and the rest are filed under
 * My PCT, so there are three places and they never change.
 */
export default function CalmNav() {
  const nav = useNavigate()
  const loc = useLocation()
  const key = navKey(loc.pathname)
  const name = useStore(s => (s.S.police?.testName || '').trim() || 'PCT')
  const go = to => () => nav(to, { replace: true })
  const tab = (k, icon, label, to) => <button className={key === k ? 'on' : ''} aria-current={key === k ? 'page' : undefined} aria-label={label} onClick={go(to)}><Icon name={icon} /></button>
  return <nav className="calm-nav three" aria-label="BadgeFit">
    {tab('road', 'road', 'Road', '/home')}
    {tab('community', 'crew', 'Community', '/community')}
    {tab('pct', 'target', 'My ' + name, '/police?tab=tests')}
  </nav>
}
