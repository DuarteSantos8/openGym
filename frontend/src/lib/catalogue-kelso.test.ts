import { describe, expect, it } from 'vitest'
import { CATALOGUE, EXIDX, searchExercises } from './exercises.ts'
import { accessoriesOf, exAvailable, ACC_V } from './equipment.js'
import { pickedExerciseConfig } from './history.ts'
import { benchAllows, machineAllows } from '../../../api/coach/core/library.js'

const exercise = (id: string) => {
  const ex = EXIDX[id]
  if (!ex) throw new Error(`Missing catalogue exercise ${id}`)
  return ex
}
const idsFor = (query: string) => searchExercises(CATALOGUE, query).map(e => e.id)
const oneArm = ['12021', '12022', '12023', '12031', '12033', '12036']

describe('Kelso shrug variations', () => {
  it('finds existing scapular-retraction exercises by either name, using the same IDs', () => {
    for (const [id, oldName] of [
      ['6136', 'dumbbell bent over scapula row'],
      ['11057', 'cable seated scapular retraction'],
      ['11056', 'lever seated scapular retraction plate loaded'],
      ['5448', 'lever pronated grip seated scapular retraction shrug plate loaded'],
    ]) {
      expect(idsFor(oldName!)).toContain(id)
      expect(idsFor('kelso shrugs')).toContain(id)
    }
  })

  it('narrows chest-supported, incline, grip and equipment searches to the requested setup', () => {
    expect(idsFor('dumbbell incline chest supported kelso')).toEqual(expect.arrayContaining(['12019', '12021', '12024']))
    expect(idsFor('barbell reverse grip flat bench kelso')).toEqual(['12028'])
    expect(idsFor('t-bar wide grip kelso')).toEqual(['12035'])
    expect(idsFor('smith bent over kelso')).toEqual(['12038'])
  })

  it('starts unilateral variations per side, with weighted reps for the entire family', () => {
    const family = searchExercises(CATALOGUE, 'kelso')
    for (const ex of family) {
      const config = pickedExerciseConfig(ex.id)
      expect(config.mode, ex.id).toBe('reps')
      expect(Boolean(config.side), ex.id).toBe(oneArm.includes(ex.id))
      expect(Boolean(config.bodyweight), ex.id).toBe(false)
    }
  })

  it('keeps flat-bench and unsupported options available without an adjustable bench', () => {
    for (const id of ['12020', '12022', '12027', '12028']) {
      expect(accessoriesOf(exercise(id)), id).toEqual(['bench'])
      expect(exAvailable({ bench: 'flat' }, exercise(id)), id).toBe(true)
      expect(exAvailable({ bench: 'none' }, exercise(id)), id).toBe(false)
      expect(benchAllows('none', id), id).toBe(false)
    }
    for (const id of ['6136', '12023', '12029', '12030', '12038']) {
      expect(accessoriesOf(exercise(id)), id).toEqual([])
      expect(exAvailable({ bench: 'none' }, exercise(id)), id).toBe(true)
      expect(benchAllows('none', id), id).toBe(true)
    }
  })

  it('requires an adjustable bench for incline variations in both the app and Coach', () => {
    for (const id of ['12019', '12021', '12024', '12025', '12026', '12032', '12037']) {
      expect(accessoriesOf(exercise(id)), id).toEqual(['bench', 'adjustable bench'])
      expect(exAvailable({ bench: 'flat' }, exercise(id)), id).toBe(false)
      expect(benchAllows('flat', id), id).toBe(false)
    }
  })

  it('distinguishes seated-row and T-bar machines and uses their built-in chest pads', () => {
    const seated = ['11056', '5448', '12033']
    const tbar = ['12034', '12035', '12036']
    const state = { bench: 'none', equipFilterOn: true, activeEquipId: 'gym',
      equipProfiles: [{ id: 'gym', name: 'Gym', equipment: ['leverage machine'], machines: ['seated-row'], accV: ACC_V }] }
    for (const id of [...seated, ...tbar]) {
      expect(accessoriesOf(exercise(id)), id).toEqual([])
      expect(exAvailable(state, exercise(id)), id).toBe(seated.includes(id))
      expect(machineAllows(['seated-row'], id), id).toBe(seated.includes(id))
    }
  })
})
