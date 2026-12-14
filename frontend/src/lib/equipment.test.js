import { describe, expect, test, it } from 'vitest'
import { activeProfile, exAvailable, eqAvailable, profileEquipment, newProfile, ACC_V, ALL_EQUIPMENT, ACCESSORIES, accessoriesOf } from './equipment.js'
import { benchNeedOf } from '../../../api/domain/library.js'
import { EXIDX } from './exercises.js'

// QA 1.3.11: an imported custom exercise is stored with eq "custom", which no profile can tick, so
// any active profile hid it from the Library, the picker and the muscle explorer for good.
describe('exAvailable', () => {
  const S = { equipFilterOn: true, activeEquipId: 'home', equipProfiles: [{ id: 'home', name: 'Home', equipment: ['dumbbell'] }] }

  test('the active profile decides for catalogue equipment', () => {
    expect(exAvailable(S, { eq: 'dumbbell' })).toBe(true)
    expect(exAvailable(S, { eq: 'barbell' })).toBe(false)
    expect(exAvailable(S, { eq: 'body weight' })).toBe(true)
  })

  test('equipment no profile can pick never hides an exercise', () => {
    expect(ALL_EQUIPMENT.includes('custom')).toBe(false)
    expect(exAvailable(S, { id: 'c1', n: 'trap bar deadlift', eq: 'custom', custom: true })).toBe(true)
  })

  test('a custom exercise with real equipment is still filtered like any other', () => {
    expect(exAvailable(S, { id: 'c2', n: 'my row', eq: 'barbell', custom: true })).toBe(false)
  })

  test('no profile, nothing hidden', () => {
    expect(exAvailable({ ...S, equipFilterOn: false }, { eq: 'barbell' })).toBe(true)
  })
})

// "I own no dumbbells" (Discord, deamondo): the switch in the Dumbbells sheet, S.dumbbells.none.
describe('owning no dumbbells', () => {
  const NONE = { dumbbells: { none: { on: true, _ts: 1 } } }
  const bench = { id: '0289', n: 'dumbbell bench press', eq: 'dumbbell' }

  test('filters dumbbell lifts with no profile at all, and nothing else', () => {
    expect(exAvailable({}, bench)).toBe(true)
    const p = activeProfile(NONE)
    expect(p).toMatchObject({ id: '', name: 'Everything but dumbbells' })
    expect(exAvailable(NONE, { n: 'dumbbell curl', eq: 'dumbbell' })).toBe(false)
    expect(exAvailable(NONE, { n: 'barbell curl', eq: 'barbell' })).toBe(true)
    expect(exAvailable(NONE, { n: 'chin-up', eq: 'body weight' })).toBe(true)
    // A dumbbell lift on a bench: the bench is not the problem, the bells are.
    expect(exAvailable(NONE, bench)).toBe(false)
  })

  test('holds under a profile that has dumbbells ticked, and goes when switched off', () => {
    const S = { ...NONE, equipFilterOn: true, activeEquipId: 'home', equipProfiles: [{ id: 'home', name: 'Home', equipment: ['dumbbell', 'barbell'], accV: ACC_V }] }
    expect(activeProfile(S).name).toBe('Home')
    expect(exAvailable(S, { n: 'dumbbell curl', eq: 'dumbbell' })).toBe(false)
    expect(exAvailable(S, { n: 'barbell curl', eq: 'barbell' })).toBe(true)
    const off = { ...S, dumbbells: { none: { on: false, _ts: 2 } } }
    expect(exAvailable(off, { n: 'dumbbell curl', eq: 'dumbbell' })).toBe(true)
    expect(activeProfile({ dumbbells: { none: { on: false, _ts: 2 } } })).toBe(null)
  })
})

// "dumbbell bench press" is tagged `dumbbell` and "chin-up" `body weight`, so the catalogue's
// equipment value alone let a dumbbells-only profile see a bench and a bare one see a bar.
describe('bench and pull-up bar', () => {
  const ex = (n, eq) => ({ n, eq })
  const profile = equipment => ({ equipFilterOn: true, activeEquipId: 'p', equipProfiles: [{ id: 'p', name: 'P', equipment, accV: ACC_V }] })

  test('are read off the exercise name, whatever its equipment tag says', () => {
    expect(accessoriesOf(ex('dumbbell bench press', 'dumbbell'))).toEqual(['bench'])
    // Incline and decline work needs a bench that tilts (1.4.5).
    expect(accessoriesOf(ex('dumbbell incline curl', 'dumbbell'))).toEqual(['bench', 'adjustable bench'])
    expect(accessoriesOf(ex('decline sit-up', 'body weight'))).toEqual(['bench', 'adjustable bench'])
    expect(accessoriesOf(ex('chin-up', 'body weight'))).toEqual(['pull-up bar'])
    expect(accessoriesOf(ex('hanging leg raise', 'body weight'))).toEqual(['pull-up bar'])
  })

  test('exercises that name neither need neither', () => {
    expect(accessoriesOf(ex('dumbbell squat', 'dumbbell'))).toEqual([])
    expect(accessoriesOf(ex('push-up', 'body weight'))).toEqual([])
    expect(accessoriesOf({ eq: 'dumbbell' })).toEqual([])
  })

  test('a neck drill, a knee stretch or a band hung off the barbell needs no bar', () => {
    for (const id of ['3149', '5062', '5063', '4509', '1935', '3184', '3186']) {
      expect(accessoriesOf(EXIDX[id]), EXIDX[id].n).toEqual([])
      expect(exAvailable(profile(EXIDX[id].eq === 'body weight' ? [] : [EXIDX[id].eq]), EXIDX[id]), EXIDX[id].n).toBe(true)
    }
    // The bench is still read off the name.
    expect(accessoriesOf(EXIDX['3185'])).toEqual(['bench'])
    // Work between two chairs uses a broomstick across them, as the rows between chairs do.
    for (const id of ['3486', '3487', '3550']) {
      expect(accessoriesOf(EXIDX[id]), EXIDX[id].n).toEqual([])
      expect(exAvailable(profile([]), EXIDX[id]), EXIDX[id].n).toBe(true)
    }
    // A dip on a dip-pull-up cage needs the dip bars, not the pull-up bar.
    expect(accessoriesOf(EXIDX['1430'])).toEqual(['dip bars'])
    expect(exAvailable(profile(['dip bars']), EXIDX['1430'])).toBe(true)
    // A leg curl kneeling on a pulldown station needs the cable and its seat, not a bar.
    expect(EXIDX['2400'].eq).toBe('cable')
    expect(accessoriesOf(EXIDX['2400'])).toEqual(['bench'])
    expect(exAvailable(profile(['bench']), EXIDX['2400'])).toBe(false)
    expect(exAvailable(profile(['cable', 'bench']), EXIDX['2400'])).toBe(true)
    // Pull-ups on a dip cage still need the bar.
    for (const id of ['1865', '1866', '2986', '2987']) expect(accessoriesOf(EXIDX[id]), EXIDX[id].n).toEqual(['pull-up bar'])
    // Real bar work keeps its bar, a stretch included.
    for (const id of ['0652', '1326', '0472', '5055', '0466']) expect(accessoriesOf(EXIDX[id]), EXIDX[id].n).toContain('pull-up bar')
  })

  test('machines with their own bench or bar are left alone', () => {
    expect(accessoriesOf(ex('lever incline chest press', 'leverage machine'))).toEqual([])
    expect(accessoriesOf(ex('assisted pull-up', 'assisted'))).toEqual([])
  })

  test('only ever name a listed accessory', () => {
    for (const e of Object.values(EXIDX)) for (const a of accessoriesOf(e)) expect(ACCESSORIES).toContain(a)
  })

  test('both are in the profile checklist', () => {
    for (const a of ACCESSORIES) expect(ALL_EQUIPMENT).toContain(a)
  })

  test('the dumbbell and the bench together unlock a bench press', () => {
    const press = ex('dumbbell bench press', 'dumbbell')
    expect(exAvailable(profile(['dumbbell']), press)).toBe(false)
    expect(exAvailable(profile(['bench']), press)).toBe(false)
    expect(exAvailable(profile(['dumbbell', 'bench']), press)).toBe(true)
  })

  test('an empty profile keeps plain body weight but loses what needs a bar', () => {
    expect(exAvailable(profile([]), ex('push-up', 'body weight'))).toBe(true)
    expect(exAvailable(profile([]), ex('chin-up', 'body weight'))).toBe(false)
    expect(exAvailable(profile(['pull-up bar']), ex('chin-up', 'body weight'))).toBe(true)
  })

  test('an imported custom exercise stays visible even if its name says bench', () => {
    expect(exAvailable(profile([]), { id: 'c', n: 'my bench thing', eq: 'custom', custom: true })).toBe(true)
  })
})

describe('profiles saved before the bench and the bar existed (#464)', () => {
  const bench = { n: 'dumbbell bench press', eq: 'dumbbell' }
  it('keep their bench and bar work until saved again', () => {
    expect(eqAvailable(profileEquipment({ equipment: ['dumbbell'] }), bench)).toBe(true)
    expect(eqAvailable(profileEquipment({ equipment: ['dumbbell'], accV: ACC_V }), bench)).toBe(false)
    expect(newProfile('Home').accV).toBe(ACC_V)
  })
})

// Discord (deamondo, 10-23): a body-weight-only profile still listed the inverted row, and a
// dumbbell fly showed without a bench, because neither name says what it hangs from or lies on.
describe('kit the name does not mention (catalogue "needs")', () => {
  const profile = equipment => ({ equipFilterOn: true, activeEquipId: 'p', equipProfiles: [{ id: 'p', name: 'P', equipment, accV: ACC_V }] })

  test('an inverted row needs a bar, the table version does not', () => {
    expect(accessoriesOf(EXIDX['0499'])).toEqual(['pull-up bar'])
    expect(exAvailable(profile([]), EXIDX['0499'])).toBe(false)
    expect(exAvailable(profile(['pull-up bar']), EXIDX['0499'])).toBe(true)
    expect(exAvailable(profile([]), EXIDX['3381'])).toBe(true)
  })

  test('a dumbbell fly and a pullover need a bench', () => {
    for (const id of ['0308', '0375']) {
      expect(exAvailable(profile(['dumbbell']), EXIDX[id])).toBe(false)
      expect(exAvailable(profile(['dumbbell', 'bench']), EXIDX[id])).toBe(true)
    }
  })

  // Skin the cat, the levers and the hangs are tagged plain body weight and their names say no
  // "hanging"; a bare-floor profile was offered them (sorensadrgit-art/openGym PR 226 review).
  test('moves done hanging from a bar need a pull-up bar', () => {
    for (const id of ['3304', '3296', '3297', '1357', '0807', '4770']) {
      expect(accessoriesOf(EXIDX[id])).toEqual(['pull-up bar'])
      expect(exAvailable(profile([]), EXIDX[id])).toBe(false)
      expect(exAvailable(profile(['pull-up bar']), EXIDX[id])).toBe(true)
    }
  })

  // Rings and suspension straps are one catalogue value, "suspension trainer" (as on ring rollout
  // and every "suspender" row); the suspended row and ring dips were filed as body weight.
  test('suspension and ring moves need the suspension trainer', () => {
    for (const id of ['0808', '0806', '0805', '0809', '0498', '0677', '3314']) {
      expect(EXIDX[id].eq).toBe('suspension trainer')
      expect(exAvailable(profile([]), EXIDX[id])).toBe(false)
      expect(exAvailable(profile(['suspension trainer']), EXIDX[id])).toBe(true)
    }
  })

  test('a floor pullover stays benchless', () => {
    expect(accessoriesOf(EXIDX['4318'])).toEqual([])
  })

  // A hip thrust is a bridge with the upper back on a bench; a bare-floor profile was offered it.
  test('a hip thrust needs a bench, a glute bridge and a kneeling thrust do not', () => {
    for (const id of ['2072', '2071', '4742', '1060']) {
      expect(accessoriesOf(EXIDX[id])).toContain('bench')
    }
    expect(exAvailable(profile([]), EXIDX['2072'])).toBe(false)
    expect(exAvailable(profile(['bench']), EXIDX['2072'])).toBe(true)
    expect(exAvailable(profile([]), EXIDX['2471'])).toBe(true)
    expect(exAvailable(profile([]), EXIDX['4669'])).toBe(true)
  })
})

describe('massage ball and foam roller', () => {
  test('are two pieces of kit', () => {
    expect(EXIDX['4465'].eq).toBe('massage ball')
    expect(EXIDX['5394'].eq).toBe('roller')
    expect(ALL_EQUIPMENT).toContain('massage ball')
    expect(eqAvailable(['roller'], EXIDX['4465'])).toBe(false)
  })

  test('a profile that had the roller keeps the ball work until saved again', () => {
    expect(eqAvailable(profileEquipment({ equipment: ['roller'], accV: 1 }), EXIDX['4465'])).toBe(true)
    expect(eqAvailable(profileEquipment({ equipment: ['roller'] }), EXIDX['4465'])).toBe(true)
    expect(eqAvailable(profileEquipment({ equipment: ['dumbbell'], accV: 1 }), EXIDX['4465'])).toBe(false)
    expect(eqAvailable(profileEquipment({ equipment: ['roller'], accV: ACC_V }), EXIDX['4465'])).toBe(false)
  })

  test('a version 1 profile does not get the bench back', () => {
    expect(profileEquipment({ equipment: ['dumbbell'], accV: 1 })).toEqual(['dumbbell'])
  })
})

// Dips on parallel bars were plain body weight with no kit to gate them, so a bare-floor profile
// was offered chest dips (follow-up to sorensadrgit-art/openGym PR 227). "dip bars" is the
// accessory: a dip station, a power tower's handles, the parallel bars in a park.
describe('dip bars', () => {
  const profile = equipment => ({ equipFilterOn: true, activeEquipId: 'p', equipProfiles: [{ id: 'p', name: 'P', equipment, accV: ACC_V }] })

  test('is on the checklist with the other accessories', () => {
    expect(ACCESSORIES).toContain('dip bars')
    expect(ALL_EQUIPMENT).toContain('dip bars')
  })

  test('dips on bars need them, bench and chair dips do not', () => {
    for (const id of ['0251', '1442', '3288', '8143', '1767', '4205']) {
      expect(accessoriesOf(EXIDX[id]), id).toContain('dip bars')
      expect(exAvailable(profile([]), EXIDX[id]), id).toBe(false)
    }
    expect(exAvailable(profile(['dip bars']), EXIDX['0251'])).toBe(true)
    expect(exAvailable(profile(['dip bars']), EXIDX['4205'])).toBe(false)
    expect(exAvailable(profile(['dip bars', 'band']), EXIDX['4205'])).toBe(true)
    for (const id of ['0814', '0129', '3387', '1399']) expect(accessoriesOf(EXIDX[id]), id).not.toContain('dip bars')
    expect(exAvailable(profile([]), EXIDX['0814'])).toBe(true)
  })

  // "Between benches" is two benches: the plural was missed, so these reached bench-less profiles.
  test('moves done between benches need a bench, in the app and the server library', () => {
    for (const id of ['0813', '3401', '3904', '3916', '2431']) {
      expect(accessoriesOf(EXIDX[id]), id).toContain('bench')
      expect(benchNeedOf(id), id).toBe('flat')
    }
    expect(exAvailable(profile([]), EXIDX['0813'])).toBe(false)
    expect(exAvailable(profile(['bench']), EXIDX['0813'])).toBe(true)
    expect(accessoriesOf(EXIDX['0814'])).toEqual([])
  })

  // The session builder's old "dips need a pull-up bar" name rule also kept out pull-ups done on a
  // dip cage. With the rule gone, those need their bar tagged in the catalogue.
  test('pull-ups on a dip cage still need a pull-up bar', () => {
    for (const id of ['1865', '1866']) {
      expect(accessoriesOf(EXIDX[id]), id).toEqual(['pull-up bar'])
      expect(exAvailable(profile([]), EXIDX[id]), id).toBe(false)
      expect(exAvailable(profile(['pull-up bar']), EXIDX[id]), id).toBe(true)
    }
    for (const id of ['2986', '2987']) {
      expect(exAvailable(profile(['weighted']), EXIDX[id]), id).toBe(false)
      expect(exAvailable(profile(['weighted', 'pull-up bar']), EXIDX[id]), id).toBe(true)
    }
  })

  // A profile saved before dip bars were on the list: one with a pull-up bar or gym kit almost
  // always has somewhere to dip (a power tower, a dip station) and keeps its dips until it is saved
  // again; a bare floor, a hotel room or a dumbbell rack does not.
  test('an older profile with a bar or gym kit keeps its dips until saved again', () => {
    for (const equipment of [['pull-up bar'], ['barbell'], ['leverage machine'], ['cable'], ['smith machine']]) {
      expect(profileEquipment({ equipment, accV: 3 }), equipment[0]).toContain('dip bars')
    }
    for (const equipment of [[], ['dumbbell', 'bench'], ['band']]) {
      expect(profileEquipment({ equipment, accV: 3 })).not.toContain('dip bars')
    }
    expect(profileEquipment({ equipment: ['dumbbell'] })).toContain('dip bars')
    expect(profileEquipment({ equipment: ['pull-up bar'], accV: ACC_V })).not.toContain('dip bars')
    expect(ACC_V).toBe(4)
  })
})
