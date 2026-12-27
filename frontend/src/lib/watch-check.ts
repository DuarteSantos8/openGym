// "Check the connection" on every watch page (components/WatchCheck.jsx): what the phone really
// knows about the link, step by step, and the plain text for a bug report. Pure, so every state has
// a test. One rule: a step is 'ok' only when something said so. What an older phone app (or this
// watch's link) does not report is 'unknown', never a tick.
import { utc } from './sync-details.ts'

export type WatchKind = 'apple' | 'wear' | 'garmin' | 'zepp'
export type StepState = 'ok' | 'no' | 'unknown'
export type StepId = 'companion' | 'paired' | 'app' | 'reach' | 'heard' | 'sent'
/** `at`: for 'heard' and 'sent', when; `ms`: how long the watch took to answer a test message. */
export interface CheckStep { id: StepId; state: StepState; at?: number; ms?: number; failed?: boolean }

interface GarminDevice { connected?: boolean; installed?: boolean }
export interface CheckLink {
  supported?: boolean; activated?: boolean; paired?: boolean; installed?: boolean; reachable?: boolean
  /** Handed to the system for the watch (Apple Watch, Wear OS), or left on the server (Zepp OS). */
  sentAt?: number
  /** Garmin only: its SDK said the watch took the message, and how the last one ended. */
  deliveredAt?: number; lastSend?: string
  heardAt?: number
  state?: string; picker?: boolean; bluetooth?: string; devices?: GarminDevice[]
}
export interface CheckInput {
  kind: WatchKind
  /** The phone's answer; null while asking. */
  link: CheckLink | null
  /** What the watch last said about itself (lib/watch-settings.js readWatchStatus); Apple Watch and Wear OS only. */
  status?: { at?: number; version?: string | null } | null
  /** A test message to the watch, when one went out. */
  ping?: { ok: boolean; ms?: number } | null
}

const yes = (v: unknown): StepState => (v === true ? 'ok' : v === false ? 'no' : 'unknown')
// A time nobody keeps is unknown; one that is kept and 0 is "nothing yet".
const when = (at: number | undefined): Pick<CheckStep, 'state' | 'at'> => (at == null ? { state: 'unknown' } : at > 0 ? { state: 'ok', at } : { state: 'no' })
const has = (id: StepId, steps: CheckStep[]) => steps.find(s => s.id === id)?.state

function garminCompanion (l: CheckLink): StepState {
  if (l.state === 'no-gcm' || l.state === 'gcm-upgrade') return 'no'
  // Android's link is up only with Garmin Connect behind it. The iPhone's is up without it, but the
  // watches in its list were picked in Garmin Connect.
  return l.state === 'ready' && (!l.picker || !!l.devices?.length) ? 'ok' : 'unknown'
}

function garminApp (l: CheckLink): StepState {
  if (l.installed) return 'ok'
  // Only a watch in reach can say it is not there.
  return (l.devices || []).some(d => d.connected && d.installed === false) ? 'no' : 'unknown'
}

/** The steps in the order they build on each other, [] while the phone has not answered. */
export function watchSteps ({ kind, link: l, status, ping }: CheckInput): CheckStep[] {
  if (!l) return []
  const steps: CheckStep[] = []
  const known = l.activated !== false   // the iPhone's link still starting knows nothing yet
  if (kind === 'garmin') {
    steps.push({ id: 'companion', state: garminCompanion(l) })
    steps.push({ id: 'paired', state: l.devices?.length ? 'ok' : l.state === 'ready' || l.state === 'idle' ? 'no' : 'unknown' })
    steps.push({ id: 'app', state: garminApp(l) })
    steps.push({ id: 'reach', state: l.devices?.length ? yes(l.devices.some(d => d.connected === true)) : 'unknown' })
    steps.push({ id: 'heard', ...when(l.heardAt) })
    const failed = !!l.lastSend && l.lastSend !== 'SUCCESS' && l.lastSend !== '0'
    const sent = when(l.deliveredAt)
    steps.push({ id: 'sent', ...sent, ...(failed ? { state: 'no' as const, failed } : {}) })
    return steps
  }
  if (kind === 'wear') steps.push({ id: 'companion', state: yes(l.supported) })
  if (kind === 'zepp') steps.push({ id: 'companion', state: yes(l.supported) })
  const base = known && l.supported !== false
  steps.push({ id: 'paired', state: base ? yes(l.paired) : 'unknown' })
  // A Zepp watch pairs from inside its openGym app: the pairing already says it is there.
  if (kind !== 'zepp') steps.push({ id: 'app', state: base ? yes(l.installed) : 'unknown' })
  // In reach by the phone's word, but no answer to the test message: that is not a yes.
  steps.push(base && l.reachable && ping
    ? { id: 'reach', state: ping.ok ? 'ok' : 'unknown', ...(ping.ok && ping.ms != null ? { ms: Math.round(ping.ms) } : {}), ...(ping.ok ? {} : { failed: true }) }
    : { id: 'reach', state: base ? yes(l.reachable) : 'unknown' })
  const own = Number(status?.at) || 0
  steps.push({ id: 'heard', ...when(l.heardAt == null && !own ? undefined : Math.max(l.heardAt || 0, own)) })
  steps.push({ id: 'sent', ...when(l.sentAt) })
  return steps
}

/** What is left to do: 'enable', 'todo' (the page's own next step), 'open' (never heard from), 'fine', or null while unclear. */
export function watchNext (steps: CheckStep[], { enabled = true, todo = '' }: { enabled?: boolean; todo?: string } = {}): 'enable' | 'todo' | 'open' | 'fine' | null {
  if (!enabled) return 'enable'
  if (!steps.length) return null
  if (todo) return 'todo'
  if (has('heard', steps) === 'no' && has('app', steps) !== 'no' && has('paired', steps) === 'ok') return 'open'
  return steps.every(s => s.state === 'ok') ? 'fine' : null
}

const LABEL: Record<WatchKind, string> = { apple: 'Apple Watch', wear: 'Wear OS', garmin: 'Garmin', zepp: 'Zepp OS' }
const COMPANION: Record<WatchKind, string> = { apple: '', wear: 'Phone can talk to Wear OS', garmin: 'Garmin Connect on the phone', zepp: 'Server answers' }
const SENT: Record<WatchKind, string> = {
  apple: 'Last workout state handed to iOS for the watch', wear: 'Last workout state handed to Google Play services for the watch',
  garmin: 'Last workout state delivered to the watch', zepp: 'Last workout state left on the server for the watch',
}
const WORD: Record<StepState, string> = { ok: 'yes', no: 'no', unknown: 'unknown' }

/**
 * The text "Copy details" copies, in English for whoever reads the report. No watch name (people
 * put their own in it), no server address, no token, nothing measured.
 */
export function watchDetails (input: CheckInput, { version, environment, channel, enabled, routines, now = Date.now() }: {
  version: string; environment: string; channel?: string; enabled: boolean; routines?: string; now?: number
}): string {
  const { kind, link, status } = input
  const steps = watchSteps(input)
  const line = (s: CheckStep): string => {
    if (s.id === 'heard' || s.id === 'sent') {
      const text = s.at ? utc(s.at) : s.state === 'unknown' ? 'unknown' : 'never'
      return (s.id === 'heard' ? 'Last message from the watch: ' : SENT[kind] + ': ') + text
    }
    const name = s.id === 'companion' ? COMPANION[kind] : s.id === 'paired' ? 'Watch paired' : s.id === 'app' ? 'openGym on the watch' : 'Watch reachable now'
    return name + ': ' + WORD[s.state] + (s.ms != null ? ', answered in ' + s.ms + ' ms' : s.failed ? ', no answer to a test message' : '')
  }
  return [
    'openGym watch check: ' + LABEL[kind],
    'App: ' + version + (environment ? ', ' + environment : '') + (channel ? ', ' + channel : ''),
    ...(kind === 'apple' || kind === 'wear' ? ['Watch app: ' + (status?.version || 'unknown')] : []),
    'Time: ' + utc(now),
    'Send workouts to the watch: ' + (enabled ? 'on' : 'off'),
    ...(link ? steps.map(line) : ['The phone has not answered yet']),
    ...(link?.activated === false ? ['The link to the watch is still starting'] : []),
    ...(kind === 'garmin' && link ? ['Garmin link: ' + (link.state || 'unknown') + ', watches: ' + (link.devices?.length || 0) + ', last send: ' + (link.lastSend || 'none since the app started') + (link.bluetooth ? ', Bluetooth: ' + link.bluetooth : '')] : []),
    ...(routines && routines !== 'off' ? ['Routines on the watch: ' + routines] : []),
  ].join('\n')
}
