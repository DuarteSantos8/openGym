// Logging by plate count: a plate-loaded machine with no weight marking, where the lifter knows
// how many plates went on but not what the machine calls that weight.
//
//   S.plateMode = { [exId]: { on: true, kg: 5, _ts } }
//
// `kg` is what one plate adds, in the profile's unit (the field name follows the other weight
// settings; an lb profile's value is pounds). `on: false` is an explicit "off" with its time, so
// turning it off on one device wins a sync against an older "on" from another, rather than the
// key simply disappearing and coming back (lib/sync-merge.js, like S.loadKind).
//
// Nothing about storage moves: a set's `w` is still the equivalent weight (plates × kg), so the
// history, records, volume, charts, export and sync read exactly what they always read. Only the
// input, its step and its label are in plates.

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0)

/** What one plate adds when the profile has not said: a 5 kg plate or a 10 lb one. */
export const defaultPlateKg = unit => (unit === 'lb' ? 10 : 5)

/** A weight per plate that can be stored: positive, at most two decimals, capped at 1000. */
export const clampPlateKg = value => {
  const n = num(value)
  return n > 0 ? Math.min(1000, Math.round(n * 100) / 100) : 0
}

/**
 * The exercise's plate mode as `{ kg }`, or null when it is off. `kg === 0` means the user logs
 * plate count but does not know the weight per plate (no stats/volume conversion).
 * An entry without `on` reads as on, so a hand-written import with only `{ kg }` still works.
 */
export function plateModeOf(S, cfgOrId) {
  const id = typeof cfgOrId === 'string' ? cfgOrId : cfgOrId?.id
  const entry = id != null ? S?.plateMode?.[id] : null
  if (!entry || typeof entry !== 'object' || entry.on === false) return null
  const kg = clampPlateKg(entry.kg)
  // on:true with missing/invalid kg used to mean "on"; keep it on but unknown weight.
  return { kg, unknown: !(kg > 0) }
}

/**
 * S.plateMode with one exercise's mode set. Off keeps the last known weight per plate, so
 * switching the mode back on does not ask for it again. `kg === 0` stores "unknown weight".
 * Stamped, as every setting in the map is.
 */
export function withPlateMode(map, exId, on, kg, now = Date.now()) {
  const prev = map?.[exId]
  let weight
  if (kg === 0 || kg === 'unknown') weight = 0
  else if (kg == null) {
    const prevKg = clampPlateKg(prev?.kg)
    // keep previous (including unknown 0) when it exists; default only for first enable
    weight = (prev && prev.kg !== undefined) ? prevKg : defaultPlateKg('kg')
  } else {
    weight = clampPlateKg(kg)
    if (!(weight > 0)) weight = 0
  }
  return { ...(map || {}), [exId]: { on: !!on, kg: weight, _ts: now } }
}

/** The number of plates a stored weight is, to the hundredth (3 plates of 5 kg → 15 kg → 3). */
export const plateCount = (weight, kg) => {
  const step = clampPlateKg(kg)
  if (!step) return Math.max(0, num(weight))
  return Math.max(0, Math.round((num(weight) / step) * 100) / 100)
}

/**
 * The stored value for a plate count. Known weight => equivalent kg.
 * Unknown weight => the count itself (no kg) — excluded from stats by callers.
 */
export const plateWeight = (count, kg) => {
  const n = Math.max(0, num(count))
  const step = clampPlateKg(kg)
  if (!step) return n
  return Math.max(0, Math.round(n * step * 100) / 100)
}

/** True when logging by plate count but plate weight is unknown (no kg conversion). */
export const plateModeUnknown = (S, cfgOrId) => plateModeOf(S, cfgOrId)?.unknown === true

/** Mark/unmark a target/config as unknown-weight plate count (no kg stats). */
export const markPlateUnknown = (cfg, unknown) => {
  if (!cfg || typeof cfg !== 'object') return cfg
  if (unknown) return { ...cfg, plateUnknown: true }
  if (!cfg.plateUnknown) return cfg
  const { plateUnknown: _u, ...rest } = cfg
  return rest
}

/** Whether a logged entry's weight is a plate count with unknown kg (ignore in stats). */
export const entryPlateUnknown = entry => entry?.target?.plateUnknown === true || entry?.planned?.plateUnknown === true
