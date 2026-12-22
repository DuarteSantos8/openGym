import { describe, expect, test } from 'vitest'
import { stageWorkouts, logWorkouts, logWorkout, WRITE_LIMIT, _resetWriteWindow } from '../src/write-tools.js'
import { ALL_TOOLS, buildServer, toolAllowed } from '../src/server.js'

const NOW = Date.parse('2026-11-15T12:00:00')
const fresh = () => ({ unit: 'kg', workouts: [], customEx: [], routines: [] })

describe('log_workouts batch staging, supersets, and per_side', () => {
  test('logs cardio, supersets, and per_side exercises in one batch', () => {
    const S = fresh()
    const out = stageWorkouts(S, [
      { date: '2026-11-12', start: '16:00', duration_min: 61, exercises: [{ exercise: '2258', sets: [{ minutes: 61, speed: 4.57, incline: 10 }] }] },
      { date: '2026-11-14', exercises: [{ exercise: '0685', sets: [{ minutes: 30, distance: 5.06 }] }] },
      {
        date: '2026-11-14',
        name: 'Small',
        exercises: [
          { exercise: '0652', group: 'a', sets: [{ reps: 6 }, { reps: 6 }] },
          { exercise: '0201', group: 'a', sets: [{ reps: 12, weight: 25 }, { reps: 12, weight: 25 }] },
          { exercise: '0334', per_side: true, sets: [{ reps: 12, weight: 7.5 }] },
        ],
      },
    ], { now: NOW })
    expect(out.logged).toBe(true)
    expect(out.count).toBe(3)
    const walk = S.workouts.find(w => w.d === '2026-11-12').entries[0]
    expect(walk.target.mode).toBe('cardio')
    expect(walk.sets[0]).toMatchObject({ min: 61, speed: 4.57, incline: 10 })
    const run = S.workouts.find(w => w.d === '2026-11-14' && w.entries[0].id === '0685').entries[0]
    expect(run.sets[0].min).toBe(30)
    expect(run.sets[0].speed).toBeCloseTo(10.12, 2)
    const small = S.workouts.find(w => w.name === 'Small')
    expect(small.entries[0].sg).toBe('a')
    expect(small.entries[1].sg).toBe('a')
    expect(small.entries[2].target.side).toBe(true)
  })

  test('skips workouts already in history and reports duplicate when all are present', () => {
    const S = fresh()
    const one = { date: '2026-11-01', start: '18:00', name: 'Pull', exercises: [{ exercise: '0032', sets: [{ reps: 5, weight: 100 }] }] }
    const two = { date: '2026-11-02', start: '18:00', name: 'Pull', exercises: [{ exercise: '0032', sets: [{ reps: 3, weight: 90 }] }] }
    const first = stageWorkouts(S, [one, two], { now: NOW })
    expect(first.logged).toBe(true)
    expect(first.count).toBe(2)
    expect(S.workouts).toHaveLength(2)
    const again = stageWorkouts(S, [one, two], { now: NOW })
    expect(again.logged).toBe(false)
    expect(again.duplicate).toBe(true)
    expect(S.workouts).toHaveLength(2)
  })

  test('saves nothing when any exercise in the batch is ambiguous or invalid', () => {
    const S = fresh()
    const ambig = stageWorkouts(S, [
      { date: '2026-11-01', exercises: [{ exercise: 'press', sets: [{ reps: 5, weight: 40 }] }] },
    ], { now: NOW })
    expect(ambig.logged).toBe(false)
    expect(ambig.problems.length).toBeGreaterThan(0)
    expect(S.workouts).toHaveLength(0)

    const bike = stageWorkouts(S, [{ date: '2026-11-13', exercises: [{ exercise: '2138', sets: [{ minutes: 75, speed: 23.3, incline: 2 }] }] }], { now: NOW })
    expect(bike.logged).toBe(false)
    const reps = stageWorkouts(S, [{ date: '2026-11-13', exercises: [{ exercise: '2138', sets: [{ reps: 10 }] }] }], { now: NOW })
    expect(reps.logged).toBe(false)
  })

  test('dry_run previews every workout without mutating state', () => {
    const S = fresh()
    const out = stageWorkouts(S, [
      { date: '2026-11-01', exercises: [{ exercise: '0032', sets: [{ reps: 5, weight: 100 }] }] },
    ], { now: NOW, apply: false })
    expect(out.logged).toBe(false)
    expect(out.dry_run).toBe(true)
    expect(out.would_log).toHaveLength(1)
    expect(out.would_log[0].prs).toEqual(['barbell deadlift'])
    expect(S.workouts).toHaveLength(0)
  })

  test('a later item can use a custom exercise an earlier item created', () => {
    const S = fresh()
    const out = stageWorkouts(S, [
      { date: '2026-11-01', exercises: [{ exercise: 'Frobnicator row', create_custom: true, body_part: 'back', sets: [{ reps: 8, weight: 20 }] }] },
      { date: '2026-11-02', exercises: [{ exercise: 'Frobnicator row', sets: [{ reps: 8, weight: 22 }] }] },
    ], { now: NOW })
    expect(out.logged).toBe(true)
    expect(out.count).toBe(2)
    expect(S.customEx).toHaveLength(1)
    expect(S.workouts[1].entries[0].id).toBe(S.customEx[0].id)
  })

  test('a later item keeps a custom exercise whose creating workout was skipped as a duplicate', () => {
    const first = { date: '2026-11-01', exercises: [{ exercise: 'Frobnicator row', create_custom: true, body_part: 'back', sets: [{ reps: 8, weight: 20 }] }] }
    const seeded = fresh()
    expect(stageWorkouts(seeded, [first], { now: NOW }).logged).toBe(true)
    const S = { ...fresh(), workouts: seeded.workouts, customEx: [] }
    const out = stageWorkouts(S, [
      first,
      { date: '2026-11-02', exercises: [{ exercise: 'Frobnicator row', sets: [{ reps: 8, weight: 22 }] }] },
    ], { now: NOW })
    expect(out.logged).toBe(true)
    expect(out.count).toBe(1)
    expect(S.customEx).toHaveLength(1)
    expect(S.workouts.find(w => w.d === '2026-11-02').entries[0].id).toBe(S.customEx[0].id)
    expect(out.workouts[0].exercises[0].name).toBe('Frobnicator row')
    const preview = stageWorkouts({ ...fresh(), workouts: seeded.workouts, customEx: [] }, [
      first,
      { date: '2026-11-02', exercises: [{ exercise: 'Frobnicator row', sets: [{ reps: 8, weight: 22 }] }] },
    ], { now: NOW, apply: false })
    expect(preview.would_log.find(w => w.date === '2026-11-02').exercises[0].name).toBe('Frobnicator row')
    const twice = { ...fresh(), workouts: seeded.workouts, customEx: [] }
    const again = stageWorkouts(twice, [
      first,
      { date: '2026-11-03', exercises: [
        { exercise: 'Frobnicator row', sets: [{ reps: 8, weight: 22 }] },
        { exercise: 'Frobnicator row', sets: [{ reps: 6, weight: 24 }] },
      ] },
    ], { now: NOW })
    expect(again.logged).toBe(true)
    expect(twice.customEx).toHaveLength(1)
  })

  test('a skipped creator does not keep a staged custom exercise that no accepted item uses', () => {
    const first = { date: '2026-11-01', exercises: [{ exercise: 'Frobnicator row', create_custom: true, body_part: 'back', sets: [{ reps: 8, weight: 20 }] }] }
    const seeded = fresh()
    expect(stageWorkouts(seeded, [first], { now: NOW }).logged).toBe(true)
    const S = { ...fresh(), workouts: seeded.workouts, customEx: [] }
    const out = stageWorkouts(S, [
      first,
      { date: '2026-11-02', exercises: [{ exercise: '0032', sets: [{ reps: 5, weight: 100 }] }] },
    ], { now: NOW })
    expect(out.logged).toBe(true)
    expect(S.customEx).toHaveLength(0)
  })

  test('a failed later item does not keep an earlier custom exercise on the profile', () => {
    const S = fresh()
    const out = stageWorkouts(S, [
      { date: '2026-11-01', exercises: [{ exercise: 'Frobnicator row', create_custom: true, body_part: 'back', sets: [{ reps: 8, weight: 20 }] }] },
      { date: '2026-11-02', exercises: [{ exercise: 'press', sets: [{ reps: 5, weight: 40 }] }] },
    ], { now: NOW })
    expect(out.logged).toBe(false)
    expect(S.customEx).toHaveLength(0)
    expect(S.workouts).toHaveLength(0)
  })

  test('response PRs match the saved history after an earlier heavier session is filed later in the batch', () => {
    const S = fresh()
    const out = stageWorkouts(S, [
      { date: '2026-11-02', exercises: [{ exercise: '0032', sets: [{ reps: 5, weight: 90 }] }] },
      { date: '2026-11-01', exercises: [{ exercise: '0032', sets: [{ reps: 5, weight: 100 }] }] },
    ], { now: NOW })
    expect(out.logged).toBe(true)
    const saved = Object.fromEntries(S.workouts.map(w => [w.d, w.prs]))
    expect(saved['2026-11-01']).toEqual(['0032'])
    expect(saved['2026-11-02']).toEqual([])
    expect(out.workouts.find(w => w.date === '2026-11-02').prs).toEqual([])
    expect(out.workouts.find(w => w.date === '2026-11-01').prs).toEqual(['barbell deadlift'])
  })

  test('log_workouts is registered once and allowed for workouts:apply scope', () => {
    const names = ALL_TOOLS.map(t => t.name)
    expect(names.filter(n => n === 'log_workouts')).toHaveLength(1)
    expect(toolAllowed('log_workouts', { workouts: 'apply' })).toBe(true)
    expect(toolAllowed('log_workouts', { workouts: 'view' })).toBe(false)
    expect(() => buildServer()).not.toThrow()
  })

  test('log_workouts handler saves a batch via PUT /api/data', async () => {
    _resetWriteWindow()
    const st = { doc: fresh(), rev: 1 }
    let puts = 0
    const json = (status, body) => ({ ok: status < 300, status, json: async () => body })
    const fetchImpl = async (url, opts = {}) => {
      if (new URL(url).pathname === '/api/me') return json(200, { user: { id: 'u1' } })
      if (opts.method === 'PUT') {
        puts++
        st.doc = JSON.parse(opts.body).state
        st.rev++
        return json(200, { ok: true, rev: st.rev })
      }
      return json(200, { state: st.doc, rev: st.rev })
    }
    const env = { OPENGYM_URL: 'http://127.0.0.1:3000', OPENGYM_TOKEN: 'tok.secret' }
    const res = await logWorkouts.handler({
      workouts: [
        { date: '2026-11-01', exercises: [{ exercise: '0032', sets: [{ reps: 5, weight: 100 }] }] },
        { date: '2026-11-02', exercises: [{ exercise: '0032', sets: [{ reps: 5, weight: 102.5 }] }] },
      ],
    }, { env, fetchImpl })
    expect(res.logged).toBe(true)
    expect(res.count).toBe(2)
    expect(res.revision).toBe(2)
    expect(puts).toBe(1)
    expect(st.doc.workouts).toHaveLength(2)
  })

  test('a 409 after the profile switched to lb keeps the unit first read', async () => {
    _resetWriteWindow()
    const st = { doc: fresh(), rev: 1, puts: [] }
    const json = (status, body) => ({ ok: status < 300, status, json: async () => body })
    const fetchImpl = async (url, opts = {}) => {
      if (new URL(url).pathname === '/api/me') return json(200, { user: { id: 'u1' } })
      if (opts.method === 'PUT') {
        const body = JSON.parse(opts.body)
        st.puts.push(body)
        if (st.puts.length === 1) {
          st.doc = { ...st.doc, unit: 'lb' }
          st.rev = 2
          return json(409, { error: 'conflict', rev: st.rev, state: st.doc })
        }
        st.doc = body.state
        st.rev++
        return json(200, { ok: true, rev: st.rev })
      }
      return json(200, { state: st.doc, rev: st.rev })
    }
    const env = { OPENGYM_URL: 'http://127.0.0.1:3000', OPENGYM_TOKEN: 'tok.secret' }
    const res = await logWorkouts.handler({
      workouts: [{ date: '2026-11-01', exercises: [{ exercise: '0032', sets: [{ reps: 5, weight: 100 }] }] }],
    }, { env, fetchImpl })
    expect(res.logged).toBe(true)
    expect(st.puts).toHaveLength(2)
    expect(st.puts[0].state.workouts[0].entries[0].sets[0].w).toBe(100)
    expect(st.puts[1].state.workouts[0].entries[0].sets[0].w).toBe(220.5)
    expect(st.puts[1].state.unit).toBe('lb')
  })

  test('a 409 after a dumbbell default changed keeps the meaning first read', async () => {
    _resetWriteWindow()
    const st = { doc: { ...fresh(), dbLoad: { '0289': { mode: 'each', _ts: 1 } } }, rev: 1, puts: [] }
    const json = (status, body) => ({ ok: status < 300, status, json: async () => body })
    const fetchImpl = async (url, opts = {}) => {
      if (new URL(url).pathname === '/api/me') return json(200, { user: { id: 'u1' } })
      if (opts.method === 'PUT') {
        const body = JSON.parse(opts.body)
        st.puts.push(body)
        if (st.puts.length === 1) {
          st.doc = { ...st.doc, dbLoad: { '0289': { mode: 'total', _ts: 2 } } }
          st.rev = 2
          return json(409, { error: 'conflict', rev: st.rev, state: st.doc })
        }
        st.doc = body.state
        st.rev++
        return json(200, { ok: true, rev: st.rev })
      }
      return json(200, { state: st.doc, rev: st.rev })
    }
    const env = { OPENGYM_URL: 'http://127.0.0.1:3000', OPENGYM_TOKEN: 'tok.secret' }
    const res = await logWorkouts.handler({
      workouts: [{ date: '2026-11-01', exercises: [{ exercise: '0289', sets: [{ reps: 10, weight: 20 }] }] }],
    }, { env, fetchImpl })
    expect(res.logged).toBe(true)
    expect(st.puts[1].state.workouts[0].entries[0].target.dbLoad).toBe('each')
    expect(st.doc.dbLoad['0289'].mode).toBe('total')
  })

  test('a 409 after the profile switched speed unit keeps the default first read', async () => {
    _resetWriteWindow()
    const st = { doc: fresh(), rev: 1, puts: [] }
    const json = (status, body) => ({ ok: status < 300, status, json: async () => body })
    const fetchImpl = async (url, opts = {}) => {
      if (new URL(url).pathname === '/api/me') return json(200, { user: { id: 'u1' } })
      if (opts.method === 'PUT') {
        const body = JSON.parse(opts.body)
        st.puts.push(body)
        if (st.puts.length === 1) {
          st.doc = { ...st.doc, unit: 'lb', speedUnit: 'mph' }
          st.rev = 2
          return json(409, { error: 'conflict', rev: st.rev, state: st.doc })
        }
        st.doc = body.state
        st.rev++
        return json(200, { ok: true, rev: st.rev })
      }
      return json(200, { state: st.doc, rev: st.rev })
    }
    const env = { OPENGYM_URL: 'http://127.0.0.1:3000', OPENGYM_TOKEN: 'tok.secret' }
    const res = await logWorkouts.handler({
      workouts: [{ date: '2026-11-01', exercises: [{ exercise: '2258', sets: [{ minutes: 20, speed: 10 }] }] }],
    }, { env, fetchImpl })
    expect(res.logged).toBe(true)
    expect(st.puts).toHaveLength(2)
    expect(st.puts[0].state.workouts[0].entries[0].sets[0].speed).toBe(10)
    expect(st.puts[1].state.workouts[0].entries[0].sets[0].speed).toBe(10)
    expect(st.puts[1].state.workouts[0].id).toBe(st.puts[0].state.workouts[0].id)
    expect(res.workouts[0].exercises[0].sets[0].speed_unit).toBe('kmh')
    expect(st.doc.speedUnit).toBe('mph')
  })

  test('an explicit per-item speed_unit still overrides the first-read default on retry', async () => {
    _resetWriteWindow()
    const st = { doc: fresh(), rev: 1, puts: [] }
    const json = (status, body) => ({ ok: status < 300, status, json: async () => body })
    const fetchImpl = async (url, opts = {}) => {
      if (new URL(url).pathname === '/api/me') return json(200, { user: { id: 'u1' } })
      if (opts.method === 'PUT') {
        const body = JSON.parse(opts.body)
        st.puts.push(body)
        if (st.puts.length === 1) {
          st.doc = { ...st.doc, speedUnit: 'kmh' }
          st.rev = 2
          return json(409, { error: 'conflict', rev: st.rev, state: st.doc })
        }
        st.doc = body.state
        st.rev++
        return json(200, { ok: true, rev: st.rev })
      }
      return json(200, { state: st.doc, rev: st.rev })
    }
    const env = { OPENGYM_URL: 'http://127.0.0.1:3000', OPENGYM_TOKEN: 'tok.secret' }
    const res = await logWorkouts.handler({
      workouts: [{ date: '2026-11-01', speed_unit: 'mph', exercises: [{ exercise: '2258', sets: [{ minutes: 20, speed: 10 }] }] }],
    }, { env, fetchImpl })
    expect(res.logged).toBe(true)
    expect(st.puts[1].state.workouts[0].entries[0].sets[0].speed).toBe(16.09)
    expect(res.workouts[0].exercises[0].sets[0].speed_unit).toBe('mph')
  })

  test('log_workouts shares the hourly cap and releases the slot when nothing is saved', async () => {
    _resetWriteWindow()
    const st = { doc: fresh(), rev: 1 }
    const json = (status, body) => ({ ok: status < 300, status, json: async () => body })
    const fetchImpl = async (url, opts = {}) => {
      if (new URL(url).pathname === '/api/me') return json(200, { user: { id: 'u1' } })
      if (opts.method === 'PUT') {
        st.doc = JSON.parse(opts.body).state
        st.rev++
        return json(200, { ok: true, rev: st.rev })
      }
      return json(200, { state: st.doc, rev: st.rev })
    }
    const env = { OPENGYM_URL: 'http://127.0.0.1:3000', OPENGYM_TOKEN: 'tok.secret' }
    const day = n => `2026-11-${String(n).padStart(2, '0')}`
    for (let i = 1; i < WRITE_LIMIT; i++) {
      expect((await logWorkout.handler({ date: day(i), start: '07:00', exercises: [{ exercise: '0032', sets: [{ reps: 5, weight: 100 }] }] }, { env, fetchImpl })).logged).toBe(true)
    }
    const preview = await logWorkouts.handler({ dry_run: true, workouts: [{ date: '2026-11-20', exercises: [{ exercise: '0032', sets: [{ reps: 5, weight: 90 }] }] }] }, { env, fetchImpl })
    expect(preview.dry_run).toBe(true)
    const dup = await logWorkouts.handler({ workouts: [{ date: day(1), start: '07:00', exercises: [{ exercise: '0032', sets: [{ reps: 5, weight: 100 }] }] }] }, { env, fetchImpl })
    expect(dup.duplicate).toBe(true)
    const saved = await logWorkouts.handler({ workouts: [{ date: '2026-11-21', exercises: [{ exercise: '0032', sets: [{ reps: 3, weight: 80 }] }] }] }, { env, fetchImpl })
    expect(saved.logged).toBe(true)
    await expect(logWorkouts.handler({ workouts: [{ date: '2026-11-22', exercises: [{ exercise: '0032', sets: [{ reps: 3, weight: 70 }] }] }] }, { env, fetchImpl })).rejects.toMatchObject({ code: 'ERATE' })
  })
})
