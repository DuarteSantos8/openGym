import { t } from '../lib/i18n.js'
import { connectionView } from './ServerSync.jsx'

// A push that lands faster than this never shows: a normal save must not change the icon.
export const BUSY_SHOW_MS = 400

type View = NonNullable<ReturnType<typeof connectionView>>
export type SyncIconState = {
  icon: 'cloud' | 'reset' | 'cloudSlash' | 'warning' | 'lock'
  tone: 'ok' | 'busy' | 'wait' | 'off' | 'bad' | 'quiet'
  spin: boolean
  label: string
  view: View
}
type Sync = { status?: string } | null | undefined
type Opts = { online: boolean, waited: boolean, busyShown: boolean, user: unknown, guest: boolean, demo: boolean, onboarding: boolean, mobile: boolean }

// What the header icon shows, or null for no icon. Words, icon and tone come from connectionView;
// this adds who gets an icon, the 5 s grace for a pending push, and the turning arrows.
export function syncIconState(sync: Sync, o: Opts): SyncIconState | null {
  const status = sync?.status
  // Signed out on the web after the server ended the session: no header, but the icon still says why.
  if (!sync || o.demo || o.onboarding || !(o.user || o.guest || status === 'auth')) return null
  // Before the grace a pending push is just a sync on its way: it reads as synced.
  const view = connectionView(status === 'pending' && !o.waited ? { ...sync, status: 'ok' } : sync, { online: o.online, mobile: o.mobile })
  if (!view || (view.tone === 'quiet' && o.mobile)) return null
  const state = (icon: SyncIconState['icon'], tone: SyncIconState['tone'], spin: boolean, label: string): SyncIconState => ({ icon, tone, spin, label, view })
  if (o.busyShown && (view.tone === 'ok' || (status === 'pending' && view.tone === 'wait'))) return state('reset', 'busy', true, t('Syncing…'))
  return state(view.icon as SyncIconState['icon'], view.tone as SyncIconState['tone'], false, view.line)
}
