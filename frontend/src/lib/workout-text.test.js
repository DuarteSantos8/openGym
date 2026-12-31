import { afterEach, describe, expect, it } from 'vitest'
import { workoutText } from './workout-text.js'
import { fmtDate } from './format.ts'
import { EXIDX } from './exercises.ts'
import { EXERCISE_NAME_LANGS, _setLangState, exerciseNameFor } from './i18n-core.ts'

// Discord 'Improvement ideas': a past workout copied as plain text to paste anywhere.
describe('workoutText', () => {
  const names = { bench: 'barbell bench press', curl: 'dumbbell curl', pushdown: 'cable pushdown', run: 'run' }
  const nameOf = e => names[e.id] || e.id
  const w = {
    id: 'w1', d: '2026-09-03', start: 0, end: 58 * 60000, name: 'Push', vol: 1790, bw: 80,
    note: 'Felt strong.',
    entries: [
      { id: 'bench', target: { mode: 'reps' }, note: 'narrower grip', sets: [
        { w: 40, r: 8, done: true, phase: 'warmup' },
        { w: 60, r: 8, done: true },
        { w: 60, r: 6, done: true, type: 'dropset', drops: [{ w: 45, r: 6 }] },
        { w: 60, r: 8, done: false },
      ] },
      { id: 'curl', sg: 'sg1', target: { mode: 'reps' }, sets: [{ w: 12, r: 10, done: true }] },
      { id: 'pushdown', sg: 'sg1', target: { mode: 'reps' }, sets: [{ w: 20, r: 12, done: true }] },
      { id: 'run', target: { mode: 'cardio' }, sets: [{ min: 20, speed: 10, done: true }] },
    ],
  }

  it('a run says no volume, and an import without a clock leaves no empty line', () => {
    const run = { id: 'e', d: '2026-11-05', start: 0, end: 32 * 60000, name: 'Easy run', vol: 0, entries: [{ id: 'run', target: { mode: 'cardio' }, sets: [{ min: 30, speed: 10, done: true }] }] }
    expect(workoutText(run, { unit: 'kg', nameOf }).split('\n').slice(0, 3)).toEqual([`Easy run · ${fmtDate('2026-11-05', true, true)}`, '32 min', ''])
    expect(workoutText({ ...run, end: 0 }, { unit: 'kg', nameOf }).split('\n')[1]).toBe('')
  })

  it('reads as the heading, each exercise with its work sets, supersets together, then the note', () => {
    expect(workoutText(w, { unit: 'kg', nameOf })).toBe([
      `Push · ${fmtDate('2026-09-03', true, true)}`,
      '58 min · 1,790 kg · Body weight 80 kg',
      '',
      'Barbell Bench Press',
      '60 kg × 8, 60 kg × 6 ↘ 45 kg × 6',
      'narrower grip',
      '',
      'Superset',
      'Dumbbell Curl',
      '12 kg × 10',
      'Cable Pushdown',
      '20 kg × 12',
      '',
      'Run',
      '20 min @ 10 km/h',
      '',
      'Felt strong.',
    ].join('\n'))
  })

  it('leaves out what was not trained and what was never recorded', () => {
    const bare = { d: '2026-09-03', start: 5, end: 5, name: 'Legs', entries: [
      { id: 'bench', target: { mode: 'reps' }, sets: [{ w: 40, r: 8, done: true, phase: 'warmup' }] },
      { id: 'curl', sg: 'sg1', target: { mode: 'reps' }, sets: [{ w: 12, r: 10, done: true }] },
      { id: 'pushdown', sg: 'sg1', target: { mode: 'reps' }, sets: [{ w: 20, r: 12, done: false }] },
    ] }
    // no clock, no weigh-in, no note; an exercise with only a warm-up drops out, and a superset
    // with one member left trained is just that exercise
    expect(workoutText(bare, { unit: 'lb', nameOf })).toBe(`Legs · ${fmtDate('2026-09-03', true, true)}\n120 lb\n\nDumbbell Curl\n12 lb × 10`)
  })
})

// The weight unit next to each weight, so a pasted line reads "60 kg × 8" and not a bare "60×8".
// Cardio and bodyweight sets with no added load have none.
describe('workoutText weight unit', () => {
  const nameOf = e => e.id
  const day = entries => ({ d: '2026-09-03', start: 0, end: 0, name: 'Day', entries })

  it('writes the profile unit next to every weight', () => {
    const w = day([{ id: 'bench', target: { mode: 'reps' }, sets: [{ w: 60, r: 8, done: true }, { w: 62.5, r: 6, done: true }] }])
    expect(workoutText(w, { unit: 'kg', nameOf })).toContain('\n60 kg × 8, 62.5 kg × 6')
    expect(workoutText(w, { unit: 'lb', nameOf })).toContain('\n60 lb × 8, 62.5 lb × 6')
  })

  it('writes the unit with a profile that is given too', () => {
    const w = day([{ id: 'bench', target: { mode: 'reps' }, sets: [{ w: 60, r: 8, done: true }] }])
    expect(workoutText(w, { unit: 'kg', nameOf, state: { unit: 'kg' } })).toContain('\n60 kg × 8')
  })

  it('writes a time-based set\'s weight with its unit, and leaves a bare timed set alone', () => {
    const w = day([
      { id: 'carry', target: { mode: 'time' }, sets: [{ sec: 30, w: 20, done: true }] },
      { id: 'plank', target: { mode: 'time' }, sets: [{ sec: 45, done: true }] },
    ])
    const lines = workoutText(w, { unit: 'kg', nameOf }).split('\n')
    expect(lines).toContain('0:30 · 20 kg')
    expect(lines.at(-1)).toBe('0:45')
  })

  it('leaves it off cardio and off bodyweight sets with no added weight', () => {
    const w = day([
      { id: 'run', target: { mode: 'cardio' }, sets: [{ min: 20, speed: 10, done: true }] },
      { id: 'pullup', target: { mode: 'reps', bodyweight: true }, sets: [{ w: 0, r: 10, done: true }] },
    ])
    const text = workoutText(w, { unit: 'kg', nameOf })
    expect(text).toContain('\n10')
    expect(text).not.toMatch(/ kg × /)
  })
})

// A combined session can pair the last exercise of one routine with the first of the next. The
// detail sheet splits the workout by routine first and shows those two apart, each in its own
// section; the copied text paired them over the flat list and wrote "Superset" above them.
describe('workoutText in a combined session', () => {
  const nameOf = e => e.id
  const row = (id, rid, sg) => ({ id, rid, ...(sg ? { sg } : {}), target: { mode: 'reps' }, sets: [{ w: 20, r: 10, done: true }] })
  const at = entries => ({ d: '2026-09-03', start: 0, end: 0, name: 'Push + Pull', vol: 0, routineIds: ['A', 'B'], entries })

  it('pairs a superset only inside one routine\'s section, as the detail sheet does', () => {
    const text = workoutText(at([row('press', 'A'), row('fly', 'A', 'x'), row('row', 'B', 'x'), row('curl', 'B')]), { unit: 'kg', nameOf })
    expect(text).not.toContain('Superset')
    expect(text.split('\n\n').slice(1)).toEqual(['Press\n20 kg × 10', 'Fly\n20 kg × 10', 'Row\n20 kg × 10', 'Curl\n20 kg × 10'])
  })

  it('keeps a superset inside one routine together, and lists each routine\'s exercises in its section', () => {
    // the curl was added to routine A late in the session, after routine B's exercises
    const text = workoutText(at([row('press', 'A', 'y'), row('fly', 'A', 'y'), row('row', 'B'), row('curl', 'A')]), { unit: 'kg', nameOf })
    expect(text.split('\n\n').slice(1)).toEqual(['Superset\nPress\n20 kg × 10\nFly\n20 kg × 10', 'Curl\n20 kg × 10', 'Row\n20 kg × 10'])
  })
})

// Cardio speed in the profile's unit, as the detail sheet above the button shows it (lib/speed.js).
describe('workoutText speed unit', () => {
  it('writes a run in mph when the profile shows mph, and in km/h by default', () => {
    const w = { d: '2026-09-03', start: 0, end: 0, name: 'Run', entries: [
      { id: 'run', target: { mode: 'cardio' }, sets: [{ min: 20, speed: 16.09344, done: true }] },
    ] }
    const nameOf = () => 'run'
    expect(workoutText(w, { unit: 'lb', nameOf, speedUnit: 'mph' }).split('\n').at(-1)).toBe('20 min @ 10 mph')
    expect(workoutText(w, { unit: 'kg', nameOf }).split('\n').at(-1)).toBe('20 min @ 16.1 km/h')
  })
})

// Copy as text has no CSS to title-case with, so it capitalises itself wherever the screen does
// (exerciseNameClass): every translated pack stored lower-case, and not German's own casing.
describe('workoutText exercise names per language', () => {
  const packs = import.meta.glob('../exercise-names/*.js', { eager: true, import: 'default' })
  const w = { id: 'w2', d: '2026-09-03', start: 0, end: 0, name: 'Push', vol: 0,
    entries: [{ id: '0025', target: { mode: 'reps' }, sets: [{ w: 60, r: 8, done: true }] }] }
  const nameLine = () => workoutText(w, { unit: 'kg', nameOf: e => exerciseNameFor(EXIDX[e.id]) }).split('\n\n')[1].split('\n')[0]
  afterEach(() => _setLangState('en', {}, null, null))

  it('keeps German as the pack writes it, sentence-cases Russian and title-cases the other lower-case packs', () => {
    const expected = {
      de: 'Bankdrücken mit Langhantel', es: 'Press De Banca Con Barra', fr: 'Développé Couché À La Barre',
      it: 'Panca Piana Con Bilanciere', 'pt-BR': 'Supino Com Barra', ru: 'Жим штанги лёжа', // sentence case (#1247) hu: 'Fekvenyomás Rúddal',
      pl: 'Wyciskanie Sztangi Na Ławce Płaskiej',
    }
    for (const lang of EXERCISE_NAME_LANGS) {
      const pack = packs[`../exercise-names/${lang}.js`]
      _setLangState(lang, {}, null, pack, false)
      // Packs in a script without case (ar, hi, th, zh...) come out exactly as written.
      const name = pack[w.entries[0].id]
      expect(nameLine(), lang).toBe(expected[lang] ?? (name === name.toLocaleUpperCase() ? name : nameLine()))
    }
    _setLangState('en', {}, null, null)
    expect(nameLine()).toBe('Barbell Bench Press')
  })
})

// #2105: a per-side hold is one row per side, and the text has to say which.
describe('a per-side hold', () => {
  const hold = (side, extra = {}) => ({ sec: 39, w: 0, done: true, side, ...extra })
  const text = sets => workoutText({ d: '2026-09-03', name: 'Core', entries: [{ id: '0715', target: { mode: 'time', side: true }, sets }] }, { unit: 'kg', nameOf: () => 'side plank' }).split('\n').at(-1)
  it('names its side', () => {
    expect(text([hold('L')])).toBe('L 0:39')
    expect(text([hold('R')])).toBe('R 0:39')
    expect(text([hold('L'), hold('R', { w: 5 })])).toBe('L 0:39, R 0:39 · 5 kg')
    expect(text([{ sec: 39, w: 0, done: true }])).toBe('0:39')
  })
})
