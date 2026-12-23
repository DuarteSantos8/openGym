import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest'
import { logMeasurements, addMeasurements } from '../src/measurement-tools.js'
import { _resetWriteWindow } from '../src/write-tools.js'
import { toolAllowed } from '../src/server.js'
import { measurementValue } from '../../frontend/src/lib/measurements.js'

const NOW = new Date('2026-12-12T08:00:00').getTime()

function stub(doc) {
  const s = { doc: structuredClone(doc), rev: 7, puts: [] }
  const json = (status, body) => ({ ok: status < 300, status, json: async () => body })
  const fetchImpl = async (url, opts = {}) => {
    const path = new URL(url).pathname
    if (path === '/api/me') return json(200, { user: { id: 'u1' } })
    if (opts.method === 'PUT') { const b = JSON.parse(opts.body); s.puts.push(b); s.doc = b.state; s.rev++; return json(200, { ok: true, rev: s.rev }) }
    return json(200, { state: s.doc, rev: s.rev })
  }
  return { s, env: { OPENGYM_URL: 'http://127.0.0.1:3000', OPENGYM_TOKEN: 'tok.secret' }, fetchImpl }
}
const custom = (S, name) => S.customMeasurements.find(c => c.name === name)

describe('log_measurements (#1426)', () => {
  beforeEach(() => { _resetWriteWindow(); vi.useFakeTimers({ now: NOW, toFake: ['Date'] }) })
  afterEach(() => vi.useRealTimers())

  test('a scale\'s history in one save: body fat on, new fields made with their units', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', measurements: [], customMeasurements: [] })
    const r = await logMeasurements.handler({
      new_fields: [{ name: 'Muscle mass', unit: 'kg' }, { name: 'Skeletal muscle', unit: '%' }],
      days: [
        { date: '2026-12-05', values: { bodyFat: 19.5, 'Muscle mass': 53.2, 'skeletal muscle': 45.5 } },
        { date: '2026-12-12', values: { bodyfat: 19.4, 'Muscle mass': 53.4, 'Skeletal muscle': 45.6 }, note: 'Fitdays' },
      ],
    }, { env, fetchImpl })
    expect(r).toMatchObject({ saved: true, revision: 8, switched_on: ['bodyFat'] })
    expect(r.created_fields).toEqual([{ name: 'Muscle mass', unit: 'kg' }, { name: 'Skeletal muscle', unit: '%' }])
    expect(r.days.map(d => d.action)).toEqual(['added', 'added'])
    expect(r.days[1].values).toMatchObject({ bodyFat: { value: 19.4, unit: '%' }, ['other:' + custom(s.doc, 'Muscle mass').id]: { name: 'Muscle mass', value: 53.4, unit: 'kg' } })
    expect(s.puts).toHaveLength(1)
    expect(s.puts[0].baseRev).toBe(7)
    const S = s.doc
    expect(S.measurements).toHaveLength(2)
    expect(S.measurementEnabled).toContain('bodyFat')
    expect(measurementValue(S.measurements[1], 'other:' + custom(S, 'Skeletal muscle').id)).toBe(45.6)
    expect(S.measurements[1].note).toBe('Fitdays')
    expect(S.measurements[1].t).toBe(NOW)
  })

  test('a day keeps what it is not given; a given value replaces the day\'s; the same again saves nothing', async () => {
    const { s, env, fetchImpl } = stub({
      unit: 'kg', measurementEnabled: ['waist', 'bodyFat'],
      customMeasurements: [{ id: 'mm', name: 'Muscle mass', unit: 'kg' }],
      measurements: [{ d: '2026-12-05', t: 1, waist: 84, bodyFat: 20, other: [{ id: 'mm', value: 53, unit: 'kg' }] }],
    })
    const r = await logMeasurements.handler({ days: [{ date: '2026-12-05', values: { bodyFat: 19.5 } }] }, { env, fetchImpl })
    expect(r.days[0].action).toBe('updated')
    expect(r.switched_on).toBeUndefined()
    const e = s.doc.measurements[0]
    expect(e).toMatchObject({ waist: 84, bodyFat: 19.5 })
    expect(measurementValue(e, 'other:mm')).toBe(53)
    const again = await logMeasurements.handler({ days: [{ date: '2026-12-05', values: { bodyFat: 19.5 } }] }, { env, fetchImpl })
    expect(again.saved).toBe(false)
    expect(again.problems[0].problem).toMatch(/already logged/)
    expect(s.puts).toHaveLength(1)
  })

  test('lengths in the unit given, stored in cm; a pound field converted', () => {
    const S = { unit: 'lb', customMeasurements: [{ id: 'lm', name: 'Lean mass', unit: 'lb' }], measurements: [] }
    const out = addMeasurements(S, { length_unit: 'in', days: [{ date: '2026-12-10', values: { waist: 33, 'Lean mass': 125 } }] }, NOW)
    expect(out.problems).toBeUndefined()
    expect(S.measurements[0].waist).toBe(83.8)
    expect(measurementValue(S.measurements[0], 'other:lm')).toBeCloseTo(56.699, 2)
  })

  test('refused with nothing saved: an unknown field, a future day, a day twice, an impossible value, half a blood pressure', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', measurements: [], customMeasurements: [] })
    const unknown = await logMeasurements.handler({ days: [{ date: '2026-12-10', values: { 'Visceral fat': 4 } }] }, { env, fetchImpl })
    expect(unknown.problems[0].problem).toMatch(/new_fields/)
    expect((await logMeasurements.handler({ days: [{ date: '2026-12-13', values: { bodyFat: 19 } }] }, { env, fetchImpl })).problems[0].field).toBe('date')
    expect((await logMeasurements.handler({ days: [{ date: '2026-12-10', values: { bodyFat: 19 } }, { date: '2026-12-10', values: { waist: 80 } }] }, { env, fetchImpl })).problems[0].problem).toMatch(/twice/)
    expect((await logMeasurements.handler({ days: [{ date: '2026-12-10', values: { bodyFat: 140 } }] }, { env, fetchImpl })).problems[0].field).toBe('values')
    expect((await logMeasurements.handler({ days: [{ date: '2026-12-10', values: { bpSys: 128 } }] }, { env, fetchImpl })).problems[0].problem).toMatch(/blood pressure/)
    expect((await logMeasurements.handler({ new_fields: [{ name: 'bodyFat', unit: '%' }], days: [{ date: '2026-12-10', values: { bodyFat: 19 } }] }, { env, fetchImpl })).problems[0].field).toBe('new_fields')
    expect(s.puts).toHaveLength(0)
  })

  test('a unitless score through new_fields; an existing field of another unit is not remade', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', measurements: [], customMeasurements: [{ id: 'mm', name: 'Muscle mass', unit: 'kg' }] })
    const clash = await logMeasurements.handler({ new_fields: [{ name: 'muscle mass', unit: '%' }], days: [{ date: '2026-12-10', values: { 'Muscle mass': 53 } }] }, { env, fetchImpl })
    expect(clash.problems[0].problem).toMatch(/already exists in kg/)
    const r = await logMeasurements.handler({ new_fields: [{ name: 'Visceral fat', unit: 'none' }, { name: 'Muscle mass', unit: 'kg' }], days: [{ date: '2026-12-10', values: { 'Visceral fat': 4, 'Muscle mass': 53 } }] }, { env, fetchImpl })
    expect(r.created_fields).toEqual([{ name: 'Visceral fat', unit: 'none' }])
    expect(r.days[0].values['other:' + custom(s.doc, 'Visceral fat').id]).toEqual({ name: 'Visceral fat', value: 4, unit: null })
    expect(s.doc.customMeasurements).toHaveLength(2)
  })

  test('dry run shows the days and saves nothing; only the measurement keys change', async () => {
    const doc = { unit: 'kg', bodyweight: [{ d: '2026-12-10', w: 71, t: 1 }], workouts: [{ id: 'w1', d: '2026-12-09' }], measurements: [], customMeasurements: [] }
    const { s, env, fetchImpl } = stub(doc)
    const dry = await logMeasurements.handler({ dry_run: true, days: [{ date: '2026-12-10', values: { bodyFat: 19 } }] }, { env, fetchImpl })
    expect(dry).toMatchObject({ saved: false, dry_run: true, would_save: { days: [{ date: '2026-12-10', action: 'added' }] } })
    expect(s.puts).toHaveLength(0)
    await logMeasurements.handler({ days: [{ date: '2026-12-10', values: { bodyFat: 19 } }] }, { env, fetchImpl })
    const { measurements, customMeasurements, measurementEnabled, ...rest } = s.puts[0].state
    const { measurements: m0, customMeasurements: c0, ...rest0 } = doc
    expect(rest).toEqual(rest0)
  })

  test('other:<id> reaches a custom field named like a built-in key; the bare name is the built-in', () => {
    const S = { unit: 'kg', measurements: [], customMeasurements: [{ id: 'c1', name: 'bodyFat', enabled: true, unit: '%' }] }
    const out = addMeasurements(S, { days: [{ date: '2026-12-10', values: { 'other:c1': 21.5, bodyFat: 19.4 } }] }, NOW)
    expect(out.problems).toBeUndefined()
    const e = S.measurements.find(m => m.d === '2026-12-10')
    expect(e.bodyFat).toBe(19.4)
    expect(e.other).toEqual([expect.objectContaining({ id: 'c1', value: 21.5 })])
    const bad = addMeasurements(structuredClone(S), { days: [{ date: '2026-12-11', values: { 'other:nope': 1 } }] }, NOW)
    expect(bad.problems[0].problem).toMatch(/no measurement "other:nope".*bodyFat \(other:c1, %\)/)
  })

  test('the answer lists custom fields under other:<id>, so no name hides another reading', async () => {
    const { env, fetchImpl } = stub({ unit: 'kg', measurements: [], customMeasurements: [{ id: 'c2', name: 'other:c1', enabled: true, unit: 'none' }, { id: 'c1', name: 'BodyFat', enabled: true, unit: '%' }] })
    const r = await logMeasurements.handler({ dry_run: true, days: [{ date: '2026-12-10', values: { 'other:c1': 21.5, 'other:c2': 3, bodyFat: 19.4 } }] }, { env, fetchImpl })
    expect(r.would_save.days[0].values).toEqual({
      bodyFat: { value: 19.4, unit: '%' },
      'other:c1': { name: 'BodyFat', value: 21.5, unit: '%' },
      'other:c2': { name: 'other:c1', value: 3, unit: null },
    })
  })

  test('an edit is stamped after the row it replaces, even when that row is ahead of this clock', () => {
    const S = { unit: 'kg', customMeasurements: [], measurements: [{ d: '2026-12-10', t: NOW + 60000, bodyFat: 20 }], measurementEnabled: ['bodyFat'] }
    expect(addMeasurements(S, { days: [{ date: '2026-12-10', values: { bodyFat: 19.5 } }] }, NOW).problems).toBeUndefined()
    expect(S.measurements[0].t).toBe(NOW + 60001)
    const T = { unit: 'kg', customMeasurements: [], measurements: [], measurementEnabled: ['bodyFat'] }
    addMeasurements(T, { days: [{ date: '2026-12-10', values: { bodyFat: 19.5 } }] }, NOW)
    expect(T.measurements[0].t).toBe(NOW)
  })

  test('blood pressure is checked as it will be stored; a field given twice in two spellings is refused', () => {
    const base = () => ({ unit: 'kg', customMeasurements: [], measurements: [] })
    const twice = addMeasurements(base(), { days: [{ date: '2026-12-10', values: { bpSys: 128, bpDia: 82, BPSYS: 70 } }] }, NOW)
    expect(twice.problems.map(x => x.problem).join(' ')).toMatch(/bpSys is given twice/)
    const rounded = addMeasurements(base(), { days: [{ date: '2026-12-10', values: { bpSys: 82.4, bpDia: 82.3 } }] }, NOW)
    expect(rounded.problems[0].problem).toMatch(/order/)
    const S = base()
    expect(addMeasurements(S, { days: [{ date: '2026-12-10', values: { bpSys: 128, bpDia: 82 } }] }, NOW).problems).toBeUndefined()
    expect(S.measurements[0]).toMatchObject({ bpSys: 128, bpDia: 82 })
  })

  test('a value already logged under a field that is off still switches the field on', async () => {
    const doc = { unit: 'kg', measurements: [{ d: '2026-12-10', t: 1, bodyFat: 19 }], customMeasurements: [{ id: 'c1', name: 'Muscle', enabled: false, unit: 'kg' }], measurementEnabled: [] }
    doc.measurements[0].other = [{ id: 'c1', name: 'Muscle', unit: 'kg', value: 53 }]
    const { s, env, fetchImpl } = stub(doc)
    const r = await logMeasurements.handler({ days: [{ date: '2026-12-10', values: { bodyFat: 19, Muscle: 53 } }] }, { env, fetchImpl })
    expect(r).toMatchObject({ saved: true, switched_on: ['bodyFat', 'Muscle'] })
    expect(r.days[0].action).toBe('unchanged')
    expect(s.puts[0].state.measurementEnabled).toContain('bodyFat')
    expect(custom(s.puts[0].state, 'Muscle').enabled).toBe(true)
  })

  test('other:<id> with no such id falls back to a custom field of that name, made in the same call', () => {
    const S = { unit: 'kg', measurements: [], customMeasurements: [] }
    const out = addMeasurements(S, { new_fields: [{ name: 'other:Score', unit: 'none' }], days: [{ date: '2026-12-10', values: { 'other:Score': 4 } }] }, NOW)
    expect(out.problems).toBeUndefined()
    expect(measurementValue(S.measurements[0], 'other:' + custom(S, 'other:Score').id)).toBe(4)
  })

  test('the answer lists the unit each field is read in; a pound field is read in pounds', async () => {
    const { env, fetchImpl } = stub({ unit: 'kg', measurements: [], customMeasurements: [{ id: 'lm', name: 'Lean mass', enabled: true, unit: 'lb' }], measurementEnabled: ['waist'] })
    const r = await logMeasurements.handler({ dry_run: true, days: [{ date: '2026-12-10', values: { 'other:lm': 125 } }] }, { env, fetchImpl })
    expect(r.would_save.input_units).toMatchObject({ waist: 'cm', 'other:lm': { name: 'Lean mass', unit: 'lb' } })
    expect(r.would_save.days[0].values['other:lm']).toEqual({ name: 'Lean mass', value: 125, unit: 'lb' })
  })

  test('an older custom field with no unit is checked in the unit its values are read in', () => {
    const S = { unit: 'kg', measureUnit: 'in', measurements: [], customMeasurements: [{ id: 'cp', name: 'Caliper', enabled: true }] }
    const clash = addMeasurements(structuredClone(S), { new_fields: [{ name: 'Caliper', unit: 'cm' }], days: [{ date: '2026-12-10', values: { Caliper: 10 } }] }, NOW)
    expect(clash.problems[0]).toMatchObject({ field: 'new_fields' })
    expect(clash.problems[0].problem).toMatch(/already exists in in, not cm/)
    const out = addMeasurements(S, { new_fields: [{ name: 'Caliper', unit: 'in' }], days: [{ date: '2026-12-10', values: { Caliper: 10 } }] }, NOW)
    expect(out.problems).toBeUndefined()
    expect(measurementValue(S.measurements[0], 'other:cp')).toBe(25.4)
  })

  test('expected_revision: saved over the revision the dry run read, refused once the profile moved', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', measurements: [], customMeasurements: [] })
    const call = { days: [{ date: '2026-12-10', values: { bodyFat: 19 } }] }
    const dry = await logMeasurements.handler({ ...call, dry_run: true }, { env, fetchImpl })
    expect(dry.revision).toBe(7)
    s.rev = 8
    const stale = await logMeasurements.handler({ ...call, expected_revision: dry.revision, expected_write_id: dry.write_id }, { env, fetchImpl })
    expect(stale).toMatchObject({ saved: false, conflict: true, revision: 8 })
    expect(s.puts).toHaveLength(0)
    const again = await logMeasurements.handler({ ...call, dry_run: true }, { env, fetchImpl })
    const ok = await logMeasurements.handler({ ...call, expected_revision: again.revision, expected_write_id: again.write_id }, { env, fetchImpl })
    expect(ok).toMatchObject({ saved: true, revision: 9 })
  })

  test('expected_revision and expected_write_id only together', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', measurements: [], customMeasurements: [], _wid: 'w-seen' })
    const call = { days: [{ date: '2026-12-10', values: { bodyFat: 19 } }] }
    for (const half of [{ expected_revision: 7 }, { expected_write_id: 'w-seen' }]) {
      const r = await logMeasurements.handler({ ...call, ...half }, { env, fetchImpl })
      expect(r.saved).toBe(false)
      expect(r.problems[0]).toMatch(/go together/)
    }
    expect(s.puts).toHaveLength(0)
  })

  test('expected_write_id: a revision number that came back with other data is refused', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', measurements: [], customMeasurements: [], _wid: 'w-seen' })
    const call = { days: [{ date: '2026-12-10', values: { bodyFat: 19 } }] }
    const dry = await logMeasurements.handler({ ...call, dry_run: true }, { env, fetchImpl })
    expect(dry).toMatchObject({ revision: 7, write_id: 'w-seen' })
    s.doc._wid = 'w-restored'
    const other = await logMeasurements.handler({ ...call, expected_revision: 7, expected_write_id: dry.write_id }, { env, fetchImpl })
    expect(other).toMatchObject({ saved: false, conflict: true, revision: 7 })
    expect(s.puts).toHaveLength(0)
    s.doc._wid = 'w-seen'
    const ok = await logMeasurements.handler({ ...call, expected_revision: 7, expected_write_id: 'w-seen' }, { env, fetchImpl })
    expect(ok).toMatchObject({ saved: true })
    expect(s.puts[0]).toMatchObject({ baseRev: 7, baseWid: 'w-seen' })
  })

  test('expected_write_id on a profile stored before write ids: bound to the data the dry run read', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', measurements: [], customMeasurements: [] })
    const call = { days: [{ date: '2026-12-10', values: { bodyFat: 19 } }] }
    const dry = await logMeasurements.handler({ ...call, dry_run: true }, { env, fetchImpl })
    expect(dry.write_id).toMatch(/^h:[A-Za-z0-9_-]{43}$/)
    expect(dry.write_id.length).toBeLessThanOrEqual(64)
    const seen = structuredClone(s.doc)
    s.doc.measurements = [{ d: '2026-12-01', t: 1, waist: 80 }]   // a backup restored at the same revision
    const other = await logMeasurements.handler({ ...call, expected_revision: 7, expected_write_id: dry.write_id }, { env, fetchImpl })
    expect(other).toMatchObject({ saved: false, conflict: true, revision: 7 })
    expect(s.puts).toHaveLength(0)
    s.doc = seen
    const ok = await logMeasurements.handler({ ...call, expected_revision: 7, expected_write_id: dry.write_id }, { env, fetchImpl })
    expect(ok).toMatchObject({ saved: true })
    expect(s.puts[0].baseRev).toBe(7)
    expect('baseWid' in s.puts[0]).toBe(false)
  })

  test('offered to a token with Measurements at Change directly, not at See', () => {
    expect(toolAllowed('log_measurements', { measurements: 'apply' })).toBe(true)
    expect(toolAllowed('log_measurements', { measurements: 'view' })).toBe(false)
    expect(toolAllowed('log_measurements', { bodyweight: 'apply' })).toBe(false)
  })
})
