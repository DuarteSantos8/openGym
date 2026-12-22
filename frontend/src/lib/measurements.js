// Canonical storage: lengths in cm, masses in kg, percentages and plain numbers as-is. A custom
// field's unit selects its display unit ('none' is a score or a count with no unit at all).
// Legacy fields without one still follow the profile's cm/in choice.

export const MEASUREMENT_FIELDS = [
  { key: 'neck', label: 'Neck', group: 'Torso' },
  { key: 'shoulders', label: 'Shoulders', group: 'Torso' },
  { key: 'chest', label: 'Chest', group: 'Torso' },
  { key: 'waist', label: 'Waist', group: 'Torso' },
  { key: 'hips', label: 'Hips', group: 'Torso' },
  { key: 'abdomen', label: 'Abdomen', group: 'Torso', optional: true },
  { key: 'upperArmLeft', label: 'Left upper arm', group: 'Arms' },
  { key: 'upperArmRight', label: 'Right upper arm', group: 'Arms' },
  { key: 'forearmLeft', label: 'Left forearm', group: 'Arms' },
  { key: 'forearmRight', label: 'Right forearm', group: 'Arms' },
  { key: 'wristLeft', label: 'Left wrist', group: 'Arms', optional: true },
  { key: 'wristRight', label: 'Right wrist', group: 'Arms', optional: true },
  { key: 'thighLeft', label: 'Left thigh', group: 'Legs' },
  { key: 'thighRight', label: 'Right thigh', group: 'Legs' },
  { key: 'calfLeft', label: 'Left calf', group: 'Legs' },
  { key: 'calfRight', label: 'Right calf', group: 'Legs' },
  { key: 'ankleLeft', label: 'Left ankle', group: 'Legs', optional: true },
  { key: 'ankleRight', label: 'Right ankle', group: 'Legs', optional: true },
  // Body composition (an InBody or other bioimpedance scan): masses in kg, shown in the profile's
  // kg/lb; a level or score has no unit; the basal metabolic rate is kcal. `scan` marks the fields
  // a scan prints, so a check-in reminder treats them as one thing to do.
  { key: 'bodyFat', label: 'Body fat', group: 'Body composition', kind: 'percent', optional: true },
  { key: 'fatMass', label: 'Body fat mass', group: 'Body composition', kind: 'mass', optional: true, scan: true },
  { key: 'skeletalMuscle', label: 'Skeletal muscle mass', group: 'Body composition', kind: 'mass', optional: true, scan: true },
  { key: 'leanMass', label: 'Fat-free mass', group: 'Body composition', kind: 'mass', optional: true, scan: true },
  { key: 'bodyWater', label: 'Total body water', group: 'Body composition', kind: 'mass', optional: true, scan: true },
  { key: 'protein', label: 'Protein', group: 'Body composition', kind: 'mass', optional: true, scan: true },
  { key: 'minerals', label: 'Minerals', group: 'Body composition', kind: 'mass', optional: true, scan: true },
  { key: 'visceralFat', label: 'Visceral fat level', group: 'Body composition', kind: 'level', optional: true, scan: true },
  { key: 'bmr', label: 'Basal metabolic rate', group: 'Body composition', kind: 'kcal', optional: true, scan: true },
  { key: 'compScore', label: 'Body composition score', group: 'Body composition', kind: 'level', optional: true, scan: true },
  // Segmental analysis: the lean (muscle) and fat mass of each arm, each leg and the trunk, in that
  // order so the form's two columns pair left with right.
  { key: 'leanArmLeft', label: 'Left arm muscle', group: 'Segmental muscle', kind: 'mass', optional: true, scan: true },
  { key: 'leanArmRight', label: 'Right arm muscle', group: 'Segmental muscle', kind: 'mass', optional: true, scan: true },
  { key: 'leanLegLeft', label: 'Left leg muscle', group: 'Segmental muscle', kind: 'mass', optional: true, scan: true },
  { key: 'leanLegRight', label: 'Right leg muscle', group: 'Segmental muscle', kind: 'mass', optional: true, scan: true },
  { key: 'leanTrunk', label: 'Trunk muscle', group: 'Segmental muscle', kind: 'mass', optional: true, scan: true },
  { key: 'fatArmLeft', label: 'Left arm fat', group: 'Segmental fat', kind: 'mass', optional: true, scan: true },
  { key: 'fatArmRight', label: 'Right arm fat', group: 'Segmental fat', kind: 'mass', optional: true, scan: true },
  { key: 'fatLegLeft', label: 'Left leg fat', group: 'Segmental fat', kind: 'mass', optional: true, scan: true },
  { key: 'fatLegRight', label: 'Right leg fat', group: 'Segmental fat', kind: 'mass', optional: true, scan: true },
  { key: 'fatTrunk', label: 'Trunk fat', group: 'Segmental fat', kind: 'mass', optional: true, scan: true },
  // Blood pressure (#313): a pair, systolic over diastolic in mmHg, logged and charted as one
  // reading, with the pulse beside it. Three stored keys, one switch (`pair`), never converted.
  { key: 'bpSys', label: 'Systolic', group: 'Health', kind: 'mmHg', optional: true, pair: 'bp', csv: 'bp_systolic_mmhg' },
  { key: 'bpDia', label: 'Diastolic', group: 'Health', kind: 'mmHg', optional: true, pair: 'bp', csv: 'bp_diastolic_mmhg' },
  { key: 'pulse', label: 'Resting pulse', group: 'Health', kind: 'bpm', optional: true, pair: 'bp', csv: 'pulse_bpm' },
]

export const MEASUREMENT_KEYS = MEASUREMENT_FIELDS.map(f => f.key)
const BUILTIN = new Map(MEASUREMENT_FIELDS.map(f => [f.key, f]))
// The fixed unit of a built-in that is neither a length nor a mass: body fat's %, blood pressure's
// mmHg, pulse's bpm, the metabolic rate's kcal, and 'none' for a level or a score.
export const builtinUnit = key => {
  const k = BUILTIN.get(key)?.kind
  return k === 'percent' ? '%' : k === 'mmHg' || k === 'bpm' || k === 'kcal' ? k : k === 'level' ? 'none' : null
}
// What a built-in is stored in: cm, kg, %, mmHg, bpm, kcal, or null for a plain level.
export const storedUnit = key => isMassField(key) ? 'kg' : builtinUnit(key) === 'none' ? null : builtinUnit(key) || 'cm'
// The built-ins a body-composition scan prints (one reminder for all of them, lib/checkin-reminder.js).
export const SCAN_KEYS = MEASUREMENT_FIELDS.filter(f => f.scan).map(f => f.key)
export const SCAN_KEY = 'scan:comp'
const isMassField = key => BUILTIN.get(key)?.kind === 'mass'
// The keys of a pair, for the one switch and the one chart: 'bp' → bpSys, bpDia, pulse.
export const pairKeys = pair => MEASUREMENT_FIELDS.filter(f => f.pair === pair).map(f => f.key)
export const BP_KEY = 'pair:bp'
// What a reading may be: blood pressure and a pulse a person can actually have.
const RANGE = { bpSys: [50, 260], bpDia: [30, 160], pulse: [25, 230], visceralFat: [0, 60], bmr: [300, 6000], compScore: [0, 150] }
export const inMeasurementRange = (key, v) => !RANGE[key] || (v >= RANGE[key][0] && v <= RANGE[key][1])
// A check-in's own note ("after the holidays", "cuff on the left arm"), shown in the history and
// the journal (lib/journal.js).
export const MEASUREMENT_NOTE_MAX = 500
export const DEFAULT_MEASUREMENT_KEYS = MEASUREMENT_FIELDS.filter(f => !f.optional).map(f => f.key)

const round = n => Math.round(n * 10) / 10
const valid = (v, unit) => v != null && v !== '' && Number.isFinite(+v) &&
  (unit === '%' ? +v >= 0 && +v <= 100 : unit === 'none' ? +v >= 0 : +v > 0)
  ? (unit === 'kg' || unit === 'lb' ? Math.round(+v * 1000) / 1000 : unit === 'mmHg' || unit === 'bpm' || unit === 'kcal' ? Math.round(+v) : round(+v)) : null
// A built-in's stored value: masses in kg to the gram, so a tenth of a pound round-trips.
// A scan level or rate outside what a person can have is no reading, whichever way it came in
// (the form, a CSV, a sync or a trainer). Blood pressure keeps its old leniency for stored data.
const SCAN_RANGE_KEYS = new Set(['visceralFat', 'compScore', 'bmr'])
const validBuiltin = (key, v) => {
  const out = valid(v, isMassField(key) ? 'kg' : builtinUnit(key))
  return out != null && SCAN_RANGE_KEYS.has(key) && !inMeasurementRange(key, out) ? null : out
}
const LB_PER_KG = 2.2046226218
export const CUSTOM_MEASUREMENT_UNITS = ['cm', 'in', '%', 'kg', 'lb', 'none']
const unitOf = field => CUSTOM_MEASUREMENT_UNITS.includes(field?.unit) ? field.unit : null
const withUnit = field => unitOf(field) ? { unit: field.unit } : {}
const unitKind = unit => unit === '%' ? 'percent' : unit === 'none' ? 'none' : unit === 'kg' || unit === 'lb' ? 'mass' : 'length'
// What goes after the number: nothing for a unitless field.
export const measurementUnitLabel = unit => unit === 'none' ? '' : unit
// A unit where 0 is a reading, not an empty field: 0 % or a score of 0.
export const zeroIsReading = unit => unit === '%' || unit === 'none'

// The unit lengths are shown in: the body-measurement sheet's own choice (`measureUnit`, #932),
// else the one that goes with the weight unit (lb → in). Someone weighing in pounds may still
// measure their waist in centimetres. Readings are stored in cm either way.
export const lengthUnitOf = S => S?.measureUnit === 'cm' || S?.measureUnit === 'in' ? S.measureUnit : S?.unit === 'lb' ? 'in' : 'cm'
// The units a profile shows its built-ins in: lengths (lengthUnitOf) and masses (its kg/lb).
export const profileUnits = S => ({ length: lengthUnitOf(S), mass: S?.unit === 'lb' ? 'lb' : 'kg' })
// `unit`: profileUnits(S), a length unit (lengthUnitOf), or the profile's kg/lb as older callers
// pass it. A built-in mass reads in the profile's kg/lb; given a bare length unit, kg.
export const measurementUnit = (unit, field) => {
  const units = unit && typeof unit === 'object' ? unit : { length: unit, mass: unit === 'lb' ? 'lb' : 'kg' }
  if (isMassField(field?.key)) return units.mass === 'lb' ? 'lb' : 'kg'
  return builtinUnit(field?.key) || unitOf(field) || (units.length === 'lb' || units.length === 'in' ? 'in' : 'cm')
}
export const toMeasurementDisplay = (value, unit, field) => {
  if (value == null) return null
  const display = measurementUnit(unit, field)
  return round(display === 'in' ? value / 2.54 : display === 'lb' ? value * LB_PER_KG : value)
}
export const fromMeasurementDisplay = (value, unit, field) => {
  const display = measurementUnit(unit, field)
  return valid(display === 'in' && value != null ? +value * 2.54 : display === 'lb' && value != null ? +value / LB_PER_KG : value, display)
}

// A unit change can convert cm/in or kg/lb, but cannot turn recorded lengths into percentages.
// An empty custom field may still choose any type. Readings keep a unit for orphaned backups.
export function customMeasurementUnits(field, entries = []) {
  const logged = entries.flatMap(e => e.other || []).filter(o => o.id === field.id && o.value != null)
  if (!logged.length) return CUSTOM_MEASUREMENT_UNITS
  const kinds = [...new Set(logged.map(o => unitKind(unitOf(o) || unitOf(field))))]
  return CUSTOM_MEASUREMENT_UNITS.filter(unit => kinds.every(kind => kind === unitKind(unit)))
}

export function emptyMeasurement(date, custom = []) {
  const entry = { d: date, t: new Date(date + 'T12:00:00').getTime() }
  for (const key of MEASUREMENT_KEYS) entry[key] = null
  entry.other = custom.map(c => ({ id: c.id, name: c.name, value: null, ...withUnit(c) }))
  return entry
}

// Complete old or partial entries into the stable schema. Unknown custom values are preserved:
// a backup must not lose history merely because its custom-field definition is absent.
export function normalizeMeasurementEntry(raw = {}, custom = []) {
  const entry = emptyMeasurement(raw.d || '', custom)
  entry.t = Number.isFinite(+raw.t) ? +raw.t : entry.t
  for (const key of MEASUREMENT_KEYS) entry[key] = validBuiltin(key, raw[key])
  const note = typeof raw.note === 'string' ? raw.note.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, MEASUREMENT_NOTE_MAX) : ''
  if (note) entry.note = note

  const known = new Map(custom.map(c => [c.id, c]))
  const seen = new Set()
  entry.other = (Array.isArray(raw.other) ? raw.other : []).map(o => {
    if (!o || !o.id || seen.has(o.id)) return null
    seen.add(o.id)
    const field = known.get(o.id)
    const unit = unitOf(o) || unitOf(field)
    return { id: String(o.id), name: String(field?.name || o.name || 'Other'), value: valid(o.value, unit), ...withUnit({ unit }) }
  }).filter(Boolean)
  for (const c of custom) if (!seen.has(c.id)) entry.other.push({ id: c.id, name: c.name, value: null, ...withUnit(c) })
  return entry
}

// Fold a second entry for a date into the first. The later reading wins per field, but a field
// it left empty keeps the earlier value — two partial rows on one date are two halves of the
// same check-in, not a reason to throw one away.
function mergeMeasurementEntries(a, b) {
  const entry = { ...a, t: b.t }
  for (const key of MEASUREMENT_KEYS) entry[key] = b[key] ?? a[key]
  if (b.note || a.note) entry.note = b.note || a.note
  const other = new Map(a.other.map(o => [o.id, o]))
  for (const o of b.other) {
    const prev = other.get(o.id)
    // An empty later reading must not replace the unit attached to the value we keep.
    other.set(o.id, prev && o.value == null ? { ...prev, name: o.name } : o)
  }
  entry.other = [...other.values()]
  return entry
}

export function normalizeMeasurementsState(state) {
  const rawCustom = Array.isArray(state.customMeasurements) ? state.customMeasurements : []
  const ids = new Set()
  state.customMeasurements = rawCustom.map(c => {
    if (!c || !c.id || !String(c.name || '').trim() || ids.has(String(c.id))) return null
    const id = String(c.id); ids.add(id)
    return { id, name: String(c.name).trim().slice(0, 60), enabled: c.enabled !== false, ...withUnit(c) }
  }).filter(Boolean)

  const enabled = Array.isArray(state.measurementEnabled) ? state.measurementEnabled : DEFAULT_MEASUREMENT_KEYS
  state.measurementEnabled = [...new Set(enabled.filter(k => MEASUREMENT_KEYS.includes(k)))]
  const entries = (Array.isArray(state.measurements) ? state.measurements : [])
    .filter(e => e && /^\d{4}-\d{2}-\d{2}$/.test(e.d || ''))
    .map(e => normalizeMeasurementEntry(e, state.customMeasurements))
    .sort((a, b) => a.d.localeCompare(b.d) || a.t - b.t)

  // One entry per date is what the logging form enforces and what every reader assumes — the
  // history keys on the date, editing looks up by it and deleting filters by it. State that
  // never went through the form (an imported backup, a sync from another client) can still
  // carry two rows for a day, so they are folded here rather than left to surface as a
  // duplicate React key and an edit that silently drops the other row.
  const byDate = new Map()
  for (const entry of entries) {
    const prev = byDate.get(entry.d)
    byDate.set(entry.d, prev ? mergeMeasurementEntries(prev, entry) : entry)
  }
  state.measurements = [...byDate.values()]
  return state
}

export function measurementValue(entry, key) {
  if (!entry) return null
  if (!key.startsWith('other:')) return validBuiltin(key, entry[key])
  const row = (entry.other || []).find(o => o.id === key.slice(6))
  return valid(row?.value, unitOf(row))
}

// The built-in keys switched on: the profile's own list, or the defaults while it has none (a
// profile that never chose). The screen, the logging form and the switches of "Choose
// measurements" all read this one, so the switches show on what the screen shows, and turning one
// off starts from the defaults instead of from nothing.
export const enabledMeasurementKeys = state =>
  Array.isArray(state?.measurementEnabled) ? state.measurementEnabled : DEFAULT_MEASUREMENT_KEYS

// Order comes from MEASUREMENT_FIELDS, not from measurementEnabled: that array is a set the
// toggles append to, so reading it in stored order would move a field to the end of the logging
// form the moment you switched it off and on again, interleaving the Torso/Arms/Legs groups.
export function enabledMeasurementFields(state) {
  const enabled = new Set(enabledMeasurementKeys(state))
  const builtins = MEASUREMENT_FIELDS.filter(f => enabled.has(f.key))
  const custom = (state.customMeasurements || []).filter(c => c.enabled !== false)
    .map(c => ({ key: 'other:' + c.id, label: c.name, group: 'Other', custom: true, ...withUnit(c) }))
  return [...builtins, ...custom]
}

export function measurementSeries(state, key, range = 0, now = Date.now()) {
  const cutoff = range ? now - range * 86400000 : -Infinity
  const unit = profileUnits(state)
  const field = key.startsWith('other:')
    ? (state.customMeasurements || []).find(c => c.id === key.slice(6)) || { key }
    : { key }
  return (state.measurements || []).map(entry => {
    const raw = measurementValue(entry, key)
    const at = new Date(entry.d + 'T12:00:00').getTime()
    if (raw == null || at < cutoff) return null
    const stored = key.startsWith('other:') ? entry.other?.find(o => o.id === key.slice(6)) : null
    // An incomplete backup may retain a reading without its custom definition.
    const displayField = unitOf(field) ? field : { ...field, ...withUnit(stored) }
    if (stored && unitKind(unitOf(stored) || unitOf(field)) !== unitKind(unitOf(displayField))) return null
    return { t: at, d: entry.d, y: toMeasurementDisplay(raw, unit, displayField) }
  }).filter(Boolean)
}

export function latestMeasurement(state, key) {
  for (let i = (state.measurements || []).length - 1; i >= 0; i--) {
    const value = measurementValue(state.measurements[i], key)
    if (value != null) return { entry: state.measurements[i], value }
  }
  return null
}

export function measurementEntryHasValues(entry) {
  return MEASUREMENT_KEYS.some(k => validBuiltin(k, entry?.[k]) != null) ||
    (entry?.other || []).some(o => valid(o?.value, unitOf(o)) != null)
}

// ---- CSV columns (lib/export-csv.js bodyCSV, read back by lib/import-csv.js parseBodyweight) ----
// A built-in field is a fixed snake_case column in cm (body fat in percent). A custom field's
// column is its name with its unit in brackets, "Muscle ratio (%)", its values in that unit; a
// legacy field without a unit stores cm, so its column says cm. A unitless field is its bare name.
// A mass is a `_kg` column, a level or score bare, the metabolic rate `_kcal`.
const snake = key => key.replace(/[A-Z]/g, c => '_' + c.toLowerCase())
const CSV_SUFFIX = { mass: '_kg', kcal: '_kcal', level: '' }
export const builtinCsvColumn = f => f.csv || (f.kind === 'percent' ? 'body_fat_percent' : snake(f.key) + (CSV_SUFFIX[f.kind] ?? '_cm'))
export const customCsvColumn = (name, unit) => unit === 'none' ? name : `${name} (${unitOf({ unit }) || 'cm'})`
export function parseCustomCsvColumn(header) {
  const h = String(header ?? '').trim()
  const m = /^(.*\S)\s*\((cm|in|%|kg|lb)\)$/.exec(h)
  return m ? { name: m[1], unit: m[2] } : { name: h, unit: 'none' }
}
// A value in a column's unit, into canonical storage (cm, kg, percent or the plain number).
export const fromCsvUnit = (v, unit) => unit === 'in' ? v * 2.54 : unit === 'lb' ? v / LB_PER_KG : v
// Whether readings in `a` can be shown in `b` (cm and in, kg and lb), with a legacy field's
// missing unit counting as a length.
export const sameMeasurementKind = (a, b) => unitKind(unitOf({ unit: a })) === unitKind(unitOf({ unit: b }))
// A custom reading as the field shows it: in the field's unit, or cm for a legacy field.
export const customDisplayValue = (value, unit) => unitOf({ unit }) ? toMeasurementDisplay(value, 'kg', { unit }) : value

// ---- Blood pressure as one reading (#313) ----
/** The day's blood pressure as { sys, dia, pulse } (any may be null), or null when it has none. */
export function bpOf(entry) {
  if (!entry) return null
  const sys = measurementValue(entry, 'bpSys'), dia = measurementValue(entry, 'bpDia'), pulse = measurementValue(entry, 'pulse')
  return sys != null || dia != null || pulse != null ? { sys, dia, pulse } : null
}
/** "128/82" (or one half with a dash for the other), '' for none. */
export const bpText = bp => bp && (bp.sys != null || bp.dia != null) ? `${bp.sys ?? '–'}/${bp.dia ?? '–'}` : ''
/** The two series of the blood-pressure chart, in the range: { sys, dia } of { t, d, y }. */
export function bpSeries(state, range = 0, now = Date.now()) {
  return { sys: measurementSeries(state, 'bpSys', range, now), dia: measurementSeries(state, 'bpDia', range, now) }
}
/**
 * Why a blood-pressure reading cannot be saved, or null: both halves or neither, systolic above
 * diastolic, and numbers a person can have. Values as typed (mmHg, bpm).
 */
export function bpProblem({ sys = null, dia = null, pulse = null } = {}) {
  if ((sys == null) !== (dia == null)) return 'pair'
  if (sys != null && (!inMeasurementRange('bpSys', sys) || !inMeasurementRange('bpDia', dia))) return 'range'
  if (sys != null && sys <= dia) return 'order'
  if (pulse != null && !inMeasurementRange('pulse', pulse)) return 'pulse'
  return null
}

// ---- The scan's weight and BMI ----
// A scan prints the weight it was taken at, and the BMI from it. The weight is not a measurement
// here: it is the day's weigh-in in S.bodyweight (lib/weigh-ins.js, in the profile's kg/lb), so
// the weight chart, the trend and the goal keep one source. BMI is never stored: it is that
// weight over the profile's height (S.heightCm, set once in Tools).
const toKg = (w, S) => (S?.unit === 'lb' ? w / LB_PER_KG : w)
/** The profile's height in cm, or null. */
export const heightOf = S => (Number(S?.heightCm) > 0 ? Number(S.heightCm) : null)
/** Body mass index from a weight in kg and a height in cm, to one decimal, or null. */
export function bmiOf(kg, cm) {
  if (!(kg > 0) || !(cm > 0)) return null
  return round(kg / (cm / 100) ** 2)
}
/** The day's weight in the profile's unit (the daily value the charts use), or null. */
export function dayWeight(S, d) {
  const day = (Array.isArray(S?.bodyweight) ? S.bodyweight : []).find(b => b && b.d === d)
  return day && Number(day.w) > 0 ? Number(day.w) : null
}
/** The day's BMI from its weigh-in and the profile's height, or null. */
export const dayBmi = (S, d) => { const w = dayWeight(S, d); return w == null ? null : bmiOf(toKg(w, S), heightOf(S)) }
/** BMI from a weight typed in the profile's unit, for the form, or null. */
export const bmiFromWeight = (S, w) => (Number(w) > 0 ? bmiOf(toKg(Number(w), S), heightOf(S)) : null)
export const BMI_KEY = 'derived:bmi'
/** The BMI chart: every weigh-in in the range over the profile's height; empty without a height. */
export function bmiSeries(S, range = 0, now = Date.now()) {
  if (!heightOf(S)) return []
  const cutoff = range ? now - range * 86400000 : -Infinity
  return (Array.isArray(S?.bodyweight) ? S.bodyweight : [])
    .filter(b => b && /^\d{4}-\d{2}-\d{2}$/.test(b.d || '') && Number(b.w) > 0)
    .map(b => ({ t: new Date(b.d + 'T12:00:00').getTime(), d: b.d, y: dayBmi(S, b.d) }))
    .filter(p => p.y != null && p.t >= cutoff)
    .sort((a, b) => a.t - b.t)
}
