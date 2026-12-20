// log_measurement and get_measurements (measurement-tools.js): a body measurement check-in the user
// describes, converted and stored the way the app's logging form stores it (one check-in a day, a
// second call for the day changing only the fields given), saved through the api over the revision
// read, and read back in the profile's display units. Listed only for a token that may do it.
import { describe, test, expect, beforeEach } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { buildServer, toolAllowed, TOOL_NEEDS, ALL_TOOLS, INSTRUCTIONS } from '../src/server.js'
import { logMeasurementTool, getMeasurementsTool } from '../src/measurement-tools.js'
import { withTool } from '../src/api-client.js'
import { _resetWriteWindow } from '../src/write-tools.js'
import { _seedStateForTests, withProfile } from '../src/state.js'
import { MEASUREMENT_KEYS } from '../../frontend/src/lib/measurements.js'
import { scopedState, mergeScoped } from '../../api/tokens.js'

const ENV = { OPENGYM_URL: 'https://example.invalid', OPENGYM_TOKEN: 'ogt_' + 'a'.repeat(43) }
// 2026-12-06 22:10 UTC: Monday 07:10 in Tokyo.
const NOW = new Date('2026-12-06T22:10:00Z')
const DOC = (over = {}) => ({
  _rev: 7, unit: 'kg', _wid: 'w-abc',
  customMeasurements: [
    { id: 'muscle', name: 'Muscle mass', enabled: true, unit: 'kg' },
    { id: 'score', name: 'Sleep score', enabled: true, unit: 'none' },
    { id: 'knee', name: 'Knee' },
  ],
  measurementEnabled: ['waist', 'chest', 'neck'],
  measurements: [
    { d: '2026-11-01', t: 100, waist: 82, chest: 101, note: 'morning', other: [{ id: 'muscle', name: 'Muscle mass', value: 40, unit: 'kg' }] },
    { d: '2026-11-20', t: 200, waist: 81 },
  ],
  workouts: [],
  ...over,
})

// A fake api: GET /api/token/me and /api/token/data answer from `doc`; each PUT is recorded and
// answered in turn by `script` (a 409 with a newer document, say), else accepted.
function fakeApi(doc = DOC(), script = []) {
  const puts = []
  const writes = []
  const s = { doc, rev: doc._rev }
  const fetchImpl = async (url, opts) => {
    if (url.endsWith('/api/token/me')) return new Response(JSON.stringify({ user: { id: 'test-uid', name: 'Ana' } }))
    if (opts.method === 'GET') return new Response(JSON.stringify({ state: s.doc, rev: s.rev, wid: s.doc._wid }))
    writes.push({ method: opts.method, tool: opts.headers['x-opengym-tool'] })
    const body = JSON.parse(opts.body)
    puts.push(body)
    const next = script[puts.length - 1]
    if (next) return next(s)
    if (body.baseRev !== s.rev) return new Response(JSON.stringify({ error: 'conflict', rev: s.rev, state: s.doc }), { status: 409 })
    s.doc = body.state
    s.rev++
    return new Response(JSON.stringify({ ok: true, rev: s.rev }))
  }
  return { fetchImpl, puts, writes, s }
}
const run = (api, p, now = NOW) => logMeasurementTool.handler(p, { env: ENV, fetchImpl: api.fetchImpl, now })

beforeEach(() => { _resetWriteWindow(); _seedStateForTests(DOC()) })

describe('which tools a token gets', () => {
  test('log_measurement needs measurements at apply, get_measurements at view; nothing else lists them', () => {
    expect(TOOL_NEEDS.log_measurement).toEqual(['measurements', 'apply'])
    expect(TOOL_NEEDS.get_measurements).toEqual(['measurements', 'view'])
    expect(toolAllowed('log_measurement', { measurements: 'apply' })).toBe(true)
    expect(toolAllowed('log_measurement', { measurements: 'view' })).toBe(false)
    expect(toolAllowed('log_measurement', { workouts: 'apply', plans: 'apply', bodyweight: 'apply', settings: 'apply' })).toBe(false)
    expect(toolAllowed('get_measurements', { measurements: 'view' })).toBe(true)
    expect(toolAllowed('get_measurements', { bodyweight: 'apply' })).toBe(false)
    expect(ALL_TOOLS.map(t => t.name)).toEqual(expect.arrayContaining(['log_measurement', 'get_measurements']))
    expect(INSTRUCTIONS).toMatch(/log_measurement/)
  })

  test('listed by scope; log_measurement is a write that says it, idempotent, not destructive', async () => {
    _seedStateForTests(DOC())
    const connect = async scopes => {
      const server = buildServer({ scopes })
      const client = new Client({ name: 't', version: '1' })
      const [ct, st] = InMemoryTransport.createLinkedPair()
      await Promise.all([server.connect(st), client.connect(ct)])
      return client
    }
    const view = (await (await connect({ measurements: 'view' })).listTools()).tools
    expect(view.map(t => t.name).sort()).toEqual(['get_access', 'get_measurements'])
    expect(view.find(t => t.name === 'get_measurements').annotations).toMatchObject({ readOnlyHint: true })
    const apply = (await (await connect({ measurements: 'apply' })).listTools()).tools
    expect(apply.map(t => t.name).sort()).toEqual(['get_access', 'get_measurements', 'log_measurement'])
    expect(apply.find(t => t.name === 'log_measurement').annotations).toMatchObject({ readOnlyHint: false, idempotentHint: true, destructiveHint: false, openWorldHint: false })
    const other = (await (await connect({ bodyweight: 'apply', workouts: 'apply' })).listTools()).tools.map(t => t.name)
    expect(other).not.toContain('log_measurement')
    expect(other).not.toContain('get_measurements')
  })
})

describe('log_measurement', () => {
  test('a new day: converted from what was said, stored as the form stores it, read back in the display units, labelled', async () => {
    const api = fakeApi()
    const r = await withTool('log_measurement', () => run(api, { date: '2026-12-01', values: [{ field: 'waist', value: 32, unit: 'in' }, { field: 'Muscle mass', value: 88.5, unit: 'lb' }, { field: 'chest', value: 100.04 }], note: 'after the holidays' }))
    expect(r).toMatchObject({ saved: true, merged: false, revision: 8 })
    expect(api.puts).toHaveLength(1)
    expect(api.puts[0]).toMatchObject({ baseRev: 7, baseWid: 'w-abc' })
    expect(api.writes).toEqual([{ method: 'PUT', tool: 'log_measurement' }])
    const entry = api.puts[0].state.measurements.find(e => e.d === '2026-12-01')
    expect(entry).toMatchObject({ waist: 81.3, chest: 100, note: 'after the holidays' })
    expect(MEASUREMENT_KEYS.every(k => k in entry)).toBe(true)
    // Every custom reading carries its unit; a legacy field has none to carry, as in the app.
    expect(entry.other).toEqual([
      { id: 'muscle', name: 'Muscle mass', value: 40.143, unit: 'kg' },
      { id: 'score', name: 'Sleep score', value: null, unit: 'none' },
      { id: 'knee', name: 'Knee', value: null },
    ])
    expect(api.puts[0].state.measurements.map(e => e.d)).toEqual(['2026-11-01', '2026-11-20', '2026-12-01'])
    // The rest of the document is what the server sent.
    const { measurements, ...rest } = api.puts[0].state
    const { measurements: m0, ...rest0 } = DOC()
    expect(rest).toEqual(rest0)
    expect(measurements.slice(0, 2)).toEqual(m0)
    expect(r.check_in).toEqual({
      date: '2026-12-01',
      readings: [
        { field: 'chest', label: 'Chest', value: 100, unit: 'cm' },
        { field: 'waist', label: 'Waist', value: 81.3, unit: 'cm' },
        { field: 'other:muscle', label: 'Muscle mass', value: 40.1, unit: 'kg' },
      ],
      note: 'after the holidays',
    })
    expect(r.given).toEqual([
      { field: 'waist', label: 'Waist', value: 32, unit: 'in' },
      { field: 'other:muscle', label: 'Muscle mass', value: 88.5, unit: 'lb' },
      { field: 'chest', label: 'Chest', value: 100.04, unit: 'cm' },
    ])
  })

  test('the same day again: merged, only the given fields change, the answer says so, never a second check-in', async () => {
    const api = fakeApi()
    const r = await run(api, { date: '2026-11-01', values: [{ field: 'waist', value: 80.5 }] })
    expect(r).toMatchObject({ saved: true, merged: true, updated: ['Waist'], kept: ['Chest', 'Muscle mass'] })
    expect(r.message).toMatch(/only the fields given/)
    const day = api.puts[0].state.measurements.filter(e => e.d === '2026-11-01')
    expect(day).toHaveLength(1)
    expect(day[0]).toMatchObject({ waist: 80.5, chest: 101, note: 'morning' })
    expect(day[0].t).toBe(NOW.getTime())
    // Said once more: already stored exactly so, nothing is written.
    const again = await run(api, { date: '2026-11-01', values: [{ field: 'waist', value: 80.5 }] })
    expect(again).toMatchObject({ saved: false, unchanged: true })
    expect(api.puts).toHaveLength(1)
  })

  test('fields by key, by custom id, or by label in any case; a disabled field is saved and the answer says it is off in the form', async () => {
    const api = fakeApi()
    const r = await run(api, { date: '2026-12-02', values: [{ field: 'HIPS', value: 95 }, { field: 'score', value: 82, unit: 'none' }, { field: 'left upper arm', value: 35 }, { field: 'other:knee', value: 38 }] })
    expect(r.saved).toBe(true)
    const e = api.puts[0].state.measurements.find(x => x.d === '2026-12-02')
    expect(e).toMatchObject({ hips: 95, upperArmLeft: 35 })
    expect(e.other.find(o => o.id === 'score')).toEqual({ id: 'score', name: 'Sleep score', value: 82, unit: 'none' })
    expect(e.other.find(o => o.id === 'knee')).toEqual({ id: 'knee', name: 'Knee', value: 38 })
    expect(r.not_in_form).toEqual(['Hips', 'Left upper arm'])
    expect(r.hint).toMatch(/Choose measurements/)
  })

  test('refused, nothing sent: an unknown field (listing the ones there are), a unit of another type, out of range, not finite, duplicates', async () => {
    const api = fakeApi()
    const unknown = await run(api, { date: '2026-12-01', values: [{ field: 'biceps peak', value: 40 }] })
    expect(unknown.saved).toBe(false)
    expect(unknown.problems[0]).toMatchObject({ field: 'biceps peak' })
    expect(unknown.problems[0].problem).toMatch(/no measurement/)
    expect(unknown.problems[0].fields.map(f => f.field)).toEqual(expect.arrayContaining(['waist', 'bodyFat', 'bpSys', 'other:muscle', 'other:score', 'other:knee']))
    expect(unknown.problems[0].fields.find(f => f.field === 'other:muscle')).toMatchObject({ label: 'Muscle mass', units: ['kg', 'lb'] })
    const wrongUnit = await run(api, { date: '2026-12-01', values: [{ field: 'waist', value: 80, unit: 'kg' }, { field: 'Muscle mass', value: 40, unit: 'cm' }] })
    expect(wrongUnit.problems.map(p => p.field)).toEqual(['waist', 'Muscle mass'])
    expect(wrongUnit.problems[0].problem).toMatch(/cm or in/)
    expect(wrongUnit.problems[1].problem).toMatch(/kg or lb/)
    const range = await run(api, { date: '2026-12-01', values: [{ field: 'bodyFat', value: 140 }, { field: 'waist', value: 0 }, { field: 'waist circumference', value: 1 }] })
    expect(range.problems.map(p => p.field)).toEqual(['bodyFat', 'waist', 'waist circumference'])
    for (const v of [NaN, Infinity]) {
      const nf = await run(api, { date: '2026-12-01', values: [{ field: 'waist', value: v }] })
      expect(nf.problems[0].problem).toMatch(/finite/)
    }
    const dup = await run(api, { date: '2026-12-01', values: [{ field: 'waist', value: 80 }, { field: 'Waist', value: 81 }] })
    expect(dup.problems[0].problem).toMatch(/twice/)
    const bp = await run(api, { date: '2026-12-01', values: [{ field: 'bpSys', value: 120 }] })
    expect(bp.problems[0].problem).toMatch(/both numbers/)
    const nothing = await run(api, { date: '2026-12-01', values: [] })
    expect(nothing.saved).toBe(false)
    const future = await run(api, { date: '2026-12-25', values: [{ field: 'waist', value: 80 }] })
    expect(future.problems[0]).toMatchObject({ field: 'date', problem: 'is in the future' })
    expect(api.puts).toHaveLength(0)
  })

  test('a label two fields share is not guessed at', async () => {
    const api = fakeApi(DOC({ customMeasurements: [{ id: 'a', name: 'Calf' }, { id: 'b', name: 'calf' }] }))
    const r = await run(api, { date: '2026-12-01', values: [{ field: 'Calf', value: 38 }] })
    expect(r.problems[0].problem).toMatch(/more than one/)
    expect(r.problems[0].candidates.map(c => c.field)).toEqual(['other:a', 'other:b'])
    expect(api.puts).toHaveLength(0)
  })

  test('the date: today where the person is when the profile says its zone, else the server\'s', async () => {
    const tokyo = fakeApi(DOC({ reminder: { on: true, tz: 'Asia/Tokyo' } }))
    const r = await run(tokyo, { values: [{ field: 'waist', value: 80 }] })
    expect(r).toMatchObject({ saved: true, time_zone: 'Asia/Tokyo', check_in: { date: '2026-12-07' } })
    const plain = fakeApi()
    const local = new Date(2026, 11, 6, 12, 0)
    const q = await run(plain, { values: [{ field: 'waist', value: 80 }] }, local)
    expect(q).toMatchObject({ saved: true, time_zone: null, check_in: { date: '2026-12-06' } })
  })

  test('dry_run saves nothing and shows the check-in it would store', async () => {
    const api = fakeApi()
    const r = await run(api, { date: '2026-11-01', values: [{ field: 'neck', value: 38 }], dry_run: true })
    expect(r).toMatchObject({ saved: false, dry_run: true, revision: 7, would_save: { merged: true, updated: ['Neck'] } })
    expect(r.would_save.check_in.readings.map(x => x.field)).toEqual(['neck', 'chest', 'waist', 'other:muscle'])
    expect(api.puts).toHaveLength(0)
  })

  test('another device wrote in between: built again on its document, the units read as on the first attempt', async () => {
    // The newer document switched the length unit to inches and added a check-in for the day.
    const newer = DOC({ _rev: 8, measureUnit: 'in', measurements: [...DOC().measurements, { d: '2026-12-01', t: 300, hips: 95 }] })
    const api = fakeApi(DOC(), [s => { s.doc = newer; s.rev = 8; return new Response(JSON.stringify({ error: 'conflict', rev: 8, state: newer }), { status: 409 }) }])
    const r = await run(api, { date: '2026-12-01', values: [{ field: 'waist', value: 80 }] })
    expect(api.puts).toHaveLength(2)
    expect(api.puts[1].baseRev).toBe(8)
    const day = api.puts[1].state.measurements.filter(e => e.d === '2026-12-01')
    expect(day).toHaveLength(1)
    // 80 was said on a cm profile: still 80 cm, merged with the hips the other device logged.
    expect(day[0]).toMatchObject({ waist: 80, hips: 95 })
    expect(r).toMatchObject({ saved: true, merged: true, revision: 9 })
    // The read-back is in the profile's unit now.
    expect(r.check_in.readings.find(x => x.field === 'waist')).toMatchObject({ value: 31.5, unit: 'in' })
  })

  test('a 400 bad-data from the server is an error that names the key, nothing saved', async () => {
    const api = fakeApi(DOC(), [() => new Response(JSON.stringify({ error: 'bad-data', key: 'measurements', reason: 'measurements[2].waist must be null or a number from 0 to 1000000' }), { status: 400 })])
    await expect(run(api, { date: '2026-12-01', values: [{ field: 'waist', value: 80 }] })).rejects.toMatchObject({ code: 'EDATA', message: expect.stringMatching(/measurements.*Nothing was saved/) })
  })

  test('without OPENGYM_URL and OPENGYM_TOKEN nothing is written, and it says how to pair', async () => {
    _seedStateForTests(DOC())
    await expect(logMeasurementTool.handler({ date: '2026-12-01', values: [{ field: 'waist', value: 80 }] }, { env: {} })).rejects.toMatchObject({ code: 'ENOCONFIG' })
  })
})

describe('get_measurements', () => {
  test('the check-ins newest first in the display units, the fields there are with their units', () => {
    _seedStateForTests(DOC({ unit: 'lb' }))
    const r = getMeasurementsTool.handler({})
    expect(r.length_unit).toBe('in')
    expect(r.count).toBe(2)
    expect(r.check_ins.map(c => c.date)).toEqual(['2026-11-20', '2026-11-01'])
    expect(r.check_ins[1]).toEqual({
      date: '2026-11-01',
      readings: [
        { field: 'chest', label: 'Chest', value: 39.8, unit: 'in' },
        { field: 'waist', label: 'Waist', value: 32.3, unit: 'in' },
        { field: 'other:muscle', label: 'Muscle mass', value: 40, unit: 'kg' },
      ],
      note: 'morning',
    })
    expect(r.fields.find(f => f.field === 'waist')).toMatchObject({ label: 'Waist', units: ['cm', 'in'], unit: 'in', in_form: true })
    expect(r.fields.find(f => f.field === 'hips')).toMatchObject({ in_form: false })
    expect(r.fields.find(f => f.field === 'other:score')).toMatchObject({ label: 'Sleep score', units: ['none'], unit: 'none', custom: true })
  })

  test('from, to, one field, and a limit', () => {
    _seedStateForTests(DOC())
    expect(getMeasurementsTool.handler({ from: '2026-11-10' }).check_ins.map(c => c.date)).toEqual(['2026-11-20'])
    expect(getMeasurementsTool.handler({ to: '2026-11-10' }).check_ins.map(c => c.date)).toEqual(['2026-11-01'])
    expect(getMeasurementsTool.handler({ limit: 1 }).check_ins.map(c => c.date)).toEqual(['2026-11-20'])
    const chest = getMeasurementsTool.handler({ field: 'Chest' })
    expect(chest.check_ins).toEqual([{ date: '2026-11-01', readings: [{ field: 'chest', label: 'Chest', value: 101, unit: 'cm' }], note: 'morning' }])
    expect(getMeasurementsTool.handler({ field: 'nope' }).error).toMatch(/no measurement/)
  })

  test('no synced state: says so', () => {
    _seedStateForTests(null)
    expect(getMeasurementsTool.handler({}).error).toMatch(/no synced state/)
  })
})

// The document as the api hands it to a token (api/tokens.js scopedState), not the whole profile:
// a setting the tools need and the token may not read is missing here as it is on a real server.
describe('through a token that holds only measurements', () => {
  const full = over => DOC({ theme: 'dark', restSec: 120, ...over })
  // fakeApi answering as the token routes do: reads filtered, writes merged into the whole document.
  function scopedApi(doc, scopes) {
    const s = { doc, rev: doc._rev }
    const fetchImpl = async (url, opts) => {
      if (url.endsWith('/api/token/me')) return new Response(JSON.stringify({ user: { id: 'test-uid', name: 'Ana' }, token: { scopes } }))
      if (opts.method === 'GET') return new Response(JSON.stringify({ state: scopedState(s.doc, scopes), rev: s.rev, wid: s.doc._wid }))
      s.doc = mergeScoped(s.doc, JSON.parse(opts.body).state, scopes).next
      s.rev++
      return new Response(JSON.stringify({ ok: true, rev: s.rev }))
    }
    return { fetchImpl, s }
  }
  const CASES = [
    ['kg, lengths in inches', { unit: 'kg', measureUnit: 'in' }, 'in'],
    ['lb, lengths in centimetres', { unit: 'lb', measureUnit: 'cm' }, 'cm'],
    ['kg, no length unit chosen', { unit: 'kg', measureUnit: null }, 'cm'],
    ['lb, no length unit chosen', { unit: 'lb', measureUnit: null }, 'in'],
    ['kg, a profile older than the setting', { unit: 'kg' }, 'cm'],
  ]

  test.each(CASES)('log_measurement without a unit: %s', async (_name, over, unit) => {
    const api = scopedApi(full(over), { measurements: 'apply' })
    const r = await run(api, { date: '2026-12-01', values: [{ field: 'waist', value: 32 }] })
    expect(r).toMatchObject({ saved: true, length_unit: unit, given: [{ field: 'waist', value: 32, unit }], check_in: { readings: [{ field: 'waist', value: 32, unit }] } })
    expect(api.s.doc.measurements.find(e => e.d === '2026-12-01').waist).toBe(unit === 'in' ? 81.3 : 32)
    // The rest of the profile is as it was, the length unit included.
    expect(api.s.doc).toMatchObject({ theme: 'dark', restSec: 120, ...over })
  })

  test.each(CASES)('get_measurements: %s', (_name, over, unit) => {
    const state = scopedState(full(over), { measurements: 'view' })
    expect(state).not.toHaveProperty('theme')
    const r = withProfile({ state, user: { id: 'test-uid', name: 'Ana' } }, () => getMeasurementsTool.handler({ field: 'waist', limit: 1 }))
    expect(r.length_unit).toBe(unit)
    expect(r.check_ins).toEqual([{ date: '2026-11-20', readings: [{ field: 'waist', label: 'Waist', value: unit === 'in' ? 31.9 : 81, unit }] }])
    expect(r.fields.find(f => f.field === 'waist').unit).toBe(unit)
    // A field of the user's own with no unit follows the same choice.
    expect(r.fields.find(f => f.field === 'other:knee').unit).toBe(unit)
  })
})
