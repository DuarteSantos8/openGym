/* log_measurements (#1426): body measurements the user tells the assistant or reads off a scale,
   into the day's check-in, the way the check-in sheet saves them. It writes through the api like
   log_bodyweight (writePlan: the profile read, changed, and PUT over the revision it was read at),
   with a paired session or a scoped token that holds Measurements at "Change directly".

   Several days go in one save, so a smart scale's history (a body-composition export, weeks of
   readings) is one write, not one per day against the hourly limit. A day keeps the values it is
   not given; a value it is given replaces the day's own, as an edit of that check-in does. Only the
   measurement keys of the profile change (measurements, customMeasurements, measurementEnabled),
   which is all a token with Measurements may change (api/tokens.js). */
import { z } from 'zod'
import { isoDate } from './tools.js'
import { writePlan } from './routine-tools.js'
import {
  MEASUREMENT_FIELDS, MEASUREMENT_NOTE_MAX, CUSTOM_MEASUREMENT_UNITS,
  normalizeMeasurementsState, normalizeMeasurementEntry, emptyMeasurement, enabledMeasurementKeys,
  measurementValue, measurementUnit, measurementUnitLabel, lengthUnitOf, fromMeasurementDisplay,
  toMeasurementDisplay, bpProblem,
} from '../../frontend/src/lib/measurements.js'
import { uid } from '../../frontend/src/lib/format.ts'

export const MAX_DAYS = 100
const BUILTIN = new Map(MEASUREMENT_FIELDS.map(f => [f.key.toLowerCase(), f]))
const localIso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')

/** A field the user named: other:<id> (the key get_measurements reports for a custom field), a
    built-in key (bodyFat, waist, bpSys…) or a custom field's name, any case. A custom field may be
    named like a built-in key; other:<id> is the way to reach it then. */
function fieldFor(name, byName, byId) {
  const raw = String(name).trim()
  const k = raw.toLowerCase()
  if (k.startsWith('other:')) {
    const c = byId.get(raw.slice(6).trim())
    if (c) return { custom: c }
    // No field with that id: a custom field may be named "other:…", so look it up by name.
  }
  const b = BUILTIN.get(k)
  if (b) return { builtin: b }
  const c = byName.get(k)
  return c ? { custom: c } : null
}

/**
 * The days into `S` (mutated), or { problems }. `p`: { days: [{ date, values, note? }],
 * length_unit?, new_fields? }. `now` is the clock of the call, the same on a retry.
 */
export function addMeasurements(S, p, now) {
  normalizeMeasurementsState(S)
  const lengthUnit = p.length_unit === 'cm' || p.length_unit === 'in' ? p.length_unit : lengthUnitOf(S)
  const today = localIso(new Date(now))
  const problems = []
  const byName = new Map(S.customMeasurements.map(c => [c.name.toLowerCase(), c]))
  const byId = new Map(S.customMeasurements.map(c => [c.id, c]))

  // Custom fields asked for that the profile does not have yet; one it has is used as it is.
  const created = []
  for (const f of p.new_fields || []) {
    const name = String(f.name || '').trim().slice(0, 60)
    if (!name) { problems.push({ field: 'new_fields', problem: 'a field needs a name' }); continue }
    if (BUILTIN.has(name.toLowerCase())) { problems.push({ field: 'new_fields', problem: `"${name}" is a built-in measurement: log it under that key, no new field needed` }); continue }
    const have = byName.get(name.toLowerCase())
    if (have) {
      // An older field with no unit of its own reads in the profile's length unit, so compare
      // with the unit its values will actually be read in.
      const haveUnit = measurementUnit(lengthUnit, have)
      if (haveUnit !== f.unit) problems.push({ field: 'new_fields', problem: `"${have.name}" already exists in ${haveUnit}, not ${f.unit}: log its values in ${haveUnit}, or pick another name` })
      continue
    }
    const field = { id: uid(), name, enabled: true, unit: f.unit }
    byName.set(name.toLowerCase(), field)
    created.push(field)
  }

  const seenDates = new Set()
  const plans = []
  for (const day of p.days || []) {
    if (day.date > today) { problems.push({ field: 'date', problem: `${day.date}: not in the future` }); continue }
    if (seenDates.has(day.date)) { problems.push({ field: 'date', problem: `${day.date} is in the list twice: put that day's values in one entry` }); continue }
    seenDates.add(day.date)
    const builtins = {}, customs = [], seenFields = new Set()
    for (const [name, raw] of Object.entries(day.values || {})) {
      const f = fieldFor(name, byName, byId)
      if (!f) {
        const unitOfField = f => measurementUnitLabel(measurementUnit(lengthUnit, f)) || 'no unit'
        const known = [...MEASUREMENT_FIELDS.map(x => `${x.key} (${unitOfField(x)})`), ...[...byName.values()].map(c => `${c.name} (other:${c.id}, ${unitOfField(c)})`)].join(', ')
        problems.push({ field: 'values', problem: `${day.date}: no measurement "${name}". Use one of: ${known}; or add it under new_fields with its unit` })
        continue
      }
      const def = f.builtin || f.custom
      const ident = f.builtin ? f.builtin.key : 'other:' + f.custom.id
      if (seenFields.has(ident)) {
        problems.push({ field: 'values', problem: `${day.date}: ${f.builtin ? f.builtin.key : f.custom.name} is given twice (as "${name}" and another spelling): give it once` })
        continue
      }
      seenFields.add(ident)
      const stored = fromMeasurementDisplay(raw, lengthUnit, def)
      if (stored == null) {
        problems.push({ field: 'values', problem: `${day.date}: ${raw} is not a ${f.builtin ? f.builtin.key : f.custom.name} the profile takes (in ${measurementUnitLabel(measurementUnit(lengthUnit, def)) || 'plain numbers'})` })
        continue
      }
      if (f.builtin) builtins[f.builtin.key] = stored; else customs.push({ id: f.custom.id, unit: f.custom.unit, value: stored })
    }
    if ('bpSys' in builtins || 'bpDia' in builtins || 'pulse' in builtins) {
      // The values as they will be stored (rounded, in mmHg), so what passes is what is saved.
      const bp = bpProblem({ sys: builtins.bpSys ?? null, dia: builtins.bpDia ?? null, pulse: builtins.pulse ?? null })
      if (bp) problems.push({ field: 'values', problem: `${day.date}: blood pressure needs systolic and diastolic together, systolic above diastolic, in mmHg (${bp})` })
    }
    plans.push({ d: day.date, builtins, customs, note: typeof day.note === 'string' ? day.note.trim().slice(0, MEASUREMENT_NOTE_MAX) : null })
  }
  if (problems.length) return { problems }

  if (created.length) { S.customMeasurements.push(...created); normalizeMeasurementsState(S) }
  const custom = S.customMeasurements
  const days = []
  const touched = { builtin: new Set(), custom: new Set() }
  for (const plan of plans) {
    const i = S.measurements.findIndex(e => e.d === plan.d)
    const before = i < 0 ? null : S.measurements[i]
    const entry = normalizeMeasurementEntry(before || emptyMeasurement(plan.d, custom), custom)
    for (const [key, v] of Object.entries(plan.builtins)) { entry[key] = v; touched.builtin.add(key) }
    for (const o of plan.customs) {
      const item = entry.other.find(x => x.id === o.id)
      if (item) { item.value = o.value; if (o.unit) item.unit = o.unit } else entry.other.push({ ...o, name: custom.find(c => c.id === o.id)?.name || 'Other' })
      touched.custom.add(o.id)
    }
    if (plan.note) entry.note = plan.note
    const after = normalizeMeasurementEntry(entry, custom)
    const changed = !before || JSON.stringify({ ...before, t: 0 }) !== JSON.stringify({ ...after, t: 0 })
    if (changed) {
      // An edit of the day, stamped so the sync carries it (lib/sync-merge.ts keeps the later t).
      // Above the row it replaces too, so a phone clock ahead of this one cannot win it back.
      after.t = Math.max(now, (Number(before?.t) || 0) + 1)
      if (i < 0) S.measurements.push(after); else S.measurements[i] = after
    }
    days.push({ d: plan.d, action: !before ? 'added' : changed ? 'updated' : 'unchanged' })
  }
  // A field logged here shows on the measurement screen: a built-in that was off is switched on,
  // a custom field that was hidden is shown again. The answer says which.
  const switchedOn = []
  const enabled = [...enabledMeasurementKeys(S)]
  for (const key of touched.builtin) {
    if (enabled.includes(key)) continue
    enabled.push(key)
    switchedOn.push(key)
  }
  if (switchedOn.length) S.measurementEnabled = enabled
  for (const c of S.customMeasurements) if (touched.custom.has(c.id) && c.enabled === false) { c.enabled = true; switchedOn.push(c.name) }
  normalizeMeasurementsState(S)

  // Nothing to save only when the values, the fields and what the screen shows are all as they were.
  if (!created.length && !switchedOn.length && days.every(x => x.action === 'unchanged')) {
    return { problems: [{ field: 'days', problem: 'every value is already logged on those days: nothing to save' }] }
  }

  return { days, created, switchedOn, lengthUnit, what: `measurements ${days.map(x => x.d).join(', ')}` }
}


/** Every field the profile has, with the unit log_measurements reads its values in: what the
    screen shows, not always what get_measurements reports (that is the stored unit, cm and kg). */
function inputUnits(S, lengthUnit) {
  const out = {}
  const on = new Set(enabledMeasurementKeys(S))
  for (const f of MEASUREMENT_FIELDS) if (on.has(f.key)) out[f.key] = measurementUnitLabel(measurementUnit(lengthUnit, f)) || 'none'
  for (const c of S.customMeasurements) out['other:' + c.id] = { name: c.name, unit: measurementUnitLabel(measurementUnit(lengthUnit, c)) || 'none' }
  return out
}

/** One day as the answer shows it: each field's value and unit as the screen shows them; custom
    fields under other:<id> with their name. */
function dayView(S, d, lengthUnit) {
  const e = S.measurements.find(x => x.d === d)
  const out = {}
  for (const f of MEASUREMENT_FIELDS) {
    const v = measurementValue(e, f.key)
    if (v != null) out[f.key] = { value: toMeasurementDisplay(v, lengthUnit, f), unit: measurementUnitLabel(measurementUnit(lengthUnit, f)) || null }
  }
  for (const c of S.customMeasurements) {
    const v = measurementValue(e, 'other:' + c.id)
    // Custom fields are keyed by other:<id>, as get_measurements reports them, with the name
    // beside the value: a name can match a built-in key, another field or another id.
    if (v != null) out['other:' + c.id] = { name: c.name, value: toMeasurementDisplay(v, lengthUnit, c), unit: measurementUnitLabel(measurementUnit(lengthUnit, c)) || null }
  }
  return { date: d, values: out, ...(e?.note ? { note: e.note } : {}) }
}

export const logMeasurements = {
  name: 'log_measurements',
  description: [
    'Log body measurements into the user\'s openGym check-ins (Stats → Body measurements): what they tell you ("waist 82, body fat 18.5% this morning") or what a smart scale exported. It syncs to all their devices.',
    'One call takes up to 100 days and saves them at once, so send a scale\'s whole history in one call rather than a call per day.',
    '`values` per day: built-in keys (bodyFat in %, bpSys and bpDia in mmHg together with optional pulse in bpm, lengths such as waist, chest, hips, neck, upperArmLeft, thighRight in `length_unit`) or a custom field by its name or other:<id>, in that field\'s own unit.',
    'Values are read in the unit the screen shows, which is not always the unit get_measurements reports (it reports what is stored: cm, kg). The answer\'s input_units lists every field and the unit its values are read in; the answer shows custom fields under other:<id> with their name.',
    'A field the profile lacks (muscle mass in kg, skeletal muscle in %, a visceral fat score with unit "none") is created through `new_fields` with its unit, in the same call. Ask the user before creating fields they did not name.',
    'A day keeps the values you leave out; a value you give replaces that day\'s. Body weight is not a measurement here: log it with log_bodyweight. Call with dry_run: true first when you had to interpret numbers or create fields, check input_units, and once the user agrees save with expected_revision and expected_write_id set to the dry run\'s revision and write_id.',
  ].join(' '),
  schema: {
    days: z.array(z.object({
      date: isoDate().describe('YYYY-MM-DD of the check-in. Not in the future.'),
      values: z.record(z.string().min(1).max(60), z.number()).describe('Field → number. Built-in keys or custom field names (any case), or other:<id> as get_measurements reports a custom field (use it when a custom field is named like a built-in key).'),
      note: z.string().max(MEASUREMENT_NOTE_MAX).optional().describe('A note for the day ("after the holidays", "scale: Fitdays").'),
    })).min(1).max(MAX_DAYS),
    length_unit: z.enum(['cm', 'in']).optional().describe('Unit of the built-in lengths you send; defaults to the profile\'s.'),
    new_fields: z.array(z.object({
      name: z.string().min(1).max(60),
      unit: z.enum(CUSTOM_MEASUREMENT_UNITS).describe('cm, in, %, kg, lb, or none for a score or count.'),
    })).max(20).optional().describe('Custom fields to create first, if the profile has none of that name.'),
    dry_run: z.boolean().optional(),
    expected_revision: z.number().int().min(0).optional().describe('The revision a dry run answered. Send it together with expected_write_id (one without the other is refused): the save then lands on exactly that revision of the data the dry run read, or not at all.'),
    expected_write_id: z.string().min(1).max(64).optional().describe('The write_id the same dry run answered, sent with expected_revision: a revision number that came back after a restore is not taken for the data the user saw. On a profile stored before write ids it is a digest of the data, checked here just before the save; the API cannot check it, so a restore in that moment is not caught.'),
  },
  handler: async (p, { env = process.env, fetchImpl } = {}) => {
    const now = Date.now()
    if (Number.isInteger(p.expected_revision) !== (typeof p.expected_write_id === 'string')) {
      return { saved: false, problems: ['expected_revision and expected_write_id go together: send both, as the dry run answered them, or neither'], next: 'Nothing was saved. Call again with both values from the dry run the user agreed to.' }
    }
    return writePlan({
      env, fetchImpl, dryRun: p.dry_run === true,
      exact: Number.isInteger(p.expected_revision) ? p.expected_revision : null,
      exactWid: typeof p.expected_write_id === 'string' ? p.expected_write_id : null,
      change: S => addMeasurements(S, p, now),
      view: (S, out) => ({
        days: out.days.map(x => ({ ...dayView(S, x.d, out.lengthUnit), action: x.action })),
        ...(out.created.length ? { created_fields: out.created.map(c => ({ name: c.name, unit: c.unit })) } : {}),
        ...(out.switchedOn.length ? { switched_on: out.switchedOn } : {}),
        input_units: inputUnits(S, out.lengthUnit),
      }),
    })
  },
}

export const MEASUREMENT_TOOLS = [logMeasurements]
