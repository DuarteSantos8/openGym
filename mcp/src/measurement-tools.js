/* Body measurements (docs/API_TOKENS.md, "Measurements"):

     get_measurements   measurements:view    the check-ins, in the profile's display units, and the
                                             fields there are with the units each takes
     log_measurement    measurements:apply   one check-in: built-in fields by key, custom fields by
                                             id or name, each value in a unit of its field's type

   The rules are the app's logging form's (frontend/src/lib/measurements.js: fromMeasurementInput,
   withMeasurementCheckIn), so what is saved here is what Body measurements > Log measurements could
   have saved: canonical cm, kg to 0.001, percent or the plain number; one check-in a day, a second
   call for the day changing only the fields it names; every custom reading with its field's unit.
   The write goes through the api like every write of this server (routine-tools.js writePlan:
   over the revision read, built again on the newer document after a conflict), never into the data
   folder; the api checks the measurements again (api/measurements-schema.js, 400 bad-data). No
   custom field is ever made here: a field the profile does not have is refused, listing those it has. */
import { z } from 'zod'
import { getState } from './state.js'
import { isoDate } from './tools.js'
import { writePlan } from './routine-tools.js'
import { personNow } from './assistant-tools.js'
import { lastDay } from '../../frontend/src/lib/assistant-write.js'
import {
  MEASUREMENT_FIELDS, DEFAULT_MEASUREMENT_KEYS, MEASUREMENT_NOTE_MAX, normalizeMeasurementsState, lengthUnitOf, measurementUnit,
  measurementInputUnits, fromMeasurementInput, withMeasurementCheckIn, measurementReadings,
} from '../../frontend/src/lib/measurements.js'

const MAX_VALUES = 40
const noState = () => ({ error: 'no synced state yet: sign in at least once from a device so the openGym api can save a state file for this profile' })
const words = s => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
const UNIT_HELP = 'cm or in for a length, kg or lb for a weight, % for a percentage, mmHg for blood pressure, bpm for a pulse, none for a plain number'

/** Every field the profile can log, built in and its own: key, label, the units it takes, the unit the
 *  app shows it in, and whether it is switched on in the logging form. */
export function measurementFields(S) {
  const custom = normalizeMeasurementsState({ customMeasurements: S?.customMeasurements }).customMeasurements
  const on = new Set(Array.isArray(S?.measurementEnabled) ? S.measurementEnabled : DEFAULT_MEASUREMENT_KEYS)
  const lu = lengthUnitOf(S)
  return [
    ...MEASUREMENT_FIELDS.map(f => ({ field: f.key, label: f.label, group: f.group, units: measurementInputUnits(f), unit: measurementUnit(lu, f), in_form: on.has(f.key), def: f })),
    ...custom.map(c => ({ field: 'other:' + c.id, label: c.name, group: 'Other', units: measurementInputUnits(c), unit: c.unit || lu, in_form: c.enabled !== false, custom: true, def: c })),
  ]
}
const publicField = ({ def, ...f }) => f

/** The field `text` names: a built-in key, a custom id (or other:<id>), else a label in any case.
 *  → { field } or { problem, candidates? }. */
export function resolveField(fields, text) {
  const raw = String(text ?? '').trim()
  const lower = raw.toLowerCase()
  const byKey = fields.find(f => !f.custom && f.field.toLowerCase() === lower) ||
    fields.find(f => f.custom && (f.field === raw || f.def.id === raw))
  if (byKey) return { field: byKey }
  const byLabel = fields.filter(f => words(f.label) === words(raw))
  if (byLabel.length === 1) return { field: byLabel[0] }
  if (byLabel.length > 1) return { problem: 'more than one field has that name: pass the one you mean by its field key', candidates: byLabel.map(f => ({ field: f.field, label: f.label })) }
  return { problem: 'no measurement of that name in this profile (a new custom field is made in the app: Body measurements > Choose measurements). These are the ones it has', fields: fields.map(f => ({ field: f.field, label: f.label, units: f.units })) }
}

export const logMeasurementTool = {
  name: 'log_measurement',
  description: [
    'Log a body measurement check-in to the user\'s openGym profile (it syncs to all their devices), e.g. "waist 81.5, chest 101, body fat 18 %" or "blood pressure 120 over 80, pulse 62".',
    'Each value names a field: a built-in by its key (waist, chest, neck, shoulders, hips, abdomen, upperArmLeft, forearmRight, thighLeft, calfRight, bodyFat, bpSys, bpDia, pulse, …) or the user\'s own field by its id or name; get_measurements lists them with the units each takes.',
    `A value without a unit is in the unit the app shows that field in; give \`unit\` when the user said another one of the same type (${UNIT_HELP}). A unit of another type, a field the profile does not have, or a number out of range is refused and nothing is saved. No new field is ever made here.`,
    'A day holds one check-in: logging a day that has one changes only the fields you give and keeps the rest (the answer says which). Blood pressure takes both numbers.',
    'The date defaults to today where the user is when the profile says its time zone, else this server\'s date: pass the user\'s own date when you know it. Call with dry_run: true first when you interpreted anything.',
  ].join(' '),
  schema: {
    date: isoDate().optional().describe('The day of the check-in, YYYY-MM-DD. Not in the future. Defaults to today (see the description).'),
    values: z.array(z.object({
      field: z.string().min(1).max(80).describe('A built-in key (waist, bodyFat, bpSys…) or the user\'s own field by its id or name.'),
      value: z.number().describe('The number the user said.'),
      unit: z.enum(['cm', 'in', 'kg', 'lb', '%', 'none', 'mmHg', 'bpm']).optional().describe('The unit the number is in; defaults to the one the app shows the field in.'),
    })).max(MAX_VALUES).describe('One entry per field measured.'),
    note: z.string().min(1).max(MEASUREMENT_NOTE_MAX).optional().describe('A note on the check-in ("after the holidays", "cuff on the left arm"); replaces the day\'s note.'),
    dry_run: z.boolean().optional().describe('Build and return the check-in without saving it.'),
  },
  handler: async (p = {}, { env = process.env, fetchImpl, now = new Date() } = {}) => {
    const values = Array.isArray(p.values) ? p.values : []
    if (!values.length && !(typeof p.note === 'string' && p.note.trim())) {
      return { saved: false, problems: [{ field: 'values', problem: 'name at least one measurement (or a note)' }] }
    }
    if (values.length > MAX_VALUES) return { saved: false, problems: [{ field: 'values', problem: `at most ${MAX_VALUES} at once` }] }
    // The unit each number was read in on the first attempt. A save that meets a conflict is built
    // again on the newer document: had another device switched cm and in in between, the same
    // number would be read in the other unit and stored as another length.
    let pinned = null
    let at = null
    return writePlan({
      env, fetchImpl, dryRun: p.dry_run === true,
      change: S => {
        at = personNow(S, now)
        const problems = []
        const date = p.date ?? at.today
        if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) problems.push({ field: 'date', problem: 'must be YYYY-MM-DD' })
        else if (date > lastDay(at.today, at.exact)) problems.push({ field: 'date', problem: 'is in the future' })
        const fields = measurementFields(S)
        const canonical = {}
        const given = []
        const units = []
        values.forEach((v, i) => {
          const r = resolveField(fields, v?.field)
          if (r.problem) { problems.push({ field: String(v?.field ?? '').slice(0, 80), ...r }); return }
          const f = r.field
          if (Object.hasOwn(canonical, f.field)) { problems.push({ field: String(v.field).slice(0, 80), problem: `${f.label} is given twice: give each field once` }); return }
          const c = fromMeasurementInput(v.value, v.unit ?? pinned?.[i] ?? undefined, f.def, S)
          if (c.problem) { problems.push({ field: String(v.field).slice(0, 80), problem: `${f.label} ${c.problem}`, units: f.units }); return }
          canonical[f.field] = c.value
          units[i] = c.unit
          given.push({ field: f.field, label: f.label, value: v.value, unit: c.unit })
        })
        if (problems.length) return { problems }
        pinned ??= units
        const out = withMeasurementCheckIn(S, { date, values: canonical, note: p.note, now: now.getTime() })
        if (out.problem) return { problems: [{ field: 'bp', problem: out.problem }] }
        const updated = given.map(g => g.label)
        const kept = out.before ? measurementReadings(S, out.before).filter(r => !Object.hasOwn(canonical, r.field)).map(r => r.label) : []
        const offInForm = given.map(g => fields.find(f => f.field === g.field)).filter(f => !f.in_form).map(f => f.label)
        if (!out.unchanged) S.measurements = out.measurements
        return { result: true, noChange: out.unchanged, entry: out.entry, merged: out.merged, updated, kept, given, offInForm, what: `measurements ${date}` }
      },
      view: (S, out) => ({
        check_in: { date: out.entry.d, readings: measurementReadings(S, out.entry), ...(out.entry.note ? { note: out.entry.note } : {}) },
        merged: out.merged,
        ...(out.merged ? { updated: out.updated, kept: out.kept, message: 'This day already had a check-in: only the fields given were changed, the others were kept. A day holds one check-in.' } : {}),
        given: out.given,
        length_unit: lengthUnitOf(S),
        ...(out.offInForm.length ? { not_in_form: out.offInForm, hint: 'Saved. These fields are switched off in the app\'s list (Body measurements > Choose measurements), so the logging form shows them only once they are switched on.' } : {}),
        time_zone: at?.time_zone ?? null,
      }),
    })
  },
}

export const getMeasurementsTool = {
  name: 'get_measurements',
  description: 'The body measurement check-ins (circumferences, body fat, blood pressure and pulse, the user\'s own fields), newest first, each reading in the unit the app shows it in, with the day\'s note. `fields` lists every field the profile can log, the units it takes (for log_measurement) and whether it is switched on in the logging form. Useful for "how has my waist changed?" and before log_measurement.',
  schema: {
    from: isoDate().optional().describe('Inclusive start date YYYY-MM-DD.'),
    to: isoDate().optional().describe('Inclusive end date YYYY-MM-DD.'),
    field: z.string().min(1).max(80).optional().describe('Only this field (a key, a custom id or a name), and only the days that have it.'),
    limit: z.number().int().min(1).max(200).optional().describe('At most this many check-ins. Defaults to 30.'),
  },
  handler: ({ from, to, field, limit = 30 } = {}) => {
    const S = getState()
    if (!S) return noState()
    const fields = measurementFields(S)
    let only = null
    if (field != null) {
      const r = resolveField(fields, field)
      if (r.problem) return { error: r.problem, ...(r.candidates ? { candidates: r.candidates } : {}), ...(r.fields ? { fields: r.fields } : {}) }
      only = r.field.field
    }
    // The list as the app reads it: one check-in a day, readings cleaned. Read only: nothing is saved.
    const norm = normalizeMeasurementsState({ customMeasurements: S.customMeasurements, measurements: S.measurements })
    const shownS = { ...S, customMeasurements: norm.customMeasurements }
    const rows = norm.measurements
      .filter(e => (!from || e.d >= from) && (!to || e.d <= to))
      .map(e => ({ e, readings: measurementReadings(shownS, e).filter(r => !only || r.field === only) }))
      .filter(x => (only ? x.readings.length > 0 : x.readings.length > 0 || x.e.note))
      .reverse()
    return {
      length_unit: lengthUnitOf(S),
      count: rows.length,
      check_ins: rows.slice(0, limit).map(({ e, readings }) => ({ date: e.d, readings, ...(e.note ? { note: e.note } : {}) })),
      fields: fields.map(publicField),
    }
  },
}

export const MEASUREMENT_TOOLS = [getMeasurementsTool, logMeasurementTool]
