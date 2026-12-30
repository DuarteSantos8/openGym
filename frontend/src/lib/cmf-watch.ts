// Native Android BLE integration for CMF Watch 3 Pro / Watch Pro 2 (docs/CMF_WATCH.md).
// Connects directly to the watch over CmfWatchBridgePlugin (standard Android BLE + AES-128-CBC,
// zero external dependencies, works offline and on F-Droid builds) and implements openGym's
// WatchBridgeLink interface so lib/watch-sync.ts drives it through Protocol 2.
import { MOBILE, nativePlatform } from './mobile.js'
import { startLinkSync } from './watch-sync.ts'
import type { RestUI, WatchBridgeLink, WatchEvent, WatchStore } from '../types/watch.ts'

export const CMF_PREFS_KEY = 'gym_cmf_watch_v1'

export interface CmfWatchPrefs {
  enabled: boolean
  buttonMap: Record<number, string>
}

export interface CmfDeviceInfo {
  address: string
  name: string
  rssi?: number
}

export interface CmfNativeStatus {
  supported: boolean
  permission: string
  paired: boolean
  connected: boolean
  address: string
  name: string
  authStored: boolean
}

export interface CmfNativeEvent {
  id?: string
  kind?: string
  action?: string
  raw?: number
  bpm?: number
  at?: number
}

export interface NativeCmfPlugin {
  status(): Promise<CmfNativeStatus>
  requestPermissions(): Promise<{ granted?: boolean }>
  scan(): Promise<{ devices?: CmfDeviceInfo[] }>
  connect(args: { address: string; name?: string }): Promise<{ ok?: boolean; paired?: boolean; error?: string }>
  disconnect(): Promise<{ ok?: boolean }>
  unpair(): Promise<{ ok?: boolean }>
  pushSurfaces(payload: Record<string, unknown>): Promise<{ ok?: boolean }>
  notify(payload: { title: string; body: string; buzz: boolean }): Promise<{ ok?: boolean }>
  drain(): Promise<{ events?: CmfNativeEvent[] }>
  ack(args: { ids: string[] }): Promise<unknown>
  addListener(name: string, fn: (ev: Record<string, unknown>) => void): { remove?: () => void } | Promise<{ remove?: () => void }>
}

export interface CmfSurfaces {
  line1: string
  line2: string
  playing: boolean
  ticker: string
  menu: { name: string; detail: string }[]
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
  step?: number | null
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
  settings?: { restHaptics?: boolean; show?: { hr?: boolean } }
  ready?: { today?: { routineIds?: string[]; name?: string; entries?: SnapEntry[] } | null } | null
  active?: SnapWorkout | null
}

const te = new TextEncoder()
const td = new TextDecoder('utf-8')
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

function fitBytes(text: string, maxBytes: number): string {
  const full = te.encode(text)
  if (full.length <= maxBytes) return text
  let end = maxBytes
  while (end > 0 && (full[end]! & 0xc0) === 0x80) end--
  return td.decode(full.subarray(0, end))
}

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

function nextUndone(entry: SnapEntry | undefined): number {
  return (entry?.sets || []).findIndex(s => !s?.done)
}

function stepFor(entry: SnapEntry, workoutUnit: string): number {
  if (entry.step && entry.step > 0) return entry.step
  return (entry.unit || workoutUnit) === 'lb' ? 5 : 2.5
}

const prefListeners = new Set<() => void>()
const rawButtonListeners = new Set<(info: { raw: number; action: string; at: number }) => void>()
let lastRawButton: { raw: number; action: string; at: number } | null = null

export const onCmfPrefs = (fn: () => void): (() => void) => {
  prefListeners.add(fn)
  return () => { prefListeners.delete(fn) }
}
export const onCmfRawButton = (fn: (info: { raw: number; action: string; at: number }) => void): (() => void) => {
  rawButtonListeners.add(fn)
  return () => { rawButtonListeners.delete(fn) }
}
export const getLastCmfButton = () => lastRawButton

const notifyPrefs = (): void => {
  for (const fn of prefListeners) { try { fn() } catch { /* listener */ } }
}

export function readCmfPrefs(storage: Storage | undefined = globalThis.localStorage): CmfWatchPrefs {
  try {
    const raw = JSON.parse(storage?.getItem(CMF_PREFS_KEY) || 'null') as { enabled?: unknown; buttonMap?: Record<string, unknown> } | null
    const map: Record<number, string> = {}
    if (raw?.buttonMap && typeof raw.buttonMap === 'object') {
      for (const [k, v] of Object.entries(raw.buttonMap)) {
        const code = Number(k)
        if (Number.isInteger(code) && typeof v === 'string') map[code] = v
      }
    }
    return { enabled: raw?.enabled === true, buttonMap: map }
  } catch {
    return { enabled: false, buttonMap: {} }
  }
}

export function writeCmfPrefs(patch: Partial<CmfWatchPrefs>, storage: Storage | undefined = globalThis.localStorage): CmfWatchPrefs {
  const cur = readCmfPrefs(storage)
  const next: CmfWatchPrefs = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : cur.enabled,
    buttonMap: patch.buttonMap ? { ...patch.buttonMap } : cur.buttonMap,
  }
  try { storage?.setItem(CMF_PREFS_KEY, JSON.stringify(next)) } catch { /* private mode */ }
  notifyPrefs()
  return next
}

export function renderCmfSurfaces(
  json: string | null | undefined,
  opts: { entryOffset?: number; weightDelta?: number; repsDelta?: number; lastHr?: number | null; lastHrAt?: number; confirmFinish?: boolean; now?: number } = {},
): CmfSurfaces {
  const now = opts.now ?? Date.now()
  const snap = parseSnap(json)
  const showHr = snap?.settings?.show?.hr !== false
  const hrText = showHr && opts.lastHr && (now - (opts.lastHrAt || 0)) < 60000 ? ` ♥${opts.lastHr}` : ''
  const w = snap?.active

  if (!w || !Array.isArray(w.entries) || !w.entries.length) {
    const plan = snap?.ready?.today
    return {
      line1: fitBytes(plan?.name ? `openGym · ${plan.name}` : 'openGym Ready', 64),
      line2: fitBytes(plan ? 'Press Play to start' : 'Start workout on phone', 64),
      playing: false,
      ticker: fitBytes(plan?.name ? `Plan: ${plan.name}` : 'openGym idle', 32),
      menu: (plan?.entries || []).slice(0, 20).map(e => ({
        name: fitBytes(e.name || e.id, 32),
        detail: fitBytes(`${e.sets?.length || 0} sets`, 25),
      })),
    }
  }

  const unit = w.unit === 'lb' ? 'lb' : snap?.unit === 'lb' ? 'lb' : 'kg'
  const entries = w.entries
  const baseIdx = Math.max(0, Math.min(entries.length - 1, Math.floor(num(w.cur) || 0)))
  const ei = ((baseIdx + (opts.entryOffset || 0)) % entries.length + entries.length) % entries.length
  const cur = entries[ei]!
  let done = 0
  let total = 0
  for (const e of entries) {
    for (const s of e.sets || []) {
      total++
      if (s?.done) done++
    }
  }
  const allDone = total > 0 && done === total
  const restEnd = num(w.rest?.endsAt)
  const resting = restEnd != null && restEnd > now

  let line1: string
  let line2: string
  let playing = true

  if (allDone) {
    line1 = opts.confirmFinish ? 'Finish workout? Press Play' : `${w.name || 'Workout'} · ${done}/${total}`
    line2 = opts.confirmFinish ? 'Press Play again to save' : `All sets done · Play=Finish${hrText}`
    playing = false
  } else if (resting) {
    const leftSec = (restEnd! - now) / 1000
    line1 = `Rest ${fmtTime(leftSec)} · ${cur.name || cur.id}`
    line2 = `Next=Skip  Prev=+15s${hrText}`
  } else {
    const sets = cur.sets || []
    const si = nextUndone(cur)
    const set = si >= 0 ? sets[si] : sets[sets.length - 1]
    const setNum = si >= 0 ? si + 1 : sets.length
    const exUnit = cur.unit === 'lb' || cur.unit === 'kg' ? cur.unit : unit
    line1 = `${cur.name || cur.id} · ${setNum}/${sets.length}`
    if (cur.mode === 'time') {
      line2 = `${set?.sec ?? 0}s · Play=Done${hrText}`
    } else if (cur.bodyweight || set?.w == null) {
      const r = Math.max(1, (set?.r ?? 0) + (opts.repsDelta || 0))
      line2 = `${r} reps · Vol=±${hrText}`
    } else {
      const adjW = Math.max(0, Number(((set.w ?? 0) + (opts.weightDelta || 0)).toFixed(2)))
      line2 = `${fmtWeight(adjW, exUnit)} × ${set.r ?? 0}${hrText}`
    }
  }

  const menu = entries.slice(0, 20).map((e, i) => {
    const sets = e.sets || []
    const eDone = sets.filter(x => x?.done).length
    const nIdx = nextUndone(e)
    const row = nIdx >= 0 ? sets[nIdx] : sets[sets.length - 1]
    const prefix = eDone === sets.length && sets.length > 0 ? '✓ ' : i === ei ? '▸ ' : ''
    const exUnit = e.unit === 'lb' || e.unit === 'kg' ? e.unit : unit
    const load = row && row.w != null ? ` ${fmtWeight(row.w, exUnit)}×${row.r ?? 0}` : ''
    return {
      name: fitBytes(prefix + (e.name || e.id), 32),
      detail: fitBytes(`${eDone}/${sets.length}${load}`, 25),
    }
  })

  const ticker = resting
    ? `Rest ${fmtTime((restEnd! - now) / 1000)} · ${done}/${total}`
    : `${done}/${total} sets · ${cur.name || w.name || 'openGym'}`

  return {
    line1: fitBytes(line1, 64),
    line2: fitBytes(line2, 64),
    playing,
    ticker: fitBytes(ticker, 32),
    menu,
  }
}

let cachedPlugin: Promise<NativeCmfPlugin | null> | null = null
export async function loadCmfPlugin(): Promise<NativeCmfPlugin | null> {
  if (!MOBILE) return null
  if (!cachedPlugin) {
    cachedPlugin = (async () => {
      try {
        if ((await nativePlatform()) !== 'android') return null
        const { registerPlugin } = await import('@capacitor/core')
        return registerPlugin<NativeCmfPlugin>('CmfWatchBridge')
      } catch {
        return null
      }
    })()
  }
  return cachedPlugin
}

export function cmfWatchBridge({ plugin, storage }: { plugin?: NativeCmfPlugin | null; storage?: Storage } = {}): WatchBridgeLink {
  let latestSnap: string | null = null
  let entryOffset = 0
  let weightDelta = 0
  let repsDelta = 0
  let confirmFinish = false
  let hrSamples: number[] = []
  let lastHr: number | null = null
  let lastHrAt = 0
  let seq = 0
  const stateListeners = new Set<() => void>()
  const eventListeners = new Set<() => void>()
  let nativeEventSub: { remove?: () => void } | null = null
  let nativeStateSub: { remove?: () => void } | null = null
  let unsubPrefs: (() => void) | null = null

  const getPlugin = async (): Promise<NativeCmfPlugin | null> => (plugin !== undefined ? plugin : loadCmfPlugin())

  const pushNow = async (now = Date.now()) => {
    const p = await getPlugin()
    if (!p || !readCmfPrefs(storage).enabled) return
    const surfaces = renderCmfSurfaces(latestSnap, { entryOffset, weightDelta, repsDelta, lastHr, lastHrAt, confirmFinish, now })
    await p.pushSurfaces(surfaces as unknown as Record<string, unknown>).catch(() => {})
  }

  const translate = (rawEv: CmfNativeEvent): WatchEvent | null => {
    const now = num(rawEv.at) || Date.now()
    if (rawEv.kind === 'hr') {
      const bpm = num(rawEv.bpm)
      if (bpm != null && bpm >= 30 && bpm <= 240) {
        lastHr = Math.round(bpm)
        lastHrAt = now
        hrSamples.push(lastHr)
        if (hrSamples.length > 120) hrSamples = hrSamples.slice(-120)
      }
      return null
    }
    if (rawEv.kind !== 'button') return null
    const prefs = readCmfPrefs(storage)
    const rawCode = num(rawEv.raw) ?? -1
    const resolved = (rawCode >= 0 && prefs.buttonMap[rawCode]) || rawEv.action || 'unknown'
    lastRawButton = { raw: rawCode, action: resolved, at: now }
    rawButtonListeners.forEach(fn => { try { fn(lastRawButton!) } catch { /* listener */ } })

    const act = resolved === 'pause' ? 'play' : resolved
    const snap = parseSnap(latestSnap)
    const w = snap?.active

    if (!w || !Array.isArray(w.entries) || !w.entries.length) {
      if (act === 'play' && snap?.ready?.today) {
        seq++
        return {
          id: rawEv.id || `cmf-${now}-${seq}`,
          seq,
          type: 'start',
          wid: `watch-cmf-${Math.round(now)}`,
          routineIds: snap.ready.today.routineIds || [],
          at: Math.round(now),
        }
      }
      return null
    }

    const entries = w.entries
    const unit = w.unit === 'lb' ? 'lb' : snap?.unit === 'lb' ? 'lb' : 'kg'
    const restEnd = num(w.rest?.endsAt)
    const resting = restEnd != null && restEnd > now

    if (resting && (act === 'next' || act === 'prev')) {
      seq++
      return {
        id: rawEv.id || `cmf-${now}-${seq}`,
        seq,
        type: 'rest',
        wid: w.id || '',
        endsAt: act === 'next' ? null : Math.round(restEnd! + 15000),
        at: Math.round(now),
      }
    }

    if (act === 'next' || act === 'prev') {
      entryOffset += act === 'next' ? 1 : -1
      weightDelta = 0
      repsDelta = 0
      confirmFinish = false
      void pushNow(now)
      return null
    }

    const baseIdx = Math.max(0, Math.min(entries.length - 1, Math.floor(num(w.cur) || 0)))
    let targetEi = ((baseIdx + entryOffset) % entries.length + entries.length) % entries.length
    let targetSi = nextUndone(entries[targetEi])

    if (act === 'vol_up' || act === 'vol_down') {
      const dir = act === 'vol_up' ? 1 : -1
      const entry = entries[targetEi]
      if (entry && targetSi >= 0) {
        const set = entry.sets?.[targetSi]
        if (entry.bodyweight || set?.w == null) repsDelta += dir
        else weightDelta = Number((weightDelta + dir * stepFor(entry, unit)).toFixed(2))
        void pushNow(now)
      }
      return null
    }

    if (act !== 'play') return null

    const allDone = entries.every(e => (e.sets?.length || 0) > 0 && e.sets!.every(s => s?.done))
    if (allDone) {
      if (!confirmFinish) {
        confirmFinish = true
        void pushNow(now)
        return null
      }
      confirmFinish = false
      seq++
      return { id: rawEv.id || `cmf-${now}-${seq}`, seq, type: 'finish', wid: w.id || '', at: Math.round(now) }
    }

    if (targetSi < 0) {
      targetEi = entries.findIndex(e => nextUndone(e) >= 0)
      if (targetEi < 0) return null
      targetSi = nextUndone(entries[targetEi])
    }

    const entry = entries[targetEi]!
    const row = entry.sets![targetSi]!
    const restSec = num(entry.restSec) ?? num(w.restSec) ?? num(snap?.restSec) ?? 0
    seq++
    const ev: WatchEvent = {
      id: rawEv.id || `cmf-${now}-${seq}`,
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
    if (row.w != null) ev.w = Math.max(0, Number((row.w + weightDelta).toFixed(2)))
    if (row.r != null) ev.r = Math.max(1, row.r + repsDelta)
    if (row.sec != null) ev.sec = row.sec
    if (hrSamples.length > 0) {
      const avg = Math.round(hrSamples.reduce((a, b) => a + b, 0) / hrSamples.length)
      const max = Math.max(...hrSamples)
      ev.hr = { avg, max }
      hrSamples = []
    }
    weightDelta = 0
    repsDelta = 0
    return ev
  }

  return {
    async status() {
      const p = await getPlugin()
      if (!p) return { supported: false, paired: false, installed: false, activated: true, reachable: false }
      const st = await p.status().catch(() => null)
      const enabled = readCmfPrefs(storage).enabled
      const linked = !!st?.supported && enabled && !!st.paired
      return { supported: !!st?.supported, paired: linked, installed: linked, activated: true, reachable: linked && !!st?.connected }
    },
    async sendSnapshot({ json }) {
      latestSnap = json
      entryOffset = 0
      weightDelta = 0
      repsDelta = 0
      confirmFinish = false
      if (!readCmfPrefs(storage).enabled) return { sent: false }
      await pushNow()
      return { sent: true }
    },
    async drain() {
      const p = await getPlugin()
      if (!p || !readCmfPrefs(storage).enabled) return { events: [] }
      const { events: rawList = [] } = await p.drain().catch(() => ({ events: [] }))
      const out: WatchEvent[] = []
      const nonSyncIds: string[] = []
      for (const item of rawList) {
        const ev = translate(item)
        if (ev) out.push(ev)
        else if (item?.id) nonSyncIds.push(item.id)
      }
      if (nonSyncIds.length) await p.ack({ ids: nonSyncIds }).catch(() => {})
      return { events: out }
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
          unsubPrefs = onCmfPrefs(() => { stateListeners.forEach(cb => { try { cb() } catch { /* listener */ } }) })
        }
        if (!nativeStateSub) {
          void getPlugin().then(p => {
            if (!p || !stateListeners.size) return
            return Promise.resolve(p.addListener('cmfState', () => {
              stateListeners.forEach(cb => { try { cb() } catch { /* listener */ } })
            })).then(sub => { nativeStateSub = sub })
          })
        }
        return {
          remove: () => {
            stateListeners.delete(fn)
            if (!stateListeners.size) {
              unsubPrefs?.(); unsubPrefs = null
              nativeStateSub?.remove?.(); nativeStateSub = null
            }
          },
        }
      }
      if (name !== 'watchEvent') return { remove: () => {} }
      eventListeners.add(fn)
      if (!nativeEventSub) {
        void getPlugin().then(p => {
          if (!p || !eventListeners.size) return
          return Promise.resolve(p.addListener('cmfEvent', () => {
            eventListeners.forEach(cb => { try { cb() } catch { /* listener */ } })
          })).then(sub => { nativeEventSub = sub })
        })
      }
      return {
        remove: () => {
          eventListeners.delete(fn)
          if (!eventListeners.size) { nativeEventSub?.remove?.(); nativeEventSub = null }
        },
      }
    },
    async openOnWatch() { return {} },
    async sendClips() { return {} },
    async dropClips() { return {} },
  }
}

export async function startCmfWatchBridge({ useStore, useUI }: { useStore: WatchStore; useUI: RestUI }): Promise<() => void> {
  if (!MOBILE) return () => {}
  return startLinkSync(cmfWatchBridge(), { useStore, useUI }, { health: false, clips: false })
}
