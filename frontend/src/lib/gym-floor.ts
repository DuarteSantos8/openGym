// Gym floor map (#1583): draw your gym once, pin its machines and areas to the exercises they are
// for, and during a workout see where the current exercise is and where the next one waits.
//
// THE MODEL
//   S.gymFloors = { '<gymId>': Floor, … }, one floor per gym (equipment profile). A profile with
//   no gyms keeps its one floor under NO_GYM. Each floor carries its own `_ts`, so the map is a
//   stamped map like gymNotes (sync-merge.ts STAMPED_MAPS): the newer floor of a gym wins a sync,
//   and two devices editing two different gyms keep both. A removed floor stays as `{ _ts }`, the
//   way a cleared gym note does, so an older copy cannot bring it back.
//
//   Floor = { w, d, entrance: { x, y }, pins: Pin[], _ts }
//     w, d      the room's width and depth in metres, only for its shape and for distances
//     x, y      a spot on the plan, 0 to 1 from the top-left corner
//   Pin   = { id, x, y, name, ex: exerciseId[], kind: 'machine' | 'area', state, checked }
//     state     'ok', 'out' (out of order for now) or 'gone' (removed from the gym, kept so its
//               exercises say so instead of looking unmapped)
//     checked   the day someone last saw the pin was right, YYYY-MM-DD, or null
//
// Indoor position never comes from live tracking: the map is drawn by hand and read by eye.
// Everything stays in the profile (and on your own server when you sync); a floor moves to
// another profile only through an export file you make yourself.
//
// Pure: no store, no React, no clock unless one is passed in.

type Bag = Record<string, unknown>
export type PinState = 'ok' | 'out' | 'gone'
export type PinKind = 'machine' | 'area'
export interface Spot { x: number, y: number }
export interface Pin extends Spot {
  id: string
  name: string
  ex: string[]
  kind: PinKind
  state: PinState
  checked: string | null
}
export interface Floor {
  w: number
  d: number
  entrance: Spot
  pins: Pin[]
  _ts?: number
}
export interface FloorDoc {
  gymFloors?: unknown
  equipProfiles?: unknown
  activeEquipId?: unknown
}

/** The key of the one floor of a profile without gyms. */
export const NO_GYM = '_'
export const SIZE_MIN = 4
export const SIZE_MAX = 200
export const PINS_MAX = 200
export const NAME_MAX = 40
export const EX_PER_PIN = 20
export const FILE_FORMAT = 'opengym-gym-floor'

const isMap = (v: unknown): v is Bag => !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v: unknown, fallback: number): number => { const n = Number(v); return Number.isFinite(n) ? n : fallback }
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const unit = (v: unknown): number => clamp(num(v, 0.5), 0, 1)
const size = (v: unknown, fallback: number): number => Math.round(clamp(num(v, fallback), SIZE_MIN, SIZE_MAX) * 10) / 10
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

/** A new, empty floor: a 20 by 12 m room, the entrance in the middle of the bottom wall. */
export const emptyFloor = (): Floor => ({ w: 20, d: 12, entrance: { x: 0.5, y: 1 }, pins: [] })

/** One pin as it may be stored, or null when nothing usable is left of it. */
export function cleanPin(v: unknown): Pin | null {
  if (!isMap(v)) return null
  const id = String(v.id ?? '').trim().slice(0, 40)
  if (!id) return null
  const ex = [...new Set((Array.isArray(v.ex) ? v.ex : []).map(e => String(e ?? '').trim()).filter(Boolean))].slice(0, EX_PER_PIN)
  const state: PinState = v.state === 'out' || v.state === 'gone' ? v.state : 'ok'
  const checked = typeof v.checked === 'string' && ISO_DAY.test(v.checked) ? v.checked : null
  return {
    id, x: unit(v.x), y: unit(v.y),
    name: String(v.name ?? '').trim().slice(0, NAME_MAX),
    ex, kind: v.kind === 'area' ? 'area' : 'machine', state, checked,
  }
}

/** A floor as it may be stored: sizes in range, spots on the plan, pins checked and unique. */
export function cleanFloor(v: unknown): Floor | null {
  if (!isMap(v) || !Array.isArray(v.pins)) return null
  const e = isMap(v.entrance) ? v.entrance : {}
  const seen = new Set<string>()
  const pins: Pin[] = []
  for (const p of v.pins) {
    const c = cleanPin(p)
    if (!c || seen.has(c.id)) continue
    seen.add(c.id)
    pins.push(c)
    if (pins.length >= PINS_MAX) break
  }
  const out: Floor = { w: size(v.w, 20), d: size(v.d, 12), entrance: { x: unit(e.x), y: unit(e.y ?? 1) }, pins }
  if (v._ts != null && Number.isFinite(Number(v._ts))) out._ts = Number(v._ts)
  return out
}

/** Which gym's floor is in use: the active gym, else the profile's only floor. */
export function floorKey(S: FloorDoc | null | undefined): string {
  const gyms = Array.isArray(S?.equipProfiles) ? S.equipProfiles as Bag[] : []
  const id = S?.activeEquipId
  return id != null && gyms.some(g => isMap(g) && g.id === id) ? String(id) : NO_GYM
}

/** The floor of gym `key` (the one in use by default), or null when none was drawn. */
export function floorOf(S: FloorDoc | null | undefined, key: string = floorKey(S)): Floor | null {
  const all = isMap(S?.gymFloors) ? S.gymFloors : {}
  return cleanFloor(all[key])
}

/** S.gymFloors with gym `key`'s floor set to `floor` (null removes it), stamped `now`. */
export function withFloor(map: unknown, key: string, floor: Floor | null, now: number = Date.now()): Record<string, unknown> {
  const all = isMap(map) ? { ...map } : {}
  const c = floor ? cleanFloor(floor) : null
  all[key] = c ? { ...c, _ts: now } : { _ts: now }
  return all
}

/** A pin id that this floor does not use yet. */
export function newPinId(floor: Floor, rand: () => number = Math.random): string {
  const used = new Set(floor.pins.map(p => p.id))
  for (;;) {
    const id = 'p' + Math.floor(rand() * 36 ** 6).toString(36).padStart(6, '0')
    if (!used.has(id)) return id
  }
}

/** The floor with a new pin at `at`. */
export function addPin(floor: Floor, at: Spot, fields: Partial<Pin> = {}, rand?: () => number): { floor: Floor, pin: Pin } {
  const pin = cleanPin({ kind: 'machine', state: 'ok', checked: null, ex: [], name: '', ...fields, id: newPinId(floor, rand), x: at.x, y: at.y }) as Pin
  return { floor: { ...floor, pins: [...floor.pins, pin].slice(0, PINS_MAX) }, pin }
}

/** The floor with pin `id` changed by `patch`. Its id never changes. */
export function updatePin(floor: Floor, id: string, patch: Partial<Pin>): Floor {
  return { ...floor, pins: floor.pins.map(p => (p.id === id ? cleanPin({ ...p, ...patch, id }) || p : p)) }
}

/** The floor without pin `id`. */
export const removePin = (floor: Floor, id: string): Floor => ({ ...floor, pins: floor.pins.filter(p => p.id !== id) })

/** Pin `id` marked as checked on `today`: someone saw it is where the map says. */
export function markChecked(floor: Floor, id: string, today: string): Floor {
  return updatePin(floor, id, { checked: ISO_DAY.test(today) ? today : null })
}

/** Distance in metres between two spots on the floor. */
export const metres = (floor: Floor, a: Spot, b: Spot): number => Math.hypot((a.x - b.x) * floor.w, (a.y - b.y) * floor.d)

export interface Find {
  /** The pin to walk to, or null when the exercise has no pin that is still there. */
  pin: Pin | null
  /** The only pins for it are out of order (pin is one of them). */
  out: boolean
  /** It had pins, but every one of them was removed. */
  gone: boolean
}

/**
 * Where exercise `exId` is done: of its pins that are still there, the working ones first, and of
 * those the one nearest `from` (the entrance when nothing else is known).
 */
export function findExercise(floor: Floor, exId: string, from: Spot = floor.entrance): Find {
  const all = floor.pins.filter(p => p.ex.includes(exId))
  const here = all.filter(p => p.state !== 'gone')
  const ok = here.filter(p => p.state === 'ok')
  const pool = ok.length ? ok : here
  const pin = pool.slice().sort((a, b) => metres(floor, from, a) - metres(floor, from, b))[0] || null
  return { pin, out: !!pin && pin.state === 'out', gone: !pin && all.length > 0 }
}

export interface Guide {
  /** One stop per current exercise, in order (a superset has several). */
  now: Array<Find & { exId: string }>
  /** The next exercise after them, if there is one. */
  next: (Find & { exId: string }) | null
  /** The way to walk: the entrance (first stop only), the current stops, then the next one. */
  route: Spot[]
  /** About how many metres that is, straight lines from stop to stop. */
  distance: number
  /** About how many metres from the last current stop to the next one, 0 when either is unknown. */
  toNext: number
}

/**
 * The map's guide during a workout: where the exercises in `nowIds` are and where `nextId` is.
 * `first` starts the walk at the entrance; later stops start where the last one was.
 */
export function guideFor(floor: Floor, nowIds: string[], nextId: string | null, { first = false }: { first?: boolean } = {}): Guide {
  let at: Spot = floor.entrance
  const route: Spot[] = first ? [floor.entrance] : []
  const now = nowIds.map(exId => {
    const f = { ...findExercise(floor, exId, at), exId }
    if (f.pin) { at = f.pin; route.push(f.pin) }
    return f
  })
  const next = nextId ? { ...findExercise(floor, nextId, at), exId: nextId } : null
  const lastNow = [...now].reverse().find(f => f.pin)?.pin
  const toNext = lastNow && next?.pin ? Math.round(metres(floor, lastNow, next.pin)) : 0
  if (next?.pin) route.push(next.pin)
  let distance = 0
  for (let i = 1; i < route.length; i++) distance += metres(floor, route[i - 1] as Spot, route[i] as Spot)
  return { now, next, route, distance: Math.round(distance), toNext }
}

/** Whether a floor has anything to guide with. */
export const hasPins = (floor: Floor | null | undefined): boolean => !!floor && floor.pins.some(p => p.ex.length > 0 && p.state !== 'gone')

/** The exercises of `exIds` that no pin on the floor is for. */
export const unmapped = (floor: Floor, exIds: string[]): string[] => exIds.filter(id => !floor.pins.some(p => p.ex.includes(id)))

/** The floor as an export file's text: the plan, without stamps, with the gym's name. */
export function exportFloor(floor: Floor, name: string = ''): string {
  const { _ts, ...plain } = cleanFloor(floor) || emptyFloor()
  return JSON.stringify({ format: FILE_FORMAT, version: 1, name: String(name || '').slice(0, NAME_MAX), floor: plain }, null, 2)
}

/** An export file read back: the floor, or null when the text is not one. */
export function importFloor(text: string): { floor: Floor, name: string } | null {
  let v: unknown
  try { v = JSON.parse(String(text)) } catch { return null }
  if (!isMap(v) || v.format !== FILE_FORMAT || Number(v.version) !== 1) return null
  const floor = cleanFloor(v.floor)
  if (!floor) return null
  delete floor._ts
  return { floor, name: String(v.name ?? '').slice(0, NAME_MAX) }
}

interface StopEntry { id?: unknown, sets?: Array<{ done?: unknown } | null | undefined> }
/**
 * What the map guides to in a workout: the exercises of the unit at `cur` (one, or a superset's
 * members), the first exercise of the unit after it, and whether the session has started (no set
 * done yet means the walk starts at the entrance). `units` are the entry indexes per unit, the way
 * history.ts supersetUnits groups them.
 */
export function stopsOf(entries: StopEntry[], units: number[][], cur: number): { nowIds: string[], nextId: string | null, first: boolean } {
  const at = units.findIndex(u => u.includes(cur))
  const idOf = (i: number | undefined): string | null => (i == null || entries[i]?.id == null ? null : String(entries[i]?.id))
  const nowIds = at < 0 ? [] : (units[at] || []).map(idOf).filter((v): v is string => !!v)
  const nextId = at < 0 ? null : idOf(units[at + 1]?.[0])
  const first = !entries.some(e => (e?.sets || []).some(s => !!s?.done))
  return { nowIds, nextId, first }
}
