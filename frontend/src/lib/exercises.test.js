import { describe, it, expect, beforeAll, afterEach } from 'vitest'
import { matchExercise, normalizeStr, byCategory, byCategories, byEquipment, togglePick } from './exercises.ts'
import { _setLangState } from './i18n-core.ts'

describe('normalizeStr', () => {
  it('handles null, undefined and empty strings', () => {
    expect(normalizeStr(null)).toBe('')
    expect(normalizeStr(undefined)).toBe('')
    expect(normalizeStr('')).toBe('')
  })

  it('lowercases text and removes diacritics / accents', () => {
    expect(normalizeStr('Elevação Lateral')).toBe('elevacao lateral')
    expect(normalizeStr('SUPINO INCLINADO COM HALTERES')).toBe('supino inclinado com halteres')
    expect(normalizeStr('Tríceps & Panturrilhas')).toBe('triceps & panturrilhas')
    expect(normalizeStr('Quadríceps / Glúteos')).toBe('quadriceps / gluteos')
  })
})

describe('matchExercise', () => {
  const benchPress = {
    id: '0025',
    n: 'barbell bench press',
    bp: 'chest',
    tg: 'pectorals',
    eq: 'barbell',
    sm: ['triceps', 'deltoids'],
    desc: 'Classic chest exercise using a barbell on a flat bench.'
  }

  const lateralRaise = {
    id: '0283',
    n: 'dumbbell lateral raise',
    bp: 'shoulders',
    tg: 'delts',
    eq: 'dumbbell',
    sm: ['traps'],
    desc: 'Shoulder isolation movement.'
  }

  it('returns true for empty or whitespace-only query', () => {
    expect(matchExercise(benchPress, '')).toBe(true)
    expect(matchExercise(benchPress, '   ')).toBe(true)
    expect(matchExercise(benchPress, null)).toBe(true)
  })

  it('matches exact and partial words in exercise name regardless of case', () => {
    expect(matchExercise(benchPress, 'bench')).toBe(true)
    expect(matchExercise(benchPress, 'BENCH')).toBe(true)
    expect(matchExercise(benchPress, 'barbell')).toBe(true)
    expect(matchExercise(benchPress, 'press')).toBe(true)
    expect(matchExercise(benchPress, 'squat')).toBe(false)
  })

  it('matches multiple tokens in ANY order (not just sequential)', () => {
    // "bench barbell" is reversed order compared to "barbell bench press"
    expect(matchExercise(benchPress, 'bench barbell')).toBe(true)
    expect(matchExercise(benchPress, 'press bench barbell')).toBe(true)
    expect(matchExercise(benchPress, 'barbell press chest')).toBe(true)
    expect(matchExercise(benchPress, 'bench squat')).toBe(false)
  })

  it('matches target muscle, equipment, secondary muscles and description', () => {
    expect(matchExercise(benchPress, 'pectorals')).toBe(true)
    expect(matchExercise(benchPress, 'triceps barbell')).toBe(true)
    expect(matchExercise(benchPress, 'flat bench')).toBe(true)
    expect(matchExercise(lateralRaise, 'dumbbell shoulder')).toBe(true)
  })

  it('matches accent-insensitively', () => {
    const customEx = {
      id: 'custom-1',
      n: 'Elevação de Panturrilha',
      bp: 'lower legs',
      tg: 'calves',
      eq: 'body weight',
      desc: 'Exercício para panturrilhas em pé.'
    }

    expect(matchExercise(customEx, 'elevacao')).toBe(true)
    expect(matchExercise(customEx, 'elevação')).toBe(true)
    expect(matchExercise(customEx, 'panturrilha elevacao')).toBe(true)
    expect(matchExercise(customEx, 'ELEVACAO PE')).toBe(true)
  })

  it('matches translated UI terms when a language is active', () => {
    _setLangState('pt', {
      chest: 'peito',
      barbell: 'barra',
      dumbbell: 'halteres',
      shoulders: 'ombros'
    }, null)

    // "peito" is the translated bp, "barra" is the translated eq
    expect(matchExercise(benchPress, 'peito')).toBe(true)
    expect(matchExercise(benchPress, 'barra')).toBe(true)
    expect(matchExercise(benchPress, 'peito barra bench')).toBe(true)
    expect(matchExercise(lateralRaise, 'halteres ombros')).toBe(true)
  })

  // The pt-BR exercise-name pack (!16) renames the catalogue in the UI. Searching has to reach
  // that name as well as the canonical English one, or the library goes dark for pt-BR profiles
  // the moment they type what they see on screen.
  it('matches the localized exercise name as well as the English one', () => {
    _setLangState('pt-BR', {}, null, { '0025': 'supino reto com barra' })

    expect(matchExercise(benchPress, 'supino')).toBe(true)
    expect(matchExercise(benchPress, 'supino barra')).toBe(true)
    expect(matchExercise(benchPress, 'bench press')).toBe(true)   // English still reaches it
    expect(matchExercise(lateralRaise, 'supino')).toBe(false)     // untranslated entry unaffected
  })

  it('rebuilds the cached haystack when the language changes', () => {
    _setLangState('pt-BR', {}, null, { '0025': 'supino reto com barra' })
    expect(matchExercise(benchPress, 'supino')).toBe(true)

    _setLangState('en', null, null, null)
    expect(matchExercise(benchPress, 'supino')).toBe(false)
    expect(matchExercise(benchPress, 'bench')).toBe(true)
  })
})

// Four sled press names came in from the dataset with the degree sign's UTF-8 bytes read as
// cp1251 ("45в°"): they showed that way everywhere, and a search for 45° missed them.
describe('the exercise dataset', () => {
  it('has no names garbled by a wrong text encoding', async () => {
    const { EXDB } = await import('./exercises-data.js')
    const garbled = EXDB.filter(e => /в°|Ã|Â|â€/.test(e.n)).map(e => e.id + ' ' + e.n)
    expect(garbled).toEqual([])
    expect(EXDB.find(e => e.id === '0739').n).toBe('sled 45° leg press')
  })

  it('finds the sled presses by their angle', async () => {
    const { EXDB } = await import('./exercises-data.js')
    const found = EXDB.filter(e => matchExercise(e, '45° leg press')).map(e => e.id)
    expect(found).toEqual(expect.arrayContaining(['0739', '1464', '0740']))
  })
})

// A mail (1.4.7): "single arm row" missed every "one arm" row, the catalogue uses both.
describe('search: single, one and unilateral are the same side', () => {
  it('"single arm row" finds the one-arm rows, and "one leg" the single-leg ones', async () => {
    const { EXDB, searchExercises } = await import('./exercises.ts')
    const names = q => searchExercises(EXDB, q).map(e => e.n)
    expect(names('single arm row').some(n => /\bone arm\b.*\brow\b/.test(n))).toBe(true)
    expect(names('single arm row').some(n => /\bsingle arm\b.*\brow\b/.test(n))).toBe(true)
    expect(names('one leg').some(n => /\bsingle leg\b/.test(n))).toBe(true)
    const uni = names('unilateral leg')
    expect(uni.some(n => /\bsingle leg\b/.test(n)) && uni.some(n => /\bone leg\b/.test(n))).toBe(true)
  })
})

// QA 1.4.7: the one-side words matched inside other words ("prone", "peroneal", the Spanish
// "elevaciones"), so "unilateral" listed 719 exercises; and "single-arm" skipped the synonym.
describe('search: the one-side words are whole words', () => {
  const ONE_SIDE = /(^|[^\p{L}\p{N}])(single|one|unilateral)/u
  const named = (e, q) => searchExercises(EXDB, q).filter(x => x === e)
  let EXDB, searchExercises, exerciseNameSearchText
  beforeAll(async () => {
    ({ EXDB, searchExercises } = await import('./exercises.ts'))
    ;({ exerciseNameSearchText } = await import('./i18n-core.ts'))
  })
  afterEach(() => _setLangState('en', {}, null, null))
  const check = q => {
    const found = searchExercises(EXDB, q)
    expect(found.length).toBeGreaterThan(0)
    for (const e of found) expect(normalizeStr(exerciseNameSearchText(e)), e.n).toMatch(ONE_SIDE)
    return found
  }
  it('in English: never through "prone", "peroneal" or "two arm"', () => {
    for (const q of ['unilateral', 'one arm', 'single arm', 'one leg', 'single leg']) check(q)
    const prone = EXDB.find(e => /\bprone\b/.test(e.n) && !ONE_SIDE.test(e.n))
    expect(named(prone, 'unilateral')).toEqual([])
    const two = EXDB.find(e => /\btwo arm\b/.test(e.n) && !ONE_SIDE.test(e.n))
    if (two) expect(named(two, 'single arm')).toEqual([])
  })
  it('in Spanish: never through "-ones" (elevaciones, extensiones)', async () => {
    const es = (await import('../exercise-names/es.js')).default
    _setLangState('es', {}, null, es)
    const found = check('unilateral')
    expect(found.some(e => /\bone arm\b|\bsingle arm\b/.test(e.n))).toBe(true)
  })
  it('keeps single, one and unilateral pairwise the same side', () => {
    const ids = q => new Set(searchExercises(EXDB, q).map(e => e.id))
    const arm = [ids('single arm'), ids('one arm')]
    expect([...arm[0]].sort()).toEqual([...arm[1]].sort())
    const leg = [ids('single leg'), ids('one leg')]
    expect([...leg[0]].sort()).toEqual([...leg[1]].sort())
    const uni = ids('unilateral')
    expect([...arm[0], ...leg[0]].filter(id => !uni.has(id))).toEqual([])
  })
  it('a hyphenated "single-arm", "one-arm" or "one-leg" expands too', () => {
    const ids = q => searchExercises(EXDB, q).map(e => e.id).sort()
    expect(ids('single-arm')).toEqual(ids('single arm'))
    expect(ids('one-arm')).toEqual(ids('one arm'))
    expect(ids('one-leg')).toEqual(ids('one leg'))
    expect(searchExercises(EXDB, 'single-arm row').some(e => /\bone arm\b.*\brow\b/.test(e.n))).toBe(true)
  })
})

describe('search: the everyday version first', () => {
  it('"leg press" finds the 45° sled leg press before the Smith and one-leg versions', async () => {
    const { EXDB, searchExercises } = await import('./exercises.ts')
    expect(searchExercises(EXDB, 'leg press')[0].id).toBe('0739')
    expect(searchExercises(EXDB, 'smith leg press')[0].id).toBe('0760')
  })
})

// The Type chip row's filter (issue #521), shared by the Library and the exercise picker.
describe('byCategory', () => {
  const list = [{ id: 'a', cat: 'stretching' }, { id: 'b', cat: 'strength' }, { id: 'c' }]
  it('offers the types present, in the fixed order, and narrows to the chosen one', () => {
    expect(byCategory(list, '')).toEqual({ opts: ['strength', 'stretching'], on: '', list })
    expect(byCategory(list, 'stretching')).toEqual({ opts: ['strength', 'stretching'], on: 'stretching', list: [list[0]] })
  })
  it('ignores a type the list has none of instead of showing nothing', () => {
    expect(byCategory(list, 'yoga')).toEqual({ opts: ['strength', 'stretching'], on: '', list })
  })
})

// Several picks per row (Discord "Pick more than one equipment and type"): any of them passes.
describe('byCategories and byEquipment', () => {
  const list = [{ id: 'a', cat: 'stretching', eq: 'cable' }, { id: 'b', cat: 'strength', eq: 'dumbbell' }, { id: 'c', cat: 'strength', eq: 'barbell' }]
  it('keeps what matches any pick', () => {
    expect(byEquipment(list, ['cable', 'dumbbell']).list.map(e => e.id)).toEqual(['a', 'b'])
    expect(byCategories(list, ['strength', 'stretching']).list).toEqual(list)
    expect(byCategories(list, ['strength']).list.map(e => e.id)).toEqual(['b', 'c'])
  })
  it('ignores picks the list has none of, and no picks means everything', () => {
    expect(byEquipment(list, ['kettlebell', 'barbell'])).toEqual({ opts: equipmentOrder(list), on: ['barbell'], list: [list[2]] })
    expect(byEquipment(list, ['kettlebell']).list).toEqual(list)
    expect(byCategories(list, []).on).toEqual([])
  })
  it('togglePick adds and removes', () => {
    expect(togglePick([], 'cable')).toEqual(['cable'])
    expect(togglePick(['cable', 'band'], 'cable')).toEqual(['band'])
  })
  function equipmentOrder(l) { return [...new Set(l.map(e => e.eq))].sort() }
})

// European Portuguese and Swedish names (v1.4.4): what a lifter in Lisbon or Gothenburg types
// finds the exercise on screen, with or without the accents, and the English still works.
describe('search with the pt and sv exercise-name packs', async () => {
  const { EXDB } = await import('./exercises-data.js')
  const { searchExercises } = await import('./exercises.ts')
  const pt = (await import('../exercise-names/pt.js')).default
  const sv = (await import('../exercise-names/sv.js')).default
  const ids = (q) => searchExercises(EXDB, q).map(e => e.id)

  it.each([
    ['pt', 'supino com barra', '0025'],
    ['pt', 'peso morto barra', '0032'],
    ['pt', 'gemeos sentado', '0088'],
    ['sv', 'bänkpress skivstång', '0025'],
    ['sv', 'marklyft', '0032'],
    ['sv', 'bankpress', '0025'],
    ['sv', 'sittande vadpress', '0088'],
  ])('%s: "%s" finds the exercise', (lang, query, id) => {
    _setLangState(lang, {}, null, { pt, sv }[lang])
    try {
      expect(ids(query)).toContain(id)
      expect(ids('bench press')).toContain('0025')
    } finally {
      _setLangState('en', null, null, null)
    }
  })
})
