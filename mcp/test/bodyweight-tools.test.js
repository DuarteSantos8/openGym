import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest'
import { logBodyweight, addBodyweight } from '../src/bodyweight-tools.js'
import { _resetWriteWindow } from '../src/write-tools.js'
import { toolAllowed } from '../src/server.js'

const NOW = new Date('2026-12-08T07:30:00').getTime()

function stub(doc) {
  const s = { doc: structuredClone(doc), rev: 4, puts: [] }
  const json = (status, body) => ({ ok: status < 300, status, json: async () => body })
  const fetchImpl = async (url, opts = {}) => {
    const path = new URL(url).pathname
    if (path === '/api/me') return json(200, { user: { id: 'u1' } })
    if (opts.method === 'PUT') { const b = JSON.parse(opts.body); s.puts.push(b); s.doc = b.state; s.rev++; return json(200, { ok: true, rev: s.rev }) }
    return json(200, { state: s.doc, rev: s.rev })
  }
  return { s, env: { OPENGYM_URL: 'http://127.0.0.1:3000', OPENGYM_TOKEN: 'tok.secret' }, fetchImpl }
}

describe('log_bodyweight (#1736)', () => {
  beforeEach(() => { _resetWriteWindow(); vi.useFakeTimers({ now: NOW, toFake: ['Date'] }) })
  afterEach(() => vi.useRealTimers())

  test('a weigh-in today at the time it was said, beside the day\'s others, over the read revision', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', bodyweight: [{ d: '2026-12-07', w: 78.2, t: NOW - 86400000 }] })
    const r = await logBodyweight.handler({ weight: 78.4, time: '07:10' }, { env, fetchImpl })
    expect(r).toMatchObject({ saved: true, weigh_in: { date: '2026-12-08', time: '07:10', weight: 78.4, unit: 'kg' }, revision: 5 })
    expect(s.puts[0].baseRev).toBe(4)
    const again = await logBodyweight.handler({ weight: 79.1, time: '21:00' }, { env, fetchImpl })
    expect(again.day).toMatchObject({ weight: 78.4, daily_value: 'first', readings: [{ time: '07:10', weight: 78.4 }, { time: '21:00', weight: 79.1 }] })
    expect(s.doc.bodyweight.find(b => b.d === '2026-12-08').ins).toHaveLength(2)
  })

  test('the same time again corrects that weigh-in; no time today is now', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', bodyweight: [] })
    await logBodyweight.handler({ weight: 78.4, time: '07:10' }, { env, fetchImpl })
    const fix = await logBodyweight.handler({ weight: 78.0, time: '07:10' }, { env, fetchImpl })
    expect(fix.weigh_in.corrected).toBe(true)
    expect(s.doc.bodyweight[0].ins).toHaveLength(1)
    expect(s.doc.bodyweight[0].w).toBe(78)
    const now = await logBodyweight.handler({ weight: 78.2 }, { env, fetchImpl })
    expect(now.weigh_in.time).toBe('07:30')
  })

  test('in the profile\'s unit, and an earlier day at its first weigh-in\'s time', () => {
    const S = { unit: 'kg', bodyweight: [{ d: '2026-12-01', w: 80, t: 1, ins: [{ id: 'a', at: '06:45', w: 80, t: 1 }] }] }
    const out = addBodyweight(S, { weight: 176, unit: 'lb', date: '2026-12-01' }, NOW)
    expect(out.reading).toMatchObject({ at: '06:45', w: 79.8 })
    expect(out.corrected).toBe(true)
  })

  test('far off the last weigh-in asks first; a future date, a weight past any person are refused', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', bodyweight: [{ d: '2026-12-07', w: 78, t: 1 }] })
    const far = await logBodyweight.handler({ weight: 7.8 }, { env, fetchImpl })
    expect(far.saved).toBe(false)
    expect(far.problems[0].problem).toMatch(/confirmed: true/)
    expect((await logBodyweight.handler({ weight: 92, confirmed: true }, { env, fetchImpl })).saved).toBe(true)
    expect((await logBodyweight.handler({ weight: 78, date: '2026-12-09' }, { env, fetchImpl })).problems[0].field).toBe('date')
    expect((await logBodyweight.handler({ weight: 900, confirmed: true }, { env, fetchImpl })).problems[0].field).toBe('weight')
    expect(s.puts).toHaveLength(1)
  })

  test('a dry run saves nothing', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'lb', bodyweight: [] })
    const r = await logBodyweight.handler({ weight: 172.4, dry_run: true }, { env, fetchImpl })
    expect(r).toMatchObject({ saved: false, dry_run: true, would_save: { weigh_in: { weight: 172.4, unit: 'lb' } } })
    expect(s.puts).toHaveLength(0)
  })

  test('returns reading_id and keeps the same id when correcting at the same time', async () => {
    const { s, env, fetchImpl } = stub({ unit: 'kg', bodyweight: [] })
    const a = await logBodyweight.handler({ weight: 77.9, date: '2026-12-08', time: '08:00' }, { env, fetchImpl })
    const stored = () => s.doc.bodyweight.find(b => b.d === '2026-12-08').ins
    expect(a.weigh_in.reading_id).toBe(stored()[0].id)
    const b = await logBodyweight.handler({ weight: 77.7, date: '2026-12-08', time: '08:00' }, { env, fetchImpl })
    expect(b.weigh_in.corrected).toBe(true)
    expect(b.weigh_in.reading_id).toBe(a.weigh_in.reading_id)
    expect(b.weigh_in.reading_id).toBe(stored()[0].id)
    expect(stored()).toHaveLength(1)
  })

  test('a same-time correction survives a tombstone stamped ahead of this clock', () => {
    const S = {
      unit: 'kg',
      bodyweight: [{
        d: '2026-12-08', w: 78, t: 1000,
        ins: [{ id: 'abc123', at: '08:00', w: 78, t: 1000 }],
        gone: { abc123: NOW + 60_000 },
      }],
    }
    const out = addBodyweight(S, { weight: 77.5, date: '2026-12-08', time: '08:00' }, NOW)
    expect(out.problems).toBeUndefined()
    expect(out.reading.id).toBe('abc123')
    expect(S.bodyweight[0].ins).toEqual([expect.objectContaining({ id: 'abc123', w: 77.5 })])
    const firstT = S.bodyweight[0].ins[0].t
    const again = addBodyweight(S, { weight: 77.2, date: '2026-12-08', time: '08:00' }, NOW)
    expect(again.problems).toBeUndefined()
    expect(S.bodyweight[0].ins[0].t).toBeGreaterThan(firstT)
    expect(S.bodyweight[0].ins[0].w).toBe(77.2)
  })

  test('a same-time correction survives a tombstone stamped at this clock', () => {
    const S = {
      unit: 'kg',
      bodyweight: [{
        d: '2026-12-08', w: 78, t: 1000,
        ins: [{ id: 'abc123', at: '08:00', w: 78, t: 1000 }],
        gone: { abc123: NOW },
      }],
    }
    const out = addBodyweight(S, { weight: 77.5, date: '2026-12-08', time: '08:00' }, NOW)
    expect(out.problems).toBeUndefined()
    expect(out.reading.id).toBe('abc123')
    expect(S.bodyweight[0].ins[0]).toMatchObject({ id: 'abc123', w: 77.5 })
    expect(S.bodyweight[0].ins[0].t).toBeGreaterThan(NOW)
  })

  test('only a token with Body weight at Change directly gets it', () => {
    expect(toolAllowed('log_bodyweight', { bodyweight: 'apply' })).toBe(true)
    expect(toolAllowed('log_bodyweight', { bodyweight: 'view', workouts: 'apply', plans: 'apply' })).toBe(false)
  })
})
