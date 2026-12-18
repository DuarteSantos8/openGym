import { describe, expect, it, vi, afterEach } from 'vitest'
import {
  matchHevyTemplate, buildHevyExerciseMap, parseHevyWorkouts, parseHevyBodyweight,
  parseHevyRoutines, mergeHevyRoutines, hevyRoutinesHere, localWhen, importHevyData, HevyApiError, HEVY_ID_MAP, hevySummaryCounts,
} from './import-hevy.js'
import { EXIDX } from './exercises.js'
import { mergeImport } from './import-csv.js'

const TEMPLATES = [
  {
    id: '3303376C', title: 'Elliptical Trainer', type: 'distance_duration',
    primary_muscle_group: 'cardio', secondary_muscle_groups: [], equipment: 'machine', is_custom: false,
  },
  {
    id: '4E5257DE', title: 'Lat Pulldown - Close Grip (Cable)', type: 'weight_reps',
    primary_muscle_group: 'lats', secondary_muscle_groups: [], equipment: 'machine', is_custom: false,
  },
  {
    id: 'DEADBEEF', title: 'My Invented Landmine Twist', type: 'weight_reps',
    primary_muscle_group: 'abdominals', secondary_muscle_groups: [], equipment: 'other', is_custom: true,
  },
  {
    id: '99D5F10E', title: 'Ab Wheel', type: 'reps_only',
    primary_muscle_group: 'abdominals', secondary_muscle_groups: [], equipment: 'other', is_custom: false,
  },
]

const WORKOUT = {
  id: 'w1',
  title: 'Oberkörper 2',
  start_time: '2026-08-25T10:10:24+00:00',
  end_time: '2026-08-25T11:10:08+00:00',
  exercises: [
    {
      index: 0,
      title: 'Crosstrainer', // localized — must NOT drive the match
      exercise_template_id: '3303376C',
      sets: [{
        index: 0, type: 'normal', weight_kg: null, reps: null,
        distance_meters: 480, duration_seconds: 180, rpe: null,
      }],
    },
    {
      index: 1,
      title: 'Latzug - Enger Griff (Kabel)',
      exercise_template_id: '4E5257DE',
      sets: [
        { index: 0, type: 'warmup', weight_kg: 25, reps: 15, distance_meters: null, duration_seconds: null, rpe: null },
        { index: 1, type: 'normal', weight_kg: 52, reps: 15, distance_meters: null, duration_seconds: null, rpe: 8 },
        { index: 2, type: 'normal', weight_kg: 52, reps: 10, distance_meters: null, duration_seconds: null, rpe: null },
      ],
    },
    {
      index: 2,
      title: 'Meine Eigenkreation',
      exercise_template_id: 'DEADBEEF',
      sets: [
        { index: 0, type: 'normal', weight_kg: 20, reps: 12, distance_meters: null, duration_seconds: null, rpe: null },
      ],
    },
  ],
}

describe('HEVY_ID_MAP', () => {
  it('only points at real catalogue ids', () => {
    for (const id of Object.values(HEVY_ID_MAP)) {
      expect(EXIDX[id], `catalogue missing ${id}`).toBeTruthy()
    }
  })

  // Real import leftovers: same lifts under Hevy's naming. Map lookup is the
  // only resolution path — titles are never guessed at runtime.
  const PINNED = {
    B5D3A742: '0410', // Bulgarian Split Squat (Dumbbell)
    '914F3A96': '0327', // Chest Supported Incline Row (Dumbbell)
    '98237BA2': '0826', // Knee Raise Parallel Bars
    '4E5257DE': '6392', // Lat Pulldown - Close Grip (Cable)
    C315DC2A: '0225', // Rear Delt Reverse Fly (Cable): its artwork is 0225, 0602's a lever machine
    '3D1CDC75': '2950', // Belt Squat (Machine): its artwork, an exercise added to the catalogue after the map
    E3EDA509: '0715', // Side Plank: its artwork, not the hip adduction its title matched
    CC35A01F: '1875', // Squat (Machine): a plate-loaded lever squat, as its artwork, not the barbell squat
    FFDA283B: '0381', // Reverse Lunge (Dumbbell)
    '8BAB2735': '0318', // Seated Incline Curl (Dumbbell)
    '9237BAD1': '1454', // Seated Shoulder Press (Machine): its artwork is 1454, 0603's a landmine press
    B05C2C29: '0605', // Single Leg Standing Calf Raise (Machine)
    '3303376C': '2141', // Elliptical Trainer
    '99D5F10E': '0857', // Ab Wheel
  }
  for (const [hid, want] of Object.entries(PINNED)) {
    it(`maps ${hid} → ${want} (${EXIDX[want]?.n})`, () => {
      expect(HEVY_ID_MAP[hid]).toBe(want)
      expect(matchHevyTemplate({ id: hid, title: 'ignored localized name' })).toBe(want)
    })
  }

  it('leaves catalogue gaps unmapped (import as custom)', () => {
    for (const id of ['E23F1F2B', '6D54A050', '911A58D3']) {
      expect(HEVY_ID_MAP[id]).toBeUndefined()
      expect(matchHevyTemplate({ id, title: 'whatever' })).toBeNull()
    }
  })
})

describe('matchHevyTemplate', () => {
  it('is map-only — title never overrides the id', () => {
    expect(matchHevyTemplate({ id: '3303376C', title: 'Totally Wrong Name' })).toBe('2141')
    expect(matchHevyTemplate({ id: 'DEADBEEF', title: 'Bench Press' })).toBeNull()
  })
})

describe('parseHevyWorkouts', () => {
  it('maps by template id, not the localized workout title', () => {
    const parsed = parseHevyWorkouts([WORKOUT], TEMPLATES, { unit: 'kg' })
    expect(parsed.error).toBeUndefined()
    expect(parsed.source).toBe('Hevy')
    expect(parsed.workouts).toHaveLength(1)

    const entries = parsed.workouts[0].entries
    const elliptical = entries.find(e => e.id === '2141')
    expect(elliptical).toBeTruthy()
    expect(elliptical.sets[0]).toMatchObject({ min: 3, done: true })

    const pulldown = entries.find(e => e.id === '6392')
    expect(pulldown).toBeTruthy()
    expect(pulldown.sets[0]).toMatchObject({ w: 25, r: 15, phase: 'warmup' })
    expect(pulldown.sets[1]).toMatchObject({ w: 52, r: 15, rpe: 8 })
    expect(pulldown.topW).toBe(52)
    expect(parsed.warmups).toBe(1)
    expect(parsed.rpeSets).toBe(1)
    // The stored volume leaves the warm-up out, like a workout finished in the app (QA C14):
    // 52×15 + 52×10 + 20×12 = 1,540, not 1,915.
    expect(parsed.workouts[0].vol).toBe(1540)

    const custom = entries.find(e => String(e.id).startsWith('im'))
    expect(custom).toBeTruthy()
    expect(parsed.customEx.some(c => c.id === custom.id && c.n === 'my invented landmine twist')).toBe(true)
    expect(parsed.customEx.find(c => c.id === custom.id).bp).toBe('waist')
    expect(parsed.unmatchedNames).toContain('My Invented Landmine Twist')
  })

  it('keeps a weight to the hundredth: 20.41 kg is 45 lb', () => {
    const w = { ...WORKOUT, exercises: [{ ...WORKOUT.exercises[1], sets: [{ ...WORKOUT.exercises[1].sets[1], weight_kg: 20.41 }] }] }
    expect(parseHevyWorkouts([w], TEMPLATES, { unit: 'kg' }).workouts[0].entries[0].sets[0].w).toBe(20.41)
    expect(parseHevyWorkouts([w], TEMPLATES, { unit: 'lb' }).workouts[0].entries[0].sets[0].w).toBe(45)
  })

  it('converts kg weights into a lb profile', () => {
    const parsed = parseHevyWorkouts([WORKOUT], TEMPLATES, { unit: 'lb' })
    const pulldown = parsed.workouts[0].entries.find(e => e.id === '6392')
    expect(pulldown.sets.find(s => s.r === 15 && !s.phase).w).toBeCloseTo(114.6, 0)
    expect(parsed.converted).toBe(true)
  })

  // Two Hevy workouts on one day used to be merged into one (GitHub #505).
  it('keeps two Hevy sessions on the same local day apart', () => {
    const a = { ...WORKOUT, id: 'a', title: 'AM', exercises: [WORKOUT.exercises[0]] }
    const b = {
      ...WORKOUT, id: 'b', title: 'PM',
      start_time: '2026-08-25T18:00:00+00:00',
      end_time: '2026-08-25T19:00:00+00:00',
      exercises: [WORKOUT.exercises[1]],
    }
    const parsed = parseHevyWorkouts([a, b], TEMPLATES, { unit: 'kg' })
    expect(parsed.workouts).toHaveLength(2)
    expect(parsed.workouts.map(w => w.name)).toEqual(['AM', 'PM'])
    expect(parsed.workouts[0].id).not.toBe(parsed.workouts[1].id)
    // Both arrive once; the same payload again adds nothing.
    const S = { workouts: [], customEx: [], exWeights: {}, bodyweight: [] }
    expect(mergeImport(S, parsed).added).toBe(2)
    expect(mergeImport(S, parsed).added).toBe(0)
    expect(S.workouts).toHaveLength(2)
  })
})

describe('parseHevyBodyweight', () => {
  it('reads weigh-ins in the profile unit', () => {
    const parsed = parseHevyBodyweight([
      { id: 1, date: '2026-08-23', weight_kg: 83.2, created_at: '2026-08-23T18:22:48.070Z' },
    ], { unit: 'kg' })
    expect(parsed.bodyweight).toEqual([{ d: '2026-08-23', w: 83.2, t: expect.any(Number) }])
  })

  it('keeps the hundredth, in either unit', () => {
    const m = [{ id: 1, date: '2026-08-23', weight_kg: 83.25, created_at: '2026-08-23T18:22:48.070Z' }]
    expect(parseHevyBodyweight(m, { unit: 'kg' }).bodyweight[0].w).toBe(83.25)
    expect(parseHevyBodyweight(m, { unit: 'lb' }).bodyweight[0].w).toBe(183.53)
  })
})

describe('mergeImport with Hevy payloads', () => {
  it('adds workouts and skips days that already exist', () => {
    const parsed = parseHevyWorkouts([WORKOUT], TEMPLATES, { unit: 'kg' })
    const S = { workouts: [], customEx: [], exWeights: {}, bodyweight: [] }
    const first = mergeImport(S, parsed)
    expect(first.added).toBe(1)
    expect(S.customEx.length).toBe(1)
    const second = mergeImport(S, parsed)
    expect(second.added).toBe(0)
    expect(S.workouts).toHaveLength(1)
  })
})

describe('localWhen', () => {
  it('parses an ISO timestamp into a local calendar day', () => {
    const w = localWhen('2026-08-25T10:10:24+00:00')
    expect(w.d).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(w.t).toBeGreaterThanOrEqual(0)
  })
})

describe('importHevyData', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

  it('pages templates and workouts, never persists the key', async () => {
    const calls = []
    vi.stubGlobal('fetch', vi.fn(async (url, opts) => {
      calls.push({ url: String(url), key: opts.headers['api-key'] })
      const u = String(url)
      if (u.includes('/exercise_templates')) {
        return { ok: true, status: 200, json: async () => ({ page: 1, page_count: 1, exercise_templates: TEMPLATES }) }
      }
      if (u.includes('/workouts')) {
        return { ok: true, status: 200, json: async () => ({ page: 1, page_count: 1, workouts: [WORKOUT] }) }
      }
      if (u.includes('/routines')) {
        return { ok: true, status: 200, json: async () => ({ page: 1, page_count: 1, routines: [] }) }
      }
      if (u.includes('/body_measurements')) {
        return { ok: true, status: 200, json: async () => ({ page: 1, page_count: 1, body_measurements: [] }) }
      }
      return { ok: false, status: 404, json: async () => ({}) }
    }))

    const result = await importHevyData('test-key-not-stored', { unit: 'kg' })
    expect(result.workouts.workouts).toHaveLength(1)
    expect(result.routines.routines).toHaveLength(0)
    expect(result.bodyweight.bodyweight).toHaveLength(0)
    expect(calls.every(c => c.key === 'test-key-not-stored')).toBe(true)
  })

  it('surfaces a refused key as HevyApiError auth', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) })))
    await expect(importHevyData('bad')).rejects.toMatchObject({ name: 'HevyApiError', message: 'auth' })
  })
})

describe('parseHevyRoutines', () => {
  const ROUTINE = {
    id: 'r1',
    title: 'Oberkörper 2',
    exercises: [
      {
        title: 'Crosstrainer',
        exercise_template_id: '3303376C',
        superset_id: null,
        sets: [{ type: 'normal', weight_kg: null, reps: null, distance_meters: 480, duration_seconds: 180 }],
      },
      {
        title: 'Latzug',
        exercise_template_id: '4E5257DE',
        superset_id: 1,
        sets: [
          { type: 'warmup', weight_kg: 25, reps: 15 },
          { type: 'normal', weight_kg: 52, reps: 15 },
          { type: 'normal', weight_kg: 52, reps: 12 },
          { type: 'normal', weight_kg: 52, reps: 10 },
        ],
      },
      {
        title: 'Row partner',
        exercise_template_id: '914F3A96', // chest supported incline row → 0327
        superset_id: 1,
        sets: [
          { type: 'normal', weight_kg: 20, reps: 12 },
          { type: 'normal', weight_kg: 20, reps: 12 },
        ],
      },
    ],
  }

  it('builds openGym routine configs from Hevy sets', () => {
    const parsed = parseHevyRoutines([ROUTINE], TEMPLATES, { unit: 'kg' })
    expect(parsed.routines).toHaveLength(1)
    expect(parsed.routines[0].name).toBe('Oberkörper 2')
    expect(parsed.exerciseCount).toBe(3)

    const [cardio, pull, row] = parsed.routines[0].ex
    expect(cardio.id).toBe('2141')
    expect(cardio).toMatchObject({ sets: 1, min: 3 })
    expect(pull.id).toBe('6392')
    expect(pull).toMatchObject({ sets: 3, reps: 15, weight: 52, warmupSets: 1 })
    expect(row.id).toBe('0327')
    expect(pull.sg).toBeTruthy()
    expect(pull.sg).toBe(row.sg)
  })

  // D#876: a long Hevy note (form cues, a whole warm-up) came over cut at 280 characters.
  it('keeps a long exercise note whole', () => {
    const long = 'Keep the elbows tucked and squeeze at the top. '.repeat(20).trim()
    expect(long.length).toBeGreaterThan(900)
    const routine = { ...ROUTINE, exercises: ROUTINE.exercises.map((e, i) => (i === 1 ? { ...e, notes: long } : e)) }
    const parsed = parseHevyRoutines([routine], TEMPLATES, { unit: 'kg' })
    expect(parsed.routines[0].ex[1].note).toBe(long)
  })

  it('mergeHevyRoutines replaces a routine it imported before instead of duplicating it', () => {
    const parsed = parseHevyRoutines([ROUTINE], TEMPLATES, { unit: 'kg' })
    const S = { routines: [], customEx: [] }
    expect(mergeHevyRoutines(S, parsed)).toEqual({ added: 1, updated: 0 })
    expect(S.routines).toHaveLength(1)
    expect(S.routines[0].hevyId).toBe(ROUTINE.id)
    const firstId = S.routines[0].id
    S.routines[0].name = 'renamed locally'
    expect(mergeHevyRoutines(S, parsed)).toEqual({ added: 0, updated: 1 })
    expect(S.routines).toHaveLength(1)
    expect(S.routines[0].id).toBe(firstId)
    expect(S.routines[0].name).toBe(ROUTINE.title)
  })

  it('mergeHevyRoutines still adds a routine that carries no Hevy id', () => {
    const parsed = parseHevyRoutines([{ ...ROUTINE, id: undefined }], TEMPLATES, { unit: 'kg' })
    const S = { routines: [], customEx: [] }
    mergeHevyRoutines(S, parsed); mergeHevyRoutines(S, parsed)
    expect(S.routines).toHaveLength(2)
  })

  // One Hevy routine is one routine here: an account that lists the same id twice is read once, the
  // last copy standing where it stands in the list, so the sheet's number, hevyRoutinesHere and
  // mergeHevyRoutines all work from the same list.
  describe('the same Hevy routine twice in one account', () => {
    const only = (title, ...exercises) => ({ id: 'h1', title, exercises })
    const pull = ROUTINE.exercises[1]
    const other = { ...ROUTINE, id: 'h2', title: 'Other' }

    it('is one routine: the last copy, in the order of the list', () => {
      const parsed = parseHevyRoutines([only('First copy', pull), other, only('Last copy', pull)], TEMPLATES, { unit: 'kg' })
      expect(parsed.routines.map(r => [r.hevyId, r.name])).toEqual([['h2', 'Other'], ['h1', 'Last copy']])
      expect(parsed.exerciseCount).toBe(parsed.routines.reduce((n, r) => n + r.ex.length, 0))
    })
    it('leaves routines with no Hevy id alone, however many there are, and the ones with different ids', () => {
      const bare = title => ({ ...ROUTINE, id: undefined, title })
      const parsed = parseHevyRoutines([bare('Bare 1'), only('A', pull), bare('Bare 2'), { ...bare('Bare 3'), id: '' }, only('A again', pull), other], TEMPLATES, { unit: 'kg' })
      expect(parsed.routines.map(r => r.name)).toEqual(['Bare 1', 'Bare 2', 'Bare 3', 'A again', 'Other'])
    })
    it('does not bring the exercises of the copy that was dropped: not counted, not invented', () => {
      const mine = { title: 'Twist', exercise_template_id: 'DEADBEEF', superset_id: null, sets: [{ type: 'normal', weight_kg: 20, reps: 12 }] }
      const dropped = only('Dropped', mine)
      const lastWins = parseHevyRoutines([dropped, only('Kept', pull)], TEMPLATES, { unit: 'kg' })
      expect(lastWins.routines.map(r => r.name)).toEqual(['Kept'])
      expect(lastWins).toMatchObject({ customEx: [], created: 0, unmatchedNames: [], exerciseCount: 1 })
      expect(lastWins.names.map(n => n.id)).toEqual(lastWins.routines[0].ex.map(e => e.id))
      const theOther = parseHevyRoutines([only('Kept', pull), dropped], TEMPLATES, { unit: 'kg' })
      expect(theOther.routines.map(r => r.name)).toEqual(['Dropped'])
      expect(theOther.customEx).toHaveLength(1)
      expect(theOther.created).toBe(1)
    })
    it('on an empty profile it is added once, and the number the sheet shows is the number merged', () => {
      const parsed = parseHevyRoutines([only('First copy', pull), only('Last copy', pull)], TEMPLATES, { unit: 'kg' })
      const S = { routines: [], customEx: [] }
      expect(parsed.routines).toHaveLength(1)
      expect(hevyRoutinesHere(S, parsed)).toBe(0)
      expect(mergeHevyRoutines(S, parsed)).toEqual({ added: 1, updated: 0 })
      expect(S.routines.map(r => r.name)).toEqual(['Last copy'])
    })
    it('with one imported before it is replaced once, and counted once', () => {
      const parsed = parseHevyRoutines([only('First copy', pull), only('Last copy', pull)], TEMPLATES, { unit: 'kg' })
      const S = { routines: [{ id: 'x', hevyId: 'h1', name: 'old', ex: [] }], customEx: [] }
      expect(hevyRoutinesHere(S, parsed)).toBe(1)
      expect(mergeHevyRoutines(S, parsed)).toEqual({ added: 0, updated: 1 })
      expect(S.routines).toHaveLength(1)
      expect(S.routines[0]).toMatchObject({ id: 'x', name: 'Last copy' })
    })
    it('a list that did not come from the parse is read the same way: the count, the merge and the result agree', () => {
      const list = { routines: [{ hevyId: 'h1', name: 'A', ex: [] }, { hevyId: 'h2', name: 'B', ex: [] }, { hevyId: 'h1', name: 'A dup', ex: [] }, { hevyId: null, name: 'Bare', ex: [] }], customEx: [] }
      const fresh = { routines: [], customEx: [] }
      expect(hevyRoutinesHere(fresh, list)).toBe(0)
      expect(mergeHevyRoutines(fresh, list)).toEqual({ added: 3, updated: 0 })
      expect(fresh.routines.map(r => r.name)).toEqual(['B', 'A dup', 'Bare'])
      const had = { routines: [{ id: 'x', hevyId: 'h1', name: 'old', ex: [] }], customEx: [] }
      expect(hevyRoutinesHere(had, list)).toBe(1)
      expect(mergeHevyRoutines(had, list)).toEqual({ added: 2, updated: 1 })
      expect(had.routines.map(r => r.name)).toEqual(['A dup', 'B', 'Bare'])
      expect(list.routines).toHaveLength(4)                                          // the caller's list is not edited
    })
  })
})

describe('buildHevyExerciseMap', () => {
  it('indexes every template id from the static map', () => {
    const map = buildHevyExerciseMap(TEMPLATES)
    expect(map.get('3303376C')).toBe('2141')
    expect(map.get('4E5257DE')).toBe('6392')
    expect(map.get('DEADBEEF')).toBeNull()
    expect(map.size).toBe(TEMPLATES.length)
  })
})

describe('parseHevyWorkouts past midnight', () => {
  it('a session ending after midnight keeps its length', () => {
    // Local-time ISO strings, so the test reads the same in every time zone.
    const late = { ...WORKOUT, start_time: '2026-09-06T23:30:00', end_time: '2026-09-07T00:20:00' }
    const [w] = parseHevyWorkouts([late], TEMPLATES, { unit: 'kg' }).workouts
    expect(w.d).toBe('2026-09-06')
    expect((w.end - w.start) / 60000).toBe(50)
  })
})

describe('hevySummaryCounts', () => {
  // One library exercise and one custom one, in both a workout and a routine.
  const exercises = [
    { title: 'Lat Pulldown - Close Grip (Cable)', exercise_template_id: '4E5257DE', superset_id: null, sets: [{ type: 'normal', weight_kg: 50, reps: 10 }] },
    { title: 'Lying Neck Rotation', exercise_template_id: 'my-own-template', superset_id: null, sets: [{ type: 'normal', weight_kg: 2, reps: 15 }] },
  ]
  const workout = { id: 'w1', title: 'Neck', start_time: '2026-01-12T10:00:00Z', end_time: '2026-01-12T11:00:00Z', exercises }
  const routine = { id: 'r1', title: 'Neck', exercises }

  it('counts an exercise in both the workouts and the routines once, from the parts switched on', () => {
    const w = parseHevyWorkouts([workout], TEMPLATES, { unit: 'kg' })
    const r = parseHevyRoutines([routine], TEMPLATES, { unit: 'kg' })
    expect([w.matched + r.matched, w.created + r.created]).toEqual([2, 2])   // the sums count each twice
    expect(hevySummaryCounts(w, r)).toEqual({ matched: 1, created: 1 })
    expect(hevySummaryCounts(w, r, { workouts: false })).toEqual({ matched: 1, created: 1 })
    expect(hevySummaryCounts(w, r, { workouts: false, routines: false })).toEqual({ matched: 0, created: 0 })
  })
})
