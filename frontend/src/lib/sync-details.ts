// The plain text behind "Copy details" in Settings → Server & sync: what a person who runs the
// server, or a bug report, needs to find out why the sync does not get through. English on purpose
// (it is for the report, not for the reader), and nothing that names anyone: no address, no account,
// no token, and nothing that was logged.
import { rememberedForm } from './push-form.ts'

export interface SyncFailure { status?: number; code?: string; req?: string; at?: number; foreign?: boolean; push?: boolean }
export interface SyncState { status?: string; pending?: boolean; lastSynced?: number; lastError?: SyncFailure | null; server?: string | null }

/** What /api/health said when the details were asked for (lib/api.js probeServer). */
export type Probe = 'opengym' | 'front' | 'other' | null | undefined

export const utc = (ts: unknown): string => {
  const n = Number(ts)
  if (!(n > 0)) return 'never'
  try { return new Date(n).toISOString().replace(/\.\d+Z$/, 'Z') } catch { return 'unknown' }
}

/** One failure in words: "PUT /api/data, HTTP 403, not openGym's answer". '' without one. */
export function failureText (e: SyncFailure | null | undefined): string {
  if (!e) return ''
  const how = e.status ? 'HTTP ' + e.status : e.code === 'timeout' ? 'no answer in time' : e.code === 'not-paired' ? 'not paired' : 'no answer could be read'
  return [e.req || 'unknown request', how, e.foreign ? 'not openGym\'s answer' : ''].filter(Boolean).join(', ')
}

const PROBE: Record<string, string> = { opengym: 'openGym answers', front: 'a login page or proxy answers instead of openGym', other: 'something other than openGym answers' }

export function syncDetails ({ sync, version, environment, online, probe, now = Date.now() }: {
  sync: SyncState | null | undefined; version: string; environment: string; online: boolean; probe?: Probe; now?: number
}): string {
  const s = sync || {}
  const e = s.lastError
  const scheme = /^https?(?=:)/i.exec(s.server || '')?.[0].toLowerCase()
  return [
    'openGym sync details',
    'App: ' + version + (environment ? ', ' + environment : ''),
    'Time: ' + utc(now),
    'State: ' + (s.status || 'unknown') + (s.pending ? ', changes waiting' : ''),
    'Last synced: ' + utc(s.lastSynced),
    ...(e ? ['Failed: ' + failureText(e) + ' (' + (e.code || 'unknown') + ')' + (e.at ? ', since ' + utc(e.at) : '')] : []),
    ...(e?.code === 'push-blocked' ? ['Reading from the server works, uploads get no answer'] : []),
    'Server over: ' + (scheme || 'unknown'),
    'Upload sent as: ' + (rememberedForm(s.server || '', now) || 'default'),
    'Device says it has a network: ' + (online ? 'yes' : 'no'),
    ...(probe === undefined ? [] : ['Health check just now: ' + (probe ? PROBE[probe] : 'no answer')]),
  ].join('\n')
}
