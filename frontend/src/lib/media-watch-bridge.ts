// Android Zero-BLE MediaSession watch bridge (docs/MEDIA_WATCH_BRIDGE.md).
// Exposes the running workout as Android MediaMetadata so any smartwatch that mirrors media
// controls (CMF Watch 3 Pro via Nothing X, Xiaomi, Huawei, Fitbit, Bluetooth headsets) displays
// the current set / rest countdown and maps Play/Next/Previous to openGym Watch Sync Protocol 2
// events without disconnecting the vendor app or adding any external dependency.
//
// Opt-in (default off in localStorage) so users who listen to music during workouts are never
// interrupted unless they turn it on in Settings → Watches → Media controls watch.
import { MOBILE, nativePlatform } from './mobile.js'
import { startLinkSync } from './watch-sync.ts'
import type { RestUI, WatchBridgeLink, WatchEvent, WatchStore } from '../types/watch.ts'

export const MEDIA_WATCH_PREFS_KEY = 'gym_media_watch_v1'

export interface MediaWatchPrefs {
  enabled: boolean
}

export interface MediaActionRecord {
  id: string
  action: string
  at: number
}

export interface NativeMediaBridge {
  status(): Promise<{ supported?: boolean }>
  update(payload: Record<string, unknown>): Promise<{ ok?: boolean }>
  clear(): Promise<{ ok?: boolean }>
  drain(): Promise<{ actions?: MediaActionRecord[] }>
  ack(args: { ids: string[] }): Promise<unknown>
  addListener(name: string, fn: (ev: Record<string, unknown>) => void): { remove?: () => void } | Promise<{ remove?: () => void }>
}

export interface MediaMetadataView {
  active: boolean
  title: string
  artist: string
  album: string
  playing: boolean
  durationMs: number
  positionMs: number
}

interface SnapSet {
  w?: number | null
  r?: number | null
  sec?: number | null
  done?: boolean
  sid?: string | null
}

interface SnapEntry {
  id: string
  name?: string
  mode?: string
  restSec?: number | null
  unit?: string | null
  bodyweight?: boolean
  sets?: SnapSet[]
}

interface SnapWorkout {
  id?: string
  name?: string
  unit?: string
  cur?: number
  restSec?: number
  rest?: { endsAt?: number; total?: number } | null
  entries?: SnapEntry[]
}

interface ParsedSnap {
  unit?: string
  restSec?: number
  ready?: { today?: { routineIds?: string[]; name?: string; entries?: SnapEntry[] } | null } | null
  active?: SnapWorkout | null
}

const prefListeners = new Set<() => void>()
export const onMediaWatchPrefs = (fn: () => void): (() => void) => {
  prefListeners.add(fn)
  return () => { prefListeners.delete(fn) }
}
const notifyPrefs = (): void => {
  for (const fn of prefListeners) { try { fn() } catch { /* listener error */ } }
}

export function readMediaWatchPrefs(storage: Storage | undefined = globalThis.localStorage): MediaWatchPrefs {
  try {
    const raw = JSON.parse(storage?.getItem(MEDIA_WATCH_PREFS_KEY) || 'null') as { enabled?: unknown } | null
    return { enabled: raw?.enabled === true }
  } catch {
    return { enabled: false }
  }
}

export function writeMediaWatchPrefs(patch: Partial<MediaWatchPrefs>, storage: Storage | undefined = globalThis.localStorage): MediaWatchPrefs {
  const cur = readMediaWatchPrefs(storage)
  const next: MediaWatchPrefs = { enabled: typeof patch.enabled === 'boolean' ? patch.enabled : cur.enabled }
  try { storage?.setItem(MEDIA_WATCH_PREFS_KEY, JSON.stringify(next)) } catch { /* private mode */ }
  notifyPrefs()
  return next
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

function fmtTime(sec: number): string {
  const s = Math.max(0, Math.ceil(sec))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${m}:${String(r).padStart(2, '0')}`
}

function fmtWeight(w: number | null | undefined, unit: string): string {
  if (w == null) return ''
  const v = Number.isInteger(w) ? String(w) : String(Number(w.toFixed(2)))
  return `${v}${unit}`
}

function parseSnap(json: string | null | undefined): ParsedSnap | null {
  if (typeof json !== 'string' || !json) return null
  try {
    const o = JSON.parse(json) as unknown
    return o && typeof o === 'object' && !Array.isArray(o) ? (o as ParsedSnap) : null
  } catch {
    return null
  }
}

function nextUndoneIndex(entry: SnapEntry | undefined): number {
  const sets = entry?.sets || []
  return sets.findIndex(s => !s?.done)
}

export function mediaMetadataFromSnapshot(json: string | null | undefined, entryOffset = 0, now = Date.now(), confirmFinish = false): MediaMetadataView {
  const snap = parseSnap(json)
  const w = snap?.active
  if (!w || !Array.isArray(w.entries) || !w.entries.length) {
    const plan = snap?.ready?.today
    return {
      active: false,
      title: plan?.name ? `openGym · ${plan.name}` : 'openGym',
      artist: plan ? 'Play to start workout' : 'No active workout',
      album: 'openGym',
      playing: false,
      durationMs: 0,
      positionMs: 0,
    }
  }

  const unit = w.unit === 'lb' ? 'lb' : snap?.unit === 'lb' ? 'lb' : 'kg'
  const entries = w.entries
  const baseIdx = Math.max(0, Math.min(entries.length - 1, Math.floor(num(w.cur) || 0)))
  const ei = ((baseIdx + entryOffset) % entries.length + entries.length) % entries.length
  const cur = entries[ei]!
  const allDone = entries.every(e => (e.sets?.length || 0) > 0 && e.sets!.every(s => s?.done))
  const restEnd = num(w.rest?.endsAt)
  const resting = restEnd != null && restEnd > now

  if (allDone) {
    return {
      active: true,
      title: confirmFinish ? 'Press Play again to finish' : `${w.name || 'Workout'} · All sets done`,
      artist: confirmFinish ? 'Confirm save workout' : 'Play to finish',
      album: w.name || 'openGym',
      playing: false,
      durationMs: 0,
      positionMs: 0,
    }
  }

  if (resting) {
    const leftMs = Math.max(0, restEnd! - now)
    const totalMs = Math.max(leftMs, (num(w.rest?.total) || num(cur.restSec) || num(w.restSec) || 90) * 1000)
    const si = nextUndoneIndex(cur)
    const set = si >= 0 ? cur.sets![si] : null
    const exUnit = cur.unit === 'lb' || cur.unit === 'kg' ? cur.unit : unit
    const nextDetail = set && set.w != null ? ` ${fmtWeight(set.w, exUnit)}×${set.r ?? 0}` : ''
    return {
      active: true,
      title: `Rest ${fmtTime(leftMs / 1000)} · ${cur.name || cur.id}`,
      artist: `Next: ${cur.name || cur.id}${nextDetail}`,
      album: w.name || 'openGym',
      playing: true,
      durationMs: Math.round(totalMs),
      positionMs: Math.max(0, Math.round(totalMs - leftMs)),
    }
  }

  const sets = cur.sets || []
  const si = nextUndoneIndex(cur)
  const set = si >= 0 ? sets[si] : sets[sets.length - 1]
  const setNum = si >= 0 ? si + 1 : sets.length
  const exUnit = cur.unit === 'lb' || cur.unit === 'kg' ? cur.unit : unit
  let detail: string
  if (cur.mode === 'time') detail = `${set?.sec ?? 0}s · Play=Done`
  else if (cur.bodyweight || set?.w == null) detail = `${set?.r ?? 0} reps · Play=Done`
  else detail = `${fmtWeight(set.w, exUnit)} × ${set.r ?? 0} · Play=Done`

  return {
    active: true,
    title: `${cur.name || cur.id} · ${setNum}/${sets.length}`,
    artist: detail,
    album: w.name || 'openGym',
    playing: true,
    durationMs: 0,
    positionMs: 0,
  }
}

let cachedPlugin: Promise<NativeMediaBridge | null> | null = null
async function loadNativePlugin(): Promise<NativeMediaBridge | null> {
  if (!MOBILE) return null
  if (!cachedPlugin) {
    cachedPlugin = (async () => {
      try {
        if ((await nativePlatform()) !== 'android') return null
        const { registerPlugin } = await import('@capacitor/core')
        return registerPlugin<NativeMediaBridge>('WorkoutMediaBridge')
      } catch {
        return null
      }
    })()
  }
  return cachedPlugin
}

export function mediaWatchBridge({ plugin, storage }: { plugin?: NativeMediaBridge | null; storage?: Storage } = {}): WatchBridgeLink {
  let latestSnap: string | null = null
  let entryOffset = 0
  let confirmFinish = false
  let seq = 0
  const stateListeners = new Set<() => void>()
  const eventListeners = new Set<() => void>()
  let nativeSub: { remove?: () => void } | null = null
  let unsubPrefs: (() => void) | null = null

  const getPlugin = async (): Promise<NativeMediaBridge | null> => (plugin !== undefined ? plugin : loadNativePlugin())

  const pushMeta = async (now = Date.now()) => {
    const p = await getPlugin()
    if (!p) return
    if (!readMediaWatchPrefs(storage).enabled) {
      await p.clear().catch(() => {})
      return
    }
    const meta = mediaMetadataFromSnapshot(latestSnap, entryOffset, now, confirmFinish)
    if (!meta.active) await p.clear().catch(() => {})
    else await p.update(meta as unknown as Record<string, unknown>).catch(() => {})
  }

  const translateAction = (rec: MediaActionRecord): WatchEvent | null => {
    const act = rec.action === 'pause' ? 'play' : rec.action
    const now = num(rec.at) || Date.now()
    const snap = parseSnap(latestSnap)
    const w = snap?.active

    if (!w || !Array.isArray(w.entries) || !w.entries.length) {
      if (act === 'play' && snap?.ready?.today) {
        seq++
        return {
          id: rec.id,
          seq,
          type: 'start',
          wid: `watch-media-${Math.round(now)}`,
          routineIds: snap.ready.today.routineIds || [],
          at: Math.round(now),
        }
      }
      return null
    }

    const entries = w.entries
    const restEnd = num(w.rest?.endsAt)
    const resting = restEnd != null && restEnd > now

    if (resting && (act === 'next' || act === 'previous')) {
      seq++
      return {
        id: rec.id,
        seq,
        type: 'rest',
        wid: w.id || '',
        endsAt: act === 'next' ? null : Math.round(restEnd! + 15000),
        at: Math.round(now),
      }
    }

    if (act === 'next' || act === 'previous') {
      entryOffset += act === 'next' ? 1 : -1
      confirmFinish = false
      void pushMeta(now)
      return null
    }

    if (act !== 'play') return null

    const allDone = entries.every(e => (e.sets?.length || 0) > 0 && e.sets!.every(s => s?.done))
    if (allDone) {
      if (!confirmFinish) {
        confirmFinish = true
        void pushMeta(now)
        return null
      }
      confirmFinish = false
      seq++
      return { id: rec.id, seq, type: 'finish', wid: w.id || '', at: Math.round(now) }
    }

    const baseIdx = Math.max(0, Math.min(entries.length - 1, Math.floor(num(w.cur) || 0)))
    let targetEi = ((baseIdx + entryOffset) % entries.length + entries.length) % entries.length
    let targetSi = nextUndoneIndex(entries[targetEi])
    if (targetSi < 0) {
      targetEi = entries.findIndex(e => nextUndoneIndex(e) >= 0)
      if (targetEi < 0) return null
      targetSi = nextUndoneIndex(entries[targetEi])
    }

    const entry = entries[targetEi]!
    const row = entry.sets![targetSi]!
    const restSec = num(entry.restSec) ?? num(w.restSec) ?? num(snap?.restSec) ?? 0
    seq++
    const ev: WatchEvent = {
      id: rec.id,
      seq,
      type: 'setDone',
      wid: w.id || '',
      exId: entry.id,
      entryIdx: targetEi,
      setIdx: targetSi,
      at: Math.round(now),
      restEnd: restSec > 0 ? Math.round(now + restSec * 1000) : 0,
    }
    if (row.sid) ev.sid = row.sid
    if (row.w != null) ev.w = row.w
    if (row.r != null) ev.r = row.r
    if (row.sec != null) ev.sec = row.sec
    return ev
  }

  return {
    async status() {
      const p = await getPlugin()
      if (!p) return { supported: false, paired: false, installed: false, activated: true, reachable: false }
      const st = await p.status().catch(() => ({ supported: false }))
      const on = !!st?.supported && readMediaWatchPrefs(storage).enabled
      return { supported: !!st?.supported, paired: on, installed: on, activated: true, reachable: on }
    },
    async sendSnapshot({ json }) {
      latestSnap = json
      entryOffset = 0
      confirmFinish = false
      if (!readMediaWatchPrefs(storage).enabled) return { sent: false }
      await pushMeta()
      return { sent: true }
    },
    async drain() {
      const p = await getPlugin()
      if (!p || !readMediaWatchPrefs(storage).enabled) return { events: [] }
      const { actions = [] } = await p.drain().catch(() => ({ actions: [] }))
      const events: WatchEvent[] = []
      const consumedNoOp: string[] = []
      for (const rec of actions) {
        const ev = translateAction(rec)
        if (ev) events.push(ev)
        else if (rec?.id) consumedNoOp.push(rec.id)
      }
      if (consumedNoOp.length) await p.ack({ ids: consumedNoOp }).catch(() => {})
      return { events }
    },
    async ack({ ids }) {
      const p = await getPlugin()
      if (p && ids.length) await p.ack({ ids }).catch(() => {})
      return {}
    },
    addListener(name, fn) {
      if (name === 'watchState') {
        stateListeners.add(fn)
        if (!unsubPrefs) {
          unsubPrefs = onMediaWatchPrefs(() => {
            void pushMeta()
            stateListeners.forEach(cb => { try { cb() } catch { /* listener */ } })
          })
        }
        return {
          remove: () => {
            stateListeners.delete(fn)
            if (!stateListeners.size) { unsubPrefs?.(); unsubPrefs = null }
          },
        }
      }
      if (name !== 'watchEvent') return { remove: () => {} }
      eventListeners.add(fn)
      if (!nativeSub) {
        void getPlugin().then(p => {
          if (!p || !eventListeners.size) return
          return Promise.resolve(p.addListener('mediaAction', () => {
            eventListeners.forEach(cb => { try { cb() } catch { /* listener */ } })
          })).then(sub => { nativeSub = sub })
        })
      }
      return {
        remove: () => {
          eventListeners.delete(fn)
          if (!eventListeners.size) { nativeSub?.remove?.(); nativeSub = null }
        },
      }
    },
    async openOnWatch() { return {} },
    async sendClips() { return {} },
    async dropClips() { return {} },
  }
}

export async function startMediaWatchBridge({ useStore, useUI }: { useStore: WatchStore; useUI: RestUI }): Promise<() => void> {
  if (!MOBILE) return () => {}
  return startLinkSync(mediaWatchBridge(), { useStore, useUI }, { health: false, clips: false })
}
